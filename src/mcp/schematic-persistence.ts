import {PilotError} from '../shared/protocol.js';
import {parseProtel2} from '../shared/netlist.js';
type Call=(name:string,args?:Record<string,unknown>)=>Promise<any>;
export function canonicalFullNetlist(raw:string){
 parseProtel2(raw); // Validate every native record before canonicalization.
 const lines=raw.replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n');
 const records:unknown[]=[];
 for(let i=1;i<lines.length;i++){
  const kind=lines[i].trim();if(!kind)continue;
  const end=kind==='['?']':')',body:string[]=[];while(++i<lines.length && lines[i].trim()!==end)body.push(lines[i]);
  if(kind==='['){const entries:string[][]=[];for(let j=0;j<body.length;){const key=body[j++].trim();if(!key)continue;if(key==='*')break;entries.push([key,body[j++]]);}records.push(['component',entries.sort((a,b)=>a[0].localeCompare(b[0]))]);}
  else records.push(['net',body[0].trim(),body.slice(1).map(x=>x.trim()).filter(Boolean).sort()]);
 }
 return JSON.stringify(records.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
function signature(value:any){return JSON.stringify({...value,netlist:canonicalFullNetlist(value.netlist)},(_k,v)=>typeof v==='number'?Number(v.toFixed(4)):v);}
export async function reloadSchematicVerified(run:Call,args:Record<string,unknown>){
 try{return await run('reload_and_verify',args);}catch(e){
  if(!(e instanceof PilotError) || e.code!=='PERSISTENCE_MISMATCH')throw e;
  const native=e.details as any;
  if(native?.saved!==true || native.reloaded!==true || signature(native.before)!==signature(native.after))throw e;
  const info=await run('get_project_info');if(info.document?.uuid!==args.expectedDocumentUuid)throw new PilotError('DOCUMENT_CHANGED','Wrong schematic after reload');
  const sorted=(items:any[])=>items.sort((a,b)=>String(a.primitiveId).localeCompare(String(b.primitiveId)));
  const fresh={components:sorted((await run('list_components')).components),netlist:(await run('inspect_nets',{format:'Protel2'})).netlist,wires:sorted((await run('list_schematic_wires')).wires)};
  if(signature(native.after)!==signature(fresh))throw new PilotError('PERSISTENCE_UNSTABLE','Fresh schematic observation differs');
  return {saved:true,reloaded:true,readbackMatched:true,nativeReportedMismatch:true,nativeMismatch:native,
   coverage:'Full component/wire snapshots unchanged; every native Protel2 property/value and net endpoint compared with property/record ordering canonicalized; raw native observations retained'};
 }
}
