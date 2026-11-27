"""Create a deterministic source archive from an explicit publication allowlist."""
from pathlib import Path
import hashlib,json,zipfile
root=Path(__file__).resolve().parents[1]
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
files=[]
for name in ['README.md','ARCHITECTURE.md','STATUS.md','CHANGELOG.md','AGENT_IMPROVEMENTS.md','NATIVE_ACCEPTANCE.md','SOURCES.md','LICENSE','THIRD_PARTY_NOTICES.md','package.json','package-lock.json','tsconfig.json','.gitignore','.gitattributes']:
 files.append(root/name)
for name in ['src','engine','tests','schemas','examples','scripts','connector','skills','docs','.github']:
 files.extend(p for p in (root/name).rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc')
out=root/'artifacts'/f'CircuitPilot-{version}-source.zip';out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as archive:
 for path in sorted(files,key=lambda p:p.relative_to(root).as_posix()):
  relative=path.relative_to(root).as_posix()
  info=zipfile.ZipInfo(f'CircuitPilot-{version}/{relative}',date_time=(2026,1,1,0,0,0))
  info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16
  archive.writestr(info,path.read_bytes())
with zipfile.ZipFile(out) as archive:assert archive.testzip() is None
digest=hashlib.sha256(out.read_bytes()).hexdigest()
out.with_suffix('.zip.sha256').write_text(f'{digest}  {out.name}\n',encoding='utf-8')
print(f'{out.name}: {len(files)} files, {out.stat().st_size} bytes, SHA256 {digest}')
