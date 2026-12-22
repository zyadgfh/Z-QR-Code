// تصاميم بطاقات QR وورقة A4: كل كود لازم يتقري بأي لون، والملف PDF سليم بعلامات قص.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as cards from '../client/src/lib/qrCards.mjs';
import * as sheet from '../client/src/lib/qrSheet.mjs';

const require = createRequire(new URL('../client/package.json', import.meta.url));
const QRCode = require('qrcode');

const NEW = ['arch', 'frame', 'split', 'ticket', 'number', 'night', 'dots', 'ribbon'];
const modulesFor = (table) => QRCode.create(`https://menu.example.com/cafe/t/${table}`, { errorCorrectionLevel: 'M' }).modules;

/** ctx وهمي بيسجل المستطيلات والنصوص بلون الرسم وقتها */
function fakeCtx() {
  const rects = [];
  const texts = [];
  let font = '';
  const state = { fillStyle: '', strokeStyle: '', get font() { return font; }, set font(v) { font = v; } };
  const target = Object.assign(state, {
    fillRect: (x, y, w, h) => rects.push({ x, y, w, h, fill: state.fillStyle }),
    fillText: (text, x, y) => texts.push({ text, x, y, fill: state.fillStyle, width: target.measureText(text).width }),
    measureText: (text) => ({ width: String(text).length * Number(/(\d+)px/.exec(font)[1]) * 0.55 }),
  });
  const ctx = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  return { ctx, rects, texts };
}
const draw = (id, over = {}) => {
  const f = fakeCtx();
  const o = { modules: modulesFor(7), shopName: 'كافيه النيل', table: 7, slug: 'cafe', lang: 'ar', color: '#0f766e', scale: 1, ...over };
  cards.drawCard(f.ctx, id, o);
  return { ...f, o };
};

test('8 تصاميم جديدة فوق الـ3 القديمة، بمعرّفات فريدة واسمين', () => {
  assert.deepEqual(cards.DESIGN_IDS, ['classic', 'bold', 'minimal', ...NEW]);
  assert.equal(new Set(cards.DESIGN_IDS).size, 11);
  for (const d of cards.DESIGNS) assert.ok(d.ar && d.en, d.id);
  assert.equal(cards.designById('مش موجود').id, 'classic');
});

test('كل تصميم فيه اسم المحل ورقم الترابيزة، بالعربي والإنجليزي', () => {
  for (const id of cards.DESIGN_IDS) for (const [lang, word] of [['ar', 'ترابيزة'], ['en', 'Table']]) {
    const all = draw(id, { lang }).texts.map((t) => t.text);
    assert.ok(all.includes('كافيه النيل'), `${id} اسم المحل`);
    assert.ok(all.includes(`${word} 7`) || (all.includes('7') && all.includes(word)), `${id} رقم الترابيزة`);
  }
});

test('الكود المرسوم مطابق للمصفوفة بالظبط، غامق على أبيض وبهامش 4 وحدات، بأي لون ومقاس', () => {
  for (const id of cards.DESIGN_IDS) for (const color of ['#ffffff', '#000000', '#ffee00', '#ff3b30']) for (const scale of [1, 1.181, 0.25]) {
    const { rects, o } = draw(id, { color, scale });
    const n = o.modules.size;
    // آخر مربع أبيض كبير هو خلفية الكود، وبعده وحداته
    const at = rects.findLastIndex((r) => r.fill === '#ffffff' && r.w === r.h && r.w >= 500);
    const bg = rects[at];
    const cells = rects.slice(at + 1).filter((r) => r.fill === cards.INK && r.x >= bg.x && r.x + r.w <= bg.x + bg.w + 1e-6 && r.y >= bg.y && r.y + r.h <= bg.y + bg.h + 1e-6);
    const cell = cells[0].h;
    const [left, top] = [Math.min(...cells.map((c) => c.x)), Math.min(...cells.map((c) => c.y))];
    assert.ok(Number.isInteger(Math.round(cell * scale * 1e6) / 1e6), `${id} وحدة بكسل كامل`);
    // تقريب البكسل بيزيح الأصل نص بكسل كحد أقصى
    const quiet = 4 * cell - 1 / scale;
    assert.ok(left - bg.x >= quiet && top - bg.y >= quiet, `${id} الهامش`);
    assert.ok(bg.x + bg.w - (left + n * cell) >= quiet, `${id} الهامش التاني`);
    const got = new Uint8Array(n * n);
    for (const r of cells) {
      const row = Math.round((r.y - top) / cell);
      const col = Math.round((r.x - left) / cell);
      for (let k = 0; k < Math.round(r.w / cell); k += 1) got[row * n + col + k] = 1;
    }
    assert.deepEqual(got, Uint8Array.from(o.modules.data, Number), `${id} ${color} ${scale}`);
  }
});

test('لون حر: الكتابة تفضل مقروءة فوقه وبيه', () => {
  for (const c of ['#ffffff', '#ffee00', '#007aff', '#808080', '#123456', '#000000']) {
    assert.ok(cards.contrast(c, cards.textOn(c)) >= 3, c);
    assert.ok(cards.contrast('#ffffff', cards.readable(c)) >= 4.5, c);
  }
  assert.equal(cards.normalizeColor('#AbC'), '#aabbcc');
  assert.equal(cards.normalizeColor('red', '#112233'), '#112233');
  assert.equal(cards.normalizeColor('#12345'), '#007aff');
});

test('اسم محل طويل بيصغر وبيتقص جوه عرض البطاقة', () => {
  for (const id of cards.DESIGN_IDS)
    for (const t of draw(id, { shopName: 'كافيه ومطعم وحلواني النيل الأزرق الكبير فرع الشيخ زايد الجديد جدا جدا' }).texts) assert.ok(t.width <= 760, `${id}: ${t.text}`);
});

test('مدى الترابيزات: صحيح بس، وجوه عدد ترابيزات المحل', () => {
  assert.deepEqual(sheet.tableRange('3', '6', 10), [3, 4, 5, 6]);
  assert.deepEqual(sheet.tableRange(5, 5, 5), [5]);
  for (const [a, b, max] of [[0, 3, 10], [4, 2, 10], [1, 11, 10], ['', '3', 10], [1.5, 3, 10], [1, 101, 500], ['x', 2, 10]])
    assert.equal(sheet.tableRange(a, b, max), null, `${a}-${b}/${max}`);
});

test('التوزيع: بطاقة واحدة لكل ترابيزة، جوه A4 ومن غير تداخل', () => {
  for (const [perPage, pages] of [[4, 3], [9, 2]]) {
    const tables = Array.from({ length: 10 }, (_, i) => i + 5);
    const out = sheet.layoutSheet(tables, perPage);
    assert.equal(out.length, pages);
    assert.deepEqual(out.flat().map((c) => c.table), tables);
    for (const page of out) for (const c of page) {
      assert.ok(c.x >= 5 && c.y >= 5 && c.x + c.w <= 205 && c.y + c.h <= 292);
      for (const o of page) if (o !== c)
        assert.ok(c.x + c.w + sheet.GAP <= o.x || o.x + o.w + sheet.GAP <= c.x || c.y + c.h + sheet.GAP <= o.y || o.y + o.h + sheet.GAP <= c.y);
    }
  }
});

test('علامات القص: 8 لكل بطاقة على خطوطها، ومابتلمسش بطاقة ولا امتداد لونها', () => {
  for (const perPage of [4, 9]) {
    const [page] = sheet.layoutSheet(Array.from({ length: perPage }, (_, i) => i + 1), perPage);
    for (const c of page) {
      const marks = sheet.cutMarks(c);
      assert.equal(marks.length, 8);
      for (const [x1, y1, x2, y2] of marks) {
        assert.ok(x1 === x2 ? [c.x, c.x + c.w].includes(x1) : [c.y, c.y + c.h].includes(y1));
        for (const v of [x1, x2]) assert.ok(v > 3 && v < 207);
        for (const o of page) {
          const b = sheet.BLEED - 1e-9;
          const hit = Math.max(x1, x2) > o.x - b && Math.min(x1, x2) < o.x + o.w + b && Math.max(y1, y2) > o.y - b && Math.min(y1, y2) < o.y + o.h + b;
          assert.equal(hit, false);
        }
      }
    }
  }
});

test('ملف PDF: بنية سليمة، صفحات A4، وصورة لكل ترابيزة بالبايتات نفسها', () => {
  const tables = [2, 3, 4, 5, 6];
  const jpeg = (t) => Uint8Array.from([0xff, 0xd8, t, 0x0a, 0x00, 0xff, 0xd9]);
  const images = new Map(tables.map((t) => [t, { jpeg: jpeg(t), width: 1063, height: 1417, bleed: '#ffffff', bleedTop: '#ff0000', topShare: 0.5 }]));
  const pdf = Buffer.from(sheet.buildSheetPdf({ tables, perPage: 4, images, title: 'كافيه' }));
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n') && text.endsWith('%%EOF\n'));

  const start = Number(/startxref\n(\d+)\n/.exec(text)[1]);
  const table = text.slice(start).split('\n');
  assert.equal(table[0], 'xref');
  const count = Number(table[1].split(' ')[1]);
  for (let id = 1; id < count; id += 1) {
    assert.equal(table[2 + id].length, 19, 'كل سطر في الجدول 20 بايت');
    assert.ok(text.startsWith(`${id} 0 obj`, Number(table[2 + id].slice(0, 10))), `موضع الكائن ${id}`);
  }
  assert.equal(text.match(/\/Type \/Page /g).length, 2);
  assert.equal(text.match(/\/MediaBox \[0 0 595\.276 841\.89\]/g).length, 2);
  assert.equal(text.match(/\/Subtype \/Image/g).length, 5);
  for (const t of tables) {
    assert.equal(text.match(new RegExp(`/T${t} Do`, 'g')).length, 1, `ترابيزة ${t} مرة واحدة`);
    assert.ok(pdf.includes(jpeg(t)));
  }
  assert.equal(text.match(/ l S/g).length, 5 * 8, 'علامات القص');
  assert.ok(text.includes(`/Title <FEFF${Buffer.from('كافيه', 'utf16le').swap16().toString('hex').toUpperCase()}>`));
});
