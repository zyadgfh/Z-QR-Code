import {chromium as pw} from 'playwright-core';import chromium from '@sparticuz/chromium';import fs from 'node:fs';import path from 'node:path';import zlib from 'node:zlib';import {execFileSync} from 'node:child_process';import {root} from './serve.mjs';
export async function browser(){
 const libs=path.join(root,'.media/chromium-libs');fs.mkdirSync(libs,{recursive:true});
 if(!fs.existsSync(path.join(libs,'lib/libnspr4.so'))){const tar=path.join(root,'.media/al2023.tar');fs.writeFileSync(tar,zlib.brotliDecompressSync(fs.readFileSync(path.join(root,'node_modules/@sparticuz/chromium/bin/al2023.tar.br'))));execFileSync('tar',['xf',tar,'-C',libs]);}
 return pw.launch({executablePath:process.env.CHROME_PATH||await chromium.executablePath(),args:chromium.args,headless:true,env:{...process.env,LD_LIBRARY_PATH:path.join(libs,'lib')+':'+(process.env.LD_LIBRARY_PATH||'')}});
}
