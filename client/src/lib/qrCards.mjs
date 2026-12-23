/**
 * رسم بطاقات QR للترابيزات على canvas: 11 تصميم (3 أصلية + 8 جديدة) ولون حر.
 *
 * دوال نقية: بتاخد `ctx` ومصفوفة الكود جاهزة، فبتشتغل في المتصفح وبتتختبر من غيره.
 * ثوابت القراءة بالكاميرا، مهما كان اللون المختار:
 *   - الكود دايمًا غامق على أبيض، وحواليه هامش 4 وحدات (المواصفة).
 *   - كل وحدة عدد صحيح من البكسلات، فمفيش خطوط رفيعة بين المربعات.
 */

export const CARD_W = 900;
export const CARD_H = 1200;
export const INK = '#1c1c1e';
const QUIET = 4;
const FONT = '"IBM Plex Sans Arabic", -apple-system, "Segoe UI", Tahoma, sans-serif';
const HEX = /^#[0-9a-f]{6}$/i;

/** #abc أو #aabbcc، وأي حاجة تانية ترجع للبديل */
export function normalizeColor(value, fallback = '#007aff') {
  const v = String(value || '').trim();
  if (HEX.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join('')}`.toLowerCase();
  return fallback;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** خلط لونين: 0 = الأول، 1 = التاني */
export function mix(a, b, t) {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** لون الكتابة فوق اللون المختار. 3:1 هو حد النص الكبير، وكل نص البطاقة كبير وتقيل */
export const textOn = (color) => (contrast(color, '#ffffff') >= 3 ? '#ffffff' : INK);

/** اللون المختار مغمّق لحد ما يتقري على خلفية فاتحة */
export function readable(color, background = '#ffffff') {
  let c = color;
  for (let i = 0; i < 12 && contrast(c, background) < 4.5; i += 1) c = mix(c, '#000000', 0.15);
  return c;
}

function box(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

function disc(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

/** سطر في النص: بيصغر لحد ما يدخل العرض، وبعد كده يتقص بنقط */
function line(ctx, text, x, y, { size, color, width = 760, weight = 800, min = 0.6, align = 'center' }) {
  let s = String(text);
  let px = size;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  const measure = () => {
    ctx.font = `${weight} ${px}px ${FONT}`;
    return ctx.measureText(s).width;
  };
  while (measure() > width && px > size * min) px -= 2;
  if (measure() > width) {
    while (s.length > 1 && ctx.measureText(`${s}…`).width > width) s = s.slice(0, -1).trimEnd();
    s = `${s}…`;
  }
  ctx.fillText(s, x, y);
}

/** الكود في مربع أبيض. `size` شامل الهامش الأبيض. */
function code(ctx, o, x, y, size) {
  const { modules, scale } = o;
  const n = modules.size;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);
  const cell = Math.max(1, Math.floor((size * scale) / (n + QUIET * 2)));
  const offset = Math.floor((size * scale - cell * n) / 2);
  const left = Math.round(x * scale) + offset;
  const top = Math.round(y * scale) + offset;
  ctx.fillStyle = INK;
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col < n; col += 1) {
      if (!modules.data[row * n + col]) continue;
      let run = 1;
      while (col + run < n && modules.data[row * n + col + run]) run += 1;
      ctx.fillRect((left + col * cell) / scale, (top + row * cell) / scale, (run * cell) / scale, cell / scale);
      col += run - 1;
    }
  }
}

const fillAll = (ctx, color) => {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
};

const MID = CARD_W / 2;

/** `bleed`: لون حافة البطاقة، بيتمد برّه خط القص في ملف الطباعة. `bleedTop` لو جزءها الفوقاني بلون تاني */
export const DESIGNS = [
  {
    id: 'classic', ar: 'كلاسيك', en: 'Classic', logo: true, bleed: () => '#ffffff', bleedTop: (c) => c, topShare: 210 / CARD_H,
    draw(ctx, o) {
      fillAll(ctx, '#ffffff');
      ctx.fillStyle = o.color;
      ctx.fillRect(0, 0, CARD_W, 210);
      const on = textOn(o.color);
      line(ctx, o.shopName, MID, 105, { size: 54, color: on });
      line(ctx, o.tableText, MID, 170, { size: 44, color: on });
      if (o.logo) {
        ctx.save();
        disc(ctx, MID, 300, 78, '#ffffff');
        ctx.clip();
        const ratio = Math.max(156 / o.logo.naturalWidth, 156 / o.logo.naturalHeight);
        const w = o.logo.naturalWidth * ratio;
        const h = o.logo.naturalHeight * ratio;
        ctx.drawImage(o.logo, MID - w / 2, 300 - h / 2, w, h);
        ctx.restore();
      }
      code(ctx, o, 150, o.logo ? 400 : 330, 600);
      line(ctx, o.scanText, MID, 1060, { size: 46, color: INK });
      line(ctx, o.path, MID, 1115, { size: 24, color: '#78716c', weight: 600 });
    },
  },
  {
    id: 'bold', ar: 'بارز', en: 'Bold', bleed: (c) => c,
    draw(ctx, o) {
      const on = textOn(o.color);
      fillAll(ctx, o.color);
      box(ctx, 60, 300, CARD_W - 120, 690, 44, '#ffffff');
      line(ctx, o.shopName, MID, 135, { size: 74, color: on });
      line(ctx, o.tableText, MID, 235, { size: 52, color: on });
      code(ctx, o, 125, 320, 650);
      line(ctx, o.scanText, MID, 1080, { size: 40, color: on, weight: 700 });
      line(ctx, o.path, MID, 1135, { size: 24, color: on, weight: 600 });
    },
  },
  {
    id: 'minimal', ar: 'مينيمال', en: 'Minimal', bleed: () => '#ffffff',
    draw(ctx, o) {
      fillAll(ctx, '#ffffff');
      box(ctx, 36, 36, CARD_W - 72, CARD_H - 72, 40);
      ctx.strokeStyle = o.color;
      ctx.lineWidth = 6;
      ctx.stroke();
      line(ctx, o.shopName, MID, 145, { size: 40, color: '#57534e', weight: 700 });
      code(ctx, o, 140, 200, 620);
      line(ctx, o.tableText, MID, 935, { size: 72, color: INK });
      line(ctx, o.scanText, MID, 1015, { size: 34, color: '#57534e', weight: 600 });
      line(ctx, o.path, MID, 1080, { size: 24, color: '#78716c', weight: 600 });
    },
  },
  {
    id: 'arch', ar: 'قوس', en: 'Arch', bleed: (c) => c,
    draw(ctx, o) {
      fillAll(ctx, o.color);
      // لوح بقمة قوس: نص دايرة فوق مستطيل
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(80, CARD_H - 200);
      ctx.lineTo(80, 440);
      ctx.arc(MID, 440, 370, Math.PI, 0);
      ctx.lineTo(CARD_W - 80, CARD_H - 200);
      ctx.closePath();
      ctx.fill();
      line(ctx, o.shopName, MID, 255, { size: 58, color: INK, width: 470 });
      line(ctx, o.scanText, MID, 330, { size: 34, color: '#57534e', width: 560, weight: 600 });
      code(ctx, o, 150, 375, 600);
      line(ctx, o.tableText, MID, 1125, { size: 84, color: textOn(o.color) });
    },
  },
  {
    id: 'frame', ar: 'إطار مزدوج', en: 'Double frame', bleed: () => '#ffffff',
    draw(ctx, o) {
      const ink = readable(o.color);
      fillAll(ctx, '#ffffff');
      ctx.strokeStyle = o.color;
      ctx.lineWidth = 14;
      ctx.strokeRect(45, 45, CARD_W - 90, CARD_H - 90);
      ctx.lineWidth = 3;
      ctx.strokeRect(70, 70, CARD_W - 140, CARD_H - 140);
      for (const [x, y] of [[70, 70], [CARD_W - 70, 70], [70, CARD_H - 70], [CARD_W - 70, CARD_H - 70]]) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - 26, y - 26, 52, 52);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = o.color;
        ctx.fillRect(-14, -14, 28, 28);
        ctx.restore();
      }
      line(ctx, o.shopName, MID, 195, { size: 62, color: ink, width: 680 });
      code(ctx, o, 160, 250, 580);
      ctx.fillStyle = o.color;
      ctx.fillRect(MID - 60, 872, 120, 4);
      line(ctx, o.tableText, MID, 975, { size: 80, color: INK, width: 680 });
      line(ctx, o.scanText, MID, 1055, { size: 34, color: '#57534e', weight: 600 });
    },
  },
  {
    id: 'split', ar: 'نصين', en: 'Split', bleed: () => '#ffffff', bleedTop: (c) => c, topShare: 620 / CARD_H,
    draw(ctx, o) {
      const on = textOn(o.color);
      fillAll(ctx, '#ffffff');
      ctx.fillStyle = o.color;
      ctx.fillRect(0, 0, CARD_W, 620);
      line(ctx, o.shopName, MID, 145, { size: 66, color: on });
      line(ctx, o.scanText, MID, 220, { size: 36, color: on, weight: 600 });
      box(ctx, 128, 268, 644, 644, 48, o.color);
      box(ctx, 140, 280, 620, 620, 40, '#ffffff');
      code(ctx, o, 160, 300, 580);
      line(ctx, o.tableText, MID, 1060, { size: 104, color: INK });
      line(ctx, o.path, MID, 1130, { size: 24, color: '#78716c', weight: 600 });
    },
  },
  {
    id: 'ticket', ar: 'تذكرة', en: 'Ticket', bleed: (c) => mix(c, '#ffffff', 0.82),
    draw(ctx, o) {
      const back = mix(o.color, '#ffffff', 0.82);
      fillAll(ctx, back);
      box(ctx, 60, 60, CARD_W - 120, CARD_H - 120, 40, '#ffffff');
      // تخريمة التذكرة: نص دايرة من الجنبين وخط متقطع بينهم
      disc(ctx, 60, 845, 38, back);
      disc(ctx, CARD_W - 60, 845, 38, back);
      ctx.strokeStyle = mix(o.color, '#ffffff', 0.4);
      ctx.lineWidth = 5;
      ctx.setLineDash([18, 14]);
      ctx.beginPath();
      ctx.moveTo(120, 845);
      ctx.lineTo(CARD_W - 120, 845);
      ctx.stroke();
      ctx.setLineDash([]);
      line(ctx, o.shopName, MID, 160, { size: 54, color: readable(o.color), width: 680 });
      code(ctx, o, 150, 205, 600);
      line(ctx, o.tableText, MID, 985, { size: 96, color: INK, width: 680 });
      line(ctx, o.scanText, MID, 1070, { size: 36, color: '#57534e', weight: 600 });
    },
  },
  {
    id: 'number', ar: 'رقم كبير', en: 'Big number', bleed: () => '#ffffff',
    draw(ctx, o) {
      const ink = readable(o.color);
      fillAll(ctx, '#ffffff');
      line(ctx, String(o.table), MID, 385, { size: 320, color: ink, width: 700, weight: 900 });
      line(ctx, o.tableWord, MID, 100, { size: 44, color: '#57534e', weight: 700 });
      code(ctx, o, 170, 420, 560);
      ctx.fillStyle = o.color;
      ctx.fillRect(60, 1015, CARD_W - 120, 6);
      line(ctx, o.shopName, MID, 1090, { size: 50, color: INK });
      line(ctx, o.scanText, MID, 1145, { size: 30, color: '#57534e', weight: 600 });
    },
  },
  {
    id: 'night', ar: 'ليلي', en: 'Night', bleed: () => '#141416',
    draw(ctx, o) {
      const back = '#141416';
      let accent = o.color;
      for (let i = 0; i < 12 && contrast(accent, back) < 4.5; i += 1) accent = mix(accent, '#ffffff', 0.15);
      fillAll(ctx, back);
      line(ctx, o.shopName, MID, 150, { size: 64, color: '#ffffff' });
      ctx.fillStyle = accent;
      ctx.fillRect(MID - 50, 190, 100, 6);
      box(ctx, 128, 248, 644, 644, 52, accent);
      box(ctx, 140, 260, 620, 620, 42, '#ffffff');
      code(ctx, o, 160, 280, 580);
      line(ctx, o.tableText, MID, 1015, { size: 88, color: accent });
      line(ctx, o.scanText, MID, 1095, { size: 36, color: '#d6d3d1', weight: 600 });
    },
  },
  {
    id: 'dots', ar: 'منقّط', en: 'Dots', bleed: (c) => mix(c, '#ffffff', 0.86),
    draw(ctx, o) {
      const back = mix(o.color, '#ffffff', 0.86);
      const dot = mix(o.color, '#ffffff', 0.62);
      fillAll(ctx, back);
      for (let y = 30, odd = 0; y < CARD_H; y += 38, odd ^= 1)
        for (let x = odd ? 49 : 30; x < CARD_W; x += 38) disc(ctx, x, y, 5, dot);
      box(ctx, 90, 90, CARD_W - 180, CARD_H - 180, 56, '#ffffff');
      line(ctx, o.shopName, MID, 200, { size: 56, color: readable(o.color), width: 640 });
      code(ctx, o, 160, 245, 580);
      box(ctx, 200, 865, 500, 120, 60, o.color);
      line(ctx, o.tableText, MID, 947, { size: 64, color: textOn(o.color), width: 420 });
      line(ctx, o.scanText, MID, 1055, { size: 36, color: '#57534e', weight: 600 });
    },
  },
  {
    id: 'ribbon', ar: 'شريط', en: 'Ribbon', bleed: () => '#ffffff',
    draw(ctx, o) {
      const dark = mix(o.color, '#000000', 0.35);
      fillAll(ctx, '#ffffff');
      line(ctx, o.shopName, MID, 140, { size: 62, color: INK });
      line(ctx, o.scanText, MID, 210, { size: 34, color: '#57534e', weight: 600 });
      code(ctx, o, 140, 245, 620);
      // شريط بطيّتين ورقم الترابيزة جواه
      for (const side of [-1, 1]) {
        const edge = MID + side * 400;
        const inner = MID + side * 330;
        ctx.fillStyle = dark;
        ctx.beginPath();
        ctx.moveTo(inner, 945);
        ctx.lineTo(edge, 945);
        ctx.lineTo(edge - side * 40, 1025);
        ctx.lineTo(edge, 1105);
        ctx.lineTo(inner, 1105);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = o.color;
      ctx.fillRect(MID - 350, 915, 700, 160);
      line(ctx, o.tableText, MID, 1022, { size: 82, color: textOn(o.color), width: 620 });
    },
  },
];

export const DESIGN_IDS = DESIGNS.map((d) => d.id);
export const designById = (id) => DESIGNS.find((d) => d.id === id) || DESIGNS[0];

/**
 * يرسم بطاقة ترابيزة واحدة. `modules` = ناتج `QRCode.create(url).modules`،
 * و`scale` = بكسل الـcanvas لكل وحدة من مقاس 900x1200.
 */
export function drawCard(ctx, designId, { modules, shopName, table, slug, lang = 'ar', color, logo = null, scale = 1 }) {
  const design = designById(designId);
  const ar = lang === 'ar';
  const tableWord = ar ? 'ترابيزة' : 'Table';
  ctx.save();
  ctx.scale(scale, scale);
  ctx.direction = ar ? 'rtl' : 'ltr';
  ctx.textBaseline = 'alphabetic';
  design.draw(ctx, {
    modules, scale, table, tableWord,
    shopName: String(shopName || ''),
    tableText: `${tableWord} ${table}`,
    scanText: ar ? 'امسح للطلب' : 'Scan to order',
    // عزل اتجاه المسار: من غيره بيتقلب ترتيبه وسط سياق عربي
    path: `\u2066/${slug}/t/${table}\u2069`,
    color: normalizeColor(color),
    logo: design.logo && logo && logo.naturalWidth ? logo : null,
  });
  ctx.restore();
}
