import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {auditPhysicalGraph,expectedPhysicalNets,drawIntent,type Intent} from '../src/mcp/intent-workflow.js';
import {routeIntentPcb} from '../src/mcp/pcb-workflow.js';
const intent:Intent={components:[{ref:'R1',role:'resistor',pinRoles:['a','b'],value:{ohm:1100}},{ref:'J1',role:'connector',pinRoles:['p','n'],value:null}],
 nets:[{name:'VCC',pins:[{ref:'J1',role:'p'},{ref:'R1',role:'a'}]},{name:'GND',pins:[{ref:'R1',role:'b'},{ref:'J1',role:'n'}]}]};
const bindings=[{ref:'R1',device:{libraryUuid:'real-lib',uuid:'r'},pinMap:{a:'1',b:'2'},datasheet:'https://example.com/r',valueEvidence:{value:1100,unit:'ohm' as const,source:'Reviewed exact device value'}},
 {ref:'J1',device:{libraryUuid:'real-lib',uuid:'j'},pinMap:{p:'1',n:'2'},datasheet:'https://example.com/j'}];
const raw='PROTEL NETLIST 2.0\n[\nDESIGNATOR\nR1\nPARTTYPE\nR\nFOOTPRINT\n0805\n]\n[\nDESIGNATOR\nJ1\nPARTTYPE\nJ\nFOOTPRINT\nXH\n]\n(\nVCC\nJ1-1\nR1-1\n)\n(\nGND\nJ1-2\nR1-2\n)';
test('generic full physical graph detects wrong pin and extra copper intent nets',()=>{
 const expected=expectedPhysicalNets(intent,bindings);
 assert.equal(auditPhysicalGraph(expected,raw).passed,true);
 assert.equal(auditPhysicalGraph(expected,raw.replace('J1-1','J1-X')).passed,false);
 assert.equal(auditPhysicalGraph(expected,raw.replace('VCC','WRONG')).passed,false);
 assert.throws(()=>expectedPhysicalNets(intent,[{...bindings[0],valueEvidence:{value:1000,unit:'ohm',source:'wrong resistor'}},bindings[1]]),/value/);
 assert.throws(()=>expectedPhysicalNets(intent,[{...bindings[0],pinMap:{a:'1',b:'1'}},bindings[1]]),/one-to-one/);
});
test('unresolved natural-language jobs execute zero EDA operations',async()=>{
 let calls=0;
 await assert.rejects(drawIntent({description:'LED 5V',bindings:[],expectedDocumentUuid:'page',operationId:randomUUID()},async()=>{calls++;return {};}),/Resolve/);
 assert.equal(calls,0);
});
test('drawing refuses a nonempty isolated page before writes',async()=>{
 let writes=0;
 const b=[...bindings,{ref:'LED1',device:{libraryUuid:'lib',uuid:'led'},pinMap:{anode:'1',cathode:'2'},datasheet:'https://example.com/led'}];
 b[1]={...b[1],pinMap:{positive:'1',return:'2'}};
 await assert.rejects(drawIntent({description:'5V LED 5mA 30x20mm 双层板',bindings:b,expectedDocumentUuid:'page',operationId:randomUUID()},async name=>{
  if(name==='get_project_info')return {document:{uuid:'page',documentType:1},project:{data:[{schematic:{page:[{uuid:'page'}]}}]}};
  if(name==='list_components')return {components:[{componentType:'part'}]};
  if(name==='inspect_nets')return {netlist:raw};
  writes++;throw Error('Should never write');
 }),/populated/);
 assert.equal(writes,0);
});
test('PCB executor rejects unsupported geometry before any track creation',async()=>{
 const pins=[['J1','1','VIN',6,11.25],['J1','2','GND',6,8.75],['R1','1','VIN',13,14],['R1','2','LED_A',15,14],['LED1','1','LED_A',22,14],['LED1','2','GND',24,14]];
 const padData=pins.map(([ref,pin,net,x,y])=>({primitiveId:String(ref)+pin,parentComponentPrimitiveId:ref,padNumber:pin,net,layer:ref==='J1'?12:1,x:Number(x)/.0254,y:Number(y)/.0254,rotation:0,pad:['RECT',1/.0254,1/.0254,0]}));
 const corners=[[0,0],[30,0],[30,20],[0,20]],outline=corners.map((p,i)=>({layer:11,startX:p[0]/.0254,startY:p[1]/.0254,endX:corners[(i+1)%4][0]/.0254,endY:corners[(i+1)%4][1]/.0254}));
 const pcb={document:{uuid:'pcb',documentType:3},units:'mil',copperLayers:2,components:['J1','R1','LED1'].map(r=>({primitiveId:r,designator:r})),componentPads:padData,pads:[],lines:outline,arcs:[],vias:[],polylines:[],boardOutline:{lines:outline,arcs:[],polylines:[]}};
 const b=[bindings[0],{...bindings[1],pinMap:{positive:'1',return:'2'}},{ref:'LED1',device:{libraryUuid:'lib',uuid:'led'},pinMap:{anode:'1',cathode:'2'},datasheet:'https://example.com/led'}];
 let writes=0;
 await assert.rejects(routeIntentPcb({description:'5V LED 5mA 30x20mm 双层板',bindings:b,expectedDocumentUuid:'pcb',operationId:randomUUID(),apply:true},async name=>{if(name==='get_pcb_info')return pcb;writes++;throw Error('No write expected');}),/Unknown copper/);
 assert.equal(writes,0);
});
test('schematic executor uses observed pins and separated lanes then checks graph and persistence',async()=>{
 const b=[bindings[0],{...bindings[1],pinMap:{positive:'1',return:'2'}},{ref:'LED1',device:{libraryUuid:'lib',uuid:'led'},pinMap:{anode:'1',cathode:'2'},datasheet:'https://example.com/led'}];
 const wires:any[]=[];const operations:string[]=[];let ledY=186;
 const rawLed='PROTEL NETLIST 2.0\n'+['J1','R1','LED1'].map(r=>`[\nDESIGNATOR\n${r}\nPARTTYPE\nPART\nFOOTPRINT\nREAL\n]\n`).join('')+'(\nVIN\nJ1-1\nR1-1\n)\n(\nLED_A\nR1-2\nLED1-1\n)\n(\nGND\nJ1-2\nLED1-2\n)';
 const result=await drawIntent({description:'5V LED 5mA 30x20mm 双层板',bindings:b,expectedDocumentUuid:'page',operationId:randomUUID()},async(name,args:any)=>{
  operations.push(name);
  if(name==='get_project_info')return {document:{uuid:'page',documentType:1},project:{data:[{schematic:{page:[{uuid:'page'}]}}]}};
  if(name==='list_components')return {components:operations.filter(x=>x==='list_components').length>1?['J1','R1','LED1'].map(ref=>({primitiveId:ref,designator:ref})):[]};
  if(name==='get_device_details')return {device:{uuid:args.uuid}};
  if(name==='place_component')return {component:{primitiveId:({r:'R1',j:'J1',led:'LED1'} as any)[args.device.uuid]}};
  if(name==='set_component_properties')return {component:{designator:args.designator}};
  if(name==='move_component'){assert.equal(args.primitiveId,'LED1');assert.equal(args.y,204);ledY=190;return {component:{x:args.x,y:args.y}};}
  if(name==='get_component_pins'){
   const xy=({J1:[[100,205],[100,195]],R1:[[280,200],[320,200]],LED1:[[480,ledY],[520,ledY]]} as any)[args.primitiveId];
   return {pins:xy.map(([x,y]:number[],i:number)=>({pinNumber:String(i+1),x,y}))};
  }
  if(name==='connect_pins'){wires.push(args);return {wire:{primitiveId:'w'+wires.length}};}
  if(name==='inspect_nets')return {netlist:rawLed};
  if(name==='run_design_checks')return {passed:true};
  if(name==='reload_and_verify')return {saved:true,readbackMatched:true};
  throw Error('Unexpected operation '+name);
 });
 assert.equal(result.status,'schematic-live-verified'); // simulated native API in this test only
 assert.equal(wires.length,3);
 assert.equal(ledY,190);
 assert(wires.find(w=>w.net==='GND').waypoints.every((p:any)=>p.y<195));
 assert(wires.find(w=>w.net==='VIN').waypoints.every((p:any)=>p.y>205));
 assert.equal(new Set(wires.map(w=>w.operationId)).size,3);
 assert(operations.indexOf('inspect_nets')<operations.indexOf('reload_and_verify'));
});
