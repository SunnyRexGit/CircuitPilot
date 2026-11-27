import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EdaAdapter} from '../src/connector/adapter.js';
import {validateRequest} from '../src/shared/protocol.js';
const request=(operation:string,params:Record<string,unknown>)=>validateRequest({id:randomUUID(),operation,params:{operationId:randomUUID(),expectedDocumentUuid:'doc',...params}});
const pin=(x:number,y:number,name='A',number='1')=>({getState_X:()=>x,getState_Y:()=>y,getState_PinNumber:()=>number,getState_PinName:()=>name,getState_NoConnected:()=>false});
test('named pin stub refuses foreign copper contact before any write',async()=>{
 let writes=0;
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'doc',documentType:1})},sch_PrimitiveComponent:{getAllPinsByPrimitiveId:async()=>[pin(100,100)]},sch_PrimitiveWire:{getAll:async()=>[{getState_Net:()=> 'OTHER',getState_Line:()=>[120,80,120,120]}],create:async()=>{writes++;}}} as unknown as typeof eda;
 await assert.rejects(()=>new EdaAdapter(api).execute(request('connect_pin_to_net',{primitiveId:'p',pinNumber:'1',expectedPinName:'A',net:'VCC',end:{x:140,y:100}})),/foreign-net/);assert.equal(writes,0);
});
test('named pin stub refuses touching another unconnected physical pin',async()=>{
 let writes=0;
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'doc',documentType:1})},sch_PrimitiveComponent:{getAll:async()=>[{getState_PrimitiveId:()=> 'p',getState_ComponentType:()=> 'part'}],getAllPinsByPrimitiveId:async()=>[pin(100,100),pin(120,100,'B','2')]},sch_PrimitiveWire:{getAll:async()=>[],create:async()=>{writes++;}}} as unknown as typeof eda;
 await assert.rejects(()=>new EdaAdapter(api).execute(request('connect_pin_to_net',{primitiveId:'p',pinNumber:'1',expectedPinName:'A',net:'VCC',end:{x:140,y:100}})),/another physical pin/);assert.equal(writes,0);
});
test('native autoroute refuses existing copper rather than replacing it',async()=>{
 let called=false;
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'doc',documentType:3})},pcb_PrimitiveComponent:{getAll:async()=>[{getState_PrimitiveId:()=> 'part'}],getAllPinsByPrimitiveId:async()=>[{getState_Net:()=> 'VCC'}]},pcb_Layer:{getTheNumberOfCopperLayers:async()=>2},pcb_PrimitiveLine:{getAll:async()=>[{getState_Layer:()=>1}]},pcb_PrimitiveVia:{getAll:async()=>[]},pcb_Document:{autoRouting:async()=>{called=true;}}} as unknown as typeof eda;
 await assert.rejects(()=>new EdaAdapter(api).execute(request('auto_route_pcb',{expectedComponentCount:1,expectedNets:['VCC']})),/never removes routing/);assert.equal(called,false);
});
