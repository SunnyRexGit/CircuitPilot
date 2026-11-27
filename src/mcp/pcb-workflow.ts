import {createHash} from 'node:crypto';
import {PilotError} from '../shared/protocol.js';
import {planDescription,planPcbRoutes} from './planner.js';
import {expectedPhysicalNets,bindingSchema} from './intent-workflow.js';
import type {z} from 'zod';
import {reloadPcbVerified} from './pcb-persistence.js';
type Call=(name:string,args?:Record<string,unknown>)=>Promise<unknown>;
export async function routeIntentPcb(params:{description:string;bindings:z.infer<typeof bindingSchema>[];expectedDocumentUuid:string;operationId:string;apply:boolean;verifyOnly?:boolean},call:Call){
 const journal:unknown[]=[];
 const run=async(name:string,args:Record<string,unknown>={})=>{const r=await call(name,args);journal.push({operation:name,args,result:r});return r as any;};
 const write=(step:string,args:Record<string,unknown>)=>{const h=createHash('sha256').update(params.operationId+':'+step).digest('hex');return {...args,expectedDocumentUuid:params.expectedDocumentUuid,operationId:`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`};};
 try{
  const plan=await planDescription({description:params.description}) as any;
  if(!plan.readyForLibraryBinding)throw new PilotError('INTENT_UNRESOLVED','Natural-language intent has missing/failed constraints');
  const nets=expectedPhysicalNets(plan.intent,params.bindings);
  const expectedNets=Object.fromEntries(nets.map(n=>[n.name,n.pins.map(p=>[p.ref,p.pin])]));
  const pcb=await run('get_pcb_info');
  if(pcb.document?.uuid!==params.expectedDocumentUuid || pcb.document?.documentType!==3)throw new PilotError('WRONG_DOCUMENT','Observed PCB UUID is required');
  const constraints={widthMm:plan.intent.pcb.widthMm,heightMm:plan.intent.pcb.heightMm,clearanceMm:.254,traceWidthMm:.3,copperEdgeMm:.5};
  const result=params.verifyOnly?{status:'verification-only',readyToApply:true,tracks:[]}:await planPcbRoutes({pcb,expectedNets,constraints}) as any;
  const inventoryComplete=pcb.emptyOfUnsupportedObjects===true;
  if(!params.apply)return {status:result.status,plan:result,writeReady:result.readyToApply && inventoryComplete,
    blockedBy:inventoryComplete?[]:['Connector must observe empty fill/pour/poured/region/object inventories; install the current connector'],
    assumptions:['0.3 mm track, 0.254 mm clearance, 0.5 mm copper edge; user/board rules can require larger values'],journal,nativeDrcVerified:false,hardwareVerified:false};
  if(!inventoryComplete)throw new PilotError('GEOMETRY_COVERAGE_INCOMPLETE','Unknown copper/keepouts cannot be treated as empty. Install current connector before routing.');
  if(!result.readyToApply)throw new PilotError('ROUTE_NOT_VERIFIED','No independently checked route is available',result);
  if(result.tracks.length>200)throw new PilotError('ROUTE_TOO_LARGE','Bounded simple-board executor supports at most 200 tracks');
  const fresh=await run('get_pcb_info');
  if(JSON.stringify(fresh)!==JSON.stringify(pcb))throw new PilotError('BOARD_CHANGED','Board changed during planning; compute a fresh route');
  for(let i=0;i<result.tracks.length;i++){
    const t=result.tracks[i];await run('create_track',write('track:'+i,{net:t.net,layer:t.layer,width:t.lineWidth,start:{x:t.startX,y:t.startY},end:{x:t.endX,y:t.endY}}));
  }
  const native=await run('run_design_checks',{domain:'pcb'}),readback=await run('get_pcb_info');
  const independent=await planPcbRoutes({pcb:readback,expectedNets,constraints},true) as any;
  if(!native.passed || !independent.passed)throw new PilotError('PCB_CHECK_FAILED','Real copper remains a rejected candidate; reconcile actual geometry before further writes',{native,independent});
  const persistence=await reloadPcbVerified(run,write('save-reload',{}));
  const reloaded=await run('get_pcb_info'),finalGeometry=await planPcbRoutes({pcb:reloaded,expectedNets,constraints},true) as any;
  const finalNative=await run('run_design_checks',{domain:'pcb'});
  const passed=persistence.saved===true && persistence.readbackMatched===true && finalGeometry.passed && finalNative.passed;
  return {status:passed?'pcb-live-verified':'review-required',native:finalNative,independent:finalGeometry,persistence,journal,hardwareVerified:false,
    coverage:'Supported small-board physical geometry, complete pad graph, TOP routing, native DRC and save/reload. No thermal, current capacity, EMC or hardware certification.'};
 }catch(e){throw new PilotError('PCB_JOB_INCOMPLETE',e instanceof Error?e.message:String(e),{cause:e instanceof PilotError?{code:e.code,details:e.details}:undefined,journal,
   recovery:'Read the actual PCB; no blind replay, deletion of existing routing, or fabricated success.'});}
}
