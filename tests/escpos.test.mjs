// Kitchen ticket bytes: ESC/POS framing, ASCII safety, and the printed content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTicketBytes, ticketLines, toPrinterAscii, ticketBlocks, rasterBytesFromPixels, buildRasterTicket, DEFAULTS } from '../client/src/lib/escpos.mjs';

const ORDER = {
  id: 'ord-1234abcd',
  table_number: 7,
  service: 'dine_in',
  created_at: new Date('2026-12-17T20:15:00').getTime(),
  items: [
    { name: 'كباب', name_en: 'Kebab', qty: 2, options: [{ option_name: 'Extra spicy' }], note: 'no onions' },
    { name: 'شاي', name_en: null, qty: 1, options: [] },
  ],
  note: 'deliver to the terrace',
  total: 240,
};

test('ticket lines carry the table, the English names, options, notes and the total', () => {
  const lines = ticketLines(ORDER, { shopName: 'Z-Cafe', currency: 'EGP', width: 42 });
  assert.equal(lines[0], 'Z-Cafe');
  assert.match(lines[1], /Table 7/);
  assert.match(lines[1], /#abcd/);
  assert.ok(lines.includes('2x Kebab'));
  assert.ok(lines.includes('   Extra spicy'));
  assert.ok(lines.includes('   * no onions'));
  assert.ok(lines.some((l) => l.startsWith('1x ') && l.includes('?')) , 'Arabic-only name falls back to a safe placeholder');
  assert.ok(lines.includes('NOTE: deliver to the terrace'));
  assert.ok(lines.some((l) => l.startsWith('TOTAL') && l.endsWith('240 EGP')));
});

test('ASCII conversion keeps latin text, turns Arabic-Indic digits into 0-9 and never emits control bytes', () => {
  assert.equal(toPrinterAscii('Kebab 2x'), 'Kebab 2x');
  assert.equal(toPrinterAscii('١٢٣'), '123');
  assert.equal(toPrinterAscii('كباب'), '????');
  assert.equal(toPrinterAscii('a·b'), 'a-b');
  for (const ch of toPrinterAscii('Café — naïve')) {
    const code = ch.charCodeAt(0);
    assert.ok(code === 0x0a || (code >= 0x20 && code <= 0x7e), `byte out of range: ${code}`);
  }
});

test('ticket bytes are a valid ESC/POS job: init first, cut and beep last, text inside', () => {
  const bytes = buildTicketBytes(ORDER, { shopName: 'Z-Cafe', currency: 'EGP', width: 42 });
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual(Array.from(bytes.slice(0, 2)), [0x1b, 0x40], 'starts with ESC @');
  assert.deepEqual(Array.from(bytes.slice(-7)), [0x1b, 0x42, 0x03, 0x02, 0x1d, 0x56, 0x00], 'ends with beep + cut');
  const text = String.fromCharCode(...bytes);
  assert.ok(text.includes('Z-Cafe'));
  assert.ok(text.includes('2x Kebab'));
  assert.ok(text.includes('TOTAL'));
  assert.ok(!/\n\n\n\n/.test(text), 'no runaway blank lines');
});

test('width is clamped so a bad setting cannot break the layout', () => {
  const narrow = ticketLines(ORDER, { width: 1 });
  const wide = ticketLines(ORDER, { width: 999 });
  assert.ok(narrow.every((l) => l.length <= 64));
  assert.ok(wide.every((l) => l.length <= 64));
  assert.equal(DEFAULTS.mode, 'browser');
  assert.equal(DEFAULTS.auto, false);
});

test('raster: a monochrome bitmap becomes GS v 0 bands with the right geometry', () => {
  const W = 16;
  const H = 16;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    data[i * 4] = 255; data[i * 4 + 1] = 255; data[i * 4 + 2] = 255; data[i * 4 + 3] = 255;
  }
  // مربع أسود في أول 8 بكسل من أول 8 صفوف
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const i = (y * W + x) * 4;
      data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 255;
    }
  }
  const bytes = rasterBytesFromPixels({ width: W, height: H, data });
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual(Array.from(bytes.slice(0, 2)), [0x1b, 0x40], 'starts with ESC @');
  // GS v 0 m xL xH yL yH
  assert.deepEqual(Array.from(bytes.slice(2, 10)), [0x1d, 0x76, 0x30, 0x00, 2, 0, 16, 0], 'one band, 2 bytes per row, 16 rows');
  assert.equal(bytes[10], 0xff, 'the first 8 pixels are black');
  assert.equal(bytes[11], 0x00, 'the next 8 pixels are white');
  assert.equal(bytes.length, 10 + 2 * 16 + 3 + 4 + 3, 'header + bitmap + feed + beep + cut');
  assert.deepEqual(Array.from(bytes.slice(-7)), [0x1b, 0x42, 0x03, 0x02, 0x1d, 0x56, 0x00], 'ends with beep + cut');
});

test('raster: a tall image is split into bands of at most bandHeight rows', () => {
  const W = 8;
  const H = 50;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const bytes = rasterBytesFromPixels({ width: W, height: H, data }, { bandHeight: 24 });
  let i = 2;
  const bands = [];
  while (bytes[i] === 0x1d && bytes[i + 1] === 0x76) {
    const xBytes = bytes[i + 4] + (bytes[i + 5] << 8);
    const rows = bytes[i + 6] + (bytes[i + 7] << 8);
    bands.push({ xBytes, rows });
    i += 8 + xBytes * rows;
  }
  assert.deepEqual(bands.map((b) => b.rows), [24, 24, 2]);
  assert.ok(bands.every((b) => b.xBytes === 1));
});

test('raster blocks keep the Arabic name as-is, so the canvas can shape it', () => {
  const blocks = ticketBlocks(ORDER, { shopName: 'Z-Cafe', currency: 'EGP' });
  const texts = blocks.map((b) => b.text || '');
  const kebab = blocks.find((b) => b.text === 'Kebab');
  assert.ok(kebab && kebab.qty === 2, 'the quantity is its own field, not glued to the name');
  assert.ok(texts.some((t) => t.includes('شاي')), 'Arabic-only item keeps its Arabic text in the raster path');
  assert.ok(texts.includes('الإجمالي'), 'the total label is its own Arabic-only line');
  assert.ok(texts.includes('240 EGP'), 'the amount is its own Latin-only line, so bidi cannot reorder it');
  assert.ok(texts.some((t) => /^#abcd - \d\d:\d\d$/.test(t)), 'the order code and time are Latin-only');
  assert.ok(blocks.some((b) => b.rule === true));
});

test('raster: buildRasterTicket lays the ticket out on a 576-dot canvas and sends it as bands', async () => {
  const drawn = [];
  const makeCtx = (canvas) => ({
    font: '26px sans-serif',
    fillStyle: '#fff',
    textBaseline: 'top',
    measureText(t) {
      const size = Number((/(\d+)px/.exec(this.font) || [0, 26])[1]);
      return { width: String(t).length * size * 0.55 };
    },
    fillRect() {},
    fillText(t, x, y) { drawn.push({ t: String(t), x, y }); },
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let row = 0; row < Math.min(h, 20); row += 1) {
        for (let col = 0; col < Math.min(w, 80); col += 1) {
          const i = (row * w + col) * 4;
          data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
        }
      }
      return { width: w, height: h, data };
    },
    canvas,
  });
  const canvas = { width: 0, height: 0, getContext() { return makeCtx(this); } };
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: () => canvas };
  try {
    const bytes = await buildRasterTicket(ORDER, { shopName: 'Z-Cafe', currency: 'EGP', widthDots: 576 });
    assert.deepEqual(Array.from(bytes.slice(0, 2)), [0x1b, 0x40]);
    assert.deepEqual(Array.from(bytes.slice(2, 6)), [0x1d, 0x76, 0x30, 0x00], 'GS v 0, m=0 raster block');
    assert.equal(bytes[6] + (bytes[7] << 8), 72, '576 dots = 72 bytes per row');
    const rows = bytes[8] + (bytes[9] << 8);
    assert.ok(rows > 0 && rows <= 24, 'first band is 24 rows or the ticket height if shorter');
    assert.equal(canvas.width, 576);
    assert.ok(canvas.height > 100, 'a real ticket is taller than 100 dots');
    const text = drawn.map((d) => d.t).join(' | ');
    assert.ok(text.includes('شاي'), 'Arabic is drawn as-is so the canvas shapes it');
    assert.ok(drawn.every((d) => d.x >= 0), 'nothing is drawn off the left edge');
    const arabic = /[\u0600-\u06ff]/;
    const latin = /[A-Za-z]/;
    for (const d of drawn) {
      assert.ok(!(arabic.test(d.t) && latin.test(d.t)), `no drawn line mixes Arabic and Latin: ${d.t}`);
    }
    const qty = drawn.find((d) => d.t === '2x');
    assert.ok(qty && qty.x === Math.round(576 * 0.03), 'the quantity sits in its own left column');
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});
