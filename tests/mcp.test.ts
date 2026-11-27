import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { BridgeServer } from "../src/bridge/server.js";
import { WebSocket } from "ws";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("real MCP stdio SDK lists tools and executes real Python planning process", async () => {
  const client = new Client({ name: "CircuitPilot-test", version: "1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/mcp/main.js", import.meta.url))],
    env: {
      ...(process.env as Record<string, string>),
      CIRCUITPILOT_TOKEN: "mcp-integration-fixture-token-32-characters",
    },
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert(listed.tools.some((t) => t.name === "list_components"));
    assert(listed.tools.some((t) => t.name === "plan_led_circuit"));
    assert(listed.tools.some((t) => t.name === "plan_boost_circuit"));
    assert(listed.tools.some((t) => t.name === "audit_boost_netlist"));
    for(const name of ['plan_from_description','draw_circuit_from_description','verify_circuit_graph','route_pcb_from_description'])
      assert(listed.tools.some(t=>t.name===name));
    const natural=await client.callTool({name:'plan_from_description',arguments:{description:'5V供电，LED指示灯，电流上限5mA，30x20mm双层板'}});
    assert.notEqual(natural.isError,true);
    assert.equal((natural.structuredContent as any).result.calculations.resistanceOhm,1100);
    assert.equal((natural.structuredContent as any).result.readyForEda,false);
    const boost = await client.callTool({
      name: "plan_boost_circuit",
      arguments: {
        inputMinV: 4.75, inputMaxV: 5.25, outputV: 12,
        currentLimitA: 0.5, switchingHz: 100000,
        efficiencyAssumption: 0.75, diodeDropAssumptionV: 0.5,
        inductorRippleRatio: 0.3, voltageRippleFraction: 0.03,
        outputDisconnect: true,
      },
    });
    assert.notEqual(boost.isError, true);
    const boostPlan = (boost.structuredContent as any).result;
    assert.equal(boostPlan.status, "planned-unverified");
    assert.equal(boostPlan.readyForEda, false);
    assert.equal(boostPlan.courseSafetyGatePassed, false);
    assert.equal(boostPlan.calculations.ratedPowerW, 6);
    const result = await client.callTool({
      name: "plan_led_circuit",
      arguments: {
        supplyMinV: 4.75,
        supplyMaxV: 5.25,
        ledVfMinV: 1.8,
        ledVfMaxV: 2.2,
        targetMaxCurrentA: 0.01,
      },
    });
    assert.notEqual(result.isError, true);
    const content = result.structuredContent as {
      result: {
        readyForEda: boolean;
        calculations: { selectedResistanceOhm: number };
      };
    };
    assert.equal(content.result.readyForEda, false);
    assert.equal(content.result.calculations.selectedResistanceOhm, 390);
    const audited = await client.callTool({
      name: "audit_led_circuit",
      arguments: {
        supplyMinV: 4.75,
        supplyMaxV: 5.25,
        targetMaxCurrentA: 0.005,
        ambientC: 25,
      },
    });
    assert.notEqual(audited.isError, true);
    const audit = (audited.structuredContent as any).result;
    assert.equal(audit.existingCircuit.checks.targetCurrent, "fail");
    assert.equal(audit.proposal.selectedResistanceOhm, 1100);
    assert.equal(audit.proposal.passedForStatedModel, true);
    assert.equal(audit.readyForEda, false);
    const replacement = await client.callTool({
      name: "audit_led_circuit",
      arguments: {
        supplyMinV: 4.75,
        supplyMaxV: 5.25,
        targetMaxCurrentA: 0.005,
        ambientC: 25,
        profile: "led-1k1",
      },
    });
    assert.notEqual(replacement.isError, true);
    assert.equal(
      (replacement.structuredContent as any).result.existingCircuit
        .passedForStatedModel,
      true,
    );
    assert.equal(
      (replacement.structuredContent as any).result.hardwareVerified,
      false,
    );
    const unknown = await client.callTool({
      name: "audit_led_circuit",
      arguments: {
        supplyMinV: 4.75,
        supplyMaxV: 5.25,
        targetMaxCurrentA: 0.005,
        ambientC: 85,
      },
    });
    assert.equal(
      (unknown.structuredContent as any).result.proposal.checks
        .ledAbsoluteCurrent,
      "unknown",
    );
  } finally {
    await client.close();
  }
});
test("offline end-to-end MCP -> HTTP Bridge -> simulated Connector returns structured data", async () => {
  const token = "e2e-test-fixture-token-not-real-device";
  const bridge = new BridgeServer({
    token,
    journal: join(
      mkdtempSync(join(tmpdir(), "circuitpilot-e2e-")),
      "journal.jsonl",
    ),
  });
  const port = await bridge.listen(0);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/connector?token=${token}`);
  await once(ws, "open");
  ws.on("message", (data) => {
    const request = JSON.parse(String(data));
    if (request.kind) return;
    ws.send(
      JSON.stringify({
        id: request.id,
        ok: true,
        result: {
          components: [{ primitiveId: "synthetic-test-R1", x: 100 }],
          source: "simulated Connector fixture",
        },
      }),
    );
  });
  const client = new Client({ name: "CircuitPilot-e2e-test", version: "1.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL("../dist/mcp/main.js", import.meta.url))],
        env: {
          ...(process.env as Record<string, string>),
          CIRCUITPILOT_TOKEN: token,
          CIRCUITPILOT_BRIDGE_URL: `http://127.0.0.1:${port}`,
        },
        stderr: "pipe",
      }),
    );
    const reply = await client.callTool({
      name: "list_components",
      arguments: {},
    });
    assert.notEqual(reply.isError, true);
    assert.equal(
      (reply.structuredContent as any).result.components[0].primitiveId,
      "synthetic-test-R1",
    );
  } finally {
    await client.close();
    await bridge.close();
  }
});
