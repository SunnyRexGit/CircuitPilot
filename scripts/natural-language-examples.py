"""Generate three reproducible NL outputs. PCB geometry is an illustrative
candidate, not observed library footprints or native EDA/Gerber evidence.
"""
import html
import json
import sys
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle,Polygon
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'engine'))
from circuitpilot.intent import plan_description
from circuitpilot.pcb_qa import verify_pcb,MIL
from circuitpilot.pcb_route import plan_pcb_routes

EXAMPLES=[('led','5V供电，LED指示灯，电流上限5mA，30x20mm双层板'),
          ('divider','5V输入，上臂10kohm下臂18kohm分压，ADC上限3.3V，30x20mm双层板'),
          ('rc_lowpass','3.3V信号，1kHz RC低通，R为1kohm，C为160nF，30x20mm双层板')]
OUT=ROOT/'deliverables/natural-language-examples';OUT.mkdir(parents=True,exist_ok=True)

def candidate(intent):
    led=intent['family']=='led';shunt='LED1' if led else 'R2' if intent['family']=='divider' else 'C1'
    roles={p['ref']:{role:str(i+1) for i,role in enumerate(p['pinRoles'])} for p in intent['components']}
    nets={n['name']:[(p['ref'],roles[p['ref']][p['role']]) for p in n['pins']] for n in intent['nets']}
    pin_nets={(r,p):n for n,ends in nets.items() for r,p in ends}
    pos=[('J1','1',4,12.5),('J1','2',4,10),('R1','1',10,14),('R1','2',12,14),
         (shunt,'1',18 if not led else 22,14),(shunt,'2',20 if not led else 24,14)]
    if not led:pos += [('J2','1',26,12.5),('J2','2',26,10)]
    pads=[dict(primitiveId=r+p,parentComponentPrimitiveId=r,padNumber=p,net=pin_nets[(r,p)],layer=12 if r.startswith('J') else 1,
               x=x/MIL,y=y/MIL,rotation=0,pad=['RECT',1/MIL,1/MIL,0]) for r,p,x,y in pos]
    paths=[('VIN',[(4,12.5),(4,14),(10,14)])]
    if led:paths += [('LED_A',[(12,14),(22,14)]),('GND',[(24,14),(26,14),(26,4),(4,4),(4,10)])]
    else:
        signal='ADC' if intent['family']=='divider' else 'FILTERED'
        paths += [(signal,[(12,14),(18,14)]),(signal,[(18,14),(18,17),(26,17),(26,12.5)]),
                  ('GND',[(20,14),(22,14),(22,6),(4,6),(4,10)]),('GND',[(22,6),(26,6),(26,10)])]
    def line(n,a,b,layer=1):return dict(primitiveId=f'{n}:{a}:{b}',net=n,layer=layer,lineWidth=.3/MIL,startX=a[0]/MIL,startY=a[1]/MIL,endX=b[0]/MIL,endY=b[1]/MIL)
    tracks=[line(n,a,b) for n,path in paths for a,b in zip(path,path[1:])]
    corners=[(0,0),(30,0),(30,20),(0,20)];outline=[line('',corners[i],corners[(i+1)%4],11) for i in range(4)]
    pcb=dict(units='mil',copperLayers=2,components=[dict(primitiveId=p['ref'],designator=p['ref']) for p in intent['components']],
             componentPads=pads,pads=[],lines=tracks+outline,boardOutline=dict(lines=outline,arcs=[],polylines=[]),arcs=[],polylines=[],vias=[])
    limits=dict(widthMm=30,heightMm=20,clearanceMm=.2,traceWidthMm=.3,copperEdgeMm=.5)
    pcb['lines']=outline
    routed=plan_pcb_routes(dict(pcb=pcb,expectedNets=nets,constraints=limits))
    assert routed['readyToApply'],routed
    pcb['lines']=outline+routed['tracks']
    paths=[(l['net'],[(l['startX']*MIL,l['startY']*MIL),(l['endX']*MIL,l['endY']*MIL)]) for l in routed['tracks']]
    qa=verify_pcb(pcb,nets,limits)
    return dict(status='illustrative-candidate',footprintSource='Illustrative rectangular pads, not real library footprint geometry',
                nativeEdaVerified=False,manufacturingReady=False,pcb=pcb,expectedNets=nets,geometryChecks=qa),paths,pos

def render(name,plan,board,paths,pos):
    fig,(a,b)=plt.subplots(1,2,figsize=(12,4.3),layout='constrained')
    a.set_title('Logical schematic');a.set_xlim(0,10);a.set_ylim(0,6);a.axis('off')
    led=name=='led';shunt='LED1' if led else 'R2' if name=='divider' else 'C1'
    def wire(points):a.plot(*zip(*points),color='#263445',lw=1.7)
    wire([(1,4),(3,4)]);wire([(4,4),(6,4)]);wire([(6,4),(6,3.2)]);wire([(6,2.2),(6,1.5),(1,1.5)])
    a.add_patch(Rectangle((3,3.7),1,.6,fill=False,lw=1.7));a.text(3.5,4.45,'R1',ha='center')
    value=next(p for p in plan['intent']['components'] if p['ref']=='R1')['value']['ohm'];a.text(3.5,3.2,f'{value:g} ohm',ha='center')
    if name=='rc_lowpass':
        wire([(5.6,3.2),(6.4,3.2)]);wire([(5.6,2.9),(6.4,2.9)]);wire([(6,2.9),(6,2.2)])
    elif led:
        wire([(6,3.2),(6,3.1)]);a.add_patch(Polygon([(5.7,3.1),(6.3,3.1),(6,2.5)],fill=False,lw=1.7));wire([(5.65,2.45),(6.35,2.45)]);wire([(6,2.45),(6,2.2)])
        for dy in (0,.3):a.annotate('',xy=(7,3.4+dy),xytext=(6.55,3.0+dy),arrowprops=dict(arrowstyle='->',lw=1))
    else:a.add_patch(Rectangle((5.7,2.2),.6,1,fill=False,lw=1.7))
    a.text(6.6,2.7,shunt,va='center')
    if not led:
        value=next(p for p in plan['intent']['components'] if p['ref']==shunt)['value']
        a.text(6.6,2.25,f"{value['ohm']:g} ohm" if 'ohm' in value else f"{value['farad']*1e9:g} nF",fontsize=9)
        a.plot([6],[4],'o',color='#263445',ms=4)
    a.text(1,4.4,'J1.1 / VIN');a.text(1,1.0,'J1.2 / GND')
    if not led:wire([(6,4),(8.5,4)]);wire([(6,1.5),(8.5,1.5)]);a.text(8,4.4,'J2.1');a.text(8,1.0,'J2.2')
    else:a.text(6.6,2.25,'A above / K below',fontsize=8)
    a.text(.3,.15,'Logical roles; actual library pin mapping must be reviewed.',fontsize=8,color='#805200')
    b.set_title('PCB geometry candidate 30 x 20 mm');b.add_patch(Rectangle((0,0),30,20,fill=False,lw=2,color='#244b4c'))
    colors={'VIN':'#c64438','GND':'#244c8a','LED_A':'#bd7a10','ADC':'#bd7a10','FILTERED':'#bd7a10'}
    for n,path in paths:b.plot(*zip(*path),lw=3,color=colors[n],label=n)
    for r,p,x,y in pos:b.add_patch(Rectangle((x-.5,y-.5),1,1,facecolor='#e7bf65',edgecolor='#644b1c'));b.text(x,y-.95,p,fontsize=7,ha='center')
    for r in dict.fromkeys(x[0] for x in pos):
        pts=[(x,y) for ref,p,x,y in pos if ref==r];x=sum(t[0] for t in pts)/len(pts);y=sum(t[1] for t in pts)/len(pts);b.text(x,y+1.2,r,ha='center',fontsize=9)
    handles,labels=b.get_legend_handles_labels();unique=dict(zip(labels,handles));b.legend(unique.values(),unique.keys(),loc='lower right',fontsize=8)
    b.set(xlim=(-1,31),ylim=(-1,21),xlabel='mm',ylabel='mm');b.set_aspect('equal');b.grid(alpha=.1)
    fig.suptitle(f'{name} | intent checks and illustrative geometry passed | NOT native EDA or manufacture proof',fontsize=11)
    fig.savefig(OUT/name/'preview.png',dpi=160);fig.savefig(OUT/name/'preview.svg');plt.close(fig)

cards=[];summary=[]
for name,prompt in EXAMPLES:
    folder=OUT/name;folder.mkdir(exist_ok=True)
    plan=plan_description(dict(description=prompt));assert plan['readyForLibraryBinding'],plan
    board,paths,pos=candidate(plan['intent']);assert board['geometryChecks']['passed'],board['geometryChecks']
    (folder/'intent.json').write_text(json.dumps(plan,ensure_ascii=False,indent=2),encoding='utf-8')
    (folder/'pcb-candidate.json').write_text(json.dumps(board,ensure_ascii=False,indent=2),encoding='utf-8')
    render(name,plan,board,paths,pos)
    summary.append(dict(name=name,prompt=prompt,calculations=plan['calculations'],intentValidated=True,
                        illustrativeGeometryPassed=True,nativeEdaVerified=False,manufacturingReady=False))
    cards.append(f'<article><h2>{html.escape(name)}</h2><p>{html.escape(prompt)}</p><img src="{name}/preview.png"><pre>{html.escape(json.dumps(plan["calculations"],ensure_ascii=False,indent=2))}</pre><a href="{name}/intent.json">意图 JSON</a> · <a href="{name}/pcb-candidate.json">PCB 候选与检查</a></article>')
(OUT/'results.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
(OUT/'index.html').write_text('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CircuitPilot 自然语言输出</title><style>body{font:16px system-ui;max-width:1200px;margin:35px auto;padding:0 20px;color:#223}article{padding:20px 0;border-bottom:1px solid #ccc}img{width:100%}pre{background:#f4f6f8;padding:15px;overflow:auto}a{color:#246}</style><h1>CircuitPilot 自然语言输出案例</h1><p>真实运行新的自然语言规划器，逐项计算并核对完整网络和示意铜线几何。图片使用示意焊盘，尚未绑定真实封装，未在嘉立创新建这些板，也不是 Gerber 或制造文件。</p>'+''.join(cards)+'</html>',encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False,indent=2))
