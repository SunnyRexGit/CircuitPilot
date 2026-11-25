import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
mkdirSync(join(root, "runtime"), { recursive: true });
const path = join(root, "runtime/local.json");
if (!existsSync(path))
  writeFileSync(
    path,
    JSON.stringify(
      { token: randomBytes(32).toString("hex"), port: 48123 },
      null,
      2,
    ),
    { mode: 0o600 },
  );
const { token } = JSON.parse(readFileSync(path, "utf8"));
if (typeof token !== "string" || token.length < 32)
  throw new Error("Existing local config is invalid; not overwritten");
writeFileSync(
  join(root, "runtime/mcp-config.json"),
  JSON.stringify(
    {
      mcpServers: {
        circuitpilot: {
          command: process.execPath,
          args: [join(root, "dist/mcp/main.js")],
        },
      },
    },
    null,
    2,
  ),
);
console.log(
  "Local config ready: runtime/local.json (private, gitignored). Existing token preserved.",
);
console.log("Generic MCP client configuration: runtime/mcp-config.json");
