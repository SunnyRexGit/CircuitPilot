import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  operations,
  writes,
  failure,
  type Operation,
} from "../shared/protocol.js";
import { BridgeClient } from "../bridge/client.js";
import { planLed, planBoost, planDescription,checkGeneralPcb } from "./planner.js";
import { z } from "zod";
import { localConfig } from "../shared/config.js";
import { parseProtel2 } from "../shared/netlist.js";
import { auditBoostNetlist } from "../shared/boost-audit.js";
import {bindingSchema,drawIntent,auditPhysicalGraph} from './intent-workflow.js';
import {routeIntentPcb} from './pcb-workflow.js';
import {autoDesignSimple} from './simple-board.js';
import {boardWorkflowSchema,planBoardWorkflow,loadBoardSkill,listBoardSkills} from './orchestrator.js';

const config = localConfig();
const client = new BridgeClient(
  process.env.CIRCUITPILOT_BRIDGE_URL ?? `http://127.0.0.1:${config.port}`,
  config.token,
);
const server = new McpServer({ name: "CircuitPilot", version: "0.3.3" });
server.registerTool('verify_pcb_geometry',{
 description:'Independently check the current real two-layer PCB against a full explicit pad graph and rectangular board limits. Supports straight tracks and observed plated vias, conservative clearances, actual connectivity and minimum widths. Native DRC and persistence remain separate. Refuses incomplete unsupported-object inventories.',
 inputSchema:{expectedDocumentUuid:z.string().min(1),expectedNets:z.array(z.object({name:z.string().min(1),pins:z.array(z.object({ref:z.string().min(1),pin:z.string().min(1)})).min(1)})).min(1),constraints:z.object({widthMm:z.number().positive(),heightMm:z.number().positive(),clearanceMm:z.number().min(.1),traceWidthMm:z.number().min(.1),copperEdgeMm:z.number().min(.25)}).strict()},
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
},async p=>{try{
 const pcb=await client.call('get_pcb_info',{}) as any;
 if(pcb.document?.uuid!==p.expectedDocumentUuid || pcb.emptyOfUnsupportedObjects!==true)throw new Error('Observed target UUID and complete empty unsupported-object inventory required');
 const expectedNets=Object.fromEntries(p.expectedNets.map(n=>[n.name,n.pins.map(x=>[x.ref,x.pin])]));
 const result=await checkGeneralPcb({pcb,expectedNets,constraints:p.constraints});return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};
}catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}});
server.registerTool('plan_board_workflow',{description:'Plan a board task for the host LLM skill orchestrator, for general requirements including MCU/sensors/interfaces. Returns a dependency graph, real skill availability, inputs/acceptance/repair boundaries and unresolved requirements. Does not draw or claim any skill has executed. Basic circuit templates are optional EDA executors, not the general planner.',inputSchema:boardWorkflowSchema.shape,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async p=>{const result=planBoardWorkflow(p);return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};});
server.registerTool('list_board_skills',{description:'List registered board-planning/electrical/EDA/review skills and check actual local file availability.',inputSchema:{},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async()=>{const result=listBoardSkills();return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};});
server.registerTool('load_board_skill',{description:'Load a real registered SKILL.md for the host model to follow and invoke its tools. Loading instructions is not executing a skill or proving a board correct. No caller-supplied paths or commands.',inputSchema:{skillId:z.string().min(1)},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async p=>{try{const result=loadBoardSkill(p.skillId);return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}});
server.registerTool('auto_design_simple_board',{
 description:'Natural language to a NEW isolated simple board in the current project. apply=false reviews intent and exact real catalog bindings. apply=true draws the schematic and requests native import; if a native dialog is pending, returns awaiting-native-import with a guarded continuation. Authorized host computer-use must apply only the observed target dialog, then call continuation. After real imported inventory, checks package layout twice, routes actual pads, native DRC, save/reload and exports. Supports explicit 30..60 x 20..60mm two-layer <=5.25V LED/divider/RC with reviewed resistor/10nF C0G catalog. No overwrite, invented pins or blind replay.',
 inputSchema:{description:z.string().min(1).max(4000),operationId:z.string().uuid(),apply:z.boolean().default(false),resumeBoardName:z.string().min(1).max(80).optional()},
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
},async params=>{try{const result=await autoDesignSimple(params,(name,args)=>client.call(name as Operation,args??{}));return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}});
server.registerTool('route_pcb_from_description',{
 description:'Plan (apply=false) or execute (apply=true) bounded TOP-only routing for a supported natural-language circuit. Uses fresh real footprint pads and complete inventory; requires empty copper, a 10..100mm rectangular two-layer board at origin, and reviewed pin bindings. Checks pad graph, clearance, actual copper connectivity, native DRC and save/reload. Old connectors without complete copper inventory block writes. Does not place/import footprints or create board outlines.',
 inputSchema:{description:z.string().min(1).max(4000),bindings:z.array(bindingSchema).min(1).max(20),expectedDocumentUuid:z.string().min(1),operationId:z.string().uuid(),apply:z.boolean().default(false),verifyOnly:z.boolean().default(false)},
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
},async params=>{
 try{const result=await routeIntentPcb(params,(name,args)=>client.call(name as Operation,args??{}));return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}
 catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}
});
server.registerTool('draw_circuit_from_description',{
  description:'Draw a supported natural-language circuit into an EMPTY isolated single-page schematic using reviewed real library devices and physical pin bindings. Recomputes intent, guards actual document, reads every placed pin, audits complete physical graph, then native DRC/save/reload. Refuses populated pages. Does not create or verify PCB copper. Partial errors contain an operation journal; read actual state before correction.',
  inputSchema:{description:z.string().min(1).max(4000),bindings:z.array(bindingSchema).min(1).max(20),expectedDocumentUuid:z.string().min(1),operationId:z.string().uuid()},
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
},async params=>{
  try{const result=await drawIntent(params,(name,args)=>client.call(name as Operation,args??{}));return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}
  catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}
});
server.registerTool('verify_circuit_graph',{
  description:'Compare the complete native Protel2 physical-pin graph against an explicit expected graph, for any circuit topology. Detects missing/extra components, swapped pins, shorts, split nets and extra nets. Does not certify ratings, geometry or hardware.',
  inputSchema:{expectedNets:z.array(z.object({name:z.string().min(1),pins:z.array(z.object({ref:z.string().min(1),pin:z.string().min(1)})).min(1)})).min(1)},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
},async params=>{
  try{const current=await client.call('inspect_nets',{format:'Protel2'}) as {netlist:string};const result=auditPhysicalGraph(params.expectedNets,current.netlist);return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}
  catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}
});
server.registerTool("plan_from_description", {
  description: "Parse an explicit Chinese/English description for LED, divider or RC low-pass into a checked logical circuit intent. Missing/unsupported requirements block binding. Deterministic bounded parser; host LLM handles broader language. No EDA mutation or invented physical pin/library identity.",
  inputSchema:{description:z.string().min(1).max(4000)},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
},async params=>{
  try{const result=await planDescription(params);return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:{result}};}
  catch(e){const error=failure(e);return {isError:true,content:[{type:'text' as const,text:JSON.stringify(error)}],structuredContent:{error}};}
});
for (const name of Object.keys(operations) as Operation[]) {
  server.registerTool(
    name,
    {
      description: `${name}. SCH coordinates: EDA raw; PCB coordinates/widths: mil. ${writes.has(name) ? "Write: stable operationId and expectedDocumentUuid required. On uncertainty read back; never blindly retry." : "Reads active loaded document or official library."}${name === "place_footprint" ? " Moves an existing PCB component only." : ""}`,
      inputSchema: operations[name].shape,
      annotations: {
        readOnlyHint: !writes.has(name),
        destructiveHint: name === "delete_component" || name === "delete_schematic_wire",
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
  "audit_boost_netlist",
  {
    description: "Read the active EasyEDA Pro schematic's native Protel2 netlist and check physical-pin Boost output isolation and shunt connections. This is a topology audit, not hardware certification.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => {
    try {
      const result = await client.call("inspect_nets", { format: "Protel2" }) as { netlist?: unknown };
      if (typeof result.netlist !== "string") throw new Error("EDA did not return netlist text");
      const audit = auditBoostNetlist(result.netlist);
      return { content: [{ type: "text" as const, text: JSON.stringify(audit) }], structuredContent: { result: audit } };
    } catch (e) {
      const error = failure(e);
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(error) }], structuredContent: { error } };
    }
  },
);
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
  "plan_boost_circuit",
  {
    description: "Offline 5V-to-12V Boost CC/CV course sizing and safety gate. Estimates are not EDA, simulation or hardware proof.",
    inputSchema: {
      inputMinV: z.number().positive(),
      inputMaxV: z.number().positive(),
      outputV: z.number().positive(),
      currentLimitA: z.number().positive(),
      switchingHz: z.number().positive(),
      efficiencyAssumption: z.number().gt(0).lte(1),
      diodeDropAssumptionV: z.number().min(0),
      inductorRippleRatio: z.number().gt(0).lte(1),
      voltageRippleFraction: z.number().gt(0).lte(1),
      outputDisconnect: z.boolean(),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (params) => {
    try {
      const result = await planBoost(params);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: { result } };
    } catch (e) {
      const error = failure(e);
      return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(error) }], structuredContent: { error } };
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
