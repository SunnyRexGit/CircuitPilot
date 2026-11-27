import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdirSync,readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,extname} from 'node:path';
import {stableStep} from '../dist/mcp/simple-board.js';
const [name,mode='plan']=process.argv.slice(2);
const descriptions={led:'5V供电，LED指示灯，电流上限5mA，30x20mm双层板',divider:'5V输入，上臂10kohm下臂18kohm分压，ADC上限3.3V，30x20mm双层板',rc_lowpass:'3.3V信号，1.6kHz RC低通，R为10kohm，C为10nF，30x20mm双层板'};
if(!descriptions[name] || !['plan','apply'].includes(mode))throw Error('Usage: node scripts/run-simple-board.mjs led|divider|rc_lowpass [plan|apply]');
const dir=join('deliverables','native-simple-boards',name);mkdirSync(dir,{recursive:true});
const receipt=join(dir,mode+'-response.json');
let previous;
if(existsSync(receipt)){
 previous=JSON.parse(readFileSync(receipt,'utf8'));
 const detail=previous.structuredContent?.error?.details;
 const nativeContinuation=process.argv[4]==='continue-native-import' && previous.structuredContent?.result?.status==='awaiting-native-import';
 const resume=process.argv[4]==='resume-reconciled' && detail?.board && ['SCHEMATIC_UNVERIFIED','IMPORT_NOT_OBSERVED','RULE_READBACK_MISMATCH','DESIGN_JOB_INCOMPLETE','PERSISTENCE_MISMATCH'].includes(detail.cause?.code);
 if(!resume && !nativeContinuation && (process.argv[4]!=='retry-preflight' || detail?.board || !detail?.journal?.length || detail.journal.some(x=>!['get_device_details','search_devices'].includes(x.name))))throw Error('Existing receipt: reconcile actual board before another attempt; do not blindly replay');
 copyFileSync(receipt,join(dir,'preflight-failure-'+Date.now()+'.json'));
}
const params=process.argv[4]==='continue-native-import'?previous.structuredContent.result.continuation:previous?JSON.parse(readFileSync(join(dir,mode+'-request.json'),'utf8')):{description:descriptions[name],operationId:randomUUID(),apply:mode==='apply'};
if(process.argv[4]==='resume-reconciled'){
 params.resumeBoardName=previous.structuredContent.error.details.board.name;
 params.operationId=stableStep(params.operationId,'reconciled-resume:'+previous.structuredContent.error.details.cause.code);
}
writeFileSync(join(dir,mode+'-request.json'),JSON.stringify(params,null,2));
const client=new Client({name:'simple-board-live-acceptance',version:'0.3.0'});
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/mcp/main.js'],env:process.env,stderr:'pipe'}));
 console.log(name+': '+mode+' started; exact operationId saved');
 const response=await client.callTool({name:'auto_design_simple_board',arguments:params},undefined,{timeout:300000});
 writeFileSync(receipt,JSON.stringify(response,null,2));
 const result=response.structuredContent?.result,error=response.structuredContent?.error;
 if(response.isError){console.log(JSON.stringify({error:error?.message,causeCode:error?.details?.cause?.code,detail:JSON.stringify(error?.details?.cause?.details)?.slice(0,1600),board:error?.details?.board},null,2));process.exitCode=2;}
 else{
  console.log(JSON.stringify({status:result.status,board:result.board,bindings:result.bindings},null,2));
  if(result.schematicImage?.path)copyFileSync(result.schematicImage.path,join(dir,'schematicImage.png'));
  for(const [kind,artifact] of Object.entries(result.exports??{}))if(artifact?.path)copyFileSync(artifact.path,join(dir,kind+extname(artifact.path)));
  if(result.final)writeFileSync(join(dir,'final-pcb.json'),JSON.stringify(result.final,null,2));
 }
}catch(e){writeFileSync(receipt,JSON.stringify({error:String(e)},null,2));throw e;}finally{await client.close();}
