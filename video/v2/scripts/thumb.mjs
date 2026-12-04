import {serve} from '../../scripts/serve.mjs';
import {browser} from '../../scripts/browser.mjs';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const out = path.resolve(here, '../deliverables');
const s = serve(8096); const b = await browser();
for (const [fmt, w, h, name] of [['169', 1280, 720, 'thumbnail-16x9.jpg'], ['45', 1080, 1350, 'cover-4x5.jpg']]) {
  const p = await b.newPage({viewport: {width: w, height: h}});
  await p.goto(`http://127.0.0.1:8096/v2/film/thumb.html?fmt=${fmt}`); await p.waitForFunction(() => window.READY); await p.evaluate(() => window.READY);
  await p.screenshot({path: path.join(out, name), type: 'jpeg', quality: 90}); console.log(name);
}
await b.close(); s.close();
