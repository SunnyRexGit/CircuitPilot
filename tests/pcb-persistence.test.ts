import test from 'node:test';
import assert from 'node:assert/strict';
import {PilotError} from '../src/shared/protocol.js';
import {reloadPcbVerified,equivalentPcbSnapshot} from '../src/mcp/pcb-persistence.js';
test('PCB readback tolerates only observed pad-coordinate quantization with unchanged anchors',()=>{
 assert(equivalentPcbSnapshot({components:[{x:100}],pads:[{x:433,hole:['ROUND',47.244]}]},{components:[{x:100}],pads:[{x:433.1,hole:['ROUND',47.244]}]}));
 assert(!equivalentPcbSnapshot({components:[{x:100}],pads:[]},{components:[{x:100.1}],pads:[]}));
 assert(!equivalentPcbSnapshot({pads:[{x:433,net:'A'}]},{pads:[{x:433,net:'B'}]}));
 assert(!equivalentPcbSnapshot({pads:[{hole:['ROUND',47.244]}]},{pads:[{hole:['ROUND',50]}]}));
});
test('persistence reconciliation requires true saved/reloaded, independent unchanged holes, and two fresh reads',async()=>{
 let hole=47.244;
 const before={components:[{primitiveId:'c',x:100,y:100}],pads:[{primitiveId:'p',x:433,y:200,hole:['ROUND',.47244]}],tracks:[]};
 const after={...structuredClone(before),pads:[{primitiveId:'p',x:433.1,y:200,hole:['ROUND',4.7244]}]};
 let reads=0;
 const call=async(name:string)=>{
  if(name==='reload_and_verify')throw new PilotError('PERSISTENCE_MISMATCH','Raw component-pad getter mismatch',{before,after,saved:true,reloaded:true});
  reads++;return {document:{uuid:'pcb'},components:before.components,pads:[{primitiveId:'p',x:reads===1?433:433.1,y:200,hole:['ROUND',reads===1?47.244:hole]}],lines:[],arcs:[],polylines:[],vias:[],copperLayers:2,copperInventory:{}};
 };
 const result=await reloadPcbVerified(call,{expectedDocumentUuid:'pcb'});
 assert.equal(result.saved,true);assert.equal(result.readbackMatched,true);assert.equal(result.nativeReportedMismatch,true);assert.equal(reads,3);
 reads=0;hole=50;await assert.rejects(()=>reloadPcbVerified(call,{expectedDocumentUuid:'pcb'}),(e:any)=>e.code==='PERSISTENCE_MISMATCH');
});
