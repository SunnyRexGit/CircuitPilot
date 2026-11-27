"""Render a single real skill/EDA run without changing any native observations."""
from pathlib import Path
import hashlib
import html
import json
import zipfile

root = Path(__file__).resolve().parents[1]
folder = root / 'deliverables' / 'skill-orchestration-example'
state = json.loads((folder / 'run.json').read_text(encoding='utf-8'))
result = state.get('result', {})
verified = state.get('status') == 'simple-board-live-verified'
review = state.get('review', {})
if verified:
    assert review.get('status') == 'verified' and all(review['checks'].values())
    with zipfile.ZipFile(folder / 'gerber.zip') as archive:
        assert archive.testzip() is None
calc = state.get('calculation', {}).get('calculations', {})
board = result.get('board', {})
summary = {
    'description': state['description'], 'status': state['status'],
    'createdAt': state['createdAt'], 'board': board.get('name'),
    'pcbUuid': board.get('pcb', {}).get('uuid'),
    'calculation': calc, 'review': review,
    'hardwareVerified': False, 'nativeImport': 'user-manual-confirmation',
    'provenance': 'New independent board created for this example; native outputs and original MCP responses preserved in run.json.',
}
if verified:
    final = result['final']
    summary.update(components=len(final['components']), pads=len(final['componentPads']),
                   tracks=sum(line['layer'] in (1, 2) for line in final['lines']))
(folder / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
esc = html.escape
status = '整板软件验收通过' if verified else '原生导入尚未完成，需先确认窗口' if state['status'] == 'awaiting-native-import' else '执行中或待排查'
steps = [
    ('主智能体规划', '解析供电、接口、尺寸与精度；输出任务依赖和返工阶段。', 'plan_board_workflow'),
    ('选择并加载技能', '读取 planning、electrical、eda、review 及本机 easyeda-agent 的实际说明。', 'list_board_skills / load_board_skill'),
    ('计算与真实选型', '低阻信号源、高阻负载模型；核对真实 MPN、封装与引脚。', 'plan_from_description / auto_design_simple_board apply=false'),
    ('EDA 执行', '独立新建 Board；绘制、逐脚对账；原生导入后布局和布线。', 'auto_design_simple_board apply=true'),
    ('复核与交付', '逐项检查真实回执；通过才导出工程、Gerber、BOM、网表及原生图面。', '原生 DRC / 独立几何 / save→reload→readback'),
]
cards = ''.join(f'<li><span class="num">{i}</span><div><h3>{esc(title)}</h3><p>{esc(detail)}</p><code>{esc(tool)}</code></div></li>' for i, (title, detail, tool) in enumerate(steps, 1))
call_rows = []
for entry in state['journal']:
    response = entry.get('response', {})
    output = response.get('structuredContent', {}).get('result', {})
    detail = {k: v for k, v in output.items() if k in ('status', 'skillId', 'instructionsLoaded', 'executionCompleted')} if isinstance(output, dict) else {'registeredSkills': len(output)}
    call_rows.append(f'<tr><td>{esc(entry["skill"])}</td><td><code>{esc(entry["tool"])}</code></td><td>{esc(entry["status"])}</td><td>{esc(json.dumps(detail, ensure_ascii=False))}</td></tr>')
check_labels = {'schematicGraph': '原理图完整物理脚网络', 'schematicNative': '原理图原生检查', 'schematicSaved': '原理图保存', 'schematicReload': '原理图重载回读', 'layoutFirst': '第一轮布局与装配包络', 'layoutSecond': '第二轮布局与装配包络', 'layoutSaved': '布局保存', 'layoutReload': '布局重载回读', 'pcbNative': 'PCB 原生 DRC', 'pcbGeometry': '实际铜线连接与几何', 'pcbSaved': 'PCB 保存', 'pcbReload': 'PCB 重载回读'}
checks = ''.join(f'<tr><td>{esc(check_labels.get(key, key))}</td><td>{"通过" if value else "未通过"}</td></tr>' for key, value in review.get('checks', {}).items())
image_qa = json.loads((folder / 'image-qa.json').read_text(encoding='utf-8')) if (folder / 'image-qa.json').exists() else {}
images = ''
for leaf, title in [('schematic.png', '实际原理图'), ('pcb.png', '实际 PCB')]:
    if not (folder / leaf).exists():
        continue
    qa = image_qa.get(leaf, {})
    current_hash = hashlib.sha256((folder / leaf).read_bytes()).hexdigest()
    if qa.get('sha256') == current_hash and qa.get('passed') is False:
        images += f'<p class="panel">{title}导出未通过图面检查：{esc(qa.get("reason", "需重新导出"))}。原始文件保留，未替换为示意图。</p>'
    else:
        images += f'<figure><img src="{leaf}" alt="{title}"><figcaption>{title} · 嘉立创官方画布导出，原图未修改</figcaption></figure>'
links = ' '.join(f'<a href="{leaf}">{label}</a>' for leaf, label in [('project.epro2', '原生工程'), ('gerber.zip', 'Gerber'), ('bom.csv', 'BOM'), ('netlist.net', '网表'), ('summary.json', '验收摘要'), ('run.json', '完整调用记录')] if (folder / leaf).exists())
page = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CircuitPilot 技能协作示例</title><style>
:root{font:16px/1.7 system-ui,sans-serif;color:#18323f;background:#f4f7fa}*{box-sizing:border-box}body{max-width:1120px;margin:40px auto;padding:0 24px}h1{font-size:34px;line-height:1.3}h2{margin-top:34px}p{margin:8px 0}.eyebrow{color:#157065;font-weight:700;letter-spacing:2px}.panel{background:white;border:1px solid #d7e1e8;border-radius:14px;padding:24px;margin:20px 0}.badge{display:inline-block;padding:5px 13px;border-radius:22px;background:#e5f4ee;color:#205d49;font-weight:700}.muted{color:#5b707e}ul{list-style:none;padding:0}li{display:flex;gap:18px;padding:16px 0;border-bottom:1px solid #e4ebef}.num{flex-shrink:0;border-radius:50%;width:32px;height:32px;background:#163c54;color:white;text-align:center;font-weight:700}h3{margin:0}code{font-size:13px;overflow-wrap:anywhere}figure{margin:25px 0}img{width:100%;border:1px solid #d9e2e8}figcaption{color:#5b707e;font-size:14px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:10px;text-align:left;border-bottom:1px solid #dfe7ec;vertical-align:top;overflow-wrap:anywhere}a{display:inline-block;margin:6px 10px 6px 0;color:#136d77}pre{white-space:pre-wrap;font-size:13px}.scroll{overflow-x:auto}footer{font-size:14px;color:#5b707e;margin:25px 0}@media(max-width:650px){body{padding:0 15px;margin:22px auto}h1{font-size:26px}.panel{padding:16px}}</style>
<p class="eyebrow">CIRCUITPILOT · LIVE EXAMPLE</p><h1>一句需求，规划并调用技能完成 RC 小板</h1>'''
page += f'<span class="badge">{esc(status)}</span><section class="panel"><h2 style="margin-top:0">示例需求</h2><p>{esc(state["description"])}</p><p class="muted">{esc("；".join(state["assumptions"]))}</p><p>标称截止频率：<strong>{calc.get("cutoffHz", 0):.2f} Hz</strong>；按 1% 电阻、5% 电容公差估计：{calc.get("cutoffMinHz", 0):.2f}–{calc.get("cutoffMaxHz", 0):.2f} Hz。该范围属于计算结果。</p><p>本次新建目标：{esc(board.get("name", "尚未创建"))} / {esc(board.get("pcb", {}).get("name", ""))}</p></section>'
page += f'<section class="panel"><h2 style="margin-top:0">主智能体的技能交接</h2><ul>{cards}</ul><p class="muted">宿主模型负责选择与调度；演示脚本记录本次选定的调用顺序。加载说明不是技能执行成功，验收以实际工具回执为准。原生导入按用户选择手动确认。</p></section>'
page += images
page += f'<section class="panel"><h2 style="margin-top:0">实际验收</h2><table><tbody>{checks or "<tr><td>尚未完成整板验收</td></tr>"}</tbody></table><p>{links}</p></section>'
page += f'<details class="panel"><summary>展开本次实际 MCP 调用</summary><div class="scroll"><table><thead><tr><th>承担技能</th><th>工具</th><th>回执</th><th>结果摘要</th></tr></thead><tbody>{"".join(call_rows)}</tbody></table></div></details><footer>原生工程包含同一工程的其他 Board，请定位本例列出的 Board。保留原始回执及失败；未进行实物制作、功能测量或 EMC 验证。</footer></html>'
(folder / 'index.html').write_text(page, encoding='utf-8')
readme = f'''# RC 低通技能协作示例

需求：{state['description']}。

状态：{status}；目标 {board.get('name', '未创建')} / {board.get('pcb', {}).get('name', '')}。

主智能体规划 → 加载实际技能 → 电气计算/器件预检 → 新建独立板并绘制 → 实际验收和交付。

打开 index.html 查看图面和过程；run.json 为原始调用记录，summary.json 为派生摘要。标称截止频率 {calc.get('cutoffHz', 0):.2f} Hz，按已注明公差模型估计 {calc.get('cutoffMinHz', 0):.2f}–{calc.get('cutoffMaxHz', 0):.2f} Hz。

原生导入由用户手动确认，其余步骤使用 typed API。未做实物测试；原生工程还包含同工程其他 Board。
'''
(folder / 'README.md').write_text(readme, encoding='utf-8')
manifest = {p.name: {'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in folder.iterdir() if p.is_file() and p.name != 'manifest.json'}
(folder / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
out = root / 'artifacts' / 'CircuitPilot-RC-skill-example.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(folder.iterdir()):
        if path.is_file():
            archive.write(path, 'RC-skill-example/' + path.name)
with zipfile.ZipFile(out) as archive:
    assert archive.testzip() is None
print(json.dumps(summary, ensure_ascii=True))
print(f'{out.name}: {out.stat().st_size} bytes')
