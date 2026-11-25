import { PilotError } from "../shared/protocol.js";
/** Binary encoding without Node APIs inside the EDA extension host. */
export async function encodeArtifact(file: File | undefined, kind: string) {
  if (!file)
    throw new PilotError(
      "EXPORT_FAILED",
      "Official export API returned no File",
    );
  if (file.size > 4 * 1024 * 1024)
    throw new PilotError(
      "EXPORT_TOO_LARGE",
      "Current bounded transport supports export files up to 4 MiB",
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let data = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const value =
      (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    data +=
      alphabet[(value >>> 18) & 63] +
      alphabet[(value >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(value >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? alphabet[value & 63] : "=");
  }
  return {
    kind,
    name: file.name,
    size: bytes.length,
    encoding: "base64",
    data,
  };
}
