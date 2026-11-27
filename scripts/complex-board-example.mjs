// Host-selected NE555 example; stages preserve real tool receipts and never replay unknown writes.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdirSync,readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,extname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import {stableStep,tightenSimpleRules} from '../dist/mcp/simple-board.js';
import {PilotError} from '../dist/shared/protocol.js';
import {reloadSchematicVerified} from '../dist/mcp/schematic-persistence.js';
import {reloadPcbVerified} from '../dist/mcp/pcb-persistence.js';
const root=fileURLToPath(new URL('../',import.meta.url)),folder=join(root,'deliverables','complex-555-example');mkdirSync(folder,{recursive:true});
const file=join(folder,'run.json'),mode=process.argv[2]??'prepare';
if(!['prepare','prepare-reconciled','schematic','schematic-reconciled','schematic-finalize','pcb','pcb-layout-reconciled','pcb-finalize'].includes(mode))throw Error('Use prepare|prepare-reconciled|schematic|schematic-reconciled|schematic-finalize|pcb|pcb-layout-reconciled|pcb-finalize');
if(mode==='prepare' && existsSync(file))throw Error('An example already exists; inspect the journal before further writes');
const description='5V供电、约1kHz NE555脉冲发生器，带电源及输出状态LED、去耦与输出接口，50x35mm双层板';
const state=mode==='prepare'?{createdAt:new Date().toISOString(),operationId:randomUUID(),description,status:'preparing',journal:[]}:JSON.parse(readFileSync(file,'utf8'));
if(mode==='prepare-reconciled'){
 if(state.status!=='preparing' || state.journal.some(e=>!['plan_board_workflow','load_board_skill','search_devices','get_device_details'].includes(e.name)))throw Error('Only a preflight with no EDA writes can be reconciled here');
 copyFileSync(file,join(folder,'preflight-failure-'+Date.now()+'.json'));
 delete state.error;
}
const save=()=>writeFileSync(file,JSON.stringify(state,null,2));save();
const client=new Client({name:'CircuitPilot-active-board-example',version:'0.3.3'});
async function call(skill,name,args={}){
 const e={skill,name,args,startedAt:new Date().toISOString(),status:'running'};state.journal.push(e);save();console.log(skill+' -> '+name);
 try{const reply=await client.callTool({name,arguments:args},undefined,{timeout:name==='auto_route_pcb'?930000:300000});e.response=reply;e.status=reply.isError?'failed':'returned';e.completedAt=new Date().toISOString();save();if(reply.isError){const error=reply.structuredContent?.error;throw new PilotError(error.code,error.message,error.details);}return reply.structuredContent.result;}
 catch(error){e.error=String(error);save();throw error;}
}
const LIB='0819f05c4eef4c71ace90d822a990e87';
const wr=(step,uuid,args={})=>({...args,operationId:stableStep(state.operationId,step),expectedDocumentUuid:uuid});
const run=(name,args={})=>call('circuitpilot-eda',name,args);
async function openDocument(uuid,step){
 const info=await run('get_project_info');if(info.project.uuid!==state.projectUuid)throw Error('Project changed');
 if(info.document.uuid!==uuid)await run('open_project_document',wr(step,info.document.uuid,{expectedProjectUuid:info.project.uuid,targetDocumentUuid:uuid}));
}
function envelopeCheck(pcb){
 const boxes=pcb.components.map(c=>{
  const pads=pcb.componentPads.filter(p=>p.parentComponentPrimitiveId===c.primitiveId);
  const x=pads.reduce((s,p)=>s+p.x,0)/pads.length*.0254,y=pads.reduce((s,p)=>s+p.y,0)/pads.length*.0254;
  const [hx,hy]=c.designator==='U1'?[6,5]:c.designator.startsWith('J')?[5,5]:[2,2];
  return {ref:c.designator,minX:x-hx,maxX:x+hx,minY:y-hy,maxY:y+hy};
 });
 const issues=[];
 for(const b of boxes)if(b.minX<.5 || b.minY<.5 || b.maxX>49.5 || b.maxY>34.5)issues.push({rule:'ASSEMBLY_EDGE',ref:b.ref});
 for(let i=0;i<boxes.length;i++)for(const b of boxes.slice(i+1)){const a=boxes[i],gap=Math.hypot(Math.max(0,a.minX-b.maxX,b.minX-a.maxX),Math.max(0,a.minY-b.maxY,b.minY-a.maxY));if(gap<.49)issues.push({rule:'ASSEMBLY_ENVELOPE',refs:[a.ref,b.ref],gap});}
 return {passed:issues.length===0,issues,boxes,coverage:'Conservative DIP8 12x10mm, XH 10x10mm and 0805 4x4mm envelopes, including margin; not 3D collision certification'};
}
async function finishSchematic(){
 const page=state.board.schematic.page[0].uuid;
 await openDocument(page,'finalize-open');
 const audit=await call('circuitpilot-review','verify_circuit_graph',{expectedNets:state.expectedNets});if(!audit.passed)throw Error('Complete schematic graph mismatch');
 const repeated=await call('circuitpilot-review','verify_circuit_graph',{expectedNets:state.expectedNets});if(!repeated.passed)throw Error('Schematic graph not settled');
 const checks=await run('run_design_checks',{domain:'schematic'});if(!checks.passed)throw Error('Native schematic DRC failed');
 const persistence=await reloadSchematicVerified(run,wr('schematic-reload',page));if(!persistence.saved || !persistence.readbackMatched)throw Error('Schematic persistence failed');
 state.schematic={audit,checks,persistence};
 const image=await run('export_artifact',wr('schematic-image',page,{kind:'canvas'}));copyFileSync(image.path,join(folder,'schematic.png'));state.schematicImage=image;save();
 await openDocument(state.board.pcb.uuid,'open-pcb');
 const pcb=await run('get_pcb_info');if(pcb.components.length)throw Error('New PCB already has parts');
 state.import=await run('import_schematic_to_pcb',wr('native-import',state.board.pcb.uuid,{schematicUuid:state.board.schematic.uuid,force:false}));
 state.status='awaiting-native-import';delete state.error;save();console.log(JSON.stringify({status:state.status,board:state.board.name,pcb:state.board.pcb.uuid,schematicVerified:true}));
}
async function finishPcb(){
 const uuid=state.board.pcb.uuid;
 await openDocument(uuid,'finalize-pcb-open');
 const verify=()=>call('circuitpilot-review','verify_pcb_geometry',{expectedDocumentUuid:uuid,expectedNets:state.expectedNets,constraints:{widthMm:50,heightMm:35,clearanceMm:.254,traceWidthMm:.254,copperEdgeMm:.5}});
 state.independent=await verify();state.native=await run('run_design_checks',{domain:'pcb'});save();
 if(!state.independent.passed || !state.native.passed)throw Error('Actual routed candidate failed independent or native DRC; preserve copper and reconcile');
 // Each reviewed physical candidate gets its own persistence checkpoint. An
 // earlier mismatch stays failed; freshly observed native cleanup is rechecked.
 const candidate=await run('get_pcb_info');
 state.layoutFinal={first:envelopeCheck(candidate)};
 const geometryHash=createHash('sha256').update(JSON.stringify({components:candidate.components,lines:candidate.lines,vias:candidate.vias})).digest('hex');
 state.persistence=await reloadPcbVerified(run,wr('pcb-reload:'+geometryHash,uuid));
 state.finalIndependent=await verify();state.finalNative=await run('run_design_checks',{domain:'pcb'});
 const actual=await run('get_pcb_info');state.finalEnvelope=envelopeCheck(actual);
 state.layoutFinal.second=state.finalEnvelope;state.layoutFinal.persistence=state.persistence;
 if(!state.persistence.saved || !state.persistence.readbackMatched || !state.finalIndependent.passed || !state.finalNative.passed || !state.finalEnvelope.passed)throw Error('Reloaded acceptance failed');
 state.exports={};
 for(const kind of ['canvas','gerber','bom','netlist','project']){const artifact=await run('export_artifact',wr('export:'+kind,uuid,{kind}));state.exports[kind]=artifact;copyFileSync(artifact.path,join(folder,(kind==='canvas'?'pcb':kind)+extname(artifact.path)));save();}
 state.final=await run('get_pcb_info');state.status='complex-board-live-verified';state.hardwareVerified=false;state.completedAt=new Date().toISOString();if(state.optimization)state.optimization.status='verified';if(state.junctionRepair)state.junctionRepair.status='verified';delete state.error;save();
 writeFileSync(join(folder,'final-pcb.json'),JSON.stringify(state.final,null,2));
 console.log(JSON.stringify({status:state.status,board:state.board.name,native:state.finalNative,geometry:{passed:state.finalIndependent.passed,tracks:state.finalIndependent.trackCount,vias:state.finalIndependent.viaCount},persistence:{saved:state.persistence.saved,readbackMatched:state.persistence.readbackMatched}}));
}
const parts=[
 {ref:'U1',mpn:'NE555P',sheet:'https://www.ti.com/lit/ds/symlink/ne555.pdf',pins:{'1':'GND','2':'TIMING','3':'OUT','4':'VCC','5':'CONT','6':'TIMING','7':'DISCH','8':'VCC'}},
 {ref:'J1',mpn:'B2B-XH-A-GU',sheet:'https://www.jst-mfg.com/product/pdf/eng/eXH.pdf',pins:{'1':'VCC','2':'GND'}},
 {ref:'J2',mpn:'B2B-XH-A-GU',sheet:'https://www.jst-mfg.com/product/pdf/eng/eXH.pdf',pins:{'1':'OUT','2':'GND'}},
 {ref:'R1',mpn:'CRCW080510K0FKEA',value:'10kΩ',sheet:'https://www.vishay.com/docs/20035/dcrcwe3.pdf',pins:{'1':'VCC','2':'DISCH'}},
 {ref:'R2',mpn:'CRCW080568K0FKEA',value:'68kΩ',sheet:'https://www.vishay.com/docs/20035/dcrcwe3.pdf',pins:{'1':'DISCH','2':'TIMING'}},
 {ref:'R3',mpn:'CRCW08051K00FHEAP',value:'1kΩ',sheet:'https://www.vishay.com/docs/20036/dcrcwpe3.pdf',pins:{'1':'VCC','2':'LED_OUT_A'}},
 {ref:'R4',mpn:'CRCW08051K00FHEAP',value:'1kΩ',sheet:'https://www.vishay.com/docs/20036/dcrcwpe3.pdf',pins:{'1':'VCC','2':'LED_PWR_A'}},
 {ref:'C1',mpn:'C0805C103J5GACTU',value:'10nF',sheet:'https://content.kemet.com/datasheets/KEM_C1003_C0G.pdf',pins:{'1':'TIMING','2':'GND'}},
 {ref:'C2',mpn:'C0805C103J5GACTU',value:'10nF',sheet:'https://content.kemet.com/datasheets/KEM_C1003_C0G.pdf',pins:{'1':'CONT','2':'GND'}},
 {ref:'C3',mpn:'C0805C104K5RACTU',value:'100nF',sheet:'https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf',pins:{'1':'VCC','2':'GND'}},
 {ref:'C4',mpn:'C0805C105J4RACTU',value:'1uF',sheet:'https://content.kemet.com/datasheets/KEM_C1002_X7R_SMD.pdf',pins:{'1':'VCC','2':'GND'}},
 {ref:'D1',mpn:'KT-0805R',sheet:'https://www.radiomag.com.de/datasheets/KT-0805-R.pdf',pins:{'1':'LED_OUT_A','2':'OUT'}},
 {ref:'D2',mpn:'KT-0805R',sheet:'https://www.radiomag.com.de/datasheets/KT-0805-R.pdf',pins:{'1':'LED_PWR_A','2':'GND'}},
];
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'dist','mcp','main.js')],env:process.env,stderr:'pipe'}));
 if(mode==='prepare' || mode==='prepare-reconciled'){
  state.workflow=await call('host','plan_board_workflow',{description,requirements:{supply:'稳压5V，低电流演示板',interfaces:['5V输入与地','高阻示波器/计数器输出与地'],board:{widthMm:50,heightMm:35,layers:2}},assumptions:['约1kHz演示，不作精密时钟；输出仅接高阻仪器；状态LED在1kHz下显示平均亮度']});
  for(const skillId of ['circuitpilot-planning','circuitpilot-electrical','circuitpilot-eda','easyeda-agent','circuitpilot-review'])await call('host','load_board_skill',{skillId});
  const ra=10000,rb=68000,c=1e-8,period=Math.LN2*(ra+2*rb)*c;
  state.calculation={model:'Ideal NE555 astable RC charging between VCC/3 and 2VCC/3; not SPICE or hardware measurement',source:'https://www.ti.com/lit/ds/symlink/ne555.pdf',raOhm:ra,rbOhm:rb,cFarad:c,highSeconds:Math.LN2*(ra+rb)*c,lowSeconds:Math.LN2*rb*c,frequencyHz:1/period,duty:(ra+rb)/(ra+2*rb),frequencyMinHz:1/(period*1.01*1.05),frequencyMaxHz:1/(period*.99*.95),toleranceCoverage:'Only 1% resistors and 5% timing capacitor; excludes IC threshold errors, temperature, source and load effects',hardwareVerified:false};
  const found=new Map((state.parts??[]).map(p=>[p.mpn,{device:p.device,detail:p.detail}]));state.parts=[];
  for(const part of parts){
   if(!found.has(part.mpn)){
    const search=await call('circuitpilot-electrical','search_devices',{query:part.mpn,limit:20});
    const matches=search.devices.filter(d=>d.manufacturerId===part.mpn && d.libraryUuid===LIB);
    if(matches.length!==1)throw Error('Exact MPN is not uniquely resolved: '+part.mpn);
    const device={libraryUuid:LIB,uuid:matches[0].uuid};
    const detail=(await call('circuitpilot-electrical','get_device_details',device)).device;
    if((detail.property??detail).manufacturerId!==part.mpn || !detail.association?.footprintUuid)throw Error('MPN or footprint association mismatch');
    found.set(part.mpn,{device,detail});
   }
   const bound={...part,...found.get(part.mpn)};
   if(part.value && bound.detail.property?.otherProperty?.Value!==part.value)throw Error('Library value mismatch for '+part.ref);
   state.parts.push(bound);save();
  }
  state.expectedNets=[];
  for(const part of state.parts)for(const [pin,name] of Object.entries(part.pins)){
   let net=state.expectedNets.find(n=>n.name===name);if(!net){net={name,pins:[]};state.expectedNets.push(net);}net.pins.push({ref:part.ref,pin});
  }
  state.status='prepared';save();console.log(JSON.stringify({status:state.status,components:state.parts.length,nets:state.expectedNets.length,calculation:state.calculation}));
 }else if(mode==='schematic' || mode==='schematic-reconciled'){
  const resume=mode==='schematic-reconciled';
  if(resume){
   if(state.status!=='drawing' || !state.board || state.connectedPins?.length)throw Error('Only a reconciled partial placement with no wires can resume');
   copyFileSync(file,join(folder,'placement-failure-'+Date.now()+'.json'));delete state.error;
  }else if(state.status!=='prepared' || state.board)throw Error('Schematic can only start from the prepared, unwritten checkpoint');
  const connector=await run('get_connector_info');if(connector.connectorVersion!=='0.3.3')throw Error('0.3.3 connector required');
  if(!resume){
   const info=await run('get_project_info');state.projectUuid=info.project.uuid;
   const saved=await run('save_project',wr('save-original',info.document.uuid));if(saved.saved!==true)throw Error('Original document save failed');
   state.board=(await run('create_board',wr('create-board',info.document.uuid,{expectedProjectUuid:state.projectUuid}))).board;
   state.status='drawing';state.placed={};save();
  }
  const page=state.board.schematic.page[0].uuid;
  await openDocument(page,'open-schematic');
  if(resume){
   // Reload the observed partial candidate to settle native command context.
   // A mismatch here is diagnostic only, never final acceptance.
   try{await run('reload_and_verify',wr('unwired-reconcile-reload:'+state.journal.length,page));}
   catch(error){if(error.code!=='PERSISTENCE_MISMATCH' || error.details?.saved!==true || error.details?.reloaded!==true)throw error;state.unwiredReloadDiagnostic=error.details;save();}
  }
  const before=await run('list_components'),existing=before.components.filter(c=>c.componentType==='part');
  if(!resume && existing.length)throw Error('New schematic not empty');
  if(resume && (existing.length!==Object.keys(state.placed).length || existing.some(c=>!state.parts.some(p=>state.placed[p.ref]?.id===c.primitiveId && p.mpn===c.manufacturerId))))throw Error('Partial board does not match the recorded exact physical inventory');
  // Functional groups remain separate and leave room for readable net ports.
  const positions={U1:[600,450],J1:[100,800],J2:[1500,100],R1:[1050,800],R2:[1250,800],R3:[1050,100],R4:[100,100],C1:[1500,800],C2:[1050,450],C3:[450,800],C4:[300,800],D1:[1250,100],D2:[300,100]};
  for(const part of state.parts){
   const [x,y]=positions[part.ref];
   if(!state.placed[part.ref]){
    const placed=await run('place_component',wr('place:'+part.ref,page,{device:part.device,x,y,rotation:0}));
    const id=placed.component?.primitiveId;if(!id)throw Error('Placement uncertain');
    state.placed[part.ref]={id,x,y};save();
   }
   const id=state.placed[part.ref].id;
   let pins=(await run('get_component_pins',{primitiveId:id})).pins;
   if(pins.length!==Object.keys(part.pins).length || pins.some(p=>!(p.pinNumber in part.pins)))throw Error('Full physical pin inventory mismatch: '+part.ref);
   const dx=(5-pins[0].x%5)%5,dy=(5-pins[0].y%5)%5;
   if(dx>1e-7 || dy>1e-7){
    if(pins.some(p=>Math.abs((p.x+dx)/5-Math.round((p.x+dx)/5))>1e-7 || Math.abs((p.y+dy)/5-Math.round((p.y+dy)/5))>1e-7))throw Error('Unsupported symbol pin grid');
    const actual=(await run('list_components')).components.find(c=>c.primitiveId===id);
    await run('move_component',wr((resume?'reconciled-grid:':'grid:')+part.ref+':'+actual.x+':'+actual.y,page,{primitiveId:id,x:actual.x+dx,y:actual.y+dy,rotation:0}));
    pins=(await run('get_component_pins',{primitiveId:id})).pins;
   }
   state.placed[part.ref].pins=pins;save();
  }
  for(const part of state.parts){
   const current=(await run('list_components')).components.find(c=>c.primitiveId===state.placed[part.ref].id);
   if(current?.designator!==part.ref)await run('set_component_properties',wr('final-ref:'+part.ref,page,{primitiveId:state.placed[part.ref].id,designator:part.ref}));
  }
  const refs=(await run('list_components')).components.filter(c=>c.componentType==='part');
  if(refs.length!==13 || state.parts.some(p=>!refs.some(c=>c.designator===p.ref && c.primitiveId===state.placed[p.ref].id)))throw Error('Native annotation changed references');
  state.connectedPins=[];save();
  for(const part of state.parts){
   const item=state.placed[part.ref],pins=(await run('get_component_pins',{primitiveId:item.id})).pins;
   const minX=Math.min(...pins.map(p=>p.x)),maxX=Math.max(...pins.map(p=>p.x)),minY=Math.min(...pins.map(p=>p.y)),maxY=Math.max(...pins.map(p=>p.y));
   for(const p of pins){
    const angle=((p.rotation%360)+360)%360;
    if(![0,90,180,270].includes(angle))throw Error('Observed pin direction is unsupported');
    const end={x:p.x+Math.round(Math.cos(angle*Math.PI/180))*50,y:p.y+Math.round(Math.sin(angle*Math.PI/180))*50};
    await run('connect_pin_to_net',wr('stub:'+part.ref+':'+p.pinNumber,page,{primitiveId:item.id,pinNumber:p.pinNumber,expectedPinName:p.pinName,net:part.pins[p.pinNumber],end}));
    state.connectedPins.push([part.ref,p.pinNumber]);save();
   }
  }
  await finishSchematic();
 }else if(mode==='schematic-finalize'){
  if(state.status!=='drawing' || state.connectedPins?.length!==32)throw Error('Only an observed fully connected candidate can finalize without mutation replay');
  await finishSchematic();
 }else if(mode==='pcb' || mode==='pcb-layout-reconciled'){
  const resume=mode==='pcb-layout-reconciled';
  if(resume){if(state.status!=='laying-out')throw Error('Expected observed placement checkpoint');copyFileSync(file,join(folder,'pcb-preflight-failure-'+Date.now()+'.json'));delete state.error;}
  else if(state.status!=='awaiting-native-import')throw Error('Expected manual native import checkpoint');
  const uuid=state.board.pcb.uuid;
  await openDocument(uuid,'resume-pcb');
  const initial=await run('get_pcb_info');
  if(initial.components.length!==13 || initial.componentPads.length!==32 || initial.components.some(c=>!c.otherProperty?.['Channel ID']) || initial.lines.some(l=>[1,2].includes(l.layer)))throw Error('Real imported complete footprint graph and empty copper required');
  const sch=state.schematic.persistence.after?.components??[];
  for(const part of state.parts){
   const c=initial.components.find(c=>c.designator===part.ref),pads=initial.componentPads.filter(p=>p.parentComponentPrimitiveId===c?.primitiveId);
   if(!c || pads.length!==Object.keys(part.pins).length || pads.some(p=>part.pins[p.padNumber]!==p.net))throw Error('Full imported pad network mismatch: '+part.ref);
  }
  state.status='laying-out';save();
  await run('set_pcb_layer_count',wr('layers',uuid,{copperLayers:2}));
  const outlineCount=initial.boardOutline.lines.length+initial.boardOutline.arcs.length+initial.boardOutline.polylines.length;
  if(!outlineCount)await run('create_pcb_outline',wr('outline',uuid,{x:0,y:0,width:50/.0254,height:35/.0254}));
  else if(!resume)throw Error('Unexpected existing outline');
  await tightenSimpleRules(run,wr(resume?'clearance-reconciled':'clearance',uuid,{minimumMm:.254}));
  const centers={J1:[6,7],J2:[44,7],U1:[25,18],R1:[34.5,28],R2:[36,22],R3:[44,23],R4:[7,23],C1:[35,9],C2:[35,15],C3:[25,26],C4:[14,7],D1:[44,29],D2:[7,29]};
  for(const c of initial.components){
   const pads=initial.componentPads.filter(p=>p.parentComponentPrimitiveId===c.primitiveId),cx=pads.reduce((s,p)=>s+p.x,0)/pads.length,cy=pads.reduce((s,p)=>s+p.y,0)/pads.length,[x,y]=centers[c.designator];
   await run('place_footprint',wr('layout:'+c.designator,uuid,{primitiveId:c.primitiveId,x:c.x+x/.0254-cx,y:c.y+y/.0254-cy}));
  }
  const moved=await run('get_pcb_info');
  for(const c of moved.components){
   const a=moved.attributes.find(a=>a.parentPrimitiveId===c.primitiveId && a.key==='Designator');if(!a)throw Error('Designator attribute missing');
   const [x,y]=centers[c.designator];
   await run('move_pcb_attribute',wr('label:'+c.designator,uuid,{primitiveId:a.primitiveId,expectedParentPrimitiveId:c.primitiveId,expectedKey:'Designator',x:x/.0254,y:(y+(c.designator==='U1'?6:c.designator.startsWith('J')?5.5:2.6))/.0254,fontSize:28,rotation:0}));
  }
  const first=await run('get_pcb_info'),check1=envelopeCheck(first);if(!check1.passed)throw Error('First layout envelopes failed: '+JSON.stringify(check1.issues));
  const layoutPersistence=await reloadPcbVerified(run,wr('layout-reload',uuid));
  const second=await run('get_pcb_info'),check2=envelopeCheck(second);if(!check2.passed || !layoutPersistence.saved || !layoutPersistence.readbackMatched)throw Error('Second layout round failed');
  state.layout={first:check1,second:check2,persistence:layoutPersistence};save();
  state.status='routing';save();
  state.routing=await run('auto_route_pcb',wr('native-route',uuid,{expectedComponentCount:13,expectedNets:state.expectedNets.map(n=>n.name)}));
  await finishPcb();
 }else if(mode==='pcb-finalize'){
  if(state.status!=='routing' || state.routing?.result?.successNetsCount!==8 || state.routing?.result?.failedNets?.length)throw Error('Expected routed candidate; this stage creates no copper');
  copyFileSync(file,join(folder,'geometry-review-failure-'+Date.now()+'.json'));
  await finishPcb();
 }
}catch(error){state.error={message:String(error),code:error.code};save();console.error(JSON.stringify({status:state.status,code:error.code,error:String(error),evidence:file}));process.exitCode=2;}finally{await client.close();}
