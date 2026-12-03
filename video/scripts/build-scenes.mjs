import fs from 'node:fs/promises';import path from 'node:path';import {root} from './serve.mjs';
const dir=path.join(root,'src/scenes');const files=(await fs.readdir(dir)).filter(f=>/^\d{2}-.+\.html$/.test(f)).sort();if(files.length!==9)throw Error('Expected 9 scene fragments');
const fragments=await Promise.all(files.map(f=>fs.readFile(path.join(dir,f),'utf8')));const index=path.join(root,'index.html');const html=await fs.readFile(index,'utf8');if(!html.includes('<!-- SCENES:START -->'))throw Error('Scene markers missing');
await fs.writeFile(index,html.replace(/<!-- SCENES:START -->[\s\S]*?<!-- SCENES:END -->/,'<!-- SCENES:START -->\n'+fragments.join('\n')+'\n<!-- SCENES:END -->'));console.log('Compiled nine editable HTML scenes into index.html');
