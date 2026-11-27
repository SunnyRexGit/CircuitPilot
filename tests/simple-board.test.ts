import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {bindSimpleIntent,autoDesignSimple,layoutSimpleBoard,checkSimpleBodies,compareRuleReadback} from '../src/mcp/simple-board.js';
const resistor={ref:'R1',role:'resistor',value:{ohm:1100},pinRoles:['a','b']};
test('native rule dimensional quantization cannot hide disabled checks or material changes',()=>{
 assert(compareRuleReadback({unit:'mm',enabled:true,spacing:.3},{unit:'mm',enabled:true,spacing:.2999994}));
 assert(!compareRuleReadback({enabled:true,spacing:.3},{enabled:false,spacing:.3}));
 assert(!compareRuleReadback({spacing:.3},{spacing:.29}));
});
test('reviewed catalog resolves fresh exact identity and rejects substituted value/tolerance',async()=>{
 let value='1.1kΩ',tol='±1%';
 const call=async(name:string)=>name==='search_devices'?{devices:[{uuid:'fresh-current-id',libraryUuid:'0819f05c4eef4c71ace90d822a990e87',manufacturerId:'CRCW08051K10FKEA'}]}:{device:{association:{footprintUuid:'real-footprint'},property:{manufacturerId:'CRCW08051K10FKEA',otherProperty:{Value:value,Tolerance:tol}}}};
 const result=await bindSimpleIntent({components:[resistor]},call);
 assert.equal(result[0].device.uuid,'fresh-current-id');
 value='1kΩ';await assert.rejects(()=>bindSimpleIntent({components:[resistor]},call),/value/);
 value='1.1kΩ';tol='±5%';await assert.rejects(()=>bindSimpleIntent({components:[resistor]},call),/tolerance/);
});
test('unsupported automatic request performs no EDA operations',async()=>{
 let calls=0;
 await assert.rejects(()=>autoDesignSimple({description:'12V LED 5mA 30x20mm 双层板',operationId:randomUUID(),apply:true},async()=>{calls++;return {};}),/5.25V/);
 assert.equal(calls,0);
});
test('automatic placement preserves actual pad offsets and catches assembly envelopes',()=>{
 const pcb={emptyOfUnsupportedObjects:true,lines:[],vias:[],pads:[],components:['J1','R1','LED1'].map((r,i)=>({primitiveId:r,designator:r,x:i*100,y:0})),componentPads:['J1','R1','LED1'].flatMap((r,i)=>[-40,40].map((offset,k)=>({primitiveId:r+k,parentComponentPrimitiveId:r,x:i*100+offset,y:0,padNumber:String(k+1)})))};
 const result=layoutSimpleBoard(pcb,30,20);
 assert.equal(result.bodyChecks.passed,true);
 assert(Math.abs(result.projected.componentPads[1].x-result.projected.componentPads[0].x-80)<1e-8);
 result.projected.componentPads.filter(p=>p.parentComponentPrimitiveId==='R1').forEach(p=>{p.x=result.projected.componentPads[0].x;p.y=result.projected.componentPads[0].y;});
 assert.equal(checkSimpleBodies(result.projected,30,20).passed,false);
});
test('whole-board job returns a continuation rather than success when native import has not landed',async()=>{
 let active='old',created=false,imported=false;const parts:any[]=[];const mutations:string[]=[];
 const board={itemType:'Board',name:'BoardX',schematic:{uuid:'schematic',page:[{uuid:'page'}]},pcb:{uuid:'pcb'}};
 const names:Record<string,string>={'B2B-XH-A-GU':'J1','CRCW08051K10FKEA':'R1','KT-0805R':'LED1'};
 const raw='PROTEL NETLIST 2.0\n'+['J1','R1','LED1'].map(ref=>`[\nDESIGNATOR\n${ref}\nPARTTYPE\nX\nFOOTPRINT\nX\n]\n`).join('')+'(\nVIN\nJ1-1\nR1-1\n)\n(\nLED_A\nR1-2\nLED1-1\n)\n(\nGND\nJ1-2\nLED1-2\n)';
 const result=await autoDesignSimple({description:'5V LED 5mA 30x20mm 双层板',operationId:randomUUID(),apply:true},async(name,args:any={})=>{
  if(name==='search_devices')return {devices:[{uuid:args.query,libraryUuid:'0819f05c4eef4c71ace90d822a990e87',manufacturerId:args.query}]};
  if(name==='get_device_details')return {device:{association:{footprintUuid:'fixture'},property:{manufacturerId:args.uuid,otherProperty:{Value:'1.1kΩ',Tolerance:'±1%'}}}};
  if(name==='get_project_info')return {project:{uuid:'project',data:created?[board]:[]},document:{uuid:active,documentType:active==='page'?1:3}};
  if(name==='get_connector_info')return {connectorVersion:'0.3.3'};
  if(name==='list_components')return {components:parts};
  if(name==='get_component_pins')return {pins:['1','2'].map((pin,i)=>({pinNumber:pin,x:100+Number(args.primitiveId.replace(/\D/g,''))*0+i*20,y:200}))};
  if(name==='inspect_nets')return {netlist:raw};
  if(name==='run_design_checks')return {passed:true};
  if(name==='get_pcb_info')return {document:{uuid:'pcb',documentType:3},components:[],emptyOfUnsupportedObjects:true,lines:[]};
  mutations.push(name);
  if(name==='save_project')return {saved:true};
  if(name==='create_board'){created=true;return {board};}
  if(name==='open_project_document'){active=args.targetDocumentUuid;return {opened:true};}
  if(name==='place_component'){const ref=names[args.device.uuid];parts.push({primitiveId:ref,designator:ref,componentType:'part',uniqueId:ref+'-id'});return {component:{primitiveId:ref}};}
  if(name==='set_component_properties' || name==='connect_pins')return {};
  if(name==='reload_and_verify')return {saved:true,readbackMatched:true};
  if(name==='export_artifact')return {path:'fixture-native-canvas.png'};
  if(name==='import_schematic_to_pcb'){imported=true;return {importObserved:false,importCommandAccepted:true};}
  throw Error('Unexpected mutation '+name);
 });
 assert(imported);assert.equal(result.status,'awaiting-native-import');assert.equal(result.continuation?.resumeBoardName,'BoardX');
 assert.equal(result.nativeImport?.dialogVisible,'unverified');assert.equal(result.nativeImport?.footprintsObserved,false);
 assert(result.nextStep?.includes('does not prove a visible import dialog'));
 assert(!mutations.includes('create_track'));assert(!mutations.includes('add_pcb_component'));
});
