import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
await mkdir("artifacts/connector/dist", { recursive: true });
await build({
  entryPoints: ["src/connector/index.ts"],
  outfile: "artifacts/connector/dist/index.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "edaEsbuildExportName",
  target: "es2022",
  minify: false,
});
await copyFile(
  "connector/extension.json",
  "artifacts/connector/extension.json",
);
await copyFile("LICENSE", "artifacts/connector/LICENSE");
await copyFile("connector/README.md", "artifacts/connector/README.md");
await copyFile("connector/CHANGELOG.md", "artifacts/connector/CHANGELOG.md");
await mkdir("artifacts/connector/licenses", { recursive: true });
await copyFile(
  "node_modules/zod/LICENSE",
  "artifacts/connector/licenses/Zod-LICENSE",
);
await copyFile(
  "THIRD_PARTY_NOTICES.md",
  "artifacts/connector/THIRD_PARTY_NOTICES.md",
);
// .eext is a ZIP, as documented by the official extension SDK packaging implementation.
const result = spawnSync(
  process.env.CIRCUITPILOT_PYTHON ?? "python",
  ["scripts/package-connector.py"],
  { stdio: "inherit", windowsHide: true },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
