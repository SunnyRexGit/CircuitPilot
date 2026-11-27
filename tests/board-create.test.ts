import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EdaAdapter} from '../src/connector/adapter.js';
import {validateRequest} from '../src/shared/protocol.js';
const req=(operation:string,params:Record<string,unknown>)=>validateRequest({id:randomUUID(),operation,params});
const base={operationId:randomUUID(),expectedDocumentUuid:'old',expectedProjectUuid:'project'};
test('create board checks project before mutation and reads linked isolated identities',async()=>{
 let project='wrong',creates=0;
 const board={name:'Board2',parentProjectUuid:'project',schematic:{uuid:'sch2',page:[{uuid:'page2'}]},pcb:{uuid:'pcb2'}};
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'old',documentType:3})},
 dmt_Project:{getCurrentProjectInfo:async()=>({uuid:project})},dmt_Board:{getAllBoardsInfo:async()=>[{name:'Board1'}],createBoard:async()=>{creates++;return 'Board2';},getBoardInfo:async()=>board}} as unknown as typeof eda;
 await assert.rejects(()=>new EdaAdapter(api).execute(req('create_board',base)),(e:any)=>e.code==='PROJECT_CHANGED');
 assert.equal(creates,0);project='project';
 const result=await new EdaAdapter(api).execute(req('create_board',base)) as any;
 assert.equal(result.board.pcb.uuid,'pcb2');assert.deepEqual(result.existingBoardsPreserved,['Board1']);assert.equal(creates,1);
});
test('force import rejects populated PCB and does not equate an accepted dialog with imported parts',async()=>{
 let parts:unknown[]=[{}],calls=0,forceSeen:unknown;
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'old',documentType:3})},
 pcb_PrimitiveComponent:{getAll:async()=>parts},pcb_Document:{importChanges:async(_uuid:unknown,force:unknown)=>{calls++;forceSeen=force;return true;}}} as unknown as typeof eda;
 await assert.rejects(()=>new EdaAdapter(api).execute(req('import_schematic_to_pcb',{operationId:randomUUID(),expectedDocumentUuid:'old',force:true})),(e:any)=>e.code==='TARGET_NOT_EMPTY');
 assert.equal(calls,0);parts=[];
 const result=await new EdaAdapter(api).execute(req('import_schematic_to_pcb',{operationId:randomUUID(),expectedDocumentUuid:'old',force:true})) as any;
 assert.equal(forceSeen,true);assert.equal(result.importObserved,false);assert.equal(result.verified,false);
});
test('typed footprint creation preserves schematic link and rejects unassigned or silently lost pad nets',async()=>{
 let existing=false,lost=false,creates=0;
 const nets:Record<string,string>={};let ref='',uid='';
 const part={getState_PrimitiveId:()=> 'created',getState_Designator:()=>ref,getState_UniqueId:()=>uid};
 const pads=['1','2'].map(n=>({getState_PadNumber:()=>n,getState_Net:()=>lost?'':nets[n],toAsync:()=>({setState_Net:(net:string)=>{nets[n]=net;},done:async()=>({})})}));
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'old',documentType:3})},lib_Device:{get:async()=>({uuid:'real'})},
 pcb_PrimitiveComponent:{getAll:async()=>existing?[part]:[],create:async()=>{creates++;return part;},getAllPinsByPrimitiveId:async()=>pads,
 modify:async(_id:string,p:any)=>{ref=p.designator;uid=p.uniqueId;return part;},get:async()=>part},pcb_Document:{startCalculatingRatline:async()=>true}} as unknown as typeof eda;
 const params={operationId:randomUUID(),expectedDocumentUuid:'old',device:{libraryUuid:'real',uuid:'device'},designator:'R1',uniqueId:'observed-sch-gge1',padNets:{'1':'VIN','2':'GND'}};
 const result=await new EdaAdapter(api).execute(req('add_pcb_component',params)) as any;
 assert.equal(result.created,true);assert.deepEqual(nets,{'1':'VIN','2':'GND'});assert.equal(uid,'observed-sch-gge1');
 existing=true;await assert.rejects(()=>new EdaAdapter(api).execute(req('add_pcb_component',params)),(e:any)=>e.code==='COMPONENT_ALREADY_EXISTS');assert.equal(creates,1);
 existing=false;lost=true;await assert.rejects(()=>new EdaAdapter(api).execute(req('add_pcb_component',params)),(e:any)=>e.code==='PCB_COMPONENT_READBACK_MISMATCH');
});
