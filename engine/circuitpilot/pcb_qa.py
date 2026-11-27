"""Independent bounded PCB checks for rectangular boards and straight copper.

Pad shapes use enclosing axis-aligned boxes: clearance results are conservative.
Unsupported copper types fail closed. Native DRC remains a separate requirement.
"""
import math
from .electrical import number

MIL = .0254
EPS = 1e-6  # mm; coordinate roundoff only


def point_segment(p,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]
    if not dx and not dy: return math.dist(p,a)
    t=max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)))
    return math.dist(p,(a[0]+t*dx,a[1]+t*dy))


def segment_distance(a,b,c,d):
    def cross(p,q,r): return (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
    # End-point distances handle touching and collinear overlap.
    if cross(a,b,c)*cross(a,b,d)<0 and cross(c,d,a)*cross(c,d,b)<0: return 0.0
    return min(point_segment(a,c,d),point_segment(b,c,d),point_segment(c,a,b),point_segment(d,a,b))


def bbox_gap(a,b):
    return math.hypot(max(0,a[0]-b[2],b[0]-a[2]),max(0,a[1]-b[3],b[1]-a[3]))


def segment_box_distance(a,b,rect):
    if rect[0]<=a[0]<=rect[2] and rect[1]<=a[1]<=rect[3]: return 0.0
    if rect[0]<=b[0]<=rect[2] and rect[1]<=b[1]<=rect[3]: return 0.0
    corners=[(rect[0],rect[1]),(rect[2],rect[1]),(rect[2],rect[3]),(rect[0],rect[3])]
    return min(segment_distance(a,b,corners[i],corners[(i+1)%4]) for i in range(4))


def pad_box(pad):
    shape=pad.get('pad')
    if not shape or shape[0] not in ('RECT','RECTANGLE','ELLIPSE','OVAL','OBLONG','REGULAR_POLYGON') or len(shape)<3:
        raise ValueError(f'Unsupported pad shape: {shape}')
    w=number('pad width',shape[1])*MIL;h=number('pad height',shape[2])*MIL
    angle=math.radians(pad.get('rotation',0));c,s=abs(math.cos(angle)),abs(math.sin(angle))
    hx,hy=(w*c+h*s)/2,(w*s+h*c)/2
    x,y=pad['x']*MIL,pad['y']*MIL
    return [x-hx,y-hy,x+hx,y+hy]


def verify_pcb(pcb, expected_nets, constraints, *, allow_vias=False, minimum_width=False):
    width=number('board width',constraints['widthMm']);height=number('board height',constraints['heightMm'])
    clearance=number('clearance',constraints['clearanceMm']);trace_width=number('trace width',constraints['traceWidthMm'])
    edge=number('copper edge margin',constraints.get('copperEdgeMm',.5))
    if pcb.get('units')!='mil' or pcb.get('copperLayers')!=2: raise ValueError('Expected mil geometry and two copper layers')
    component_pad_ids={p['primitiveId'] for p in pcb['componentPads']}
    if (pcb.get('vias') and not allow_vias) or pcb.get('arcs') or any(p['layer'] in (1,2) for p in pcb.get('polylines',[])) or any(p['primitiveId'] not in component_pad_ids for p in pcb.get('pads',[])):
        raise ValueError('QA supports component pads and straight tracks only; unsupported standalone copper requires review')
    parts={c['primitiveId']:c['designator'] for c in pcb['components']}
    required_refs={ref for endpoints in expected_nets.values() for ref,pin in endpoints}
    if not required_refs or set(parts.values())!=required_refs or len(parts)!=len(required_refs): raise ValueError('Unexpected physical inventory')
    pads=pcb['componentPads'];expected={}
    for name,endpoints in expected_nets.items():
        for ref,pin in endpoints:
            if (ref,pin) in expected: raise ValueError('Pin belongs to multiple expected nets')
            expected[(ref,pin)]=name
    actual={};boxes={};issues=[]
    for p in pads:
        key=(parts[p['parentComponentPrimitiveId']],p['padNumber'])
        if key in actual: raise ValueError('Duplicate pad number requires explicit physical-geometry support')
        actual[key]=p['net'];boxes[p['primitiveId']]=pad_box(p)
    if actual!=expected: issues.append({'rule':'PAD_NET_MAP','expected':sorted((r,p,n) for (r,p),n in expected.items()),'actual':sorted((r,p,n) for (r,p),n in actual.items())})
    # Explicit general profile: vias are observed plated annuli, not invented
    # components or endpoints. Original strict profile continues to refuse vias.
    via_nodes=[]
    if allow_vias:
        for via in pcb.get('vias',[]):
            diameter=number('via diameter',via['diameter']);hole=number('via hole',via['holeDiameter'])
            if hole*MIL<.2-EPS or (diameter-hole)*MIL/2<.1-EPS or via['net'] not in expected_nets:
                issues.append({'rule':'VIA_DIMENSIONS_OR_NET','id':via['primitiveId']})
            node={'primitiveId':via['primitiveId'],'net':via['net'],'x':via['x'],'y':via['y'],'layer':12,'pad':['ELLIPSE',diameter,diameter]}
            via_nodes.append(node);boxes[node['primitiveId']]=pad_box(node)
    geometric_pads=pads+via_nodes
    copper=[l for l in pcb['lines'] if l['layer'] in (1,2)]
    outline=list(pcb['boardOutline']['lines'])
    for poly in pcb['boardOutline']['polylines']:
        source=poly['polygon']
        if len(source)<7 or source[2]!='L' or any(not isinstance(x,(int,float)) for x in source[:2]+source[3:]) or len(source[3:])%2:
            raise ValueError('Unsupported outline polygon source; expected closed straight native path')
        points=[source[:2]]+[source[i:i+2] for i in range(3,len(source),2)]
        if points[0]!=points[-1]: raise ValueError('Outline path is not closed')
        outline.extend({'startX':a[0],'startY':a[1],'endX':b[0],'endY':b[1]} for a,b in zip(points,points[1:]))
    if len(outline)!=4 or pcb['boardOutline']['arcs']:
        raise ValueError('Expected four straight outline edges')
    expected_edges={((0.,0.),(width,0.)),((width,0.),(width,height)),((0.,height),(width,height)),((0.,0.),(0.,height))}
    def edge_key(line):
        a=(round(line['startX']*MIL,5),round(line['startY']*MIL,5));b=(round(line['endX']*MIL,5),round(line['endY']*MIL,5))
        return tuple(sorted((a,b)))
    if {edge_key(l) for l in outline}!=expected_edges: issues.append({'rule':'BOARD_OUTLINE_DIMENSIONS'})
    def inside(box): return box[0]>=edge-EPS and box[1]>=edge-EPS and box[2]<=width-edge+EPS and box[3]<=height-edge+EPS
    for p in geometric_pads:
        if not inside(boxes[p['primitiveId']]): issues.append({'rule':'PAD_BOARD_EDGE','pad':p['primitiveId']})
    def layers(p):
        if p['layer'] in (1,2): return {p['layer']}
        if p['layer']==12: return {1,2}
        raise ValueError(f'Unsupported pad layer {p["layer"]}')
    for i,p in enumerate(geometric_pads):
        for q in geometric_pads[i+1:]:
            if p['net']!=q['net'] and layers(p)&layers(q) and bbox_gap(boxes[p['primitiveId']],boxes[q['primitiveId']])<clearance-EPS:
                issues.append({'rule':'PAD_CLEARANCE','pads':[p['primitiveId'],q['primitiveId']]})
    segments=[]
    for line in copper:
        a=(line['startX']*MIL,line['startY']*MIL);b=(line['endX']*MIL,line['endY']*MIL);w=line['lineWidth']*MIL
        if math.dist(a,b)<EPS: issues.append({'rule':'ZERO_TRACK','id':line['primitiveId']})
        if (w<trace_width-1e-5 if minimum_width else abs(w-trace_width)>1e-5): issues.append({'rule':'TRACK_WIDTH','id':line['primitiveId'],'actualMm':w})
        box=[min(a[0],b[0])-w/2,min(a[1],b[1])-w/2,max(a[0],b[0])+w/2,max(a[1],b[1])+w/2]
        if not inside(box): issues.append({'rule':'TRACK_BOARD_EDGE','id':line['primitiveId']})
        if line['net'] not in expected_nets: issues.append({'rule':'UNKNOWN_TRACK_NET','id':line['primitiveId']})
        for p in geometric_pads:
            shape=p['pad']
            # General profile uses the exact observed circle for track clearance;
            # a round pad's bounding-box corner is not copper. Other shapes
            # retain their conservative enclosing boxes. No tolerance increase.
            if allow_vias and shape[0]=='ELLIPSE' and abs(shape[1]-shape[2])<1e-9:
                pad_distance=max(0,point_segment((p['x']*MIL,p['y']*MIL),a,b)-shape[1]*MIL/2)
            else:pad_distance=segment_box_distance(a,b,boxes[p['primitiveId']])
            if p['net']!=line['net'] and line['layer'] in layers(p) and pad_distance-w/2<clearance-EPS:
                issues.append({'rule':'TRACK_PAD_CLEARANCE','track':line['primitiveId'],'pad':p['primitiveId']})
        segments.append((line,a,b,w))
    for i,(l,a,b,w) in enumerate(segments):
        for m,c,d,v in segments[i+1:]:
            if l['net']!=m['net'] and l['layer']==m['layer'] and segment_distance(a,b,c,d)-(w+v)/2<clearance-EPS:
                issues.append({'rule':'TRACK_CLEARANCE','tracks':[l['primitiveId'],m['primitiveId']]})
    # Conductive graph from actual geometry, independent of matching net labels.
    connected={}
    for name,endpoints in expected_nets.items():
        nodes=[p for p in geometric_pads if p['net']==name]
        tracks=[s for s in segments if s[0]['net']==name]
        parent=list(range(len(nodes)+len(tracks)))
        def root(i):
            while parent[i]!=i: i=parent[i]
            return i
        def join(i,j): parent[root(i)]=root(j)
        for i,p in enumerate(nodes):
            center=(p['x']*MIL,p['y']*MIL)
            # Native routing may snap a center to its higher-precision model,
            # while pad getters round to 0.1mil. Prove copper overlap using a
            # conservative circle strictly inside every supported pad shape;
            # do not require the track centerline to hit a rounded pad center.
            inner_radius=min(p['pad'][1:3])*MIL/4
            for j,(line,a,b,w) in enumerate(tracks):
                if line['layer'] in layers(p) and point_segment(center,a,b)<=inner_radius+EPS: join(i,len(nodes)+j)
        for i,(l,a,b,w) in enumerate(tracks):
            for j,(m,c,d,v) in enumerate(tracks):
                if l['layer']==m['layer'] and segment_distance(a,b,c,d)<=EPS: join(len(nodes)+i,len(nodes)+j)
        connected[name]=len([p for p in pads if p['net']==name])==len(endpoints) and bool(nodes) and all(root(i)==root(0) for i in range(len(parent)))
        if not connected[name]: issues.append({'rule':'GEOMETRICALLY_UNROUTED','net':name})
    hole_differences=[{'pad':p['primitiveId'],'componentPadHole':p.get('hole'),'padApiHole':q.get('hole')}
                      for p in pads for q in pcb.get('pads',[]) if p['primitiveId']==q['primitiveId'] and p.get('hole')!=q.get('hole')]
    return {'passed':not issues,'issues':issues,'connectedNets':connected,'componentCount':len(parts),'padCount':len(pads),'trackCount':len(copper),'viaCount':len(via_nodes),'holeReadbackDifferences':hole_differences,
            'constraints':constraints,'coverage':('Rectangular outline; straight two-layer tracks; observed plated vias with hole/annular checks; minimum trace width; exact circular pad/track clearance, other pad/via checks use conservative boxes; actual conductive graph. No pours, curved copper, standalone copper, drill-to-drill or 3D body verification; native DRC required separately.' if allow_vias else 'Rectangular outline; straight tracks; conservatively enclosed component pads; pad connections require centerline entry into a conservative inner pad circle, track junctions use actual centerlines. No arbitrary pours, curved routing, vias, standalone copper or 3D body collision verification; native DRC required separately.')}
