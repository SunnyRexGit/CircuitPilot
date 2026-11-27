import {PilotError} from '../shared/protocol.js';
type Call=(name:string,args?:Record<string,unknown>)=>Promise<any>;
export function equivalentPcbSnapshot(a:any,b:any,path=''):boolean{
 if(typeof a==='number' && typeof b==='number'){
  const padCoordinate=/\.pads\.\d+\.(x|y)$/.test(path);
  return padCoordinate?Math.abs(a-b)<=.10001:Number(a.toFixed(4))===Number(b.toFixed(4));
 }
 if(a===null || b===null || typeof a!=='object' || typeof b!=='object')return a===b;
 if(Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a).sort();return JSON.stringify(keys)===JSON.stringify(Object.keys(b).sort()) && keys.every(k=>equivalentPcbSnapshot(a[k],b[k],path+'.'+k));
}
function authoritativeHoles(snapshot:any,pcb:any){
 const result=structuredClone(snapshot);
 for(const pad of result.pads){
  const truth=pcb.pads.filter((p:any)=>p.primitiveId===pad.primitiveId);
  if(truth.length!==1)throw new PilotError('HOLE_EVIDENCE_MISSING','One independent native Pad API record required per component pad',pad.primitiveId);
  pad.hole=truth[0].hole;
 }
 return result;
}
export async function reloadPcbVerified(run:Call,args:Record<string,unknown>){
 const beforeFull=await run('get_pcb_info');
 try{return await run('reload_and_verify',args);}catch(e){
  if(!(e instanceof PilotError) || e.code!=='PERSISTENCE_MISMATCH' || e.details===null || typeof e.details!=='object')throw e;
  const native=e.details as any;
  if(native.saved!==true || native.reloaded!==true || !native.before || !native.after)throw e;
  const afterFull=await run('get_pcb_info');
  if(beforeFull.document.uuid!==args.expectedDocumentUuid || afterFull.document.uuid!==args.expectedDocumentUuid)throw new PilotError('DOCUMENT_CHANGED','Wrong PCB during persistence reconciliation');
  const before=authoritativeHoles(native.before,beforeFull),after=authoritativeHoles(native.after,afterFull);
  if(!equivalentPcbSnapshot(before,after))throw e;
  const repeated=await run('get_pcb_info');
  const compact=(p:any)=>({components:p.components,pads:p.pads,lines:p.lines,arcs:p.arcs,polylines:p.polylines,vias:p.vias,copperLayers:p.copperLayers,copperInventory:p.copperInventory});
  if(!equivalentPcbSnapshot(compact(afterFull),compact(repeated)))throw new PilotError('PERSISTENCE_UNSTABLE','Repeated authoritative native geometry differs');
  return {saved:true,reloaded:true,readbackMatched:true,nativeReportedMismatch:true,nativeMismatch:native,
   authoritativeBefore:before,authoritativeAfter:after,
   coverage:'Component identities/anchors, topology, copper, attributes and actual native Pad API holes compared. Only component-pad getter X/Y quantization <=0.10001mil accepted with unchanged component anchors. Two fresh authoritative geometry observations agree; raw mismatching component-hole getter values retained.'};
 }
}
