// بناء تذكرة مطبخ ESC/POS وإرسالها لطابعة حرارية.
// الطابعة بتوصل بطريقتين: USB مباشرة من المتصفح (WebUSB/Web Serial) أو عبر جسر محلي (bridge)
// بيستقبل البايتات ويحوّلها للطابعة على الشبكة. ولو مفيش طابعة، بيفضل طباعة المتصفح كخطة بديلة.
//
// ملاحظة عن العربي: ESC/POS بيطبع صفحات ترميز (code pages) ومفيش UTF-8 موحّد. النسخة دي بتطبع
// الاسم الإنجليزي للصنف لما يكون موجود، ولو مش موجود بتحوّل العربي لـ '?' — والحل الكامل هو
// إضافة جدول CP864 (اختياري) أو الرجوع لطباعة المتصفح للتذاكر العربية.

export const PRINTER_KEY = 'qm-kds-printer';

export const DEFAULTS = { mode: 'browser', bridgeUrl: '', auto: false, width: 42 };

const ESC = 0x1b;
const GS = 0x1d;

/** نص آمن للطابعة: ASCII فقط، وأي حرف خارج المدى بيتحول لـ '?' */
export function toPrinterAscii(input) {
  const s = String(input == null ? '' : input);
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (ch === '\n') out += '\n';
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (code === 0x0a) out += '\n';
    else if (/[\u0660-\u0669]/.test(ch)) out += String(code - 0x0660); // أرقام عربية-هندية
    else if (ch === '·' || ch === '•' || ch === '—' || ch === '–') out += '-';
    else out += '?';
  }
  return out;
}

const pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));
const line = (left, right, width) => {
  const l = String(left);
  const r = String(right);
  const space = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(space)}${r}`;
};

/**
 * تذكرة المطبخ كنص سطور (بتُستخدم في الاختبارات وكمرجع للقراءة).
 * order: { id, table_number, service, created_at, items:[{name, name_en, qty, options:[{option_name}], note}], total, note }
 */
export function ticketLines(order, opts = {}) {
  const width = Math.max(24, Math.min(64, Number(opts.width) || 42));
  const cur = opts.currency || 'EGP';
  const name = (it) => toPrinterAscii(it && (it.name_en || it.name));
  const out = [];
  if (opts.shopName) out.push(toPrinterAscii(opts.shopName));
  const where = order.table_number
    ? `Table ${order.table_number}`
    : order.service === 'takeaway'
      ? 'Takeaway'
      : order.service === 'delivery'
        ? 'Delivery'
        : 'Counter';
  const at = order.created_at ? new Date(order.created_at) : new Date();
  const hh = String(at.getHours()).padStart(2, '0');
  const mm = String(at.getMinutes()).padStart(2, '0');
  out.push(`${where}  #${String(order.id || '').slice(-4)}  ${hh}:${mm}`);
  out.push('-'.repeat(width));
  for (const it of order.items || []) {
    out.push(`${it.qty}x ${name(it)}`);
    const opts2 = (it.options || []).map((o) => o.option_name).filter(Boolean);
    if (opts2.length) out.push(`   ${toPrinterAscii(opts2.join(', '))}`);
    if (it.note) out.push(`   * ${toPrinterAscii(it.note)}`);
  }
  out.push('-'.repeat(width));
  if (order.note) out.push(`NOTE: ${toPrinterAscii(order.note)}`);
  if (order.total != null) out.push(line('TOTAL', `${order.total} ${cur}`, width));
  return out;
}

/** بايتات ESC/POS جاهزة للإرسال */
export function buildTicketBytes(order, opts = {}) {
  const width = Math.max(24, Math.min(64, Number(opts.width) || 42));
  const chunks = [];
  const push = (bytes) => chunks.push(Uint8Array.from(bytes));
  const text = (s) => push(Array.from(BufferLike.fromString(`${s}\n`)));

  push([ESC, 0x40]); // init
  push([ESC, 0x61, 0x01]); // center
  push([ESC, 0x45, 0x01]); // bold on
  const lines = ticketLines(order, { ...opts, width });
  if (lines.length) text(lines[0].slice(0, width));
  push([ESC, 0x45, 0x00]); // bold off
  push([ESC, 0x61, 0x00]); // left
  for (const l of lines.slice(1)) text(l.slice(0, width));
  push([ESC, 0x64, 0x03]); // feed 3
  if (opts.beep !== false) push([ESC, 0x42, 0x03, 0x02]); // beep before the cut so the cutter never eats it
  if (opts.cut !== false) push([GS, 0x56, 0x00]); // full cut
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// Buffer غير متاح في المتصفح — تحويل بسيط لاتيني-1 يكفي لبايتات ESC/POS
const BufferLike = {
  fromString(s) {
    const out = [];
    for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i) & 0xff);
    return out;
  },
};

// ---------- إعدادات الجهاز ----------

export function loadPrinterConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(PRINTER_KEY) || '{}');
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrinterConfig(patch) {
  const next = { ...loadPrinterConfig(), ...(patch || {}) };
  try {
    localStorage.setItem(PRINTER_KEY, JSON.stringify(next));
  } catch {
    /* التخزين ممتلئ أو محجوب: الإعدادات تفضل في الذاكرة للسشن الحالي */
  }
  return next;
}

// ---------- WebUSB ----------

let usbDevice = null;

export function usbSupported() {
  return typeof navigator !== 'undefined' && !!navigator.usb;
}

export async function connectUsbPrinter() {
  if (!usbSupported()) throw new Error('WebUSB is not available in this browser');
  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  const iface = device.configuration.interfaces.find((i) => i.alternate.endpoints.some((e) => e.direction === 'out'));
  if (!iface) throw new Error('No OUT endpoint on this device');
  await device.claimInterface(iface.interfaceNumber);
  const endpoint = iface.alternate.endpoints.find((e) => e.direction === 'out');
  usbDevice = { device, endpointNumber: endpoint.endpointNumber };
  return device.productName || 'USB printer';
}

export async function printViaUsb(bytes) {
  if (!usbDevice) throw new Error('No USB printer connected');
  await usbDevice.device.transferOut(usbDevice.endpointNumber, bytes);
}

// ---------- جسر محلي ----------

/** الجسر: أي خدمة على شبكة المحل بتستقبل POST بالبايتات الخام وتمررها للطابعة (منفذ 9100 عادةً) */
export async function printViaBridge(url, bytes) {
  if (!url) throw new Error('No bridge URL configured');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  if (!res.ok) throw new Error(`Bridge returned ${res.status}`);
}

// ---------- الواجهة الموحّدة ----------

/** يطبع التذكرة حسب الإعدادات المحفوظة على الجهاز. يرجّع { ok, mode, error } */
export async function printTicket(order, opts = {}) {
  const cfg = { ...loadPrinterConfig(), ...(opts.config || {}) };
  if (cfg.mode === 'browser') return { ok: false, mode: 'browser', error: 'browser_fallback' };
  const bytes = buildTicketBytes(order, { ...opts, width: cfg.width });
  try {
    if (cfg.mode === 'usb') {
      await printViaUsb(bytes);
      return { ok: true, mode: 'usb' };
    }
    if (cfg.mode === 'bridge') {
      await printViaBridge(cfg.bridgeUrl, bytes);
      return { ok: true, mode: 'bridge' };
    }
    return { ok: false, mode: cfg.mode, error: 'unknown_mode' };
  } catch (e) {
    return { ok: false, mode: cfg.mode, error: (e && e.message) || 'print_failed' };
  }
}
