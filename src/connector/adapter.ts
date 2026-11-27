import type {} from "@jlceda/pro-api-types";
import {
  operations,
  PilotError,
  writes,
  type Request,
} from "../shared/protocol.js";
import { encodeArtifact } from "./export.js";
import {parseProtel2} from '../shared/netlist.js';

/** Only these documented primitive getters may be serialized. No caller-supplied member names. */
const getters = [
  "PrimitiveId",
  "Component",
  "ComponentType",
  "Footprint",
  "X",
  "Y",
  "Rotation",
  "Designator",
  "Name",
  "UniqueId",
  "Manufacturer",
  "ManufacturerId",
  "Supplier",
  "SupplierId",
  "OtherProperty",
  "PinNumber",
  "PinName",
  "NoConnected",
  "Pads",
  "Net",
  "Layer",
  "StartX",
  "StartY",
  "EndX",
  "EndY",
  "LineWidth",
  "HoleDiameter",
  "Diameter",
  "ArcAngle",
  "Polygon",
  "Line",
  "PadNumber",
  "Pad",
  "Hole",
  "Metallization",
  "ParentComponentPrimitiveId",
  "ParentPrimitiveId",
  "PrimitiveType",
  "Key",
  "Value",
  "KeyVisible",
  "ValueVisible",
  "FontSize",
  "AlignMode",
] as const;
export function snapshot(
  primitive: object | undefined,
): Record<string, unknown> {
  if (!primitive)
    throw new PilotError("API_EMPTY_RESULT", "EDA returned no primitive");
  const result: Record<string, unknown> = {};
  const obj = primitive as Record<string, unknown>;
  for (const key of getters) {
    const fn = obj[`getState_${key}`];
    if (typeof fn === "function") {
      const value = fn.call(primitive);
      result[key[0].toLowerCase() + key.slice(1)] =
        key === "Polygon" && value && typeof value.getSource === "function"
          ? value.getSource()
          : value;
    }
  }
  return result;
}

/** EDA saves PCB coordinates to four decimal mil places. Ignore only that
 * serialization noise; identity, topology and all nonnumeric data stay exact. */
export function persistenceFingerprint(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === "number" && Number.isFinite(item)
      ? Number(item.toFixed(4))
      : item,
  );
}
export class EdaAdapter {
  constructor(
    private api: typeof eda,
    private stage: (name: string) => void = () => {},
  ) {}
  private async pcbPads() {
    const pads: Record<string, unknown>[] = [];
    for (const component of await this.api.pcb_PrimitiveComponent.getAll()) {
      const pins =
        await this.api.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(
          component.getState_PrimitiveId(),
        );
      if (!pins)
        throw new PilotError(
          "PADS_UNAVAILABLE",
          "Component pads could not be loaded",
        );
      pads.push(...pins.map(snapshot));
    }
    return pads.sort((a, b) =>
      String(a.primitiveId).localeCompare(String(b.primitiveId)),
    );
  }
  private async persistenceSnapshot(domain: number) {
    const a = this.api;
    if (domain === 1)
      return {
        components: (await a.sch_PrimitiveComponent.getAll())
          .map(snapshot)
          .sort((x, y) =>
            String(x.primitiveId).localeCompare(String(y.primitiveId)),
          ),
        netlist: await a.sch_Netlist.getNetlist("Protel2" as ESYS_NetlistType),
        wires: (await a.sch_PrimitiveWire.getAll())
          .map(snapshot)
          .sort((x, y) =>
            String(x.primitiveId).localeCompare(String(y.primitiveId)),
          ),
      };
    return {
      components: (await a.pcb_PrimitiveComponent.getAll())
        .map(snapshot)
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
      pads: await this.pcbPads(),
      // EasyEDA may reorder nets and slightly change its derived length on
      // reopen. Copper geometry is compared separately in tracks and vias.
      nets: (await a.pcb_Net.getAllNets())
        .map(({ length: _derivedLength, ...net }) => net)
        .sort((x, y) => String(x.net).localeCompare(String(y.net))),
      copperLayers: await a.pcb_Layer.getTheNumberOfCopperLayers(),
      tracks: (await a.pcb_PrimitiveLine.getAll())
        .map(snapshot)
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
      vias: (await a.pcb_PrimitiveVia.getAll())
        .map(snapshot)
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
      arcs: (await a.pcb_PrimitiveArc.getAll())
        .map(snapshot)
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
      polylines: (await a.pcb_PrimitivePolyline.getAll())
        .map(snapshot)
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
      attributes: (await a.pcb_PrimitiveAttribute.getAll())
        .map((attribute) => {
          const value = snapshot(attribute);
          // Native import gives hidden metadata the parent position in memory,
          // then serializes it as (0, 0). It has no visible PCB geometry.
          if (value.keyVisible === false && value.valueVisible === false)
            return { ...value, x: 0, y: 0 };
          return value;
        })
        .sort((x, y) =>
          String(x.primitiveId).localeCompare(String(y.primitiveId)),
        ),
    };
  }
  async execute(request: Request): Promise<unknown> {
    const a = this.api;
    this.stage("dmt_SelectControl.getCurrentDocumentInfo");
    const document = await a.dmt_SelectControl.getCurrentDocumentInfo();
    if (
      writes.has(request.operation) &&
      (!document || document.uuid !== request.params.expectedDocumentUuid)
    )
      throw new PilotError(
        "DOCUMENT_CHANGED",
        "Active document does not match expectedDocumentUuid",
      );
    const pcb =
      [
        "get_pcb_info",
        "add_pcb_component",
        "sync_pcb_netlist",
        "get_pcb_rules",
        "tighten_pcb_clearance",
        "create_pcb_outline",
        "set_pcb_layer_count",
        "delete_pcb_primitive",
        "move_pcb_attribute",
        "place_footprint",
        "create_track",
        "create_via",
        "auto_route_pcb",
        "import_schematic_to_pcb",
      ].includes(request.operation) ||
      (request.operation === "run_design_checks" &&
        request.params.domain === "pcb");
    const sch =
      [
        "list_components",
        "set_schematic_sheet_size",
        "place_component",
        "move_component",
        "delete_component",
        "get_component_pins",
        "set_component_pin_nc",
        "connect_pins",
        "connect_pin_to_net",
        "inspect_nets",
        "create_net_label",
        "set_component_properties",
        "create_schematic_page",
        "list_schematic_wires",
        "list_schematic_nets",
        "modify_schematic_wire",
      ].includes(request.operation) ||
      (request.operation === "run_design_checks" &&
        request.params.domain === "schematic");
    if (
      (pcb && document?.documentType !== 3) ||
      (sch && document?.documentType !== 1)
    )
      throw new PilotError(
        "WRONG_DOCUMENT",
        "Open the required schematic page (1) or PCB (3)",
      );
    this.stage(request.operation);
    switch (request.operation) {
      case "get_connector_info":
        return {
          connectorVersion: "0.3.3",
          editorVersion: a.sys_Environment.getEditorCurrentVersion(),
          document,
        };
      case "get_eda_logs": {
        const p = operations.get_eda_logs.parse(request.params);
        return { lines: (await a.sys_Log.find(p.query)).slice(-p.limit) };
      }
      case "get_project_info":
        return {
          project: await a.dmt_Project.getCurrentProjectInfo(),
          document,
          units: { schematic: "EDA raw coordinate", pcb: "mil" },
        };
      case 'create_board': {
        const p=operations.create_board.parse(request.params);
        const before=await a.dmt_Project.getCurrentProjectInfo();
        if(before?.uuid!==p.expectedProjectUuid)throw new PilotError('PROJECT_CHANGED','Current project differs from expected project');
        const previous=new Set((await a.dmt_Board.getAllBoardsInfo()).map(b=>b.name));
        this.stage('dmt_Board.createBoard');
        const name=await a.dmt_Board.createBoard();
        if(!name || previous.has(name))throw new PilotError('CREATE_BOARD_UNCERTAIN','No unique new board identity; enumerate actual boards before any retry',{name});
        let board;
        for(let i=0;i<20;i++){
          board=await a.dmt_Board.getBoardInfo(name);
          if(board?.schematic?.page?.length===1 && board?.pcb?.uuid)break;
          await new Promise(resolve=>setTimeout(resolve,250));
        }
        if(board?.parentProjectUuid!==p.expectedProjectUuid || board.schematic?.page?.length!==1 || !board.pcb?.uuid)
          throw new PilotError('BOARD_INCOMPLETE','Board was created but linked documents are not ready',{name,board});
        const after=await a.dmt_Project.getCurrentProjectInfo();
        if(after?.uuid!==p.expectedProjectUuid)throw new PilotError('PROJECT_CHANGED','Project changed while creating board',{name,board});
        return {created:true,board,existingBoardsPreserved:[...previous]};
      }
      case "open_project_document": {
        const p = operations.open_project_document.parse(request.params);
        const project = await a.dmt_Project.getCurrentProjectInfo();
        if (project?.uuid !== p.expectedProjectUuid)
          throw new PilotError(
            "PROJECT_CHANGED",
            "Current project differs from expected project",
          );
        const ids = new Set<string>();
        function visit(value: unknown) {
          if (Array.isArray(value)) {
            value.forEach(visit);
            return;
          }
          if (value && typeof value === "object") {
            const o = value as Record<string, unknown>;
            if (typeof o.uuid === "string") ids.add(o.uuid);
            Object.values(o).forEach(visit);
          }
        }
        visit(project.data);
        if (!ids.has(p.targetDocumentUuid))
          throw new PilotError(
            "UNKNOWN_DOCUMENT",
            "Target is absent from current project tree",
          );
        await a.dmt_EditorControl.openDocument(p.targetDocumentUuid);
        const actual = await a.dmt_SelectControl.getCurrentDocumentInfo();
        if (actual?.uuid !== p.targetDocumentUuid)
          throw new PilotError(
            "OPEN_NOT_VERIFIED",
            "Requested document is not active",
            { requested: p.targetDocumentUuid, actual },
          );
        return { opened: true, document: actual };
      }
      case "list_components":
        return {
          document,
          scope: "current_loaded_page",
          components: (await a.sch_PrimitiveComponent.getAll()).map(snapshot),
        };
      case "search_devices": {
        const p = operations.search_devices.parse(request.params);
        return {
          devices: await a.lib_Device.search(
            p.query,
            undefined,
            undefined,
            undefined,
            p.limit,
            1,
          ),
          verification:
            "library candidates; datasheet and pinout verification required",
        };
      }
      case "get_device_details": {
        const p = operations.get_device_details.parse(request.params);
        const device = await a.lib_Device.get(p.uuid, p.libraryUuid);
        if (!device)
          throw new PilotError(
            "DEVICE_NOT_FOUND",
            "Library identity not found",
          );
        return { device };
      }
      case "place_component": {
        const p = operations.place_component.parse(request.params);
        const device = await a.lib_Device.get(
          p.device.uuid,
          p.device.libraryUuid,
        );
        if (!device)
          throw new PilotError(
            "DEVICE_NOT_FOUND",
            "Resolve real library identity before placement",
          );
        return {
          component: snapshot(
            await a.sch_PrimitiveComponent.create(
              device,
              p.x,
              p.y,
              p.subPartName,
              p.rotation,
            ),
          ),
        };
      }
      case "move_component": {
        const p = operations.move_component.parse(request.params);
        return {
          component: snapshot(
            await a.sch_PrimitiveComponent.modify(p.primitiveId, {
              x: p.x,
              y: p.y,
              rotation: p.rotation,
            }),
          ),
        };
      }
      case "delete_component": {
        const p = operations.delete_component.parse(request.params);
        if (p.confirmPrimitiveId !== p.primitiveId)
          throw new PilotError(
            "DELETE_CONFIRMATION",
            "Primitive confirmation mismatch",
          );
        if (!(await a.sch_PrimitiveComponent.delete(p.primitiveId)))
          throw new PilotError("DELETE_FAILED", "EDA rejected deletion");
        return { deleted: true, primitiveId: p.primitiveId };
      }
      case "get_component_pins": {
        const p = operations.get_component_pins.parse(request.params);
        const pins = await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(
          p.primitiveId,
        );
        if (!pins)
          throw new PilotError("PINS_UNAVAILABLE", "Pins could not be loaded");
        return {
          pins: pins.map((pin) => ({
            ...snapshot(pin),
            electricalType: pin.getState_pinType(),
          })),
        };
      }
      case "set_component_properties": {
        const p = operations.set_component_properties.parse(request.params);
        if (p.designator === undefined && p.name === undefined)
          throw new PilotError(
            "INVALID_PARAMS",
            "At least one component property is required",
          );
        if (
          p.designator &&
          (await a.sch_PrimitiveComponent.getAll()).some(
            (c) =>
              c.getState_PrimitiveId() !== p.primitiveId &&
              c.getState_Designator() === p.designator,
          )
        )
          throw new PilotError(
            "DUPLICATE_DESIGNATOR",
            "Requested designator already exists on current page",
          );
        return {
          component: snapshot(
            await a.sch_PrimitiveComponent.modify(p.primitiveId, {
              designator: p.designator,
              name: p.name,
            }),
          ),
        };
      }
      case "create_schematic_page": {
        const p = operations.create_schematic_page.parse(request.params);
        const project = await a.dmt_Project.getCurrentProjectInfo();
        const schematic = await a.dmt_Schematic.getSchematicInfo(
          p.schematicUuid,
        );
        if (
          project?.uuid !== p.expectedProjectUuid ||
          schematic?.parentProjectUuid !== p.expectedProjectUuid
        )
          throw new PilotError(
            "PROJECT_CHANGED",
            "Target schematic is not in the expected current project",
          );
        if (schematic.page.some((page) => page.name === p.name))
          throw new PilotError(
            "PAGE_ALREADY_EXISTS",
            "Reconcile existing page instead of creating a duplicate",
          );
        this.stage("dmt_Schematic.createSchematicPage");
        const uuid = await a.dmt_Schematic.createSchematicPage(p.schematicUuid);
        if (!uuid)
          throw new PilotError(
            "CREATE_PAGE_FAILED",
            "EDA returned no page UUID",
          );
        if (!(await a.dmt_Schematic.modifySchematicPageName(uuid, p.name)))
          throw new PilotError(
            "RENAME_PAGE_FAILED",
            "Page created but rename failed",
            { createdPageUuid: uuid },
          );
        const tab = await a.dmt_EditorControl.openDocument(uuid);
        if (
          !tab ||
          !(await a.dmt_EditorControl.waitForDocumentReady(uuid, 10000))
        )
          throw new PilotError(
            "PAGE_NOT_READY",
            "Page created but could not be opened",
            { createdPageUuid: uuid },
          );
        const active = await a.dmt_SelectControl.getCurrentDocumentInfo();
        if (active?.uuid !== uuid)
          throw new PilotError(
            "DOCUMENT_CHANGED",
            "Created page is not active",
            { createdPageUuid: uuid },
          );
        return {
          created: true,
          document: active,
          name: p.name,
          schematicUuid: p.schematicUuid,
        };
      }
      case "set_component_pin_nc": {
        const p = operations.set_component_pin_nc.parse(request.params);
        const component = await a.sch_PrimitiveComponent.get(p.primitiveId);
        if (!component)
          throw new PilotError("COMPONENT_MISSING", "Component is absent");
        const pins = await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(
          p.primitiveId,
        );
        const matches = pins?.filter(
          (pin) =>
            pin.getState_PinNumber() === p.pinNumber &&
            pin.getState_PinName() === p.expectedPinName,
        );
        if (matches?.length !== 1)
          throw new PilotError(
            "PIN_CHANGED",
            "Physical pin number/name does not match",
          );
        if (p.noConnected) {
          const netlist = await a.sch_Netlist.getNetlist(
            "Protel2" as ESYS_NetlistType,
          );
          if (!netlist.trimStart().startsWith("PROTEL NETLIST 2.0"))
            throw new PilotError(
              "NETLIST_UNRECOGNIZED",
              "Cannot verify pin is unused",
            );
          const endpoint = `${component.getState_Designator()}-${p.pinNumber}`;
          if (
            netlist
              .split(/\r?\n/)
              .some((line) => line.trim().split(/\s+/)[0] === endpoint)
          )
            throw new PilotError(
              "PIN_CONNECTED",
              "Cannot mark a connected pin NC",
            );
        }
        await a.sch_PrimitivePin.modify(matches[0], {
          noConnected: p.noConnected,
        });
        const fresh = (
          await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(p.primitiveId)
        )?.find((pin) => pin.getState_PinNumber() === p.pinNumber);
        if (fresh?.getState_NoConnected() !== p.noConnected)
          throw new PilotError(
            "NC_READBACK_MISMATCH",
            "Native pin NC update did not match readback",
          );
        return { pin: snapshot(fresh), noConnected: p.noConnected };
      }
      case "connect_pins": {
        const p = operations.connect_pins.parse(request.params);
        const resolve = async (ref: typeof p.from) => {
          const pins = await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(
            ref.componentId,
          );
          const matches = pins?.filter(
            (pin) => pin.getState_PinNumber() === ref.pinNumber,
          );
          if (matches?.length !== 1)
            throw new PilotError(
              "PIN_AMBIGUOUS",
              "Expected one physical pin at requested number",
              ref,
            );
          const pin = matches[0];
          if (pin.getState_NoConnected())
            throw new PilotError("PIN_NC", "Cannot connect an explicit NC pin");
          return { x: pin.getState_X(), y: pin.getState_Y() };
        };
        const rawPoints = [
          await resolve(p.from),
          ...p.waypoints,
          await resolve(p.to),
        ];
        // Rotation can produce 500.00000000000006. Normalize numerical noise only,
        // consistently at endpoints and waypoints; never use tolerance to validate connectivity.
        const points = rawPoints.map((pt) => ({
          x: Math.round(pt.x * 1e7) / 1e7,
          y: Math.round(pt.y * 1e7) / 1e7,
        }));
        for (let i = 1; i < points.length; i++)
          if (
            (points[i - 1].x !== points[i].x &&
              points[i - 1].y !== points[i].y) ||
            (points[i - 1].x === points[i].x && points[i - 1].y === points[i].y)
          )
            throw new PilotError(
              "INVALID_WIRE_PATH",
              "Supply nonzero orthogonal segments between actual pin coordinates",
            );
        return {
          wire: snapshot(
            await a.sch_PrimitiveWire.create(
              points.flatMap((pt) => [pt.x, pt.y]),
              p.net,
            ),
          ),
          verification:
            "Read netlist to verify physical connection; wire creation alone is insufficient",
        };
      }
      case "create_net_label": {
        const p = operations.create_net_label.parse(request.params);
        return {
          label: snapshot(
            await a.sch_PrimitiveComponent.createNetPort("BI", p.net, p.x, p.y),
          ),
        };
      }
      case 'connect_pin_to_net': {
        const p=operations.connect_pin_to_net.parse(request.params);
        const pins=await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(p.primitiveId);
        const matches=pins?.filter(pin=>pin.getState_PinNumber()===p.pinNumber);
        if(matches?.length!==1 || matches[0].getState_PinName()!==p.expectedPinName || matches[0].getState_NoConnected())throw new PilotError('PIN_MISMATCH','Observed non-NC physical pin and exact name required');
        const pin=matches[0],x=pin.getState_X(),y=pin.getState_Y(),end=p.end;
        const length=Math.abs(x-end.x)+Math.abs(y-end.y);
        if((x!==end.x && y!==end.y) || length<10 || length>200 || [x,y,end.x,end.y].some(v=>Math.abs(v/5-Math.round(v/5))>1e-7))throw new PilotError('INVALID_STUB','Require a nonzero 10..200 raw orthogonal, grid-aligned pin stub');
        const onSegment=(px:number,py:number,ax:number,ay:number,bx:number,by:number)=>Math.abs((px-ax)*(by-ay)-(py-ay)*(bx-ax))<1e-7 && px>=Math.min(ax,bx)-1e-7 && px<=Math.max(ax,bx)+1e-7 && py>=Math.min(ay,by)-1e-7 && py<=Math.max(ay,by)+1e-7;
        // Any contact with foreign wire geometry is refused before mutation.
        for(const wire of await a.sch_PrimitiveWire.getAll()){
          const w=snapshot(wire) as any;if(w.net===p.net)continue;
          for(let i=2;i<w.line.length;i+=2){const ax=w.line[i-2],ay=w.line[i-1],bx=w.line[i],by=w.line[i+1];
            const crosses=(x-end.x)*(ay-by)-(y-end.y)*(ax-bx);
            const orient=(px:number,py:number,qx:number,qy:number,rx:number,ry:number)=>(qx-px)*(ry-py)-(qy-py)*(rx-px);
            if(onSegment(x,y,ax,ay,bx,by)||onSegment(end.x,end.y,ax,ay,bx,by)||onSegment(ax,ay,x,y,end.x,end.y)||onSegment(bx,by,x,y,end.x,end.y)||(crosses!==0 && orient(x,y,end.x,end.y,ax,ay)*orient(x,y,end.x,end.y,bx,by)<0 && orient(ax,ay,bx,by,x,y)*orient(ax,ay,bx,by,end.x,end.y)<0))throw new PilotError('FOREIGN_WIRE_CONTACT','Pin stub would contact an existing foreign-net wire');
          }
        }
        // Check all other physical pins, including unconnected pins.
        for(const comp of await a.sch_PrimitiveComponent.getAll()){
          if(comp.getState_ComponentType()!=='part')continue;
          const others=await a.sch_PrimitiveComponent.getAllPinsByPrimitiveId(comp.getState_PrimitiveId());
          if(!others)throw new PilotError('PINS_UNAVAILABLE','Cannot prove stub free of other pins');
          for(const other of others)if(!(comp.getState_PrimitiveId()===p.primitiveId && other.getState_PinNumber()===p.pinNumber) && onSegment(other.getState_X(),other.getState_Y(),x,y,end.x,end.y))throw new PilotError('OTHER_PIN_CONTACT','Stub would touch another physical pin');
        }
        const wire=await a.sch_PrimitiveWire.create([x,y,end.x,end.y],p.net);
        if(!wire)throw new PilotError('WIRE_UNCERTAIN','Stub did not return an identity; inspect actual state');
        // The wire is the named electrical connection; the port makes it readable.
        const port=await a.sch_PrimitiveComponent.createNetPort('BI',p.net,end.x,end.y,end.x<x?180:0);
        if(!port)throw new PilotError('PORT_UNCERTAIN','Wire may exist; inspect state before correction');
        return {wire:snapshot(wire),port:snapshot(port),verified:false,coverage:'Physical pin to named wire/port only; complete exported graph must be checked'};
      }
      case 'auto_route_pcb': {
        const p=operations.auto_route_pcb.parse(request.params);
        const components=await a.pcb_PrimitiveComponent.getAll();
        const pads=await this.pcbPads();
        const nets=[...new Set(pads.map(p=>String(p.net)))].sort();
        if(components.length!==p.expectedComponentCount || JSON.stringify(nets)!==JSON.stringify([...new Set(p.expectedNets)].sort()))throw new PilotError('PCB_INVENTORY_CHANGED','Expected full component/net inventory required');
        if(await a.pcb_Layer.getTheNumberOfCopperLayers()!==2)throw new PilotError('UNSUPPORTED_STACKUP','This adapter route supports two copper layers');
        const beforeLines=(await a.pcb_PrimitiveLine.getAll()).map(snapshot),beforeVias=(await a.pcb_PrimitiveVia.getAll()).map(snapshot);
        if(beforeLines.some((line:any)=>[1,2].includes(line.layer)) || beforeVias.length)throw new PilotError('PCB_HAS_COPPER','This routing action requires an empty copper candidate; it never removes routing');
        if(typeof a.pcb_Document.autoRouting!=='function')throw new PilotError('UNSUPPORTED','Official autoRouting API unavailable');
        this.stage('pcb_Document.autoRouting');
        const result=await a.pcb_Document.autoRouting({RoutingNets:p.expectedNets,layers:[1,2],cornerStyle:0 as EPCB_AutoRoutingCornerStyle,existingPrimitiveMode:'keep' as EPCB_AutoRoutingExistingPrimitiveMode,optimization:1 as EPCB_AutoRoutingOptimization});
        return {result,verified:false,coverage:'Native routing result only; read actual copper, native DRC, independent checks and persistence before acceptance'};
      }
      case "set_schematic_sheet_size": {
        const p=operations.set_schematic_sheet_size.parse(request.params);
        const modified=await a.dmt_Schematic.modifySchematicPageTitleBlock(undefined, {
          Size:{showTitle:false,showValue:false,value:p.size},
        });
        if(!modified)throw new PilotError('SHEET_UPDATE_FAILED','Native sheet update returned false');
        let page;
        for(let attempt=0;attempt<10;attempt++){
          page=await a.dmt_Schematic.getSchematicPageInfo(p.expectedDocumentUuid);
          if(page?.titleBlockData?.Size?.value===p.size)break;
          await new Promise(resolve=>setTimeout(resolve,200));
        }
        if(page?.titleBlockData?.Size?.value!==p.size)throw new PilotError('SHEET_READBACK_MISMATCH','Native sheet size did not match requested size');
        return {size:p.size,page};
      }
      case "inspect_nets": {
        const p = operations.inspect_nets.parse(request.params);
        this.stage(`sch_Netlist.getNetlist(${p.format})`);
        return {
          netlist: await a.sch_Netlist.getNetlist(p.format as ESYS_NetlistType),
          format: p.format,
          verified: false,
        };
      }
      case "list_schematic_nets":
        this.stage("sch_Net.getAllNets");
        return { nets: await a.sch_Net.getAllNets(), verified: false };
      case "list_schematic_wires":
        this.stage("sch_PrimitiveWire.getAll");
        return {
          document,
          wires: (await a.sch_PrimitiveWire.getAll()).map(snapshot),
          verified: false,
        };
      case "delete_schematic_wire": {
        const p = operations.delete_schematic_wire.parse(request.params);
        if (p.confirmPrimitiveId !== p.primitiveId)
          throw new PilotError("DELETE_CONFIRMATION", "Wire primitive confirmation mismatch");
        const wire = await a.sch_PrimitiveWire.get(p.primitiveId);
        if (!wire || wire.getState_Net() !== p.expectedNet ||
          JSON.stringify(wire.getState_Line()) !== JSON.stringify(p.expectedLine))
          throw new PilotError("WIRE_CHANGED", "Expected wire identity, net or path does not match");
        const before = snapshot(wire);
        if (await a.sch_PrimitiveWire.delete(p.primitiveId) !== true)
          throw new PilotError("DELETE_FAILED", "Native schematic wire delete returned false");
        if (await a.sch_PrimitiveWire.get(p.primitiveId))
          throw new PilotError("DELETE_READBACK_MISMATCH", "Deleted wire remains in native readback");
        return { deleted: true, before };
      }
      case "modify_schematic_wire": {
        const p = operations.modify_schematic_wire.parse(request.params);
        const wire = await a.sch_PrimitiveWire.get(p.primitiveId);
        if (!wire || wire.getState_Net() !== p.expectedNet)
          throw new PilotError(
            "WIRE_CHANGED",
            "Expected wire identity/net does not match",
          );
        for (let i = 1; i < p.points.length; i++) {
          const from = p.points[i - 1],
            to = p.points[i];
          if (
            (from.x !== to.x && from.y !== to.y) ||
            (from.x === to.x && from.y === to.y)
          )
            throw new PilotError(
              "INVALID_WIRE_PATH",
              "Wire modification requires nonzero orthogonal segments",
            );
        }
        return {
          wire: snapshot(
            await a.sch_PrimitiveWire.modify(p.primitiveId, {
              line: p.points.flatMap((pt) => [pt.x, pt.y]),
              net: p.net ?? p.expectedNet,
            }),
          ),
          verified: false,
        };
      }
      case "get_pcb_info": {
        const copperInventory: Record<string,{observed:boolean;count?:number;error?:string}>={};
        for(const [name,api] of [['fills',a.pcb_PrimitiveFill],['pours',a.pcb_PrimitivePour],['poured',a.pcb_PrimitivePoured],['regions',a.pcb_PrimitiveRegion],['objects',a.pcb_PrimitiveObject]] as const){
          if(typeof api?.getAll!=='function'){copperInventory[name]={observed:false};continue;}
          try{const objects=await api.getAll();copperInventory[name]={observed:true,count:objects.length};}
          catch(e){copperInventory[name]={observed:false,error:e instanceof Error?e.message:String(e)};}
        }
        return {
          document,
          copperInventory,
          emptyOfUnsupportedObjects:Object.values(copperInventory).every(x=>x.observed && x.count===0),
          units: "mil",
          components: (await a.pcb_PrimitiveComponent.getAll()).map(snapshot),
          pads: (await a.pcb_PrimitivePad.getAll()).map(snapshot),
          componentPads: await this.pcbPads(),
          nets: await a.pcb_Net.getAllNets(),
          copperLayers: await a.pcb_Layer.getTheNumberOfCopperLayers(),
          lines: (await a.pcb_PrimitiveLine.getAll()).map(snapshot),
          arcs: (await a.pcb_PrimitiveArc.getAll()).map(snapshot),
          polylines: (await a.pcb_PrimitivePolyline.getAll()).map(snapshot),
          vias: (await a.pcb_PrimitiveVia.getAll()).map(snapshot),
          attributes: (await a.pcb_PrimitiveAttribute.getAll()).map(snapshot),
          boardOutline: {
            lines: (await a.pcb_PrimitiveLine.getAll(undefined, 11)).map(
              snapshot,
            ),
            arcs: (await a.pcb_PrimitiveArc.getAll(undefined, 11)).map(
              snapshot,
            ),
            polylines: (
              await a.pcb_PrimitivePolyline.getAll(undefined, 11)
            ).map(snapshot),
            coverage:
              "layer 11 line/arc/polyline only; other shapes not evaluated",
          },
        };
      }
      case 'add_pcb_component': {
        const p=operations.add_pcb_component.parse(request.params);
        const parts=await a.pcb_PrimitiveComponent.getAll();
        if(parts.some(c=>c.getState_Designator()===p.designator || c.getState_UniqueId()===p.uniqueId))throw new PilotError('COMPONENT_ALREADY_EXISTS','Reconcile the existing schematic-linked footprint before retrying');
        if(!Object.keys(p.padNets).length)throw new PilotError('PAD_MAP_EMPTY','Every actual footprint pad must have an explicit intended net');
        if(!(await a.lib_Device.get(p.device.uuid,p.device.libraryUuid)))throw new PilotError('DEVICE_NOT_FOUND','Actual library device required');
        this.stage('pcb_PrimitiveComponent.create');
        const component=await a.pcb_PrimitiveComponent.create(p.device,1,100+parts.length*200,100,0);
        if(!component)throw new PilotError('FOOTPRINT_CREATE_FAILED','Native component creation returned empty');
        const primitiveId=component.getState_PrimitiveId();
        const pads=await a.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId);
        if(!pads)throw new PilotError('PADS_UNAVAILABLE','Cannot read actual newly created footprint pads',{primitiveId});
        if(pads.length!==Object.keys(p.padNets).length || pads.some(pin=>!p.padNets[pin.getState_PadNumber()]))
          throw new PilotError('FOOTPRINT_PAD_MAP_MISMATCH','New footprint physical pad inventory differs; reconcile before continuing',{primitiveId,pads:pads.map(snapshot)});
        await a.pcb_PrimitiveComponent.modify(primitiveId,{designator:p.designator,uniqueId:p.uniqueId});
        for(const pad of pads){const change=pad.toAsync();change.setState_Net(p.padNets[pad.getState_PadNumber()]);await change.done();}
        await a.pcb_Document.startCalculatingRatline();
        const fresh=await a.pcb_PrimitiveComponent.get(primitiveId),freshPads=await a.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId);
        if(!freshPads)throw new PilotError('PADS_UNAVAILABLE','Cannot read assigned footprint pads',{primitiveId});
        if(fresh?.getState_Designator()!==p.designator || fresh.getState_UniqueId()!==p.uniqueId || freshPads.some(pin=>pin.getState_Net()!==p.padNets[pin.getState_PadNumber()]))
          throw new PilotError('PCB_COMPONENT_READBACK_MISMATCH','Schematic identity or physical pad nets did not persist in native readback',{primitiveId,pads:freshPads.map(snapshot)});
        return {created:true,component:snapshot(fresh),pads:freshPads.map(snapshot),coverage:'Real library footprint, supplied observed schematic uniqueId/designator and complete physical pad net mapping; full graph/DRC/persistence remain required'};
      }
      case 'sync_pcb_netlist': {
        const p=operations.sync_pcb_netlist.parse(request.params),project=await a.dmt_Project.getCurrentProjectInfo();
        const board=(project?.data??[]).find((b:any)=>b.pcb?.uuid===p.expectedDocumentUuid && b.schematic?.page?.some((s:any)=>s.uuid===p.schematicPageUuid));
        if(project?.uuid!==p.expectedProjectUuid || !board)throw new PilotError('BOARD_LINK_MISMATCH','PCB and schematic page must belong to the same observed board');
        if(await a.pcb_Document.save()!==true)throw new PilotError('SAVE_FAILED','PCB must be saved before reading schematic netlist');
        const before=(await a.pcb_PrimitiveComponent.getAll()).map(snapshot);
        await a.dmt_EditorControl.openDocument(p.schematicPageUuid);
        if((await a.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==p.schematicPageUuid)throw new PilotError('WRONG_DOCUMENT','Schematic did not become active');
        this.stage('sch_Netlist.getNetlist(Protel2)');
        const raw=await a.sch_Netlist.getNetlist('Protel2' as ESYS_NetlistType),expected=parseProtel2(raw);
        await a.dmt_EditorControl.openDocument(p.expectedDocumentUuid);
        if((await a.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==p.expectedDocumentUuid)throw new PilotError('WRONG_DOCUMENT','PCB did not become active');
        const verify=async()=>{
          const components=(await a.pcb_PrimitiveComponent.getAll()).map(snapshot),pads=await this.pcbPads();
          if(JSON.stringify(components.map(c=>c.designator).sort())!==JSON.stringify(expected.components.map(c=>c.ref).sort()))throw new PilotError('PCB_GRAPH_MISMATCH','Actual PCB inventory differs from schematic');
          const refs=new Map(components.map(c=>[c.primitiveId,c.designator]));
          const actual=pads.map(pad=>JSON.stringify([refs.get(pad.parentComponentPrimitiveId),pad.padNumber,pad.net])).sort();
          const target=expected.nets.flatMap(n=>n.pins.map(pin=>JSON.stringify([pin.ref,pin.pin,n.name]))).sort();
          if(JSON.stringify(actual)!==JSON.stringify(target))throw new PilotError('PCB_GRAPH_MISMATCH','Actual physical pad graph differs from native schematic');
          return components;
        };
        await verify();
        this.stage('pcb_Net.setNetlist(Protel2)');
        if(await a.pcb_Net.setNetlist('Protel2' as ESYS_NetlistType,raw)!==true)throw new PilotError('NETLIST_SYNC_FAILED','Official PCB netlist update returned false');
        const after=await verify();
        const geometry=(parts:any[])=>parts.map(c=>[c.primitiveId,c.designator,c.x,c.y,c.rotation,c.uniqueId]).sort((x,y)=>String(x[0]).localeCompare(String(y[0])));
        if(persistenceFingerprint(geometry(before))!==persistenceFingerprint(geometry(after)))throw new PilotError('NETLIST_SYNC_CHANGED_COMPONENTS','Netlist synchronization changed component identities or geometry',{before,after});
        return {synced:true,sourceDocumentUuid:p.schematicPageUuid,pcbDocumentUuid:p.expectedDocumentUuid,netCount:expected.nets.length,sourceNetlist:raw,coverage:'Native Protel2 source read from linked schematic; full physical pad graph and component anchors checked before and after official PCB netlist synchronization. Native DRC and persistence still required'};
      }
      case "get_pcb_rules":
        return {
          name: await a.pcb_Drc.getCurrentRuleConfigurationName(),
          configuration: await a.pcb_Drc.getCurrentRuleConfiguration(),
          netRules: await a.pcb_Drc.getNetRules(),
          layers: await a.pcb_Layer.getAllLayers(),
        };
      case "tighten_pcb_clearance": {
        const p = operations.tighten_pcb_clearance.parse(request.params);
        const before = await a.pcb_Drc.getCurrentRuleConfiguration();
        if (!before?.config?.Spacing?.["Safe Spacing"])
          throw new PilotError(
            "UNSUPPORTED_RULE_SHAPE",
            "Expected native Safe Spacing tables",
          );
        const config = JSON.parse(JSON.stringify(before.config));
        let cells = 0;
        const copper = new Set([
          "Track",
          "SMD Pad",
          "TH Pad",
          "SMD Test Point",
          "TH Test Point",
          "Via",
          "Fill Region/Teardrop",
          "Copper/Plane Zone",
        ]);
        for (const group of Object.values(
          config.Spacing["Safe Spacing"],
        ) as any[]) {
          if (
            group.unit !== "mm" ||
            !Array.isArray(group.row) ||
            !Array.isArray(group.column) ||
            !group.tables
          )
            throw new PilotError(
              "UNSUPPORTED_RULE_SHAPE",
              "Native spacing unit or table differs",
            );
          for (const table of Object.values(group.tables) as any[]) {
            if (!Array.isArray(table.content))
              throw new PilotError(
                "UNSUPPORTED_RULE_SHAPE",
                "Native spacing matrix missing",
              );
            table.content.forEach((row: any, i: number) => {
              if (!Array.isArray(row))
                throw new PilotError(
                  "UNSUPPORTED_RULE_SHAPE",
                  "Native spacing row differs",
                );
              row.forEach((value: any, j: number) => {
                if (copper.has(group.row[i]) && copper.has(group.column[j])) {
                  if (typeof value !== "number" || !Number.isFinite(value))
                    throw new PilotError(
                      "UNSUPPORTED_RULE_SHAPE",
                      "Expected numeric spacing cell",
                    );
                  row[j] = Math.max(value, p.minimumMm);
                  cells++;
                }
              });
            });
          }
        }
        if (!cells)
          throw new PilotError(
            "UNSUPPORTED_RULE_SHAPE",
            "No copper spacing cells found",
          );
        if (!(await a.pcb_Drc.overwriteCurrentRuleConfiguration(config)))
          throw new PilotError(
            "RULE_UPDATE_FAILED",
            "Native rule update failed",
          );
        const after = await a.pcb_Drc.getCurrentRuleConfiguration();
        if (JSON.stringify(after?.config) !== JSON.stringify(config))
          throw new PilotError(
            "RULE_READBACK_MISMATCH",
            "Rule readback differs",
            { after },
          );
        return {
          minimumMm: p.minimumMm,
          cells,
          before,
          after,
          scope:
            "Only increases copper-pair spacing; all other rules and enable states preserved",
        };
      }
      case "set_pcb_layer_count": {
        const p = operations.set_pcb_layer_count.parse(request.params);
        const before = await a.pcb_Layer.getTheNumberOfCopperLayers();
        if (
          before !== p.copperLayers &&
          !(await a.pcb_Layer.setTheNumberOfCopperLayers(p.copperLayers))
        )
          throw new PilotError(
            "LAYER_CHANGE_FAILED",
            "Native layer count change failed",
          );
        const after = await a.pcb_Layer.getTheNumberOfCopperLayers();
        if (after !== p.copperLayers)
          throw new PilotError(
            "LAYER_READBACK_MISMATCH",
            "Copper layer readback differs",
            { before, after },
          );
        return { before, after };
      }
      case "create_pcb_outline": {
        const p = operations.create_pcb_outline.parse(request.params);
        const existing = [
          ...(await a.pcb_PrimitiveLine.getAll(undefined, 11)),
          ...(await a.pcb_PrimitiveArc.getAll(undefined, 11)),
          ...(await a.pcb_PrimitivePolyline.getAll(undefined, 11)),
        ];
        if (existing.length)
          throw new PilotError(
            "OUTLINE_EXISTS",
            "Existing outline must be reconciled before creating another",
          );
        const polygon = a.pcb_MathPolygon.createPolygon([
          p.x,
          p.y,
          "L",
          p.x + p.width,
          p.y,
          p.x + p.width,
          p.y + p.height,
          p.x,
          p.y + p.height,
          p.x,
          p.y,
        ]);
        if (!polygon)
          throw new PilotError(
            "INVALID_OUTLINE_POLYGON",
            "Native polygon construction failed",
          );
        try {
          const outline = await a.pcb_PrimitivePolyline.create(
            "",
            11,
            polygon,
            1,
          );
          return {
            created: [snapshot(outline)],
            units: "mil",
            verified: false,
          };
        } catch (e) {
          throw new PilotError(
            "OUTLINE_CREATE_FAILED",
            "Native outline creation failed; read back before retry",
            { cause: String(e) },
          );
        }
      }
      case "delete_pcb_primitive": {
        const p = operations.delete_pcb_primitive.parse(request.params);
        const primitive =
          p.kind === "line"
            ? await a.pcb_PrimitiveLine.get(p.primitiveId)
            : await a.pcb_PrimitiveVia.get(p.primitiveId);
        if (!primitive || primitive.getState_Net() !== p.expectedNet)
          throw new PilotError(
            "PRIMITIVE_CHANGED",
            "Primitive absent or net differs",
          );
        const before = snapshot(primitive);
        const deleted =
          p.kind === "line"
            ? await a.pcb_PrimitiveLine.delete(p.primitiveId)
            : await a.pcb_PrimitiveVia.delete(p.primitiveId);
        if (deleted !== true)
          throw new PilotError(
            "DELETE_FAILED",
            "Native PCB delete did not return true",
            { before },
          );
        return { deleted, before };
      }
      case "move_pcb_attribute": {
        const p = operations.move_pcb_attribute.parse(request.params);
        const attribute = await a.pcb_PrimitiveAttribute.get(p.primitiveId);
        if (
          !attribute ||
          attribute.getState_ParentPrimitiveId() !==
            p.expectedParentPrimitiveId ||
          attribute.getState_Key() !== p.expectedKey
        )
          throw new PilotError(
            "ATTRIBUTE_CHANGED",
            "Attribute parent/key differs",
          );
        return {
          attribute: snapshot(
            await a.pcb_PrimitiveAttribute.modify(p.primitiveId, {
              x: p.x,
              y: p.y,
              rotation: p.rotation,
              fontSize: p.fontSize,
            }),
          ),
        };
      }
      case "place_footprint": {
        const p = operations.place_footprint.parse(request.params);
        return {
          component: snapshot(
            await a.pcb_PrimitiveComponent.modify(p.primitiveId, {
              x: p.x,
              y: p.y,
              rotation: p.rotation,
            }),
          ),
          scope:
            "moves existing footprint; read back pads and check native DRC",
        };
      }
      case "create_track": {
        const p = operations.create_track.parse(request.params);
        if (p.start.x === p.end.x && p.start.y === p.end.y)
          throw new PilotError("ZERO_LENGTH", "Track must have nonzero length");
        if (!(await a.pcb_Net.getNet(p.net)))
          throw new PilotError("UNKNOWN_NET", "Net is absent from PCB");
        return {
          track: snapshot(
            await a.pcb_PrimitiveLine.create(
              p.net,
              p.layer as 1 | 2,
              p.start.x,
              p.start.y,
              p.end.x,
              p.end.y,
              p.width,
            ),
          ),
          drcVerified: false,
        };
      }
      case "create_via": {
        const p = operations.create_via.parse(request.params);
        if (p.diameter <= p.holeDiameter)
          throw new PilotError(
            "INVALID_VIA",
            "Copper diameter must exceed hole diameter",
          );
        if (!(await a.pcb_Net.getNet(p.net)))
          throw new PilotError("UNKNOWN_NET", "Net is absent from PCB");
        return {
          via: snapshot(
            await a.pcb_PrimitiveVia.create(
              p.net,
              p.x,
              p.y,
              p.holeDiameter,
              p.diameter,
            ),
          ),
          drcVerified: false,
        };
      }
      case "run_design_checks": {
        const p = operations.run_design_checks.parse(request.params);
        // Boolean overload preserves native pass/fail semantics; verbose result is separately reported.
        const api = p.domain === "pcb" ? a.pcb_Drc : a.sch_Drc;
        const passed = await api.check(true, false, false);
        const errors = await api.check(true, false, true);
        return {
          domain: p.domain,
          passed: passed === true,
          errors,
          coverage: "native current-document DRC; not hardware validation",
        };
      }
      case "save_project": {
        let saved: boolean;
        if (document?.documentType === 1) saved = await a.sch_Document.save();
        else if (document?.documentType === 3)
          saved = await a.pcb_Document.save();
        else
          throw new PilotError(
            "UNSUPPORTED",
            "Saving is implemented only for current schematic page or PCB",
          );
        if (saved !== true)
          throw new PilotError("SAVE_FAILED", "EDA did not return saved:true");
        return {
          saved: true,
          documentUuid: document.uuid,
          reloadVerified: false,
          scope: "current document",
        };
      }
      case "reload_and_verify": {
        if (!document || ![1, 3].includes(document.documentType))
          throw new PilotError(
            "UNSUPPORTED",
            "Reload supports current schematic page or PCB only",
          );
        const saved =
          document.documentType === 1
            ? await a.sch_Document.save()
            : await a.pcb_Document.save();
        if (saved !== true)
          throw new PilotError(
            "SAVE_FAILED",
            "Reload aborted because save did not return true",
          );
        const before = await this.persistenceSnapshot(document.documentType);
        if (
          (await a.dmt_SelectControl.getCurrentDocumentInfo())?.uuid !==
          document.uuid
        )
          throw new PilotError(
            "DOCUMENT_CHANGED",
            "Focus changed before reload",
          );
        if (!(await a.dmt_EditorControl.closeDocument(document.tabId)))
          throw new PilotError(
            "RELOAD_FAILED",
            "Document could not be closed after saving",
          );
        const tab = await a.dmt_EditorControl.openDocument(document.uuid);
        const reopened = await a.dmt_SelectControl.getCurrentDocumentInfo();
        const hostReady = await a.dmt_EditorControl.waitForDocumentReady(
          reopened?.tabId ?? tab ?? document.uuid,
          5000,
        );
        if (
          (await a.dmt_SelectControl.getCurrentDocumentInfo())?.uuid !==
          document.uuid
        )
          throw new PilotError(
            "DOCUMENT_CHANGED",
            "Reopened document is not active",
          );
        const after = await this.persistenceSnapshot(document.documentType);
        const readbackMatched =
          persistenceFingerprint(before) === persistenceFingerprint(after);
        if (!readbackMatched)
          throw new PilotError(
            "PERSISTENCE_MISMATCH",
            "Fresh readback differs after reload",
            { before, after, saved: true, reloaded: true },
          );
        const repeated = await this.persistenceSnapshot(document.documentType);
        if (persistenceFingerprint(after) !== persistenceFingerprint(repeated))
          throw new PilotError(
            "PERSISTENCE_UNSTABLE",
            "Fresh readbacks after reopening do not agree",
            { before, after, repeated, saved: true, reloaded: true },
          );
        return {
          saved: true,
          reloaded: true,
          readbackMatched: true,
          hostReadinessReported: hostReady,
          readinessEvidence:
            "active document identity and two matching fresh snapshots",
          documentUuid: document.uuid,
          before,
          after,
          coverage:
            "SCH: components, raw Protel2 netlist and wires. PCB: components, component pads, native nets, copper layer count, lines including outline, arcs, polylines, vias and attributes. Other primitive types, native rule configuration and visual appearance require separate readback.",
        };
      }
      case "import_schematic_to_pcb": {
        const p = operations.import_schematic_to_pcb.parse(request.params);
        const before=(await a.pcb_PrimitiveComponent.getAll()).map(snapshot);
        if(p.force && before.length)throw new PilotError('TARGET_NOT_EMPTY','Automatic import only supports an empty PCB');
        // Official documentation describes force although the published .d.ts
        // still exposes only uuid. Observe actual inventory; never assume support.
        const importer=a.pcb_Document.importChanges.bind(a.pcb_Document) as (uuid?:string,force?:boolean)=>Promise<boolean>;
        if (!(await importer(p.schematicUuid,p.force)))
          throw new PilotError(
            "IMPORT_FAILED",
            "Official schematic-to-PCB import failed (unlinked PCB requires schematic UUID)",
          );
        // importChanges can return after opening the native changes dialog.
        // The user must apply it before the PCB contains the new parts.
        const components = (await a.pcb_PrimitiveComponent.getAll()).map(snapshot);
        return {
          importCommandAccepted: true,
          components,
          verified: false,
          forceRequested:p.force,
          importObserved:components.length>before.length,
          nextStep: components.length>before.length?'Compare complete footprint/pad graph against the intended schematic':'Import is pending or unsupported; reconcile native dialog and actual inventory before further writes',
        };
      }
      case "export_artifact": {
        const p = operations.export_artifact.parse(request.params);
        if (!document || ![1, 3].includes(document.documentType))
          throw new PilotError(
            "UNSUPPORTED",
            "Export supports current schematic page or PCB context",
          );
        let file: File | undefined;
        if(p.kind==='canvas'){
          const region=await a.dmt_EditorControl.zoomToAllPrimitives();
          if(!region)throw new PilotError('RENDER_FAILED','Could not fit actual primitives');
          await new Promise(resolve=>setTimeout(resolve,300));
          const blob=await a.dmt_EditorControl.getCurrentRenderedAreaImage();
          if(!blob)throw new PilotError('RENDER_FAILED','Native canvas image unavailable');
          file=new File([blob],'CircuitPilot-canvas.png',{type:blob.type||'image/png'});
        }
        else if (p.kind === "project")
          file = await a.sys_FileManager.getProjectFile(
            "CircuitPilot",
            undefined,
            "epro2",
          );
        else if (p.kind === "gerber" || p.kind === "dsn") {
          if (document.documentType !== 3)
            throw new PilotError(
              "WRONG_DOCUMENT",
              "Gerber/DSN export requires PCB",
            );
          file =
            p.kind === "gerber"
              ? await a.pcb_ManufactureData.getGerberFile("CircuitPilot")
              : await a.pcb_ManufactureData.getDsnFile("CircuitPilot");
        } else if (p.kind === "bom")
          file =
            document.documentType === 1
              ? await a.sch_ManufactureData.getBomFile("CircuitPilot", "csv")
              : await a.pcb_ManufactureData.getBomFile("CircuitPilot", "csv");
        else
          file =
            document.documentType === 1
              ? await a.sch_ManufactureData.getNetlistFile(
                  "CircuitPilot",
                  "Protel2" as ESYS_NetlistType,
                )
              : await a.pcb_ManufactureData.getNetlistFile(
                  "CircuitPilot",
                  "Protel2" as ESYS_NetlistType,
                );
        return encodeArtifact(file, p.kind);
      }
    }
  }
}
