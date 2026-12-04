// v2 local renderer: N-beat, variable-duration timeline from v2/plan.json.
// FMT=169 (1920x1080) or FMT=45 (1080x1350). Output: video/output/QR-Menu-film-<fmt>.mp4
// Optional: START/END seconds (partial render for cutdowns/tests), OUT name, WORKERS, FPS.
import {serve, root} from '../../scripts/serve.mjs';
import {browser} from '../../scripts/browser.mjs';
import {spawn, execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {once} from 'node:events';
const ffmpeg = process.env.FFMPEG_PATH || execFileSync(path.join(root, '.media/venv/bin/python'), ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], {encoding: 'utf8'}).trim();
const PLAN = process.env.PLAN || '';
const plan = JSON.parse(await fs.readFile(path.join(root, PLAN ? `v2/plan-${PLAN}.json` : 'v2/plan.json'), 'utf8'));
const fmt = process.env.FMT || '169';
const [W, H] = fmt === '45' ? [1080, 1350] : [1920, 1080];
const fps = Number(process.env.FPS) || 30, workers = Number(process.env.WORKERS) || 2;
const START = Number(process.env.START || 0), END = Math.min(Number(process.env.END || plan.total), plan.total);
const CHUNK = 8;
const segDir = path.join(root, `.media/v2seg-${PLAN || 'full'}-${fmt}-${START}-${END}`);
await fs.mkdir(segDir, {recursive: true}); await fs.mkdir(path.join(root, 'output'), {recursive: true});
const totalFrames = Math.round((END - START) * fps);
const chunks = []; for (let f = 0; f < totalFrames; f += CHUNK * fps) chunks.push([f, Math.min(totalFrames, f + CHUNK * fps)]);
const port = 8095 + Math.floor(Math.random() * 50);
const server = serve(port);
let next = 0; const t0 = Date.now();
async function worker(id) {
  const b = await browser();
  const p = await b.newPage({viewport: {width: W, height: H}, deviceScaleFactor: 1});
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://127.0.0.1:${port}/v2/film/index.html?fmt=${fmt}${PLAN ? '&plan=' + PLAN : ''}`);
  await p.waitForFunction(() => window.FILM_READY, null, {timeout: 60000}); await p.evaluate(() => window.FILM_READY);
  const cdp = await p.context().newCDPSession(p);
  while (next < chunks.length) {
    const i = next++; const [f0, f1] = chunks[i];
    const out = path.join(segDir, `${String(i).padStart(3, '0')}.mp4`);
    try { const st = await fs.stat(out); if (st.size > 1000 && !process.env.FORCE) continue; } catch {}
    const enc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0', '-an', '-vf', 'scale=in_range=pc:out_range=tv', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-threads', '1', '-r', String(fps), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', out + '.part.mp4'], {stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = ''; enc.stderr.on('data', (d) => (stderr += d)); const done = once(enc, 'close');
    for (let f = f0; f < f1; f++) {
      await p.evaluate((t) => window.seekFilm(t), START + f / fps);
      const cap = await cdp.send('Page.captureScreenshot', {format: 'jpeg', quality: 92, optimizeForSpeed: true});
      if (!enc.stdin.write(Buffer.from(cap.data, 'base64'))) await once(enc.stdin, 'drain');
    }
    enc.stdin.end(); const [code] = await done; if (code) throw Error(stderr);
    await fs.rename(out + '.part.mp4', out);
    const el = (Date.now() - t0) / 1000;
    console.log(`[w${id}] chunk ${i + 1}/${chunks.length} done · ${el.toFixed(0)}s elapsed`);
  }
  if (errors.length) throw Error(errors.join('\n'));
  await b.close();
}
try {
  await Promise.all(Array.from({length: workers}, (_, i) => worker(i + 1)));
  const list = path.join(segDir, 'list.txt');
  await fs.writeFile(list, chunks.map((_, i) => `file '${path.join(segDir, String(i).padStart(3, '0') + '.mp4')}'`).join('\n'));
  const name = process.env.OUT || `QR-Menu-${PLAN || 'film'}-${fmt === '45' ? '4x5' : '16x9'}.mp4`;
  const outFile = path.join(root, 'output', name);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-ss', String(START), '-t', String(END - START), '-i', path.join(root, `v2/assets/voice/mix${PLAN ? '-' + PLAN : ''}.wav`), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', outFile], {stdio: 'inherit'});
  console.log('RENDER COMPLETE:', outFile, `${((Date.now() - t0) / 60000).toFixed(1)} min`);
} finally { server.close(); }
