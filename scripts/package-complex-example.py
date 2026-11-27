"""Package the real NE555 run, native drawings and a clearly labeled analytical model."""
from pathlib import Path
import csv
import hashlib
import html
import json
import math
import zipfile

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

root=Path(__file__).resolve().parents[1]
folder=root/'deliverables'/'complex-555-example'
s=json.loads((folder/'run.json').read_text(encoding='utf-8'))
passed=s['status']=='complex-board-live-verified'
c=s['calculation']
if passed:
    assert s['finalNative']['passed'] and s['finalIndependent']['passed']
    assert s['persistence']['saved'] is True and s['persistence']['readbackMatched'] is True
    assert s['schematic']['audit']['passed'] and s['schematic']['checks']['passed']
    with zipfile.ZipFile(folder/'gerber.zip') as z:
        assert z.testzip() is None
    # Evaluate both actual persistence snapshots, so a later placement fix
    # cannot inherit the old layout's two checks.
    def layout_snapshot(snapshot):
        pads=snapshot.get('componentPads',snapshot.get('pads',[]));boxes=[];issues=[]
        for component in snapshot['components']:
            pp=[p for p in pads if p['parentComponentPrimitiveId']==component['primitiveId']]
            x=sum(p['x'] for p in pp)/len(pp)*.0254;y=sum(p['y'] for p in pp)/len(pp)*.0254
            hx,hy=(6,5) if component['designator']=='U1' else (5,5) if component['designator'].startswith('J') else (2,2)
            b=dict(ref=component['designator'],minX=x-hx,maxX=x+hx,minY=y-hy,maxY=y+hy);boxes.append(b)
            if b['minX']<.5 or b['minY']<.5 or b['maxX']>49.5 or b['maxY']>34.5:issues.append({'rule':'EDGE','ref':b['ref']})
        for i,a in enumerate(boxes):
            for b in boxes[i+1:]:
                gap=math.hypot(max(0,a['minX']-b['maxX'],b['minX']-a['maxX']),max(0,a['minY']-b['maxY'],b['minY']-a['maxY']))
                if gap<.49:issues.append({'rule':'ENVELOPE','refs':[a['ref'],b['ref']]})
        return dict(passed=not issues,issues=issues,boxes=boxes)
    persistence=s['persistence']
    before=persistence.get('before',persistence.get('authoritativeBefore'))
    after=persistence.get('after',persistence.get('authoritativeAfter'))
    final_layout=dict(first=layout_snapshot(before),second=layout_snapshot(after),saved=persistence['saved'],readbackMatched=persistence['readbackMatched'],source='Final native persistence before/after snapshots; evaluated after the C3 optimization')
    assert final_layout['first']['passed'] and final_layout['second']['passed']
    (folder/'layout-final-review.json').write_text(json.dumps(final_layout,ensure_ascii=False,indent=2),encoding='utf-8')
period=1/c['frequencyHz'];high=c['highSeconds'];vcc=5
samples=[]
for i in range(3001):
    t=4*period*i/3000;phase=t%period
    capacitor=vcc*(1-(2/3)*math.exp(-phase/((c['raOhm']+c['rbOhm'])*c['cFarad']))) if phase<high else 2*vcc/3*math.exp(-(phase-high)/(c['rbOhm']*c['cFarad']))
    samples.append((t*1000,5 if phase<high else 0,capacitor))
with (folder/'ideal-model.csv').open('w',newline='',encoding='utf-8') as f:
    w=csv.writer(f);w.writerow(['time_ms','ideal_output_V','ideal_timing_capacitor_V']);w.writerows(samples)
fig,ax=plt.subplots(2,1,figsize=(10,5.3),sharex=True,layout='constrained')
ax[0].plot([p[0] for p in samples],[p[1] for p in samples],color='#1d6b87',lw=1.8)
ax[1].plot([p[0] for p in samples],[p[2] for p in samples],color='#d98621',lw=1.8)
for a in ax:a.grid(alpha=.22);a.set_ylabel('Voltage (V)')
ax[0].set_ylim(-.2,5.6);ax[0].set_title(f'Ideal steady-state RC model: {c["frequencyHz"]:.1f} Hz, duty {100*c["duty"]:.2f}%')
ax[1].axhline(5/3,ls='--',lw=.8,color='#888');ax[1].axhline(10/3,ls='--',lw=.8,color='#888');ax[1].set_xlabel('Time (ms)')
fig.suptitle('Analytical model only - not SPICE or measured waveforms',fontsize=10,color='#586570')
fig.savefig(folder/'ideal-model.png',dpi=160);plt.close(fig)
checks={
 '原理图完整物理脚网络':s.get('schematic',{}).get('audit',{}).get('passed'),
 '原理图原生检查':s.get('schematic',{}).get('checks',{}).get('passed'),
 '原理图保存重载':s.get('schematic',{}).get('persistence',{}).get('readbackMatched'),
 '两轮装配包络':final_layout['first']['passed'] and final_layout['second']['passed'] if passed else False,
 '实际铜线/过孔独立几何':s.get('finalIndependent',{}).get('passed'),
 'PCB原生DRC':s.get('finalNative',{}).get('passed'),
 'PCB保存及重载匹配':s.get('persistence',{}).get('saved') is True and s.get('persistence',{}).get('readbackMatched') is True,
}
summary={'status':s['status'],'description':s['description'],'board':s.get('board',{}).get('name'),'calculation':c,'checks':checks,'hardwareVerified':False,'nativeImport':'manual user confirmation','decoupling':s.get('optimization'),'junctionRepair':{'status':s.get('junctionRepair',{}).get('status'),'gapMil':s.get('junctionRepair',{}).get('gapMil')}}
if passed:
    summary.update(components=len(s['final']['components']),pads=len(s['final']['componentPads']),tracks=sum(x['layer'] in (1,2) for x in s['final']['lines']),vias=len(s['final']['vias']))
(folder/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
esc=html.escape
rows=''.join(f'<tr><td>{esc(p["ref"])}</td><td>{esc(p["mpn"])}</td><td>{esc(p.get("value",""))}</td><td>{esc(", ".join(k+":"+v for k,v in p["pins"].items()))}</td></tr>' for p in s['parts'])
checkrows=''.join(f'<tr><td>{esc(k)}</td><td>{"通过" if v is True else "尚未通过"}</td></tr>' for k,v in checks.items())
calls=''.join(f'<tr><td>{esc(e["skill"])}</td><td><code>{esc(e["name"])}</code></td><td>{esc(e["status"])}</td></tr>' for e in s['journal'])
images=''.join(f'<figure><img src="{leaf}" alt="{title}"><figcaption>{title}；嘉立创官方画布原图</figcaption></figure>' for leaf,title in [('schematic.png','实际原理图'),('pcb.png','实际PCB')] if (folder/leaf).exists())
links=' '.join(f'<a href="{name}">{label}</a>' for name,label in [('project.epro2','原生工程'),('gerber.zip','Gerber'),('bom.csv','BOM'),('netlist.net','网表'),('summary.json','验收摘要'),('run.json','完整原始回执'),('ideal-model.csv','理想模型CSV')] if (folder/name).exists())
status='整板软件验收通过' if passed else '原生导入待完成' if s['status']=='awaiting-native-import' else '执行中或需修复'
page='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CircuitPilot NE555复杂示例</title><style>body{font:16px/1.7 system-ui,sans-serif;background:#f4f7fa;color:#203545;max-width:1180px;margin:35px auto;padding:0 22px}h1{line-height:1.3}h2{margin-top:0}.panel{background:white;border:1px solid #d7e1e8;border-radius:14px;padding:23px;margin:22px 0}.badge{display:inline-block;background:#dfefe9;color:#205b49;border-radius:20px;padding:5px 14px;font-weight:bold}table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:9px;text-align:left;border-bottom:1px solid #dfe7ec;vertical-align:top}code{font-size:13px;overflow-wrap:anywhere}.scroll{overflow:auto}img{width:100%;border:1px solid #dce4ea}figure{margin:24px 0}figcaption,.muted{font-size:14px;color:#587080}a{color:#176b78;display:inline-block;margin:7px 10px 7px 0}.flow{font-weight:bold;color:#126f6c}footer{margin:30px 0;font-size:14px;color:#5d6e7a}@media(max-width:600px){body{padding:0 14px}.panel{padding:15px}h1{font-size:26px}}</style><p class="flow">CIRCUITPILOT · ACTIVE CIRCUIT EXAMPLE</p><h1>13 器件 NE555 脉冲发生器</h1>'''
page+=f'<span class="badge">{status}</span><section class="panel"><h2>从需求到专业技能</h2><p>{esc(s["description"])}</p><p class="flow">主智能体规划 → 电气计算和真实选型 → EDA接线/布局/双层布线 → 独立复核与原生验收</p><p>新建目标：{esc(s.get("board",{}).get("name","未创建"))}，没有用四器件RC模板替代本需求。原生导入由用户手动确认。</p><p>定时网络 RA=10kΩ、RB=68kΩ、C=10nF；理想频率 {c["frequencyHz"]:.2f}Hz，占空比 {100*c["duty"]:.2f}%。仅计电阻/电容公差的区间为 {c["frequencyMinHz"]:.1f}–{c["frequencyMaxHz"]:.1f}Hz，未计芯片误差及温漂。</p><p>J1：1脚5V、2脚GND；J2：1脚OUT、2脚GND，仅接高阻仪器。D2为电源灯；D1在输出低电平时亮，1kHz下显示平均亮度。</p><p><a href="https://www.ti.com/lit/ds/symlink/ne555.pdf">TI NE555 数据手册</a></p></section>'
page+=images
if s.get('optimization'):
    opt=s['optimization']
    page+=f'<section class="panel"><h2>实际复核后的改进</h2><p>C3 去耦电容调整后，供电/回流焊盘到 U1 对应脚的直线距离分别约 {opt["supplyPadDistanceMm"]:.2f}mm、{opt["returnPadDistanceMm"]:.2f}mm。它们是焊盘间几何距离，不是铜线长度或实测指标。</p><p>原生首次保存清理极短线段，首次持久化检查按失败保留。对回读后的候选重新检查，并对一条长铜线端点作出经完整离线几何验证的修正，最终原生 DRC、独立检查和新保存重载全部通过；未关闭规则或把原失败改为通过。</p></section>'
page+='<section class="panel"><h2>理想模型输出</h2><p>以下为稳态RC充放电分析计算，不是SPICE或实物测量；输出电平按理想0/5V绘制。</p><img src="ideal-model.png" alt="理想分析模型"></section>'
page+=f'<section class="panel"><h2>实际验收与交付</h2><table>{checkrows}</table><p>{links}</p></section><details class="panel"><summary>器件及完整物理脚分配</summary><div class="scroll"><table><tr><th>位号</th><th>真实MPN</th><th>数值</th><th>物理脚网络</th></tr>{rows}</table></div></details><details class="panel"><summary>实际技能与工具调用记录</summary><div class="scroll"><table>{calls}</table></div></details><footer>保留原始失败及恢复记录；命令受理不代表绘图或验收完成。未进行样板生产、功能、温升或EMC实测。原生工程包含同项目其他Board，请定位本例目标。</footer></html>'
(folder/'index.html').write_text(page,encoding='utf-8')
(folder/'README.md').write_text(f'# NE555技能协作示例\n\n{s["description"]}\n\n状态：{status}。打开index.html查看实际原理图、PCB、技能调用和验收。\n\nideal-model为理想稳态RC分析模型，不是SPICE或测量。run.json保留全部原始回执及恢复记录；原生工程还包含其他Board。\n',encoding='utf-8')
manifest={p.name:{'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in folder.iterdir() if p.is_file() and p.name!='manifest.json'}
(folder/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
out=root/'artifacts'/'CircuitPilot-NE555-complex-example.zip'
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for p in sorted(folder.iterdir()):
        if p.is_file():z.write(p,'NE555-example/'+p.name)
with zipfile.ZipFile(out) as z:assert z.testzip() is None
print(json.dumps(summary,ensure_ascii=True));print(f'{out.name}: {out.stat().st_size} bytes')
