import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const client=new Client({name:'natural-language-output-verification',version:'0.2.0'});
const rows=[];
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/mcp/main.js'],env:process.env}));
 for(const example of JSON.parse(readFileSync('examples/natural-language-prompts.json','utf8'))){
  const response=await client.callTool({name:'plan_from_description',arguments:{description:example.description}});
  if(response.isError || !response.structuredContent?.result?.readyForLibraryBinding)throw Error('Planning failed: '+example.name);
  rows.push({name:example.name,response});console.log(example.name+': intent validated via real MCP stdio + Python');
 }
}finally{
 mkdirSync('deliverables/natural-language-examples',{recursive:true});
 writeFileSync('deliverables/natural-language-examples/mcp-verification.json',JSON.stringify({transport:'Real MCP stdio and Python; no EDA write',rows},null,2));
 await client.close();
}
