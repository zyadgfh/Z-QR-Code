// Stills for review: node v2/scripts/frames.mjs 169 "5,12.5,40" [outPrefix]
import {serve} from '../../scripts/serve.mjs';
import {browser} from '../../scripts/browser.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const fmt = process.argv[2] || '169';
const PLAN = process.env.PLAN || '';
const plan = JSON.parse(await fs.readFile(path.resolve(here, PLAN ? `../plan-${PLAN}.json` : '../plan.json'), 'utf8'));
let times = (process.argv[3] || '').split(',').filter(Boolean).map(Number);
if (!times.length) times = plan.beats.map((b) => +(b.start + Math.min(b.dur * 0.7, b.dur - 0.4)).toFixed(2));
const prefix = process.argv[4] || 'f';
const outDir = path.resolve(here, '../review'); await fs.mkdir(outDir, {recursive: true});
const server = serve(8094);
const [w, h] = fmt === '45' ? [1080, 1350] : [1920, 1080];
const b = await browser();
const p = await b.newPage({viewport: {width: w, height: h}});
const errors = []; p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await p.goto(`http://127.0.0.1:8094/v2/film/index.html?fmt=${fmt}${PLAN ? '&plan=' + PLAN : ''}`);
await p.waitForFunction(() => window.FILM_READY, null, {timeout: 30000});
await p.evaluate(() => window.FILM_READY);
const files = [];
for (const t of times) {
  await p.evaluate((t) => window.seekFilm(t), t);
  const f = path.join(outDir, `${prefix}-${fmt}-${String(t).replace('.', '_')}.jpg`);
  await p.screenshot({path: f, type: 'jpeg', quality: 70}); files.push(f);
}
console.log(files.length, 'frames', errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no errors');
await b.close(); server.close();
