import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const client=new Client({name:'skill-orchestration-demo',version:'0.3.2'}),records=[];
async function call(name,args){
 const reply=await client.callTool({name,arguments:args});records.push({tool:name,arguments:args,response:reply});
 if(reply.isError)throw Error('Tool failed: '+name);
 return reply.structuredContent?.result;
}
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/mcp/main.js',import.meta.url))],env:process.env}));
 await call('plan_board_workflow',{description:'3.3V信号，1.6kHz RC低通，R为10kohm，C为10nF，30x20mm双层板',requirements:{supply:'3.3V 信号',interfaces:['输入信号与地','高阻负载输出与地'],board:{widthMm:30,heightMm:20,layers:2}},assumptions:['使用理想电压源及高阻负载的 RC 模型；负载改变时需重算']});
 await call('plan_board_workflow',{description:'STM32温度采集板，OLED显示和串口输出，包含固件及报告',requirements:{firmware:true,report:true}});
 await call('list_board_skills',{});
 for(const skillId of ['circuitpilot-planning','circuitpilot-electrical','circuitpilot-eda','circuitpilot-review','easyeda-agent']){
  await call('load_board_skill',{skillId});
 }
 const calculation=await call('plan_from_description',{description:'3.3V信号，1.6kHz RC低通，R为10kohm，C为10nF，30x20mm双层板'});
 if(calculation?.status!=='intent-validated')throw Error('RC electrical calculation did not validate');
 console.log('Real MCP: 2 task graphs, skill discovery, 5 actual SKILL.md files loaded, RC electrical tool executed. No EDA mutations; loading skill text is not skill execution.');
}finally{mkdirSync(root+'deliverables/orchestration',{recursive:true});writeFileSync(root+'deliverables/orchestration/mcp-demo.json',JSON.stringify(records,null,2));await client.close();}
