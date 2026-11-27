import {readFileSync,writeFileSync} from 'node:fs';
const version=process.argv[2];if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Explicit semantic version required');
const pkg=JSON.parse(readFileSync('package.json','utf8')),old=pkg.version;pkg.version=version;
writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
const lock=JSON.parse(readFileSync('package-lock.json','utf8'));lock.version=version;lock.packages[''].version=version;writeFileSync('package-lock.json',JSON.stringify(lock,null,2)+'\n');
const manifest=JSON.parse(readFileSync('connector/extension.json','utf8'));manifest.version=version;writeFileSync('connector/extension.json',JSON.stringify(manifest,null,2)+'\n');
for(const path of ['src/connector/index.ts','src/connector/adapter.ts','src/mcp/main.ts','src/mcp/simple-board.ts'])writeFileSync(path,readFileSync(path,'utf8').replaceAll(old,version));
