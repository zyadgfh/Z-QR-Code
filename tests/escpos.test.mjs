// Kitchen ticket bytes: ESC/POS framing, ASCII safety, and the printed content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTicketBytes, ticketLines, toPrinterAscii, DEFAULTS } from '../client/src/lib/escpos.mjs';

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
