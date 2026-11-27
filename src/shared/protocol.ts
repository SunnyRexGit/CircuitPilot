import { z } from "zod";

export class PilotError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function failure(e: unknown) {
  return e instanceof PilotError
    ? { code: e.code, message: e.message, details: e.details }
    : {
        code: e instanceof z.ZodError ? "INVALID_PARAMS" : "EXECUTION_ERROR",
        message: e instanceof Error ? e.message : String(e),
      };
}
const id = z.string().min(1).max(200);
const coordinate = z.number().finite().min(-1e7).max(1e7);
const point = z.object({ x: coordinate, y: coordinate }).strict();
const identity = z.object({ libraryUuid: id, uuid: id }).strict();
const write = { operationId: z.string().uuid(), expectedDocumentUuid: id };
const component = { primitiveId: id };
const pin = z.object({ componentId: id, pinNumber: id }).strict();
export const operations = {
  set_schematic_sheet_size: z.object({...write, size: z.enum(['A0','A1','A2','A3','A4'])}).strict(),
  get_project_info: z.object({}).strict(),
  create_board: z.object({...write, expectedProjectUuid:id}).strict(),
  open_project_document: z
    .object({ ...write, expectedProjectUuid: id, targetDocumentUuid: id })
    .strict(),
  get_connector_info: z.object({}).strict(),
  get_eda_logs: z
    .object({
      query: z.string().min(1).max(100),
      limit: z.number().int().min(1).max(100).default(30),
    })
    .strict(),
  list_components: z.object({}).strict(),
  search_devices: z
    .object({
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(50).default(10),
    })
    .strict(),
  get_device_details: identity,
  place_component: z
    .object({
      ...write,
      device: identity,
      ...point.shape,
      rotation: z
        .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
        .default(0),
      subPartName: id.optional(),
    })
    .strict(),
  move_component: z
    .object({
      ...write,
      ...component,
      ...point.shape,
      rotation: z.number().finite().optional(),
    })
    .strict(),
  delete_component: z
    .object({ ...write, ...component, confirmPrimitiveId: id })
    .strict(),
  get_component_pins: z.object(component).strict(),
  set_component_pin_nc: z
    .object({
      ...write,
      ...component,
      pinNumber: id,
      expectedPinName: id,
      noConnected: z.boolean(),
    })
    .strict(),
  connect_pins: z
    .object({
      ...write,
      from: pin,
      to: pin,
      waypoints: z.array(point).max(100).default([]),
      net: id,
    })
    .strict(),
  connect_pin_to_net: z.object({...write,...component,pinNumber:id,expectedPinName:id,net:id,end:point}).strict(),
  inspect_nets: z
    .object({
      format: z
        .enum(["Protel2"])
        .default("Protel2"),
    })
    .strict(),
  list_schematic_nets: z.object({}).strict(),
  list_schematic_wires: z.object({}).strict(),
  delete_schematic_wire: z
    .object({
      ...write,
      primitiveId: id,
      confirmPrimitiveId: id,
      expectedNet: z.string().max(200),
      expectedLine: z.array(coordinate).min(4).max(200),
    })
    .strict(),
  modify_schematic_wire: z
    .object({
      ...write,
      primitiveId: id,
      expectedNet: z.string().max(200),
      net: id.optional(),
      points: z.array(point).min(2).max(100),
    })
    .strict(),
  create_schematic_page: z
    .object({
      ...write,
      schematicUuid: id,
      expectedProjectUuid: id,
      name: z.string().trim().min(1).max(80),
    })
    .strict(),
  set_component_properties: z
    .object({
      ...write,
      ...component,
      designator: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
        .optional(),
      name: z.string().min(1).max(200).optional(),
    })
    .strict(),
  get_pcb_info: z.object({}).strict(),
  sync_pcb_netlist: z.object({...write,schematicPageUuid:id,expectedProjectUuid:id}).strict(),
  add_pcb_component: z.object({...write,device:identity,designator:z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),uniqueId:id,padNets:z.record(id,id)}).strict(),
  get_pcb_rules: z.object({}).strict(),
  tighten_pcb_clearance: z
    .object({ ...write, minimumMm: z.number().min(0.1).max(2) })
    .strict(),
  create_pcb_outline: z
    .object({
      ...write,
      x: coordinate,
      y: coordinate,
      width: z.number().positive().max(10000),
      height: z.number().positive().max(10000),
    })
    .strict(),
  set_pcb_layer_count: z
    .object({ ...write, copperLayers: z.literal(2) })
    .strict(),
  delete_pcb_primitive: z
    .object({
      ...write,
      kind: z.enum(["line", "via"]),
      primitiveId: id,
      confirmPrimitiveId: id,
      expectedNet: z.string().max(200),
    })
    .strict(),
  move_pcb_attribute: z
    .object({
      ...write,
      primitiveId: id,
      expectedParentPrimitiveId: id,
      expectedKey: id,
      ...point.shape,
      rotation: z.number().finite().optional(),
      fontSize: z.number().positive().max(100).optional(),
    })
    .strict(),
  place_footprint: z
    .object({
      ...write,
      ...component,
      ...point.shape,
      rotation: z.number().finite().optional(),
    })
    .strict(),
  create_track: z
    .object({
      ...write,
      net: id,
      layer: z.number().int().min(1).max(2),
      width: z.number().positive().max(1000),
      start: point,
      end: point,
    })
    .strict(),
  create_via: z
    .object({
      ...write,
      net: id,
      ...point.shape,
      holeDiameter: z.number().positive(),
      diameter: z.number().positive(),
    })
    .strict(),
  auto_route_pcb: z.object({...write,expectedComponentCount:z.number().int().min(1).max(100),expectedNets:z.array(id).min(1).max(100)}).strict(),
  create_net_label: z.object({ ...write, net: id, ...point.shape }).strict(),
  run_design_checks: z
    .object({ domain: z.enum(["schematic", "pcb"]) })
    .strict(),
  save_project: z.object(write).strict(),
  reload_and_verify: z.object(write).strict(),
  import_schematic_to_pcb: z
    .object({ ...write, schematicUuid: id.optional(), force:z.boolean().default(false) })
    .strict(),
  export_artifact: z
    .object({
      ...write,
      kind: z.enum(["project", "gerber", "dsn", "bom", "netlist", "canvas"]),
    })
    .strict(),
} as const;
export type Operation = keyof typeof operations;
export const writes = new Set<Operation>([
  'connect_pin_to_net',
  'auto_route_pcb',
  'create_board',
  'add_pcb_component',
  'sync_pcb_netlist',
  'set_schematic_sheet_size',
  "open_project_document",
  "tighten_pcb_clearance",
  "create_pcb_outline",
  "set_pcb_layer_count",
  "delete_pcb_primitive",
  "move_pcb_attribute",
  "place_component",
  "set_component_pin_nc",
  "move_component",
  "delete_component",
  "delete_schematic_wire",
  "connect_pins",
  "place_footprint",
  "create_track",
  "create_via",
  "create_net_label",
  "save_project",
  "reload_and_verify",
  "import_schematic_to_pcb",
  "export_artifact",
  "create_schematic_page",
  "set_component_properties",
  "modify_schematic_wire",
]);
export const requestSchema = z
  .object({
    id: z.string().uuid(),
    operation: z.enum(Object.keys(operations) as [Operation, ...Operation[]]),
    params: z.record(z.string(), z.unknown()),
    expiresAt: z.number().int().positive().optional(),
  })
  .strict();
export type Request = z.infer<typeof requestSchema>;
export type Reply =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: ReturnType<typeof failure> };
export function validateRequest(value: unknown): Request {
  const request = requestSchema.parse(value);
  request.params = operations[request.operation].parse(request.params);
  if (
    ["delete_component", "delete_pcb_primitive"].includes(request.operation) &&
    request.params.primitiveId !== request.params.confirmPrimitiveId
  )
    throw new PilotError(
      "DELETE_CONFIRMATION",
      "confirmPrimitiveId must equal primitiveId",
    );
  return request;
}
