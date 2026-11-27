// A concrete host-selected skill handoff example, not a second autonomous LLM.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdirSync,readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,extname} from 'node:path';
import {randomUUID} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const folder=join(root,'deliverables','skill-orchestration-example');
mkdirSync(folder,{recursive:true});
const statePath=join(folder,'run.json'), mode=process.argv[2]??'start';
if(!['start','continue'].includes(mode))throw Error('Usage: node scripts/skill-board-example.mjs start|continue');
if(mode==='start' && existsSync(statePath))throw Error('Existing example run: inspect it before any further EDA writes');
if(mode==='continue' && !existsSync(statePath))throw Error('Missing example checkpoint');
const state=mode==='start'?{
 schemaVersion:'1.0',createdAt:new Date().toISOString(),operationId:randomUUID(),status:'planned',
 description:'3.3V信号，1.6kHz RC低通，R为10kohm，C为10nF，30x20mm双层板',
 assumptions:['理想低阻信号源和高阻负载；实际负载变化需要重算频率响应'],
 hostRole:'Host LLM chooses the workflow and follows loaded skills; this script records the selected concrete tool sequence.',journal:[],
}:JSON.parse(readFileSync(statePath,'utf8'));
if(mode==='continue' && state.status!=='awaiting-native-import')throw Error('Only an observed native import checkpoint can be continued');
function save(){writeFileSync(statePath,JSON.stringify(state,null,2));}
save();
const client=new Client({name:'CircuitPilot-skill-board-example',version:'0.3.2'});
async function call(skill,tool,args={}){
 const entry={skill,tool,arguments:args,startedAt:new Date().toISOString(),status:'running'};
 state.journal.push(entry);save();console.log(skill+' -> '+tool);
 try{
  const response=await client.callTool({name:tool,arguments:args},undefined,{timeout:300000});
  entry.response=response;entry.completedAt=new Date().toISOString();entry.status=response.isError?'failed':'returned';save();
  if(response.isError)throw Error(JSON.stringify(response.structuredContent?.error??response.content));
  return response.structuredContent.result;
 }catch(error){entry.status='failed';entry.error=String(error);save();throw error;}
}
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'dist','mcp','main.js')],env:process.env,stderr:'pipe'}));
 if(mode==='start'){
  state.workflow=await call('host','plan_board_workflow',{description:state.description,requirements:{supply:'3.3V 信号',interfaces:['输入信号与地','高阻负载输出与地'],board:{widthMm:30,heightMm:20,layers:2}},assumptions:state.assumptions});
  state.skills=await call('host','list_board_skills');
  for(const skillId of ['circuitpilot-planning','circuitpilot-electrical','circuitpilot-eda','easyeda-agent','circuitpilot-review'])await call('host','load_board_skill',{skillId});
  state.calculation=await call('circuitpilot-electrical','plan_from_description',{description:state.description});
  if(state.calculation.status!=='intent-validated')throw Error('Calculation not validated');
  state.context=await call('circuitpilot-eda','get_project_info');
  state.preflight=await call('circuitpilot-eda','auto_design_simple_board',{description:state.description,operationId:state.operationId,apply:false});
 }
 const args=mode==='continue'?state.result.continuation:{description:state.description,operationId:state.operationId,apply:true};
 state.status='running';save();
 state.result=await call('circuitpilot-eda','auto_design_simple_board',args);
 state.status=state.result.status;
 if(state.result.schematicImage?.path)copyFileSync(state.result.schematicImage.path,join(folder,'schematic.png'));
 if(state.status==='simple-board-live-verified'){
  // Review the actual returned evidence; no fabricated stage completion.
  const r=state.result;
  const checks={schematicGraph:r.schematic?.audit?.passed===true,schematicNative:r.schematic?.checks?.passed===true,schematicSaved:r.schematic?.persistence?.saved===true,schematicReload:r.schematic?.persistence?.readbackMatched===true,layoutFirst:r.layoutChecks?.first?.passed===true,layoutSecond:r.layoutChecks?.second?.passed===true,layoutSaved:r.layoutChecks?.persistence?.saved===true,layoutReload:r.layoutChecks?.persistence?.readbackMatched===true,pcbNative:r.routed?.native?.passed===true,pcbGeometry:r.routed?.independent?.passed===true,pcbSaved:r.routed?.persistence?.saved===true,pcbReload:r.routed?.persistence?.readbackMatched===true};
  if(!Object.values(checks).every(Boolean))throw Error('Review rejected missing or failed evidence');
  state.review={skill:'circuitpilot-review',status:'verified',checks,hardwareVerified:false};
  for(const [kind,artifact] of Object.entries(r.exports??{}))if(artifact?.path)copyFileSync(artifact.path,join(folder,(kind==='pcbImage'?'pcb':kind==='schematicImage'?'schematic':kind)+extname(artifact.path)));
  writeFileSync(join(folder,'final-pcb.json'),JSON.stringify(r.final,null,2));
 }
 save();console.log(JSON.stringify({status:state.status,board:state.result.board,review:state.review},null,2));
}catch(error){state.status='incomplete';state.error=String(error);save();throw error;}finally{await client.close();}
