"""Check published hashes and independently re-evaluate the observed PCB projections."""
from pathlib import Path
import hashlib,json,sys,zipfile
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'engine'))
from circuitpilot.pcb_qa import verify_pcb
for name in ('ne555','rc-lowpass'):
    folder=root/'docs'/'examples'/name
    manifest=json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
    for leaf,entry in manifest.items():
        assert Path(leaf).name==leaf
        payload=(folder/leaf).read_bytes()
        assert len(payload)==entry['bytes'] and hashlib.sha256(payload).hexdigest()==entry['sha256'],leaf
    data=json.loads((folder/'pcb-check-input.json').read_text(encoding='utf-8'))
    result=verify_pcb(data['pcb'],data['expectedNets'],data['constraints'],allow_vias=True,minimum_width=True)
    assert result['passed'],result['issues']
    acceptance=json.loads((folder/'acceptance.json').read_text(encoding='utf-8'))
    assert acceptance['nativePcbDrc']['passed'] is True and acceptance['pcbPersistence']['saved'] is True and acceptance['pcbPersistence']['readbackMatched'] is True
    with zipfile.ZipFile(folder/'gerber.zip') as archive:assert archive.testzip() is None
    print(f'{name}: hashes and observed PCB geometry pass ({result["componentCount"]} parts, {result["trackCount"]} tracks, {result["viaCount"]} vias); native DRC is archived evidence, not rerun')
