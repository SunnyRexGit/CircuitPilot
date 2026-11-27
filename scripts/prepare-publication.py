"""Prepare a reviewed public worktree; local projects, runtime and full journals stay private."""
from pathlib import Path
import argparse,copy,hashlib,json,shutil,subprocess,zipfile
root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser();parser.add_argument('--destination',required=True);args=parser.parse_args()
out=Path(args.destination).resolve()
assert out!=root and out.is_dir() and (out/'.git').is_file(),'Use a separate existing Git worktree'
remote=subprocess.check_output(['git','-C',str(out),'remote','get-url','origin'],text=True).strip()
assert remote=='https://github.com/SunnyRexGit/CircuitPilot.git'
assert json.loads((root/'package.json').read_text(encoding='utf-8'))['version']=='0.3.3','Review this version-specific publication recipe before another release'
assert not subprocess.check_output(['git','-C',str(out),'status','--porcelain'],text=True).strip(),'Publication target must be clean before copying'
def write(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def pick(value,keys):return {k:copy.deepcopy(value[k]) for k in keys if k in value}
def projection(pcb):
    result=pick(pcb,['units','copperLayers','copperInventory','emptyOfUnsupportedObjects','boardOutline','lines','arcs','polylines','vias'])
    result['components']=[pick(c,['primitiveId','designator','x','y','rotation','layer']) for c in pcb['components']]
    padkeys=['primitiveId','parentComponentPrimitiveId','padNumber','x','y','rotation','net','layer','pad','hole','metallization']
    result['componentPads']=[pick(p,padkeys) for p in pcb['componentPads']]
    result['pads']=[pick(p,padkeys) for p in pcb['pads']]
    result['attributes']=[pick(a,['primitiveId','parentPrimitiveId','key','value','x','y','rotation','layer','fontSize','keyVisible','valueVisible']) for a in pcb['attributes'] if a.get('key')=='Designator']
    return result
public=root/'docs'
records=[]
for name,source,title in [('ne555','complex-555-example','NE555 有源脉冲发生器'),('rc-lowpass','skill-orchestration-example','RC 低通滤波板')]:
    original=root/'deliverables'/source
    state=json.loads((original/'run.json').read_text(encoding='utf-8'))
    is555=name=='ne555'
    r=state if is555 else state['result']
    assert state['status']==('complex-board-live-verified' if is555 else 'simple-board-live-verified')
    native=state['finalNative'] if is555 else r['routed']['native']
    independent=state['finalIndependent'] if is555 else r['routed']['independent']
    persistence=state['persistence'] if is555 else r['routed']['persistence']
    assert native['passed'] and independent['passed'] and persistence['saved'] is True and persistence['readbackMatched'] is True
    final=state['final'] if is555 else r['final']
    expected=state['expectedNets'] if is555 else [{'name':n['name'],'pins':[{'ref':json.loads(p)[0],'pin':json.loads(p)[1]} for p in n['pins']]} for n in r['schematic']['audit']['expected']]
    nets={n['name']:[[p['ref'],p['pin']] for p in n['pins']] for n in expected}
    folder=public/'examples'/name;folder.mkdir(parents=True,exist_ok=True)
    leaves=['pcb.png','schematic.png','gerber.zip','bom.csv','netlist.net']+(['ideal-model.png','ideal-model.csv'] if is555 else [])
    for leaf in leaves:shutil.copyfile(original/leaf,folder/leaf)
    with zipfile.ZipFile(folder/'gerber.zip') as z:assert z.testzip() is None
    observed=projection(final)
    limits=dict(widthMm=50 if is555 else 30,heightMm=35 if is555 else 20,clearanceMm=.254,traceWidthMm=.254 if is555 else .3,copperEdgeMm=.5)
    data=dict(pcb=observed,expectedNets=nets,constraints=limits)
    write(folder/'pcb-check-input.json',data)
    counts=dict(components=len(final['components']),pads=len(final['componentPads']),nets=len(nets),tracks=sum(t['layer'] in (1,2) for t in final['lines']),vias=len(final['vias']))
    calc=state['calculation'] if is555 else r['plan']['calculations']
    evidence=dict(schemaVersion='1.0',title=title,verifiedOn='2026-11-27',connectorVersion='0.3.3' if is555 else '0.3.2',editorVersion='4.1.78',status='live-verified',hardwareVerified=False,
        publicationScope='Derived evidence and geometry projection for this example only. Fields retained unchanged; project/document IDs, library metadata, local paths and unrelated Boards omitted. Full local journals and multi-board project are not published.',
        counts=counts,calculation=calc,schematicGraph=r['schematic']['audit'],schematicNativeDrc=r['schematic']['checks'],
        schematicPersistence=pick(r['schematic']['persistence'],['saved','reloaded','readbackMatched','coverage']),nativePcbDrc=native,
        pcbPersistence=pick(persistence,['saved','reloaded','readbackMatched','coverage']),independentPcb=pick(independent,['passed','issues','connectedNets','componentCount','padCount','trackCount','viaCount','constraints','coverage']),
        sourceSha256={'local-run.json':sha(original/'run.json'),'local-final-pcb.json':sha(original/'final-pcb.json')})
    if is555:
        evidence['nativeRoutingResult']=state['routing']['result']
        evidence['decouplingPadDistancesMm']=pick(state['optimization'],['supplyPadDistanceMm','returnPadDistanceMm','distanceLimitMm'])
        evidence['recoveryNotes']=['Initial placement/property update failed; actual inventory was read and the same generated Board was resumed.',
            'A final pin was initially absent from immediate readback; subsequent fresh complete graphs matched without redrawing.',
            'Circular pad clearance was re-evaluated using the observed circle; real violations still fail regression tests.',
            'C3 placement was improved. A failed first persistence checkpoint was preserved; after native short-segment cleanup one long track endpoint was corrected by 0.01mil from an independently checked candidate. Final native DRC, geometry and a new save/reload checkpoint passed.']
    write(folder/'acceptance.json',evidence)
    text=f'''# {title}

2026-11-27 在嘉立创专业版 4.1.78 验证；Connector {evidence['connectorVersion']}。本例为真实绘图结果。

> {state['description']}

| 项目 | 结果 |
|---|---|
| 板尺寸 | {limits['widthMm']}×{limits['heightMm']}mm，双层 |
| 规模 | {counts['components']} 器件、{counts['pads']} 焊盘、{counts['nets']} 网络 |
| 实际布线 | {counts['tracks']} 段铜线、{counts['vias']} 过孔 |
| 原理图 | 完整物理脚网络、原生检查、保存重载通过 |
| PCB | 独立实际铜线/过孔检查、原生 DRC、最终保存重载通过 |

![实际 PCB](pcb.png)

## 实际原理图

![嘉立创原生原理图导出](schematic.png)

主智能体规划任务 → 读取规划/选型/EDA/复核技能 → 查验真实 MPN、封装和物理脚 → typed API 执行 → 按实际结果纠错 → 复核并导出。读取技能文件本身不算完成技能执行。

原生导入按用户选择手动确认，其他步骤通过工具执行。本例经过恢复和修正，不宣称一次无人干预成功。未进行制板、焊接或硬件功能/EMC测试。

## 文件与复核

- [Gerber](gerber.zip)、[BOM](bom.csv)、[原生网表](netlist.net)
- [验收证据摘录](acceptance.json)、[观测 PCB 投影与完整目标网图](pcb-check-input.json)、[文件哈希](manifest.json)
- 在仓库根目录运行 `python scripts/check-public-examples.py`，独立检查公开数据及哈希。它不重新运行 EDA；原生 DRC 和保存重载在此保存为历史现场证据。

公开几何是实际快照的字段投影，未替换坐标或重画截图。完整原生工程含其他 Board，本机 Token、路径、完整日志和整项目文件未放入公开包。原始本地证据 SHA256 保存在 acceptance.json 中用于来源核对。
'''
    if is555:
        text+='''
## 理想分析模型

RA=10kΩ、RB=68kΩ、C=10nF；采用 `T=ln(2)×(RA+2RB)×C`，约 988.15Hz，占空比 53.42%。仅计 1% 电阻和 5% 定时电容公差时约 931.8–1050.7Hz，未计芯片误差、温漂、供电和负载影响。

![理想稳态 RC 模型，非 SPICE 或实测](ideal-model.png)

[模型 CSV](ideal-model.csv) · [TI NE555 数据手册](https://www.ti.com/lit/ds/symlink/ne555.pdf)

J1：1脚5V、2脚GND；J2：1脚OUT、2脚GND，仅接高阻仪器。D2为电源灯；D1在输出低电平时亮，1kHz下显示平均亮度。

实际复核后调整了 C3，供电/回流焊盘到 U1 对应脚的直线距离均约 5.9mm；该距离不是实际铜线路径长度。首次保存曾清理极短线段，按失败记录并检查新候选后修正一条长线端点，最终完成稳定保存重载；未关闭检查规则或把原失败改为通过。
'''
    else:text+='\n10kΩ 与 10nF 的理想截止频率约 1.592kHz。模型假设低阻信号源、高阻负载；不是实测频率响应。\n'
    write(folder/'README.md',text)
    manifest={p.name:dict(bytes=p.stat().st_size,sha256=sha(p)) for p in folder.iterdir() if p.is_file() and p.name!='manifest.json'}
    write(folder/'manifest.json',manifest);records.append(dict(name=name,**counts))
downloads=public/'downloads';downloads.mkdir(exist_ok=True)
shutil.copyfile(root/'artifacts'/'CircuitPilot-0.3.3.eext',downloads/'CircuitPilot-0.3.3.eext')
archive=downloads/'CircuitPilot-NE555-public-example.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
    for p in sorted((public/'examples'/'ne555').iterdir()):
        if p.is_file():z.write(p,'ne555/'+p.name)
write(downloads/'SHA256SUMS.txt',''.join(f'{sha(p)}  {p.name}\n' for p in sorted(downloads.iterdir()) if p.name!='SHA256SUMS.txt'))
write(downloads/'README.md','# 下载\n\n- [CircuitPilot 0.3.3 扩展](CircuitPilot-0.3.3.eext)\n- [NE555 公开示例包](CircuitPilot-NE555-public-example.zip)\n- [SHA256](SHA256SUMS.txt)\n\n示例包包含新板图面、Gerber、BOM、网表、观测投影及验收证据摘录，不包含其他 Board 或本机配置。\n')
write(public/'examples'/'README.md','# 已验证示例\n\n- [NE555 有源脉冲发生器](ne555/README.md)：13 器件，双层，78 段铜线、3 过孔。\n- [RC 低通板](rc-lowpass/README.md)：4 器件，双层，22 段铜线。\n\n软件现场验收通过，均未做硬件实测。原生导入由用户确认。\n')
# Copy only software/public documentation. No recursive move/delete is used.
top=['README.md','ARCHITECTURE.md','CHANGELOG.md','SOURCES.md','LICENSE','THIRD_PARTY_NOTICES.md','package.json','package-lock.json','tsconfig.json','.gitignore','.gitattributes']
for name in top:shutil.copyfile(root/name,out/name)
for name in ['src','engine','tests','schemas','examples','connector','skills','docs','.github']:
    for p in (root/name).rglob('*'):
        if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc':
            target=out/p.relative_to(root);target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(p,target)
excluded={'open-divider-import.mjs','boost-course-document.py','package-boost-course.py','boost-live-audit.mjs','boost-widen-power.mjs','boost-restore-power.mjs','normalize-boost-wires.mjs','restore-net-snapshot.mjs','inspect-simple-netlist.mjs','repair-simple-pin-grid.mjs','reconcile-simple-reference.mjs','finish-simple-board.mjs'}
for p in (root/'scripts').iterdir():
    if p.is_file() and p.name not in excluded:shutil.copyfile(p,out/'scripts'/p.name)
write(out/'STATUS.md','''# 当前状态：0.3.3

2026-11-27，Windows / 嘉立创专业版 4.1.78。

主智能体由 Codex 等宿主模型承担：理解需求、规划任务、加载实际技能、调用 typed 工具并根据回读结果修正。当前已登记 planning/electrical/eda/review 与可用的宿主 easyeda-agent；规划或技能加载不等于执行成功。

| 现场示例 | 软件验收 |
|---|---|
| NE555 脉冲发生器 | 13器件、32焊盘、8网；78段铜线、3过孔；原理图、独立几何/连通、原生DRC和最终保存重载通过 |
| RC低通板 | 4器件、8焊盘、22段铜线；原理图、独立几何/连通、原生DRC和保存重载通过 |

完整回归：69项TypeScript、45项Python通过。公开示例可以离线复核，见 docs/examples 和 NATIVE_ACCEPTANCE.md。原生导入仍需按用户选择确认；未做硬件实测，未声称任意复杂电路或整个课程项目已自动验收。分压实验仍有原生网表一致性问题，未列为通过示例。MCU/复杂电源可由宿主规划，不代表已有通用自动执行验收。
''')
write(out/'NATIVE_ACCEPTANCE.md','''# 现场软件验收范围

2026-11-27，本机嘉立创专业版4.1.78。图面来自官方画布导出，公开几何是实际观测字段的投影，没有用示意封装替代。

| 案例 | 结果与证据 |
|---|---|
| NE555 / Connector0.3.3 | 13器件、32焊盘、8网络；78段铜线、3过孔；完整原理图、原生检查、独立铜线/过孔几何与连通、最终保存重载通过。[证据](docs/examples/ne555/acceptance.json) |
| RC / Connector0.3.2 | 4器件、8焊盘、22段铜线；完整原理图、独立铜线/几何、原生DRC和保存重载通过。[证据](docs/examples/rc-lowpass/acceptance.json) |

原生导入由用户手动确认。实例经过恢复和改进，不是一次无人干预成功。NE555 中的属性更新和引脚延迟回读问题通过实际观察后恢复；圆焊盘采用真实圆形距离检查，真实违规仍被测试拒绝。调整了去耦位置。首次保存清理极短铜线段时检查明确失败，回读新候选并修正一条长线端点后，再完成独立检查、原生DRC与新的稳定保存重载；没有把失败改写为通过或关闭规则。

独立检查覆盖矩形板框、完整目标焊盘图、直线双层铜线、实际过孔孔径/环宽和几何连通；不覆盖铺铜、曲线、钻孔间距或3D碰撞，原生DRC另行执行。原生Pad API与组件焊盘getter的孔径/坐标差异按明确规则交叉核对，完整原始差异留在本机。

公开 acceptance.json 为证据摘录，pcb-check-input.json 为明确标注的实际字段投影；完整本机日志、路径、Token及含其他Board的整项目文件没有公开。可运行 python scripts/check-public-examples.py 复核公开文件哈希与独立几何，该操作不重新运行EDA。

69项TypeScript、45项Python测试通过。理想RC模型不是SPICE或测量；未进行制造、焊接、功能、温升、EMC或批量认证。分压实验仍未解除原生网表一致性错误，不作为通过案例。
''')
write(out/'AGENT_IMPROVEMENTS.md','# 智能体改进\n\n0.3.3 将通用需求规划、实际技能加载与 typed 执行连接起来。确定性 LED/分压/RC 解析器作为可选执行器；宿主可依据显式完整物理脚图完成其他拓扑，本次 NE555 实例已验证。\n\n新增具名引脚短桩、原生双层布线与实际铜线/过孔独立复核；保留错误、实际回读后修正，并要求稳定保存重载。范围与证据见 [ARCHITECTURE.md](ARCHITECTURE.md)、[NATIVE_ACCEPTANCE.md](NATIVE_ACCEPTANCE.md) 和 [示例](docs/examples/README.md)。\n')
print(json.dumps(dict(destination=str(out),examples=records,excludedLocalArtifacts=True),ensure_ascii=True))
