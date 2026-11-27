"""Plan an exact endpoint correction for native-cleanup gaps. No EDA writes."""
from pathlib import Path
import copy,json,math
from circuitpilot.pcb_qa import MIL,EPS,point_segment,segment_distance,verify_pcb
root=Path(__file__).resolve().parents[1];folder=root/'deliverables'/'complex-555-example'
state=json.loads((folder/'run.json').read_text(encoding='utf-8'))
capture=max((root/'reports').glob('live-call-get_pcb_info-*.json'),key=lambda p:p.name)
pcb=json.loads(capture.read_text(encoding='utf-8'))['reply']['structuredContent']['result']
assert pcb['document']['uuid']==state['board']['pcb']['uuid']
net='VCC';tracks=[x for x in pcb['lines'] if x['net']==net and x['layer'] in (1,2)]
parent=list(range(len(tracks)))
def find(i):
 while parent[i]!=i:i=parent[i]
 return i
def join(i,j):parent[find(i)]=find(j)
def start(t):return (t['startX'],t['startY'])
def end(t):return (t['endX'],t['endY'])
for i,a in enumerate(tracks):
 for j,b in enumerate(tracks[:i]):
  if a['layer']==b['layer'] and segment_distance(start(a),end(a),start(b),end(b))<EPS/MIL:join(i,j)
for pad in pcb['componentPads']+[dict(v,layer=12,pad=['ELLIPSE',v['diameter'],v['diameter']]) for v in pcb['vias']]:
 if pad['net']!=net:continue
 touching=[i for i,t in enumerate(tracks) if (pad['layer']==12 or pad['layer']==t['layer']) and point_segment((pad['x'],pad['y']),start(t),end(t))<=min(pad['pad'][1:3])/4+EPS/MIL]
 for i in touching[1:]:join(touching[0],i)
options=[]
for i,a in enumerate(tracks):
 for j,b in enumerate(tracks[:i]):
  if a['layer']!=b['layer'] or find(i)==find(j):continue
  for ak,ap in [('start',start(a)),('end',end(a))]:
   for bk,bp in [('start',start(b)),('end',end(b))]:
    gap=math.dist(ap,bp)
    if 0<gap<=.1:options.append((gap,a,ak,b,bk,bp))
assert options,'No observed sub-0.1mil inter-group endpoint gap; do not guess a repair'
nets={n['name']:[(p['ref'],p['pin']) for p in n['pins']] for n in state['expectedNets']}
limits=dict(widthMm=50,heightMm=35,clearanceMm=.254,traceWidthMm=.254,copperEdgeMm=.5)
accepted=None
for gap,a,ak,b,bk,bp in sorted(options,key=lambda x:x[0]):
 ap=start(a) if ak=='start' else end(a)
 for original,key,target,target_key,point in [(a,ak,b,bk,bp),(b,bk,a,ak,ap)]:
  replacement=copy.deepcopy(original);replacement[key+'X'],replacement[key+'Y']=point
  candidate=copy.deepcopy(pcb);candidate['lines']=[replacement if t['primitiveId']==original['primitiveId'] else t for t in candidate['lines']]
  check=verify_pcb(candidate,nets,limits,allow_vias=True,minimum_width=True)
  if check['passed']:accepted=(gap,original,replacement,target,target_key,check);break
 if accepted:break
assert accepted,'No endpoint correction preserves the full graph and geometry; no mutation authorized by this plan'
gap,a,replacement,b,bk,check=accepted
plan=dict(capture=str(capture),documentUuid=pcb['document']['uuid'],original=a,replacement=replacement,target=b,targetEndpoint=bk,gapMil=gap,checks=check)
(folder/'junction-repair-plan.json').write_text(json.dumps(plan,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(dict(track=a['primitiveId'],joinTo=b['primitiveId'],gapMil=gap,gapMm=gap*MIL,independentCandidatePassed=True)))
