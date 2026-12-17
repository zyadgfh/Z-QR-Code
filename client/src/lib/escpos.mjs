// بناء تذكرة مطبخ ESC/POS وإرسالها لطابعة حرارية.
// الطابعة بتوصل بطريقتين: USB مباشرة من المتصفح (WebUSB/Web Serial) أو عبر جسر محلي (bridge)
// بيستقبل البايتات ويحوّلها للطابعة على الشبكة. ولو مفيش طابعة، بيفضل طباعة المتصفح كخطة بديلة.
//
// ملاحظة عن العربي: ESC/POS بيطبع صفحات ترميز (code pages) ومفيش UTF-8 موحّد. النسخة دي بتطبع
// الاسم الإنجليزي للصنف لما يكون موجود، ولو مش موجود بتحوّل العربي لـ '?' — والحل الكامل هو
// إضافة جدول CP864 (اختياري) أو الرجوع لطباعة المتصفح للتذاكر العربية.

export const PRINTER_KEY = 'qm-kds-printer';

export const DEFAULTS = { mode: 'browser', bridgeUrl: '', auto: false, width: 42, format: 'raster', widthDots: 576 };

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

/** المحطة الافتراضية لو السطر مالوش محطة (أصناف قديمة قبل المحطات) */
export const STATION_DEFAULT = 'kitchen';

/** تسميات حالة السطر: العربي لمسار الصورة (canvas بيشكّلها)، والإنجليزي لمسار النص ASCII */
const LINE_STATUS_AR = { pending: 'قيد الانتظار', preparing: 'قيد التحضير', ready: 'جاهز', served: 'تم التسليم', voided: 'ملغي' };
const LINE_STATUS_EN = { pending: 'waiting', preparing: 'preparing', ready: 'ready', served: 'served', voided: 'voided' };

/**
 * أسطر التذكرة الخاصة بمحطة واحدة. السطر اللي مالوش محطة بيتحسب على المحطة الافتراضية،
 * فمافيش صنف بيختفي من التذاكر بسبب بيانات ناقصة. بلا station بترجع كل الأسطر.
 */
export function itemsForStation(order, station, defaultStation = STATION_DEFAULT) {
  const all = (order && order.items) || [];
  if (!station) return all.slice();
  return all.filter((it) => (it && it.station ? it.station : defaultStation) === station);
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
 * order: { id, table_number, service, created_at, items:[{name, name_en, qty, options:[{option_name}], note, station, status}], total, note }
 * opts.station: تذكرة محطة واحدة بس (مثلاً bar) — وبتحمل اسم المحطة وحالة كل سطر.
 */
export function ticketLines(order, opts = {}) {
  const width = Math.max(24, Math.min(64, Number(opts.width) || 42));
  const cur = opts.currency || 'EGP';
  const name = (it) => toPrinterAscii(it && (it.name_en || it.name));
  const out = [];
  if (opts.shopName) out.push(toPrinterAscii(opts.shopName));
  // تذكرة محطة: اسمها فوق عشان اللي بيستلم التذكرة يعرف هي لمين
  if (opts.station && opts.stationName) out.push(toPrinterAscii(opts.stationName));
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
  out.push(`${where}  #${order.order_no || String(order.id || '').slice(-4)}  ${hh}:${mm}`);
  out.push('-'.repeat(width));
  for (const it of itemsForStation(order, opts.station, opts.defaultStation)) {
    out.push(`${it.qty}x ${name(it)}`);
    const opts2 = (it.options || []).map((o) => o.option_name).filter(Boolean);
    if (opts2.length) out.push(`   ${toPrinterAscii(opts2.join(', '))}`);
    if (it.note) out.push(`   * ${toPrinterAscii(it.note)}`);
    // حالة السطر في مسار النص بكلمة إنجليزية: العربي في المسار ده بيطلع '?' أصلًا
    if (it.status) out.push(`   [${LINE_STATUS_EN[it.status] || it.status}]`);
  }
  out.push('-'.repeat(width));
  if (order.note) out.push(`NOTE: ${toPrinterAscii(order.note)}`);
  // تذكرة المحطة مالهاش إجمالي: الإجمالي بتاع الطلب كله، ومكانه فاتورة الكاشير
  if (order.total != null && !opts.station) out.push(line('TOTAL', `${order.total} ${cur}`, width));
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


// ---------- مسار الصور النقطية (راستر) ----------
// ESC/POS مالوش UTF-8، وصفحات الترميز بتفشل مع العربي في طابعات كتير. الحل: نرسم التذكرة
// على canvas بالمتصفح (اللي بيعمل تشكيل العربي صح) ونحوّلها نقطة-بنقطة بأمر GS v 0.

/** بلوكات التذكرة قبل الرسم: نص خام (عربي مسموح) + وزن + محاذاة */
export function ticketBlocks(order, opts = {}) {
  const cur = opts.currency || 'EGP';
  const blocks = [];
  if (opts.shopName) blocks.push({ text: String(opts.shopName), bold: true, center: true, scale: 1.3 });
  // اسم المحطة سطر لوحده (عربي أو لاتيني، مش مخلوط) عشان اتجاه السطر يفضل سليم
  if (opts.station && opts.stationName) blocks.push({ text: String(opts.stationName), bold: true, center: true, scale: 1.05 });
  const where = order.table_number
    ? `ترابيزة ${order.table_number}`
    : order.service === 'takeaway'
      ? 'تيك أواي'
      : order.service === 'delivery'
        ? 'توصيل'
        : 'كاشير';
  const at = order.created_at ? new Date(order.created_at) : new Date();
  const hh = String(at.getHours()).padStart(2, '0');
  const mm = String(at.getMinutes()).padStart(2, '0');
  // العربي واللاتيني في سطر واحد بيتقلبوا في الـ bidi، فبنفصلهم سطرين
  blocks.push({ text: where, center: true, bold: true, scale: 1.05 });
  blocks.push({ text: `#${order.order_no || String(order.id || '').slice(-4)} - ${hh}:${mm}`, center: true, scale: 0.95 });
  blocks.push({ rule: true });
  for (const it of itemsForStation(order, opts.station, opts.defaultStation)) {
    // الكمية رقم لوحدها في عمود، والاسم عربي خالص — مفيش سطر بيخلط اتجاهين
    blocks.push({ qty: it.qty, text: String(it.name_en || it.name || ''), bold: true });
    const opts2 = (it.options || []).map((o) => o.option_name).filter(Boolean);
    if (opts2.length) blocks.push({ text: `   ${opts2.join(' · ')}`, scale: 0.9 });
    if (it.note) blocks.push({ text: `   * ${it.note}`, scale: 0.9, bold: true });
    // حالة السطر سطر عربي لوحده تحت الصنف (canvas بيشكّل العربي)
    if (it.status) blocks.push({ text: LINE_STATUS_AR[it.status] || String(it.status), scale: 0.85 });
  }
  blocks.push({ rule: true });
  if (order.note) {
    blocks.push({ text: 'ملاحظة', center: true, bold: true, scale: 0.9 });
    blocks.push({ text: String(order.note), bold: true, scale: 0.95 });
  }
  if (order.total != null && !opts.station) {
    blocks.push({ text: 'الإجمالي', center: true, bold: true, scale: 0.95 });
    blocks.push({ text: `${order.total} ${cur}`, center: true, bold: true, scale: 1.3 });
  }
  return blocks;
}

/** بايتات راستر من بكسل جاهز: {width, height, data(RGBA)} — دالة نقية قابلة للاختبار */
export function rasterBytesFromPixels(img, opts = {}) {
  const w = Math.max(8, Math.floor(Number(img && img.width) || 0));
  const h = Math.max(1, Math.floor(Number(img && img.height) || 0));
  const data = (img && img.data) || [];
  const bytesPerRow = Math.ceil(w / 8);
  const bandHeight = Math.max(1, Math.min(255, Number(opts.bandHeight) || 24));
  const threshold = Number.isFinite(Number(opts.threshold)) ? Number(opts.threshold) : 160;
  const isBlack = (x, y) => {
    const i = (y * w + x) * 4;
    const a = data[i + 3] == null ? 255 : data[i + 3];
    if (a < 128) return false;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    return lum < threshold;
  };
  const out = [];
  const push = (...bs) => { for (const b of bs) out.push(b & 0xff); };
  push(ESC, 0x40); // init
  for (let y0 = 0; y0 < h; y0 += bandHeight) {
    const bh = Math.min(bandHeight, h - y0);
    push(GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, bh & 0xff, (bh >> 8) & 0xff);
    for (let row = 0; row < bh; row += 1) {
      for (let bx = 0; bx < bytesPerRow; bx += 1) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit += 1) {
          const x = bx * 8 + bit;
          if (x < w && isBlack(x, y0 + row)) byte |= 0x80 >> bit;
        }
        push(byte);
      }
    }
  }
  push(ESC, 0x64, 0x03); // feed
  if (opts.beep !== false) push(ESC, 0x42, 0x03, 0x02);
  if (opts.cut !== false) push(GS, 0x56, 0x00);
  return Uint8Array.from(out);
}

/** رسم التذكرة على canvas (للمتصفح فقط) وإرجاع البايتات */
export async function buildRasterTicket(order, opts = {}) {
  if (typeof document === 'undefined') throw new Error('raster rendering needs a browser');
  const widthDots = Number(opts.widthDots) === 384 ? 384 : 576;
  const pad = Math.round(widthDots * 0.03);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context unavailable');
  const base = widthDots >= 576 ? 26 : 20;
  const font = (size, bold) => `${bold ? '700 ' : '400 '}${Math.round(size)}px "Segoe UI", Tahoma, Arial, sans-serif`;
  const blocks = ticketBlocks(order, opts);
  // تمريرة أولى: نقيس ونلفّ السطور
  const drawn = [];
  let y = pad;
  for (const b of blocks) {
    if (b.rule) { drawn.push({ rule: true, y }); y += Math.round(base * 0.7); continue; }
    const size = base * (b.scale || 1);
    const lh = Math.round(size * 1.35);
    // الكمية عمود لوحده عشان الاسم يفضل باتجاه واحد
    let qtyStr = '';
    let qtyW = 0;
    if (b.qty != null && b.qty !== '') {
      qtyStr = `${b.qty}x`;
      ctx.font = font(size, true);
      qtyW = Math.round(ctx.measureText(qtyStr).width + base * 0.3);
    }
    const maxW = widthDots - pad * 2 - qtyW;
    ctx.font = font(size, b.bold);
    const words = String(b.text == null ? '' : b.text).split(/\s+/).filter(Boolean);
    let line = '';
    let first = true;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        drawn.push({ text: line, qty: first ? qtyStr : '', qtyW, size, bold: b.bold, center: b.center, y });
        y += lh;
        first = false;
        line = word;
      } else line = test;
    }
    drawn.push({ text: line, qty: first ? qtyStr : '', qtyW, size, bold: b.bold, center: b.center, y });
    y += lh;
  }
  const height = y + pad;
  canvas.width = widthDots;
  canvas.height = height;
  const c2 = canvas.getContext('2d');
  if (!c2) throw new Error('canvas 2d context unavailable');
  c2.fillStyle = '#fff';
  c2.fillRect(0, 0, widthDots, height);
  c2.fillStyle = '#000';
  c2.textBaseline = 'top';
  for (const d of drawn) {
    if (d.rule) {
      c2.fillRect(pad, d.y + 4, widthDots - pad * 2, 2);
      continue;
    }
    const textX = pad + d.qtyW;
    c2.font = font(d.size, d.bold);
    const w = c2.measureText(d.text).width;
    const x = d.center && !d.qtyW ? Math.round((widthDots - w) / 2) : textX;
    if (d.qty) c2.fillText(d.qty, pad, d.y);
    c2.fillText(d.text, Math.max(textX, x), d.y);
  }
  const img = c2.getImageData(0, 0, widthDots, height);
  return rasterBytesFromPixels(img, { bandHeight: opts.bandHeight || 24, beep: opts.beep, cut: opts.cut });
}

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
  let bytes;
  if ((cfg.format || 'raster') === 'raster') {
    try {
      bytes = await buildRasterTicket(order, { ...opts, widthDots: cfg.widthDots });
    } catch (e) {
      // مفيش canvas (متصفح قديم) ← نرجع للنص بدل ما الطباعة تفشل
      bytes = buildTicketBytes(order, { ...opts, width: cfg.width });
    }
  } else {
    bytes = buildTicketBytes(order, { ...opts, width: cfg.width });
  }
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
