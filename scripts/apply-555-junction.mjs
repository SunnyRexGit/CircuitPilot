// Apply only the independently checked endpoint correction; never replay a partial repair.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {stableStep} from '../dist/mcp/simple-board.js';
const root=fileURLToPath(new URL('../',import.meta.url)),folder=join(root,'deliverables','complex-555-example'),file=join(folder,'run.json');
const s=JSON.parse(readFileSync(file,'utf8')),plan=JSON.parse(readFileSync(join(folder,'junction-repair-plan.json'),'utf8'));
if(s.status!=='routing' || s.junctionRepair || !plan.checks.passed)throw Error('Expected a fresh independently checked repair plan');
const client=new Client({name:'555-junction-repair',version:'0.3.3'}),save=()=>writeFileSync(file,JSON.stringify(s,null,2));
async function call(name,args={}){
 const e={skill:'circuitpilot-eda',name,args,status:'running',startedAt:new Date().toISOString()};s.journal.push(e);save();
 const response=await client.callTool({name,arguments:args},undefined,{timeout:180000});e.response=response;e.status=response.isError?'failed':'returned';save();if(response.isError)throw Error(response.structuredContent.error.message);return response.structuredContent.result;
}
const wr=(step,args)=>({...args,expectedDocumentUuid:plan.documentUuid,operationId:stableStep(s.operationId,'junction-repair:'+step)});
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'dist','mcp','main.js')],env:process.env,stderr:'pipe'}));
 const pcb=await call('get_pcb_info');
 if(pcb.document.uuid!==plan.documentUuid || pcb.components.length!==13 || pcb.componentPads.length!==32)throw Error('Target changed');
 const original=pcb.lines.find(x=>x.primitiveId===plan.original.primitiveId),target=pcb.lines.find(x=>x.primitiveId===plan.target.primitiveId);
 if(JSON.stringify(original)!==JSON.stringify(plan.original) || JSON.stringify(target)!==JSON.stringify(plan.target))throw Error('Track geometry changed after offline checking');
 s.junctionRepair={status:'running',original:plan.original,replacement:plan.replacement,gapMil:plan.gapMil};save();
 await call('delete_pcb_primitive',wr('remove',{kind:'line',primitiveId:original.primitiveId,confirmPrimitiveId:original.primitiveId,expectedNet:original.net}));
 const t=plan.replacement;
 s.junctionRepair.created=await call('create_track',wr('replace',{net:t.net,layer:t.layer,width:t.lineWidth,start:{x:t.startX,y:t.startY},end:{x:t.endX,y:t.endY}}));
 s.junctionRepair.checked=await call('verify_pcb_geometry',{expectedDocumentUuid:plan.documentUuid,expectedNets:s.expectedNets,constraints:{widthMm:50,heightMm:35,clearanceMm:.254,traceWidthMm:.254,copperEdgeMm:.5}});
 if(!s.junctionRepair.checked.passed)throw Error('Actual correction did not match the independently checked candidate');
 s.junctionRepair.status='geometry-verified-requires-persistence';save();console.log(JSON.stringify({status:s.junctionRepair.status,gapCorrectedMm:plan.gapMil*.0254}));
}finally{await client.close();}
