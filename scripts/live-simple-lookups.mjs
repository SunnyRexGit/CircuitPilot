import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {writeFileSync} from 'node:fs';
const client=new Client({name:'simple-board-library-review',version:'0.3.0'});
const queries=process.argv.slice(2);const results=[];
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/mcp/main.js'],env:process.env}));
 for(const query of queries){
  const reply=await client.callTool({name:'search_devices',arguments:{query,limit:5}});
  const result=reply.structuredContent;results.push({query,...result});
  console.log(JSON.stringify({query,...result}));
 }
}finally{await client.close();writeFileSync('reports/simple-board-library-search.json',JSON.stringify(results,null,2));}
