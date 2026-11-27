"""Package observed native outputs; incomplete boards remain explicitly incomplete."""
from pathlib import Path
import hashlib
import html
import json
import re
import zipfile
import shutil

root=Path(__file__).resolve().parents[1]
base=root/'deliverables'/'native-simple-boards'
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
rows=[]
cards=[]
for name,title in [('led','LED 限流'),('divider','ADC 分压'),('rc_lowpass','RC 低通')]:
    folder=base/name
    accepted=folder/'acceptance.json'
    receipt=folder/'apply-response.json'
    result=None
    if accepted.exists():result=json.loads(accepted.read_text(encoding='utf-8'))
    elif receipt.exists():result=json.loads(receipt.read_text(encoding='utf-8')).get('structuredContent',{}).get('result')
    passed=bool(result and result.get('status')=='simple-board-live-verified')
    if result and result.get('schematicImage',{}).get('path'):
        shutil.copyfile(result['schematicImage']['path'],folder/'schematicImage.png')
    row=dict(name=name,title=title,status='live-verified' if passed else 'incomplete',nativeDrcPassed=False,persistencePassed=False,hardwareVerified=False)
    if result and not passed and result.get('status')=='awaiting-native-import':
        row.update(status='awaiting-native-import',board=result['board']['name'],pcbUuid=result['board']['pcb']['uuid'],schematicVerified=result.get('schematic',{}).get('status')=='schematic-live-verified')
    if passed:
        route=result['routed']
        row.update(board=result['board']['name'],pcbUuid=result['board']['pcb']['uuid'],nativeDrcPassed=route['native']['passed'],
                   independentGeometryPassed=route['independent']['passed'],persistencePassed=route['persistence']['saved'] is True and route['persistence']['readbackMatched'] is True,
                   components=len(result['final']['components']),pads=len(result['final']['componentPads']),tracks=sum(l['layer'] in (1,2) for l in result['final']['lines']))
        assert row['nativeDrcPassed'] and row['independentGeometryPassed'] and row['persistencePassed']
        with zipfile.ZipFile(folder/'gerber.zip') as z:
            assert z.testzip() is None
            row['gerberFiles']=z.namelist()
            row['drillTools']=[dict(file=n,tools=re.findall(r'T\d+C[\d.]+',z.read(n).decode('utf-8',errors='replace'))) for n in z.namelist() if n.lower().endswith(('.drl','.xln'))]
    rows.append(row)
    image=''.join(f'<figure><img src="{name}/{leaf}"><figcaption>嘉立创原生画布导出</figcaption></figure>' for leaf in ('schematicImage.png','pcbImage.png') if (folder/leaf).exists())
    files=' · '.join(f'<a href="{name}/{leaf}">{html.escape(label)}</a>' for leaf,label in [('gerber.zip','Gerber'),('bom.csv','BOM'),('netlist.net','网表'),('project.epro2','原生工程'),('acceptance.json','验收 JSON'),('apply-response.json','原始回执')] if (folder/leaf).exists())
    cards.append(f'<article><h2>{title}：{row["status"]}</h2>{image}<pre>{html.escape(json.dumps(row,ensure_ascii=False,indent=2))}</pre>{files}</article>')
(base/'results.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
(base/'index.html').write_text('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CircuitPilot 原生整板验收</title><style>body{font:16px system-ui;max-width:1200px;margin:32px auto;padding:0 20px;color:#203044}img{width:100%}figure{margin:18px 0}figcaption{font-size:13px;color:#566}article{border-top:1px solid #ccd;padding:20px 0}pre{background:#f4f6f8;padding:16px;overflow:auto}a{color:#246}</style><h1>CircuitPilot 嘉立创原生整板结果</h1><p>原生 DRC、完整网络、实际铜线和保存重载分别核对。incomplete 不代表验收通过；软件验收不等于硬件实测。原生工程包含同一工程内其他 Board，请按列表中的 Board/PCB 定位。</p>'+''.join(cards)+'</html>',encoding='utf-8')
out=root/'artifacts'/f'CircuitPilot-{version}-native-boards.zip'
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
    for path in sorted(base.rglob('*')):
        if path.is_file() and path.suffix.lower() in ('.json','.png','.html','.zip','.csv','.net','.epro2'):
            z.write(path,'native-simple-boards/'+path.relative_to(base).as_posix())
    z.write(root/'NATIVE_ACCEPTANCE.md','NATIVE_ACCEPTANCE.md')
with zipfile.ZipFile(out) as z:assert z.testzip() is None
digest=hashlib.sha256(out.read_bytes()).hexdigest()
out.with_suffix('.zip.sha256').write_text(f'{digest}  {out.name}\n',encoding='utf-8')
print(json.dumps(rows,ensure_ascii=True))
print(f'{out.name}: {out.stat().st_size} bytes, SHA256 {digest}')
