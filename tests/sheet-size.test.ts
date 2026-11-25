import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EdaAdapter} from '../src/connector/adapter.js';
import {validateRequest} from '../src/shared/protocol.js';
test('sheet size uses complete official title-block fields and reads back native size',async()=>{
 let size='A4';
 const api={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'page',documentType:1})},dmt_Schematic:{
  modifySchematicPageTitleBlock:async(show:unknown,fields:any)=>{assert.equal(show,undefined);assert.deepEqual(fields,{Size:{showTitle:false,showValue:false,value:'A0'}});size=fields.Size.value;return true;},
  getSchematicPageInfo:async(id:string)=>{assert.equal(id,'page');return {titleBlockData:{Size:{value:size}}};},
 }} as unknown as typeof eda;
 const request=validateRequest({id:randomUUID(),operation:'set_schematic_sheet_size',params:{operationId:randomUUID(),expectedDocumentUuid:'page',size:'A0'}});
 const r=await new EdaAdapter(api).execute(request) as any;assert.equal(r.size,'A0');
});
test('sheet size rejects arbitrary fields and paper sizes',()=>{
 assert.throws(()=>validateRequest({id:randomUUID(),operation:'set_schematic_sheet_size',params:{operationId:randomUUID(),expectedDocumentUuid:'page',size:'custom',script:'forbidden'}}));
});
