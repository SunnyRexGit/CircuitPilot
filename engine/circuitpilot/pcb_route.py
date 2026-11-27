"""Small-board TOP-only router from observed pads; explicit incomplete output
on unsupported geometry or bounded search failure. Never invents footprints.
"""
import copy
import math
from collections import deque
from .pcb_qa import MIL,pad_box,segment_distance,segment_box_distance,verify_pcb

def plan_pcb_routes(data):
    pcb=data['pcb'];nets=data['expectedNets'];limits=data['constraints']
    if pcb.get('units')!='mil' or pcb.get('copperLayers')!=2:raise ValueError('Requires observed two-layer PCB in mil')
    if any(l['layer'] in (1,2) for l in pcb['lines']):raise ValueError('Only empty routing is supported; existing copper must not be replaced')
    if any(p['layer'] not in (1,12) for p in pcb['componentPads']):raise ValueError('TOP or through-hole pads only')
    width,height=limits['widthMm'],limits['heightMm'];step=.2
    if not 10<=width<=100 or not 10<=height<=100:raise ValueError('Bounded board size 10..100mm')
    trace=limits['traceWidthMm'];clearance=limits['clearanceMm'];edge=limits.get('copperEdgeMm',.5)
    if not all(isinstance(v,(float,int)) and math.isfinite(v) and v>0 for v in (trace,clearance,edge)):raise ValueError('Positive finite geometry rules required')
    # Validate full pad graph and supported inventory before searching. An empty
    # copper graph is expected to be unrouted, but all other defects must stop.
    base=verify_pcb(pcb,nets,limits)
    other=[x for x in base['issues'] if x['rule']!='GEOMETRICALLY_UNROUTED']
    if other:return dict(status='blocked',issues=other,readyToApply=False,tracks=[])
    parts={x['designator']:x['primitiveId'] for x in pcb['components']}
    pads={(r,p['padNumber']):p for r,pid in parts.items() for p in pcb['componentPads'] if p['parentComponentPrimitiveId']==pid}
    tracks=[]
    def line(net,a,b):return dict(primitiveId='candidate-'+str(len(tracks)),net=net,layer=1,lineWidth=trace/MIL,startX=a[0]/MIL,startY=a[1]/MIL,endX=b[0]/MIL,endY=b[1]/MIL)
    for net,endpoints in nets.items():
        root=pads[tuple(endpoints[0])];a=(root['x']*MIL,root['y']*MIL)
        obstacles=[pad_box(p) for p in pcb['componentPads'] if p['net']!=net]
        foreign=[l for l in tracks if l['net']!=net]
        def free_segment(u,v):
            if any(not(edge+trace/2<=p[0]<=width-edge-trace/2 and edge+trace/2<=p[1]<=height-edge-trace/2) for p in (u,v)):return False
            if any(segment_box_distance(u,v,b)<clearance+trace/2-1e-7 for b in obstacles):return False
            return all(segment_distance(u,v,(l['startX']*MIL,l['startY']*MIL),(l['endX']*MIL,l['endY']*MIL))>=clearance+trace-1e-7 for l in foreign)
        for endpoint in endpoints[1:]:
            p=pads[tuple(endpoint)];b=(p['x']*MIL,p['y']*MIL)
            start=tuple(round(x/step) for x in a);end=tuple(round(x/step) for x in b)
            coord=lambda cell:(cell[0]*step,cell[1]*step)
            # Include exact center stubs; never substitute a snapped pad center.
            if not free_segment(a,coord(start)) or not free_segment(coord(end),b):return dict(status='incomplete',reason='Pad grid escape blocked',net=net,readyToApply=False,tracks=[])
            q=deque([start]);parent={start:None}
            while q and end not in parent and len(parent)<100000:
                c=q.popleft()
                for dx,dy in ((1,0),(0,1),(-1,0),(0,-1)):
                    v=(c[0]+dx,c[1]+dy)
                    if v not in parent and free_segment(coord(c),coord(v)):parent[v]=c;q.append(v)
            if end not in parent:return dict(status='incomplete',reason='No path within bounded single-layer search',net=net,readyToApply=False,tracks=[])
            cells=[];c=end
            while c is not None:cells.append(coord(c));c=parent[c]
            path=[a]+cells[::-1]+[b]
            compact=[]
            for point in path:
                if compact and math.dist(point,compact[-1])<1e-9:continue
                if len(compact)>1:
                    p1,p2=compact[-2:]
                    cross=(p2[0]-p1[0])*(point[1]-p2[1])-(p2[1]-p1[1])*(point[0]-p2[0])
                    if abs(cross)<1e-9:compact.pop()
                compact.append(point)
            for u,v in zip(compact,compact[1:]):tracks.append(line(net,u,v))
    candidate=copy.deepcopy(pcb);candidate['lines']=list(candidate['lines'])+tracks
    qa=verify_pcb(candidate,nets,limits)
    return dict(status='offline-route-verified' if qa['passed'] else 'rejected',readyToApply=qa['passed'],tracks=tracks,checks=qa,
                nativeDrcVerified=False,coverage='Observed rectangular pads and board, TOP straight tracks, complete physical pad graph; no pours, vias, keepouts or curved copper. Native DRC and save/reload remain required.')
