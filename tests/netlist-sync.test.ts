import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EdaAdapter} from '../src/connector/adapter.js';
import {validateRequest} from '../src/shared/protocol.js';
test('native netlist synchronization requires linked documents and matching full physical PCB graph',async()=>{
 let active='pcb',wrongNet=true,updates=0,accepted=true;
 const parts=['J1','R1'].map(ref=>({getState_PrimitiveId:()=>ref,getState_Designator:()=>ref,getState_X:()=>100,getState_Y:()=>100,getState_Rotation:()=>0,getState_UniqueId:()=>ref+'-uid'}));
 const raw='PROTEL NETLIST 2.0\n'+['J1','R1'].map(ref=>`[\nDESIGNATOR\n${ref}\nPARTTYPE\nX\nFOOTPRINT\nX\n]\n`).join('')+'(\nVIN\nJ1-1\nR1-1\n)\n(\nGND\nJ1-2\nR1-2\n)';
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:active,documentType:active==='pcb'?3:1})},
 dmt_Project:{getCurrentProjectInfo:async()=>({uuid:'project',data:[{pcb:{uuid:'pcb'},schematic:{page:[{uuid:'sch'}]}}]})},
 pcb_Document:{save:async()=>true},dmt_EditorControl:{openDocument:async(uuid:string)=>{active=uuid;return uuid;}},
 sch_Netlist:{getNetlist:async()=>raw},pcb_Net:{setNetlist:async()=>{updates++;return accepted;}},
 pcb_PrimitiveComponent:{getAll:async()=>parts,getAllPinsByPrimitiveId:async(ref:string)=>['1','2'].map(pin=>({getState_PrimitiveId:()=>ref+pin,getState_ParentComponentPrimitiveId:()=>ref,getState_PadNumber:()=>pin,getState_Net:()=>wrongNet?'WRONG':pin==='1'?'VIN':'GND'}))}} as unknown as typeof eda;
 const params={operationId:randomUUID(),expectedDocumentUuid:'pcb',schematicPageUuid:'sch',expectedProjectUuid:'project'};
 const request=()=>validateRequest({id:randomUUID(),operation:'sync_pcb_netlist',params});
 await assert.rejects(()=>new EdaAdapter(api).execute(request()),(e:any)=>e.code==='PCB_GRAPH_MISMATCH');assert.equal(updates,0);
 wrongNet=false;const result=await new EdaAdapter(api).execute(request()) as any;assert.equal(result.synced,true);assert.equal(updates,1);assert.equal(active,'pcb');
 accepted=false;await assert.rejects(()=>new EdaAdapter(api).execute(request()),(e:any)=>e.code==='NETLIST_SYNC_FAILED');
 assert.throws(()=>validateRequest({id:randomUUID(),operation:'inspect_nets',params:{format:'JLCEDA'}}));
});
