// Correct only this generated candidate; preserve its exact copper before any removal.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {stableStep} from '../dist/mcp/simple-board.js';
const root=fileURLToPath(new URL('../',import.meta.url)),folder=join(root,'deliverables','complex-555-example'),file=join(folder,'run.json');
const state=JSON.parse(readFileSync(file,'utf8'));
if(state.status!=='routing' || state.optimization)throw Error('Expected first rejected persistence candidate; do not repeat optimization');
copyFileSync(file,join(folder,'before-decoupling-optimization.json'));
const client=new Client({name:'555-layout-correction',version:'0.3.3'});
const save=()=>writeFileSync(file,JSON.stringify(state,null,2));
const uuid=state.board.pcb.uuid;
const write=(step,args={})=>({...args,expectedDocumentUuid:uuid,operationId:stableStep(state.operationId,'decoupling:'+step)});
async function call(name,args={}){
 const e={skill:'circuitpilot-eda',name,args,status:'running',startedAt:new Date().toISOString()};state.journal.push(e);save();
 const response=await client.callTool({name,arguments:args},undefined,{timeout:name==='auto_route_pcb'?930000:180000});e.response=response;e.status=response.isError?'failed':'returned';save();
 if(response.isError)throw Error(response.structuredContent.error.message);return response.structuredContent.result;
}
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'dist','mcp','main.js')],env:process.env,stderr:'pipe'}));
 const before=await call('get_pcb_info');
 if(before.document.uuid!==uuid || before.components.length!==13 || before.componentPads.length!==32 || before.emptyOfUnsupportedObjects!==true)throw Error('Target inventory changed');
 writeFileSync(join(folder,'pcb-before-decoupling.json'),JSON.stringify(before,null,2));
 state.optimization={status:'running',reason:'Reduce C3 supply/return path lengths to U1 pins 8/1; reject the first native-save geometry change rather than accepting it as persistence success'};save();
 const c3=before.components.find(c=>c.designator==='C3');if(!c3 || c3.manufacturerId!=='C0805C104K5RACTU')throw Error('Wrong capacitor');
 // Exact selected candidate tracks/vias only, with explicit ID/net confirmation.
 for(const line of before.lines.filter(l=>[1,2].includes(l.layer)))await call('delete_pcb_primitive',write('remove:'+line.primitiveId,{kind:'line',primitiveId:line.primitiveId,confirmPrimitiveId:line.primitiveId,expectedNet:line.net}));
 for(const via of before.vias)await call('delete_pcb_primitive',write('remove:'+via.primitiveId,{kind:'via',primitiveId:via.primitiveId,confirmPrimitiveId:via.primitiveId,expectedNet:via.net}));
 await call('place_footprint',write('rotate-c3',{primitiveId:c3.primitiveId,x:c3.x,y:c3.y,rotation:90}));
 let observed=await call('get_pcb_info');
 let pads=observed.componentPads.filter(p=>p.parentComponentPrimitiveId===c3.primitiveId);
 if(pads.find(p=>p.net==='VCC').y<pads.find(p=>p.net==='GND').y){
  const current=observed.components.find(c=>c.primitiveId===c3.primitiveId);
  await call('place_footprint',write('orient-c3',{primitiveId:c3.primitiveId,x:current.x,y:current.y,rotation:270}));observed=await call('get_pcb_info');pads=observed.componentPads.filter(p=>p.parentComponentPrimitiveId===c3.primitiveId);
 }
 const component=observed.components.find(c=>c.primitiveId===c3.primitiveId),cx=pads.reduce((s,p)=>s+p.x,0)/2,cy=pads.reduce((s,p)=>s+p.y,0)/2;
 await call('place_footprint',write('move-c3',{primitiveId:c3.primitiveId,x:component.x+16/.0254-cx,y:component.y+18/.0254-cy}));
 const moved=await call('get_pcb_info'),label=moved.attributes.find(a=>a.parentPrimitiveId===c3.primitiveId && a.key==='Designator');
 await call('move_pcb_attribute',write('label-c3',{primitiveId:label.primitiveId,expectedParentPrimitiveId:c3.primitiveId,expectedKey:'Designator',x:16/.0254,y:20.6/.0254,fontSize:28,rotation:0}));
 const u1=moved.components.find(c=>c.designator==='U1'),up=moved.componentPads.filter(p=>p.parentComponentPrimitiveId===u1.primitiveId),cp=moved.componentPads.filter(p=>p.parentComponentPrimitiveId===c3.primitiveId);
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)*.0254;
 state.optimization.supplyPadDistanceMm=distance(up.find(p=>p.padNumber==='8'),cp.find(p=>p.net==='VCC'));
 state.optimization.returnPadDistanceMm=distance(up.find(p=>p.padNumber==='1'),cp.find(p=>p.net==='GND'));
 state.optimization.distanceLimitMm=6.5;
 if(state.optimization.supplyPadDistanceMm>6.5 || state.optimization.returnPadDistanceMm>6.5)throw Error('Decoupling path geometry did not improve to the selected bound');
 const saved=await call('save_project',write('save-layout'));if(saved.saved!==true)throw Error('Layout save failed');
 state.routing=await call('auto_route_pcb',write('route',{expectedComponentCount:13,expectedNets:state.expectedNets.map(n=>n.name)}));
 if(state.routing.result.successNetsCount!==8 || state.routing.result.failedNets.length)throw Error('Corrected board did not fully route');
 state.optimization.status='routed-requires-verification';save();console.log(JSON.stringify(state.optimization));
}finally{await client.close();}
