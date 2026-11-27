// Retry only after the host has inspected a restored window with no import dialog.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const folder=join(root,'deliverables','skill-orchestration-example');
const state=JSON.parse(readFileSync(join(folder,'run.json'),'utf8'));
if(state.status!=='awaiting-native-import')throw Error('Expected native import checkpoint');
const board=state.result.board;
const client=new Client({name:'restore-example-import',version:'0.3.2'}),journal=[];
async function call(name,args={}){
 const response=await client.callTool({name,arguments:args},undefined,{timeout:60000});journal.push({name,args,response});
 if(response.isError)throw Error(JSON.stringify(response.structuredContent.error));return response.structuredContent.result;
}
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'dist','mcp','main.js')],env:process.env,stderr:'pipe'}));
 const info=await call('get_project_info');
 const actual=info.project.data.find(b=>b.name===board.name);
 if(info.document.uuid!==board.pcb.uuid || actual?.pcb?.uuid!==board.pcb.uuid || actual?.schematic?.uuid!==board.schematic.uuid)throw Error('Wrong observed project, board or document');
 const pcb=await call('get_pcb_info');
 if(pcb.document.uuid!==board.pcb.uuid || pcb.components.length || pcb.lines.length || pcb.vias.length)throw Error('Target is not the observed empty PCB');
 const result=await call('import_schematic_to_pcb',{operationId:randomUUID(),expectedDocumentUuid:board.pcb.uuid,schematicUuid:board.schematic.uuid,force:false});
 console.log(JSON.stringify({board:board.name,result},null,2));
}finally{writeFileSync(join(folder,'restored-window-import-'+Date.now()+'.json'),JSON.stringify(journal,null,2));await client.close();}
