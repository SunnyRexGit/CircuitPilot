from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import struct
import zlib
root = Path('artifacts/connector')
# Small code-drawn icon, not an externally sourced image. PNG required by manifest.
size = 512
rows = bytearray()
for y in range(size):
    rows.append(0)
    for x in range(size):
        trace = (115 <= x <= 395 and abs(y-256) < 12) or (abs(x-256) < 12 and 115 <= y <= 395)
        pad = any((x-cx)**2 + (y-cy)**2 < 30**2 for cx, cy in [(115,256),(395,256),(256,115),(256,395)])
        rows.extend((205,240,255) if trace or pad else (25,62,111))
def chunk(kind, data):
    return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
png = b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(bytes(rows)))+chunk(b'IEND',b'')
(root/'images').mkdir(exist_ok=True)
(root/'images/logo.png').write_bytes(png)
manifest = json.loads((root/'extension.json').read_text(encoding='utf-8'))
output = Path('artifacts') / f'CircuitPilot-{manifest["version"]}.eext'
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob('*')):
        if path.is_file():
            archive.write(path, path.relative_to(root).as_posix())
with ZipFile(output) as archive:
    assert archive.testzip() is None
    manifest = json.loads(archive.read('extension.json'))
    assert manifest['name'] == 'circuitpilot-connector'
    assert 'dist/index.js' in archive.namelist()
    for filename in ['README.md','CHANGELOG.md','images/logo.png']:
        assert filename in archive.namelist(), f'Missing extension detail asset: {filename}'
    assert archive.read('images/logo.png').startswith(b'\x89PNG\r\n\x1a\n')
    menu_ids = []
    for menus in manifest['headerMenus'].values():
        for menu in menus:
            menu_ids.append(menu['id'])
            menu_ids.extend(item['id'] for item in menu['menuItems'])
    assert len(menu_ids) == len(set(menu_ids)), 'Menu IDs must be globally unique'
print(f'Built {output} (package checked; EDA loading unverified)')
