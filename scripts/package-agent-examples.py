"""Bundle the generated NL examples and scoped live-read evidence; never runtime config."""
from pathlib import Path
import hashlib
import json
import zipfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
source = root / 'deliverables' / 'natural-language-examples'
info_path = root / 'reports' / 'live-call-get_connector_info-2026-11-26T21-33-42-340Z.json'
pcb_path = root / 'reports' / 'live-call-get_pcb_info-2026-11-26T21-33-43-415Z.json'
info = json.loads(info_path.read_text(encoding='utf-8'))
pcb = json.loads(pcb_path.read_text(encoding='utf-8'))
connector = info['reply']['structuredContent']['result']
board = pcb['reply']['structuredContent']['result']
evidence = dict(
    scope='Observed connector version and PCB inventory only; no new high-level board write',
    connectorReadTime=info['time'], pcbReadTime=pcb['time'],
    connectorVersion=connector['connectorVersion'], editorVersion=connector['editorVersion'],
    documentUuid=connector['document']['uuid'], copperInventory=board['copperInventory'],
    emptyOfUnsupportedObjects=board['emptyOfUnsupportedObjects'],
    boardIsEmpty=False, highLevelBoardWriteVerified=False,
    sources=[dict(file=p.name, sha256=hashlib.sha256(p.read_bytes()).hexdigest()) for p in (info_path, pcb_path)],
)
(source / 'live-read-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
files = [source / name for name in ('index.html', 'results.json', 'mcp-verification.json', 'live-read-evidence.json')]
for name in ('led', 'divider', 'rc_lowpass'):
    files += [source / name / leaf for leaf in ('intent.json', 'pcb-candidate.json', 'preview.png', 'preview.svg')]
out = root / 'artifacts' / f'CircuitPilot-{version}-examples.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, 'natural-language-examples/' + path.relative_to(source).as_posix())
    archive.write(root / 'AGENT_IMPROVEMENTS.md', 'AGENT_IMPROVEMENTS.md')
with zipfile.ZipFile(out) as archive:
    assert archive.testzip() is None
digest = hashlib.sha256(out.read_bytes()).hexdigest()
out.with_suffix('.zip.sha256').write_text(f'{digest}  {out.name}\n', encoding='utf-8')
print(f'{out.name}: {len(files)+1} files, {out.stat().st_size} bytes, SHA256 {digest}')
