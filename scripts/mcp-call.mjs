import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const [tool, input] = process.argv.slice(2);
if (!tool || !/^[a-z][a-z0-9_]+$/.test(tool))
  throw new Error("Usage: node scripts/mcp-call.mjs <tool> [parameters.json]");
const args = input ? JSON.parse(readFileSync(input, "utf8")) : {};
const client = new Client({
  name: "CircuitPilot-fixed-tool-cli",
  version: "0.1.0",
});
const report = { time: new Date().toISOString(), tool, args };
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/mcp/main.js", import.meta.url))],
      env: process.env,
      stderr: "pipe",
    }),
  );
  const tools = await client.listTools();
  if (!tools.tools.some((t) => t.name === tool))
    throw new Error(`Unknown MCP tool: ${tool}`);
  report.reply = await client.callTool(
    { name: tool, arguments: args },
    undefined,
    { timeout: tool === "run_design_checks" ? 125000 : 60000 },
  );
  if (report.reply.isError) process.exitCode = 2;
  const text = JSON.stringify(
    report.reply.structuredContent ?? report.reply.content,
    null,
    2,
  );
  console.log(
    text.length <= 4000
      ? text
      : text.slice(0, 4000) + "\n[Full response preserved in report]",
  );
} catch (error) {
  report.error = String(error);
  console.error(report.error);
  process.exitCode = 2;
} finally {
  await client.close();
  mkdirSync(`${root}/reports`, { recursive: true });
  const path = `${root}/reports/live-call-${tool}-${report.time.replace(/[:.]/g, "-")}.json`;
  writeFileSync(path, JSON.stringify(report, null, 2));
  console.log(`Report: ${path}`);
}
