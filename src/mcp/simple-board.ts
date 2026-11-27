import {createHash} from 'node:crypto';
import {PilotError} from '../shared/protocol.js';
import {planDescription,planPcbRoutes} from './planner.js';
import {bindingSchema,drawIntent,expectedPhysicalNets} from './intent-workflow.js';
import {routeIntentPcb} from './pcb-workflow.js';
import {reloadPcbVerified} from './pcb-persistence.js';
import type {z} from 'zod';
type Call=(name:string,args?:Record<string,unknown>)=>Promise<any>;
type Binding=z.infer<typeof bindingSchema>;
const LIB='0819f05c4eef4c71ace90d822a990e87';
const resistorSheet='https://www.vishay.com/docs/20035/dcrcwe3.pdf';
const catalog=[
 {role:'resistor',value:1100,uuid:'5a801ece6fdd0037',mpn:'CRCW08051K10FKEA',sheet:resistorSheet},
 {role:'resistor',value:1000,uuid:'0ad2c73ef6289dce',mpn:'CRCW08051K00FHEAP',sheet:'https://www.vishay.com/docs/20036/dcrcwpe3.pdf'},
 {role:'resistor',value:10000,uuid:'d4b83339ce2742688d6503fd21f303ee',mpn:'CRCW080510K0FKEA',sheet:resistorSheet},
 {role:'resistor',value:18000,uuid:'05deeeba7e6946a4a14acfad21cc7a32',mpn:'CRCW080518K0FKEA',sheet:resistorSheet},
 {role:'capacitor',value:1e-8,uuid:'01af2ca4995a4f549637a9c6f652c8ca',mpn:'C0805C103J5GACTU',sheet:'https://content.kemet.com/datasheets/KEM_C1003_C0G.pdf'},
 {role:'led',value:undefined,uuid:'3e4f1dead1101bd0',mpn:'KT-0805R',sheet:'https://www.radiomag.com.de/datasheets/KT-0805-R.pdf'},
 {role:'connector',value:undefined,uuid:'a56831cd7412aabc',mpn:'B2B-XH-A-GU',sheet:'https://www.jst-mfg.com/product/pdf/eng/eXH.pdf'},
];
export function stableStep(root:string,step:string){const h=createHash('sha256').update(root+':'+step).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;}
function numericValue(value:string){
 const m=value.normalize('NFKC').replace(/Ω|ω/g,'ohm').match(/^\s*(\d+(?:\.\d+)?)\s*(k|m|u|n|p)?\s*(?:ohm|F)\s*$/i);
 return m?Number(m[1])*({'':1,k:1e3,m:1e-3,u:1e-6,n:1e-9,p:1e-12}[m[2]?.toLowerCase()??'']??NaN):NaN;
}
export async function bindSimpleIntent(intent:any,call:Call){
 const bindings:Binding[]=[];
 for(const part of intent.components){
  const role=part.role.endsWith('connector')?'connector':part.role,value=part.value?.ohm??part.value?.farad;
  const candidates=catalog.filter(x=>x.role===role && (value===undefined || Math.abs(x.value!-value)<=Math.abs(value)*1e-12));
  if(candidates.length!==1)throw new PilotError('NO_REVIEWED_PART','No exact reviewed part for this value; no board was created',{ref:part.ref,value,role});
  const c=candidates[0];
  const found=(await call('search_devices',{query:c.mpn,limit:10})).devices.filter((d:any)=>d.manufacturerId===c.mpn && d.libraryUuid===LIB);
  if(found.length!==1)throw new PilotError('LIBRARY_AMBIGUOUS','Exact reviewed MPN must resolve to one current library identity',{mpn:c.mpn,count:found.length});
  const device={libraryUuid:LIB,uuid:found[0].uuid};
  const actual=(await call('get_device_details',device)).device;
  const properties=actual.property??actual;
  if(properties.manufacturerId!==c.mpn)throw new PilotError('LIBRARY_IDENTITY_CHANGED','Library MPN differs from reviewed catalog',part.ref);
  if(!(actual.association?.footprintUuid??actual.footprintUuid))throw new PilotError('FOOTPRINT_MISSING','Reviewed part has no associated real footprint',part.ref);
  if(value!==undefined){
   const observed=numericValue(String(properties.otherProperty?.Value??''));
   if(!Number.isFinite(observed) || Math.abs(observed-value)>Math.abs(value)*1e-12)throw new PilotError('LIBRARY_VALUE_CHANGED','Real device value does not match intent',{ref:part.ref,observed,value});
   const tolerance=Number(String(properties.otherProperty?.Tolerance??'').replace(/[^\d.]/g,''));
   if(tolerance!==(role==='capacitor'?5:1))throw new PilotError('LIBRARY_TOLERANCE_CHANGED','Real device tolerance differs from calculated envelope',part.ref);
  }
  const pinMap:Record<string,string>=role==='connector'?{positive:'1',return:'2'}:role==='led'?{anode:'1',cathode:'2'}:{a:'1',b:'2'};
  bindings.push({ref:part.ref,device,pinMap,datasheet:c.sheet,...(value===undefined?{}:{valueEvidence:{value,unit:role==='capacitor'?'F' as const:'ohm' as const,source:`Reviewed MPN ${c.mpn}; fresh library Value/Tolerance; ${c.sheet}`}})});
 }
 return bindings;
}
const MIL=.0254;
export function compareRuleReadback(expected:any,actual:any):boolean{
 if(typeof expected==='number' && typeof actual==='number')return Math.abs(expected-actual)<=.0000013;
 if(expected===null || actual===null || typeof expected!=='object' || typeof actual!=='object')return expected===actual;
 if(Array.isArray(expected)!==Array.isArray(actual))return false;
 const keys=Object.keys(expected).sort();
 return JSON.stringify(keys)===JSON.stringify(Object.keys(actual).sort()) && keys.every(k=>compareRuleReadback(expected[k],actual[k]));
}
export async function tightenSimpleRules(run:Call,args:Record<string,unknown>){
 const before=(await run('get_pcb_rules')).configuration.config;
 const expected=structuredClone(before),copper=new Set(['Track','SMD Pad','TH Pad','SMD Test Point','TH Test Point','Via','Fill Region/Teardrop','Copper/Plane Zone']);
 const cells=(config:any,update:boolean)=>{
  let count=0;
  for(const group of Object.values(config.Spacing['Safe Spacing']) as any[]){
   if(group.unit!=='mm')throw new PilotError('UNSUPPORTED_RULE_SHAPE','Expected mm spacing');
   for(const table of Object.values(group.tables) as any[])table.content.forEach((row:number[],i:number)=>row.forEach((v,j)=>{
    if(copper.has(group.row[i]) && copper.has(group.column[j])){count++;if(update)row[j]=Math.max(v,.254);else if(v<.254-1e-10)throw new PilotError('RULE_FLOOR_NOT_MET','Fresh native spacing is below 10mil');}
   }));
  }
  if(!count)throw new PilotError('UNSUPPORTED_RULE_SHAPE','No spacing cells found');
 };
 cells(expected,true);
 try{return await run('tighten_pcb_clearance',args);}catch(e){
  if(!(e instanceof PilotError) || e.code!=='RULE_READBACK_MISMATCH')throw e;
  const after=(await run('get_pcb_rules')).configuration.config;
  cells(after,false);
  if(!compareRuleReadback(expected,after))throw new PilotError('RULE_CHANGED','Fresh rules contain changes beyond native dimensional quantization',{before,expected,after});
  return {verified:true,nativeReportedMismatch:true,minimumMm:.254,before,after,scope:'Only 10mil copper spacing increases and <=1.3e-6 dimensional serialization changes accepted; booleans, structure and other fields compared'};
 }
}
export function layoutSimpleBoard(pcb:any,width:number,height:number){
 if(width<30 || height<20 || width>60 || height>60)throw new PilotError('UNSUPPORTED_BOARD_SIZE','Automatic placement supports 30..60 x 20..60 mm');
 if(pcb.emptyOfUnsupportedObjects!==true || pcb.lines.some((l:any)=>[1,2].includes(l.layer)) || pcb.vias.length)throw new PilotError('PCB_NOT_EMPTY','Automatic placement requires known empty copper');
 const moves:any[]=[],projected=structuredClone(pcb);
 const centers:Record<string,number[]>={J1:[5.5,6],J2:[width-5.5,6],R1:[width*.4,height*.7],R2:[width*.67,height*.7],C1:[width*.67,height*.7],LED1:[width*.73,height*.7]};
 for(const c of pcb.components){
  const pads=pcb.componentPads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId);
  if(pads.length!==2 || !centers[c.designator])throw new PilotError('UNSUPPORTED_LAYOUT_PART','Only reviewed two-pin parts supported',c.designator);
  const cx=pads.reduce((v:number,p:any)=>v+p.x,0)/pads.length,cy=pads.reduce((v:number,p:any)=>v+p.y,0)/pads.length;
  const [x,y]=centers[c.designator],dx=x/MIL-cx,dy=y/MIL-cy;
  moves.push({primitiveId:c.primitiveId,ref:c.designator,x:c.x+dx,y:c.y+dy});
  const pc=projected.components.find((p:any)=>p.primitiveId===c.primitiveId);pc.x+=dx;pc.y+=dy;
  for(const pp of projected.componentPads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId)){pp.x+=dx;pp.y+=dy;}
  for(const pp of projected.pads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId)){pp.x+=dx;pp.y+=dy;}
 }
 return {moves,projected,bodyChecks:checkSimpleBodies(projected,width,height)};
}
export function checkSimpleBodies(pcb:any,width:number,height:number){
 const boxes=pcb.components.map((c:any)=>{
  const pads=pcb.componentPads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId);
  if(pads.length!==2)throw new PilotError('UNSUPPORTED_LAYOUT_PART','Expected exactly two physical pads',c.designator);
  const x=pads.reduce((v:number,p:any)=>v+p.x,0)/2*MIL,y=pads.reduce((v:number,p:any)=>v+p.y,0)/2*MIL;
  // Conservative reviewed package envelopes around pad centroid: XH 2-pin
  // body <=7.5x5.75mm; 10x10 adds anchor/asymmetry and assembly margin.
  const half=c.designator.startsWith('J')?5:2;
  return {ref:c.designator,minX:x-half,minY:y-half,maxX:x+half,maxY:y+half};
 });
 const issues:unknown[]=[];
 for(const b of boxes)if(b.minX<.49 || b.minY<.49 || b.maxX>width-.49 || b.maxY>height-.49)issues.push({rule:'BODY_BOARD_EDGE',ref:b.ref});
 for(let i=0;i<boxes.length;i++)for(const b of boxes.slice(i+1)){
  const a=boxes[i],gap=Math.hypot(Math.max(0,a.minX-b.maxX,b.minX-a.maxX),Math.max(0,a.minY-b.maxY,b.minY-a.maxY));
  if(gap<.5-1e-4)issues.push({rule:'ASSEMBLY_ENVELOPE_OVERLAP',refs:[a.ref,b.ref],gap});
 }
 return {passed:issues.length===0,issues,boxes,coverage:'Conservative envelopes for the exact reviewed XH/0805 catalog; actual pad copper checked separately'};
}
export async function autoDesignSimple(params:{description:string;operationId:string;apply:boolean;resumeBoardName?:string},call:Call){
 const journal:unknown[]=[];let board:any;
 const run=async(name:string,args:Record<string,unknown>={})=>{try{const result=await call(name,args);journal.push({name,args,result});return result;}catch(e){journal.push({name,args,error:String(e)});throw e;}};
 const write=(step:string,uuid:string,args:Record<string,unknown>={})=>({...args,expectedDocumentUuid:uuid,operationId:stableStep(params.operationId,step)});
 try{
  const plan=await planDescription({description:params.description}) as any;
  if(!plan.readyForLibraryBinding)throw new PilotError('INTENT_UNRESOLVED','Missing, unsupported or failed intent',plan);
  const {widthMm:width,heightMm:height}=plan.intent.pcb;
  if(width<30 || height<20 || width>60 || height>60)throw new PilotError('UNSUPPORTED_BOARD_SIZE','Automatic placement supports 30..60 x 20..60 mm');
  const voltage=Number(params.description.match(/(\d+(?:\.\d+)?)\s*V/i)?.[1]);
  if(!voltage || voltage>5.25)throw new PilotError('UNSUPPORTED_VOLTAGE','Reviewed automatic catalog supports explicit input up to 5.25V');
  const bindings=await bindSimpleIntent(plan.intent,run);
  if(!params.apply)return {status:'ready-to-create',plan,bindings,journal,liveVerified:false};
  const info=await run('get_project_info'),connector=await run('get_connector_info');
  if(connector.connectorVersion!=='0.3.3')throw new PilotError('CONNECTOR_UPDATE_REQUIRED','0.3.3 connector is required for automatic footprint materialization');
  const project=info.project.uuid,old=info.document.uuid;
  const saved=await run('save_project',write(params.resumeBoardName?'resume-save-context':'save-original',old));
  if(saved.saved!==true)throw new PilotError('SAVE_FAILED','Original active document not saved');
  if(params.resumeBoardName){
   board=info.project.data.find((b:any)=>b.itemType==='Board' && b.name===params.resumeBoardName);
   if(!board?.pcb?.uuid || board.schematic?.page?.length!==1)throw new PilotError('RESUME_BOARD_NOT_FOUND','Observed isolated resume board required');
  }else board=(await run('create_board',write('create-board',old,{expectedProjectUuid:project}))).board;
  const page=board.schematic.page[0].uuid,pcbUuid=board.pcb.uuid;
  if(old!==page)await run('open_project_document',write(params.resumeBoardName?'resume-open-sch':'open-sch',old,{expectedProjectUuid:project,targetDocumentUuid:page}));
  const schematic=await drawIntent({description:params.description,bindings,expectedDocumentUuid:page,operationId:stableStep(params.operationId,'schematic')},run);
  if(schematic.status!=='schematic-live-verified')throw new PilotError('SCHEMATIC_UNVERIFIED','Schematic must pass complete native/persistence checks',schematic);
  const linkedSch=await run('list_components');
  const expected=expectedPhysicalNets(plan.intent,bindings);
  const schematicImage=await run('export_artifact',write('sch-image',page,{kind:'canvas'}));
  await run('open_project_document',write('open-pcb',page,{expectedProjectUuid:project,targetDocumentUuid:pcbUuid}));
  let empty=await run('get_pcb_info'),justImported=false;
  if(!empty.components.length){
   if(empty.emptyOfUnsupportedObjects!==true || empty.lines.some((l:any)=>[1,2].includes(l.layer)))throw new PilotError('PCB_NOT_EMPTY','Native import requires observed empty target');
   const imported=await run('import_schematic_to_pcb',write('native-import-dialog',pcbUuid,{schematicUuid:board.schematic.uuid,force:false}));
   if(imported.importObserved!==true)return {status:'awaiting-native-import',board,description:params.description,bindings,plan,schematic,schematicImage,journal,
    nativeImport:{commandAccepted:imported.importCommandAccepted===true,footprintsObserved:false,dialogVisible:'unverified'},
    continuation:{description:params.description,operationId:stableStep(params.operationId,'native-import-applied'),apply:true,resumeBoardName:board.name},
    nextStep:'The command response does not prove a visible import dialog. Check the correct EDA window is restored and inspect the actual UI before telling the user to click anything. Respect the chosen manual import method; continue only after reading the real target footprint/pad inventory. Do not create another board or guess footprints.',hardwareVerified:false};
   justImported=true;empty=await run('get_pcb_info');
  }
  if(empty.emptyOfUnsupportedObjects!==true || empty.lines.some((l:any)=>[1,2].includes(l.layer)))throw new PilotError('PCB_NOT_EMPTY','Footprint materialization requires observed empty copper');
  if(empty.components.length && !params.resumeBoardName && !justImported)throw new PilotError('PCB_NOT_EMPTY','A new board must have no footprints');
  if(empty.components.length && empty.components.length!==bindings.length)throw new PilotError('RESUME_INVENTORY_MISMATCH','Partial footprint inventory requires explicit reconciliation');
  for(const binding of bindings){
   const twin=linkedSch.components.filter((c:any)=>c.designator===binding.ref);
   if(twin.length!==1 || !twin[0].uniqueId)throw new PilotError('SCHEMATIC_LINK_MISSING','Observed unique schematic identity required',binding.ref);
   const padNets=Object.fromEntries(expected.flatMap(n=>n.pins.filter(p=>p.ref===binding.ref).map(p=>[p.pin,n.name])));
   const existing=empty.components.filter((c:any)=>c.designator===binding.ref);
   if(existing.length){
    const c=existing[0],pads=empty.componentPads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId);
    if(existing.length!==1 || c.uniqueId!==twin[0].uniqueId || pads.length!==Object.keys(padNets).length || pads.some((p:any)=>padNets[p.padNumber]!==p.net))throw new PilotError('RESUME_PAD_MAP_MISMATCH','Observed imported footprint does not match actual schematic link and full pad map',binding.ref);
   }else await run('add_pcb_component',write('footprint:'+binding.ref,pcbUuid,{device:binding.device,designator:binding.ref,uniqueId:twin[0].uniqueId,padNets}));
  }
  await run('set_pcb_layer_count',write('layers',pcbUuid,{copperLayers:2}));
  const outlines=empty.boardOutline.lines.length+empty.boardOutline.arcs.length+empty.boardOutline.polylines.length;
  if(!outlines)await run('create_pcb_outline',write('outline',pcbUuid,{x:0,y:0,width:width/MIL,height:height/MIL}));
  else if(!params.resumeBoardName)throw new PilotError('OUTLINE_EXISTS','New board unexpectedly has an outline');
  // 10 mil is exactly representable in the host. 0.2 mm is quantized to
  // 0.1999996mm by 4-decimal-mil serialization and is below the requested floor.
  await tightenSimpleRules(run,write('clearance-10mil',pcbUuid,{minimumMm:.254}));
  const initial=await run('get_pcb_info'),layout=layoutSimpleBoard(initial,width,height);
  if(!layout.bodyChecks.passed)throw new PilotError('BODY_LAYOUT_FAILED','Conservative package envelope check failed',layout.bodyChecks);
  const expectedNets=Object.fromEntries(expected.map(n=>[n.name,n.pins.map(p=>[p.ref,p.pin])]));
  const constraints={widthMm:width,heightMm:height,clearanceMm:.254,traceWidthMm:.3,copperEdgeMm:.5};
  const projectedRoute=await planPcbRoutes({pcb:layout.projected,expectedNets,constraints}) as any;
  if(!projectedRoute.readyToApply)throw new PilotError('LAYOUT_UNROUTABLE','No checked route for proposed placement; no placement applied',projectedRoute);
  for(const m of layout.moves)await run('place_footprint',write('move:'+m.ref,pcbUuid,{primitiveId:m.primitiveId,x:m.x,y:m.y}));
  // Put each designator outside its conservative assembly envelope.
  const placed=await run('get_pcb_info');
  for(const c of placed.components){
   const m=layout.moves.find(m=>m.ref===c.designator)!;
   const pads=placed.componentPads.filter((p:any)=>p.parentComponentPrimitiveId===c.primitiveId),x=pads.reduce((v:number,p:any)=>v+p.x,0)/2,y=pads.reduce((v:number,p:any)=>v+p.y,0)/2;
   const attribute=placed.attributes.find((a:any)=>a.parentPrimitiveId===c.primitiveId && a.key==='Designator');
   if(attribute)await run('move_pcb_attribute',write('label:'+m.ref,pcbUuid,{primitiveId:attribute.primitiveId,expectedParentPrimitiveId:c.primitiveId,expectedKey:'Designator',x,y:y+(c.designator.startsWith('J')?5.4:2.4)/MIL,fontSize:28,rotation:0}));
  }
  const layout1=await run('get_pcb_info'),body1=checkSimpleBodies(layout1,width,height);
  const persistence=await reloadPcbVerified(run,write('layout-reload',pcbUuid));
  const layout2=await run('get_pcb_info'),body2=checkSimpleBodies(layout2,width,height);
  const secondRoute=await planPcbRoutes({pcb:layout2,expectedNets,constraints}) as any;
  if(!body1.passed || !body2.passed || !secondRoute.readyToApply || !persistence.saved || !persistence.readbackMatched)throw new PilotError('LAYOUT_UNVERIFIED','Two-round layout/persistence check failed',{body1,body2,persistence,secondRoute});
  // Native import also populates the host-specific schematic/PCB association
  // metadata. Direct pad graph equivalence alone did not satisfy its DRC.
  const routed=await routeIntentPcb({description:params.description,bindings,expectedDocumentUuid:pcbUuid,operationId:stableStep(params.operationId,'routing'),apply:true},run);
  if(routed.status!=='pcb-live-verified')throw new PilotError('PCB_UNVERIFIED','Native PCB acceptance failed',routed);
  const pcbImage=await run('export_artifact',write('pcb-image',pcbUuid,{kind:'canvas'}));
  const exports:Record<string,unknown>={schematicImage,pcbImage};
  for(const kind of ['gerber','bom','netlist','project'])exports[kind]=await run('export_artifact',write('export:'+kind,pcbUuid,{kind}));
  const final=await run('get_pcb_info');
  return {status:'simple-board-live-verified',description:params.description,board,bindings,plan,schematic,routed,
   layoutChecks:{first:body1,second:body2,persistence},exports,final,journal,hardwareVerified:false,
   coverage:'Reviewed low-voltage LED/divider/RC catalog; actual schematic and PCB graph, conservative bodies, two-layer straight copper, native DRC and save/reload. No hardware/EMC/production certification.'};
 }catch(e){throw new PilotError('AUTO_DESIGN_INCOMPLETE',e instanceof Error?e.message:String(e),{board,cause:e instanceof PilotError?{code:e.code,details:e.details}:undefined,journal,recovery:'Reconcile the created board and exact journal; never rerun with a new operationId to hide partial work.'});}
}
