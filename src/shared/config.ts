import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const configPath = fileURLToPath(
  new URL("../../runtime/local.json", import.meta.url),
);
export function localConfig(): { token: string; root: string; port: number } {
  const local = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, "utf8"))
    : {};
  const token = process.env.CIRCUITPILOT_TOKEN ?? local.token;
  const port = Number(process.env.CIRCUITPILOT_PORT ?? local.port ?? 48123);
  if (typeof token !== "string" || token.length < 32)
    throw new Error(
      "Run node scripts/setup.mjs or set CIRCUITPILOT_TOKEN (32+ characters)",
    );
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid Bridge port");
  return { token, port, root };
}
