// Builds v2/plan.json: exact timing for every beat from the measured TTS line durations,
// plus QR matrices for the brand/CTA cards. Rendering, captions and the audio mix all read this file.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import QRCode from 'qrcode';
import {BEATS, OFFER, SPEAKER_NAMES} from '../timeline.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const v2 = path.resolve(here, '..');
const dur = JSON.parse(fs.readFileSync(path.join(v2, 'assets/voice/lines.json'), 'utf8'));

// PLAN=full (default) | cut15 | cut30 — cutdowns reuse the same beats, audio lines and visuals.
const CUTS = {cut15: ['c3', 'f1', 'f4'], cut30: ['h3', 'b1', 'c4', 'f1', 'f4']};
const PLAN = process.env.PLAN || 'full';
const LEAD = {h1: 1.1, b1: 1.5, f1: 0.5, ...(PLAN === 'full' ? {} : {c3: 0.25, h3: 0.4, b1: 0.9})};
const TAIL = {h3: 0.7, b1: 0.7, c4: 0.7, f4: PLAN === 'cut15' ? 0.9 : PLAN === 'cut30' ? 1.4 : 5.5, ...(PLAN === 'cut30' ? {c4: 0.4, b1: 0.5} : {})};
const SOURCE = PLAN === 'full' ? BEATS : CUTS[PLAN].map((id) => BEATS.find((b) => b.id === id));
const MIN = {chapter: 2.5};
let t = 0, prev = null;
const beats = SOURCE.map((b) => {
  const speech = dur[b.id];
  if (speech == null) throw Error('missing audio for ' + b.id);
  const lead = (LEAD[b.id] ?? 0.32) + (prev && prev !== b.s ? 0.08 : 0);
  let d = lead + speech + (TAIL[b.id] ?? 0.45);
  if (MIN[b.v.t]) d = Math.max(d, MIN[b.v.t]);
  const shots = b.v.shots || [];
  // shot switch times (relative), evenly across the spoken part
  const shotTimes = shots.map((_, i) => (i === 0 ? 0 : lead + (speech * i) / shots.length));
  const out = {...b, start: +t.toFixed(3), dur: +d.toFixed(3), speechStart: +(t + lead).toFixed(3), speech, shotTimes, speaker: SPEAKER_NAMES[b.s]};
  t += d; prev = b.s;
  return out;
});
const total = +t.toFixed(3);
const qr = async (text) => {
  const q = QRCode.create(text, {errorCorrectionLevel: 'M'});
  const n = q.modules.size; const rows = [];
  for (let y = 0; y < n; y++) { let r = ''; for (let x = 0; x < n; x++) r += q.modules.get(x, y) ? '1' : '0'; rows.push(r); }
  return rows;
};
const chapters = beats.filter((b) => b.v.t === 'chapter').map((b) => ({n: b.v.n, title: b.v.title, start: b.start}));
const sizes = {};
for (const f of fs.readdirSync(path.join(v2, 'assets/ui')).filter((f) => f.endsWith('.png'))) {
  const b = fs.readFileSync(path.join(v2, 'assets/ui', f)); sizes[f.slice(0, -4)] = [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const plan = {name: PLAN, sizes, total, fps: 30, beats, chapters, offer: OFFER, qr: {wa: await qr(OFFER.wa), site: await qr('https://' + OFFER.site)}};
fs.writeFileSync(path.join(v2, PLAN === 'full' ? 'plan.json' : `plan-${PLAN}.json`), JSON.stringify(plan, null, 1));
console.log(`plan: ${beats.length} beats, ${total.toFixed(2)}s (${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, '0')})`);
for (const c of chapters) console.log('  chapter', c.n, c.title, '@', c.start.toFixed(1));
