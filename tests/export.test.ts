import test from "node:test";
import assert from "node:assert/strict";
import { encodeArtifact } from "../src/connector/export.js";
test("binary export encoding preserves padding and byte values", async () => {
  for (const bytes of [[], [0], [255, 0], [0, 128, 255], [1, 2, 3, 4]]) {
    const result = await encodeArtifact(
      new File([new Uint8Array(bytes)], "example.bin"),
      "project",
    );
    assert.equal(result.data, Buffer.from(bytes).toString("base64"));
    assert.equal(result.size, bytes.length);
  }
  await assert.rejects(
    () => encodeArtifact(undefined, "project"),
    /returned no File/,
  );
});
