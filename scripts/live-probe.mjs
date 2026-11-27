import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const client = new Client({
  name: "CircuitPilot-live-acceptance",
  version: "0.1.0",
});
const report = {
  time: new Date().toISOString(),
  milestone: "M1",
  transport: "real MCP stdio -> real local Bridge -> EDA Connector",
  status: "not-verified",
  observations: [],
};
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/mcp/main.js", import.meta.url))],
      stderr: "pipe",
    }),
  );
  for (const name of ["get_project_info", "list_components"]) {
    const reply = await client.callTool({ name, arguments: {} });
    report.observations.push({ tool: name, reply });
    if (reply.isError)
      throw new Error(
        `Real EDA read failed: ${JSON.stringify(reply.structuredContent ?? reply.content)}`,
      );
  }
  const info = report.observations[0].reply.structuredContent?.result;
  const snapshot = report.observations[1].reply.structuredContent?.result;
  if (
    info?.document?.documentType !== 1 ||
    !info.project ||
    !Array.isArray(snapshot?.components) ||
    info.document.uuid !== snapshot.document?.uuid
  )
    throw new Error("Readback did not establish a real schematic page");
  // A drawing sheet is returned as a component on an otherwise empty page.
  // M1 requires at least one actual placed circuit part, not just the title block.
  if (!snapshot.components.some((component) => component.componentType !== "sheet"))
    throw new Error(
      "Schematic page contains no circuit parts; a drawing sheet alone does not satisfy M1",
    );
  report.status = "live-read-verified";
} catch (error) {
  report.error = String(error);
  process.exitCode = 2;
} finally {
  await client.close();
  mkdirSync(`${root}/reports`, { recursive: true });
  writeFileSync(
    `${root}/reports/live-m1.json`,
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
