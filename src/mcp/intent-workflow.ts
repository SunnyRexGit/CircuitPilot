import {createHash} from 'node:crypto';
import {z} from 'zod';
import {PilotError} from '../shared/protocol.js';
import {parseProtel2} from '../shared/netlist.js';
import {planDescription} from './planner.js';
import {reloadSchematicVerified} from './schematic-persistence.js';

export const bindingSchema=z.object({ref:z.string().min(1),device:z.object({libraryUuid:z.string().min(1),uuid:z.string().min(1)}),
  pinMap:z.record(z.string(),z.string().min(1)),datasheet:z.string().url(),
  valueEvidence:z.object({value:z.number().finite().positive(),unit:z.enum(['ohm','F']),source:z.string().min(1)}).optional()}).strict();
type Binding=z.infer<typeof bindingSchema>;
export type Intent={components:{ref:string;role:string;pinRoles:string[];value:null|{ohm?:number;farad?:number}}[];
  nets:{name:string;pins:{ref:string;role:string}[]}[]};
const key=(ref:string,pin:string)=>JSON.stringify([ref,pin]);
export function expectedPhysicalNets(intent:Intent,bindings:Binding[]) {
  const byRef=new Map(bindings.map(b=>[b.ref,b]));
  if(byRef.size!==bindings.length || byRef.size!==intent.components.length || intent.components.some(p=>!byRef.has(p.ref)))
    throw new PilotError('BINDING_INVENTORY','Exactly one reviewed device binding is required for every intended component');
  for(const p of intent.components){
    const b=byRef.get(p.ref)!;
    if(Object.keys(b.pinMap).length!==p.pinRoles.length || p.pinRoles.some(role=>!b.pinMap[role]) || new Set(Object.values(b.pinMap)).size!==p.pinRoles.length)
      throw new PilotError('PIN_BINDING','Pin roles must map one-to-one to physical pins',p.ref);
    const value=p.value?.ohm ?? p.value?.farad;
    if(value!==undefined && (!b.valueEvidence || b.valueEvidence.value!==value || b.valueEvidence.unit!==(p.value?.ohm!==undefined?'ohm':'F')))
      throw new PilotError('VALUE_BINDING','Reviewed component value must equal the calculated intent; no relabel-only substitutions',p.ref);
  }
  return intent.nets.map(n=>({name:n.name,pins:n.pins.map(p=>({ref:p.ref,pin:byRef.get(p.ref)!.pinMap[p.role]}))}));
}
export function auditPhysicalGraph(expected:{name:string;pins:{ref:string;pin:string}[]}[],raw:string){
  const observed=parseProtel2(raw);
  const norm=(nets:typeof expected)=>nets.map(n=>({name:n.name,pins:n.pins.map(p=>key(p.ref,p.pin)).sort()})).sort((a,b)=>a.name.localeCompare(b.name));
  const refs=[...new Set(expected.flatMap(n=>n.pins.map(p=>p.ref)))].sort();
  const actualRefs=observed.components.map(c=>c.ref).sort();
  const matched=JSON.stringify(norm(expected))===JSON.stringify(norm(observed.nets)) && JSON.stringify(refs)===JSON.stringify(actualRefs);
  return {passed:matched,expected:norm(expected),actual:norm(observed.nets),expectedRefs:refs,actualRefs,
    coverage:'Complete exported physical pin graph and component inventory. Electrical ratings and PCB copper require separate verification.'};
}
type Call=(name:string,args?:Record<string,unknown>)=>Promise<unknown>;
export async function drawIntent(params:{description:string;bindings:Binding[];expectedDocumentUuid:string;operationId:string},call:Call){
  const journal:unknown[]=[];
  const run=async(name:string,args:Record<string,unknown>={})=>{const result=await call(name,args);journal.push({operation:name,args,result});return result as any;};
  const write=(step:string,args:Record<string,unknown>)=>{
    const h=createHash('sha256').update(params.operationId+':'+step).digest('hex');
    const operationId=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
    return {...args,operationId,expectedDocumentUuid:params.expectedDocumentUuid};
  };
  try{
    const plan=await planDescription({description:params.description}) as any;
    if(!plan.readyForLibraryBinding)throw new PilotError('INTENT_UNRESOLVED','Resolve missing/failed requirements before drawing',plan);
    const intent=plan.intent as Intent,expected=expectedPhysicalNets(intent,params.bindings);
    const info=await run('get_project_info');
    if(info.document?.uuid!==params.expectedDocumentUuid || info.document?.documentType!==1)throw new PilotError('WRONG_DOCUMENT','An observed schematic page UUID is required');
    // A page within a multi-page schematic is not isolated from PCB import or
    // designator assignment. Refuse to mix generated examples into such designs.
    const boards=(info.project?.data??[]).filter((x:any)=>x.schematic?.page?.some((p:any)=>p.uuid===params.expectedDocumentUuid));
    if(boards.length!==1 || boards[0].schematic.page.length!==1)throw new PilotError('SCHEMATIC_NOT_ISOLATED','Use a separate single-page schematic/board for each generated circuit');
    const before=await run('list_components');
    if(before.components.some((p:any)=>p.componentType!=='sheet')){
      const current=await run('inspect_nets',{format:'Protel2'}),audit=auditPhysicalGraph(expected,current.netlist);
      if(audit.passed){
        const persistence=await reloadSchematicVerified(run,write('recheck-save-reload',{}));
        const checks=await run('run_design_checks',{domain:'schematic'});
        return {status:checks.passed && persistence.saved===true && persistence.readbackMatched===true?'schematic-live-verified':'review-required',audit,checks,persistence,journal,hardwareVerified:false};
      }
      throw new PilotError('TARGET_NOT_EMPTY','Refusing to overwrite or blindly replay into a populated page');
    }
    // Resolve every real library identity before the first mutation.
    for(const b of params.bindings)await run('get_device_details',b.device);
    const placed=new Map<string,any>();let index=0;
    for(const part of intent.components){
      const b=params.bindings.find(b=>b.ref===part.ref)!;
      const created=await run('place_component',write('place:'+part.ref,{device:b.device,x:100+index++*200,y:200,rotation:0}));
      const id=created.component?.primitiveId;if(!id)throw new PilotError('PLACEMENT_UNCERTAIN','Read actual page before retrying placement');
      await run('set_component_properties',write('designator:'+part.ref,{primitiveId:id,designator:part.ref}));
      let pins=await run('get_component_pins',{primitiveId:id});
      if(Object.values(b.pinMap).some(pin=>pins.pins.filter((p:any)=>p.pinNumber===pin).length!==1))throw new PilotError('PHYSICAL_PIN_MISMATCH','Observed symbol pins do not match reviewed binding',part.ref);
      if(pins.pins.length!==Object.keys(b.pinMap).length)throw new PilotError('UNASSIGNED_PHYSICAL_PIN','Every observed physical pin must be explicitly bound',part.ref);
      // Some real symbols have an off-grid origin (e.g. LED pin Y=-14).
      // Align observed physical pins, not a guessed component anchor.
      const dx=((5-pins.pins[0].x%5)%5),dy=((5-pins.pins[0].y%5)%5);
      if(dx>1e-7 || dy>1e-7){
        if(pins.pins.some((p:any)=>Math.abs((p.x+dx)/5-Math.round((p.x+dx)/5))>1e-7 || Math.abs((p.y+dy)/5-Math.round((p.y+dy)/5))>1e-7))
          throw new PilotError('SYMBOL_PIN_GRID_UNSUPPORTED','Observed pin pitches cannot all align to the 5 raw grid',part.ref);
        await run('move_component',write('pin-grid:'+part.ref,{primitiveId:id,x:100+(index-1)*200+dx,y:200+dy,rotation:0}));
        pins=await run('get_component_pins',{primitiveId:id});
      }
      placed.set(part.ref,{id,pins:pins.pins});
    }
    // Native placement may finish auto-annotation after the immediate modify
    // reply, especially when two identical connectors are used. Set references
    // once more after all placements have completed, then observe the inventory.
    for(const [ref,part] of placed)await run('set_component_properties',write('final-designator:'+ref,{primitiveId:part.id,designator:ref}));
    const annotated=await run('list_components');
    if([...placed].some(([ref,part])=>!annotated.components.some((p:any)=>p.primitiveId===part.id && p.designator===ref)))
      throw new PilotError('DESIGNATOR_NOT_SETTLED','Native annotation changed a requested reference; reconcile before wiring');
    const allPins=[...placed.values()].flatMap(p=>p.pins);
    const minY=Math.min(...allPins.map(p=>p.y)),maxY=Math.max(...allPins.map(p=>p.y));
    for(let ni=0;ni<expected.length;ni++){
      const net=expected[ni];
      const first=net.pins[0],a=placed.get(first.ref),ap=a.pins.find((p:any)=>p.pinNumber===first.pin);
      const last=net.pins.at(-1)!,b=placed.get(last.ref),bp=b.pins.find((p:any)=>p.pinNumber===last.pin);
      // Separate ground below and signal/power lanes above the actual symbols.
      // One wire per net avoids duplicate explicit net-name sources on branches.
      const lane=net.name==='GND'?minY-100:maxY+100+ni*80;
      const waypoints=[{x:ap.x,y:lane}];
      for(const endpoint of net.pins.slice(1,-1)){
        const pin=placed.get(endpoint.ref).pins.find((p:any)=>p.pinNumber===endpoint.pin);
        waypoints.push({x:pin.x,y:lane},{x:pin.x,y:pin.y},{x:pin.x,y:lane});
      }
      waypoints.push({x:bp.x,y:lane});
      await run('connect_pins',write(`wire:${net.name}`,{from:{componentId:a.id,pinNumber:first.pin},to:{componentId:b.id,pinNumber:last.pin},net:net.name,waypoints}));
    }
    const current=await run('inspect_nets',{format:'Protel2'}),audit=auditPhysicalGraph(expected,current.netlist);
    if(!audit.passed)throw new PilotError('TOPOLOGY_MISMATCH','Readback differs; drawing remains incomplete and must be reconciled',audit);
    await run('run_design_checks',{domain:'schematic'});
    const persistence=await reloadSchematicVerified(run,write('save-reload',{}));
    const checks=await run('run_design_checks',{domain:'schematic'});
    return {status:checks.passed && persistence.saved===true && persistence.readbackMatched===true?'schematic-live-verified':'review-required',
      audit,checks,persistence,journal,pcbVerified:false,hardwareVerified:false,
      coverage:'Real schematic drawing and physical netlist verification. Generic PCB synthesis is not implemented by this action; review symbol spacing and device-rating evidence.'};
  }catch(error){throw new PilotError('DESIGN_JOB_INCOMPLETE',error instanceof Error?error.message:String(error),{cause:error instanceof PilotError?{code:error.code,details:error.details}:undefined,journal,
    recovery:'Inspect the actual page before correction; stable IDs do not authorize blind replay. No automatic delete of existing user circuitry.'});}
}
