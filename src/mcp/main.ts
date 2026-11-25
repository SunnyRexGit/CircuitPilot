import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  operations,
  writes,
  failure,
  type Operation,
} from "../shared/protocol.js";
import { BridgeClient } from "../bridge/client.js";
import { planLed } from "./planner.js";
import { z } from "zod";
import { localConfig } from "../shared/config.js";
import { parseProtel2 } from "../shared/netlist.js";

const config = localConfig();
const client = new BridgeClient(
  process.env.CIRCUITPILOT_BRIDGE_URL ?? `http://127.0.0.1:${config.port}`,
  config.token,
);
const server = new McpServer({ name: "CircuitPilot", version: "0.1.11" });
for (const name of Object.keys(operations) as Operation[]) {
  server.registerTool(
    name,
    {
      description: `${name}. SCH coordinates: EDA raw; PCB coordinates/widths: mil. ${writes.has(name) ? "Write: stable operationId and expectedDocumentUuid required. On uncertainty read back; never blindly retry." : "Reads active loaded document or official library."}${name === "place_footprint" ? " Moves an existing PCB component only." : ""}`,
      inputSchema: operations[name].shape,
      annotations: {
        readOnlyHint: !writes.has(name),
        destructiveHint: name === "delete_component",
        idempotentHint: !writes.has(name),
        openWorldHint: false,
      },
    },
    async (params: Record<string, unknown>) => {
      try {
        let result = await client.call(name, operations[name].parse(params));
        if (name === "inspect_nets") {
          const netlist = result as { format?: string; netlist?: unknown };
          if (netlist.format === "Protel2") {
            if (typeof netlist.netlist !== "string")
              throw new Error("EDA did not return netlist text");
            result = { ...netlist, normalized: parseProtel2(netlist.netlist) };
          }
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          structuredContent: { result },
        };
      } catch (e) {
        const error = failure(e);
        return {
          isError: true,
          content: [{ type: "text" as const, text: JSON.stringify(error) }],
          structuredContent: { error },
        };
      }
    },
  );
}
server.registerTool(
  "plan_led_circuit",
  {
    description:
      "Deterministic Python LED planning, worst-case current and power calculations. Returns unverified DesignSpec; no EDA mutation.",
    inputSchema: {
      supplyMinV: z.number().positive(),
      supplyMaxV: z.number().positive(),
      ledVfMinV: z.number().positive(),
      ledVfMaxV: z.number().positive(),
      targetMaxCurrentA: z.number().positive(),
      resistorTolerance: z.number().min(0).max(0.2).default(0.05),
      resistorRatedPowerW: z.number().positive().default(0.125),
      maxPowerFraction: z.number().positive().max(1).default(0.5),
    },
  },
  async (params) => {
    try {
      const result = await planLed(params);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    } catch (e) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: JSON.stringify(failure(e)) }],
      };
    }
  },
);
server.registerTool(
  "audit_led_circuit",
  {
    description:
      "Condition-aware Python audit of reviewed LED profiles: m2-led is the historical 1k inventory; led-1k1 is the verified replacement inventory. Bind identities to fresh EDA readback. No EDA mutation or hardware certification.",
    inputSchema: {
      supplyMinV: z.number().positive(),
      supplyMaxV: z.number().positive(),
      targetMaxCurrentA: z.number().positive(),
      ambientC: z.number().gt(-273.15),
      profile: z.enum(["m2-led", "led-1k1"]).optional(),
      additionalResistanceMargin: z.number().min(0).max(0.2).optional(),
      maxPowerFraction: z.number().positive().max(1).optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (params) => {
    try {
      const result = await planLed(params, "led-audit");
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    } catch (e) {
      const error = failure(e);
      return {
        isError: true,
        content: [{ type: "text" as const, text: JSON.stringify(error) }],
        structuredContent: { error },
      };
    }
  },
);
await server.connect(new StdioServerTransport());
