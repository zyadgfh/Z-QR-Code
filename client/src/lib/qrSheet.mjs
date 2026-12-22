/**
 * ورقة A4 لبطاقات QR جاهزة للطباعة، بتتبني في المتصفح من غير خادم ولا مكتبة PDF.
 *
 * كل بطاقة صورة JPEG داخل الملف: العربي بيترسم على canvas بحروفه المتصلة، فمش
 * محتاجين نضمّن خط ولا نعمل تشكيل. علامات القص خطوط متجهة، وبرّه البطاقة دايمًا.
 */

export const A4 = { w: 210, h: 297 };
/** المسافة بين البطاقات، وامتداد لون الحافة برّه خط القص (سماحية المقص) */
export const GAP = 6;
export const BLEED = 2;
const MARK = GAP - BLEED * 2; // بيقف عند امتداد البطاقة اللي جنبه

export const SHEETS = {
  4: { cols: 2, rows: 2, w: 90, h: 120 },
  9: { cols: 3, rows: 3, w: 60, h: 80 },
};

export const MAX_TABLES = 100;

/** مدى الترابيزات: أرقام صحيحة، من 1 لحد عدد الترابيزات، ومن أصغر لأكبر */
export function tableRange(from, to, max = MAX_TABLES) {
  const [a, b] = [Number(from), Number(to)];
  const top = Math.min(MAX_TABLES, Math.floor(Number(max)) || 0);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > top) return null;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** توزيع البطاقات على الصفحات بالمليمتر، والأصل أعلى الشمال */
export function layoutSheet(tables, perPage = 4) {
  const s = SHEETS[perPage] || SHEETS[4];
  const size = s.cols * s.rows;
  const left = (A4.w - s.cols * s.w - (s.cols - 1) * GAP) / 2;
  const top = (A4.h - s.rows * s.h - (s.rows - 1) * GAP) / 2;
  const pages = [];
  for (let i = 0; i < tables.length; i += size) {
    pages.push(tables.slice(i, i + size).map((table, k) => ({
      table,
      x: left + (k % s.cols) * (s.w + GAP),
      y: top + Math.floor(k / s.cols) * (s.h + GAP),
      w: s.w,
      h: s.h,
    })));
  }
  return pages;
}

/** 8 خطوط لكل بطاقة: اتنين في كل ركن، بتبدأ بعد امتداد اللون فمابتظهرش على البطاقة */
export function cutMarks({ x, y, w, h }) {
  const near = BLEED;
  const far = BLEED + MARK;
  const out = [];
  for (const cx of [x, x + w]) {
    out.push([cx, y - near, cx, y - far], [cx, y + h + near, cx, y + h + far]);
  }
  for (const cy of [y, y + h]) {
    out.push([x - near, cy, x - far, cy], [x + w + near, cy, x + w + far, cy]);
  }
  return out;
}

const PT = 72 / 25.4;
const num = (v) => String(Math.round(v * 1000) / 1000);
const color = (hex) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

/** نص UTF-16BE بالهيكس: الطريقة اللي PDF بيقبل بيها عنوان عربي */
function pdfText(s) {
  let out = 'FEFF';
  for (let i = 0; i < s.length; i += 1) out += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${out}>`;
}

function pageContent(cards, images) {
  // أصل PDF تحت الشمال؛ التخطيط من فوق
  const X = (mm) => num(mm * PT);
  const Y = (mm) => num((A4.h - mm) * PT);
  const L = (mm) => num(mm * PT);
  const rect = (hex, x, y, w, h) => `${color(hex)} rg ${X(x)} ${Y(y + h)} ${L(w)} ${L(h)} re f`;
  const ops = [];
  for (const c of cards) {
    const img = images.get(c.table);
    ops.push(rect(img.bleed, c.x - BLEED, c.y - BLEED, c.w + BLEED * 2, c.h + BLEED * 2));
    // تصميم حافته العليا بلون مختلف: نص المساحة الفوقاني بلونها، والصورة بتغطي اللي جوه
    if (img.bleedTop) ops.push(rect(img.bleedTop, c.x - BLEED, c.y - BLEED, c.w + BLEED * 2, BLEED + c.h * img.topShare));
  }
  for (const c of cards)
    ops.push(`q ${L(c.w)} 0 0 ${L(c.h)} ${X(c.x)} ${Y(c.y + c.h)} cm /T${c.table} Do Q`);
  ops.push('0.25 w 0 G');
  for (const c of cards)
    for (const [x1, y1, x2, y2] of cutMarks(c)) ops.push(`${X(x1)} ${Y(y1)} m ${X(x2)} ${Y(y2)} l S`);
  return ops.join('\n');
}

/**
 * يبني الملف. `images`: Map من رقم الترابيزة إلى
 * `{ jpeg: Uint8Array, width, height, bleed, bleedTop?, topShare? }`.
 */
export function buildSheetPdf({ tables, perPage = 4, images, title = 'QR' }) {
  const pages = layoutSheet(tables, perPage);
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const put = (chunk) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (id, dict, stream) => {
    offsets[id] = length;
    put(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };

  // 1 كتالوج، 2 شجرة الصفحات، 3 بيانات الملف، وبعدهم صورة لكل ترابيزة، وبعدهم صفحة ومحتواها
  const imageId = new Map(tables.map((t, i) => [t, 4 + i]));
  const firstPage = 4 + tables.length;
  put('%PDF-1.4\n');
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // سطر ثنائي: الملف مايتعاملش كنص
  object(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title ${pdfText(title)} >>`);
  for (const t of tables) {
    const img = images.get(t);
    object(imageId.get(t), `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>`, img.jpeg);
  }
  pages.forEach((cards, i) => {
    const id = firstPage + i * 2;
    const content = enc.encode(pageContent(cards, images));
    const xobjects = cards.map((c) => `/T${c.table} ${imageId.get(c.table)} 0 R`).join(' ');
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(A4.w * PT)} ${num(A4.h * PT)}] /Resources << /XObject << ${xobjects} >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${content.length} >>`, content);
  });

  const xref = length;
  const count = offsets.length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i += 1) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
