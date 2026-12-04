// node v2/scripts/verify.mjs <mp4> <qrTime>  → duration, loudness, decoded QR at qrTime
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs'; import {PNG} from 'pngjs'; import jsQR from 'jsqr';
const [file, t] = process.argv.slice(2);
const ff = execFileSync('.media/venv/bin/python', ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())']).toString().trim();
const run = (a) => { const r = spawnSync(ff, a, {encoding: 'utf8', maxBuffer: 1 << 26}); return (r.stdout || '') + (r.stderr || ''); };
const info = run(['-hide_banner', '-i', file]);
console.log('duration', /Duration: ([\d:.]+)/.exec(info)?.[1], '|', /Video: [^\n]*/.exec(info)?.[0].slice(0, 90));
const loud = run(['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
console.log('loudness', /I:\s+(-?[\d.]+) LUFS/.exec(loud.split('Summary')[1] || '')?.[1], 'LUFS · peak', /Peak:\s+(-?[\d.]+)/.exec(loud.split('Summary')[1] || '')?.[1]);
const png = '/tmp/qr.png'; run(['-y', '-loglevel', 'error', '-ss', t, '-i', file, '-frames:v', '1', png]);
const img = PNG.sync.read(fs.readFileSync(png));
const r = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
console.log('qr', r ? r.data : 'NOT FOUND');
