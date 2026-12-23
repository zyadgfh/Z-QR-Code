import QRCode from 'qrcode';
import { CARD_H, CARD_W, designById, drawCard, normalizeColor } from './qrCards.mjs';
import { SHEETS, buildSheetPdf, type PerPage, type SheetImage } from './qrSheet.mjs';

/** الجزء اللي محتاج المتصفح من بطاقات الـQR: الخطوط والشعار والـcanvas. الرسم نفسه في qrCards.mjs */

export type CardStyle = { design: string; color: string; shopName: string; slug: string; lang: 'ar' | 'en'; base: string; logoUrl: string | null };

const PRINT_DPI = 300;

/** شعار من دومين تاني من غير CORS بيقفل تصدير الـcanvas، فبنطلبه بـCORS ولو رفض بنكمّل من غيره */
async function loadLogo(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return null;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

async function prepare(style: CardStyle) {
  await Promise.all([
    document.fonts?.load('800 48px "IBM Plex Sans Arabic"', 'ترابيزة 1').catch(() => []),
    document.fonts?.load('600 48px "IBM Plex Sans Arabic"', 'ترابيزة 1').catch(() => []),
  ]);
  return designById(style.design).logo ? loadLogo(style.logoUrl) : null;
}

function paint(canvas: HTMLCanvasElement, style: CardStyle, table: number, width: number, logo: HTMLImageElement | null) {
  const scale = width / CARD_W;
  canvas.width = Math.round(width);
  canvas.height = Math.round(CARD_H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  drawCard(ctx, style.design, {
    modules: QRCode.create(`${style.base}/${style.slug}/t/${table}`, { errorCorrectionLevel: 'M' }).modules,
    shopName: style.shopName, table, slug: style.slug, lang: style.lang, color: style.color, logo, scale,
  });
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas export failed'))), type, quality));

/** معاينة على canvas موجود في الصفحة */
export async function previewCard(canvas: HTMLCanvasElement, style: CardStyle, table: number, width: number, stale: () => boolean) {
  const logo = await prepare(style);
  if (!stale()) paint(canvas, style, table, width, logo);
}

export async function cardPng(style: CardStyle, table: number): Promise<Blob> {
  const logo = await prepare(style);
  const canvas = document.createElement('canvas');
  paint(canvas, style, table, CARD_W, logo);
  return toBlob(canvas, 'image/png');
}

/** ملف A4 لمدى ترابيزات. `onProgress` بعد كل بطاقة. */
export async function sheetPdf(style: CardStyle, tables: number[], perPage: PerPage, onProgress: (done: number) => void): Promise<Blob> {
  const logo = await prepare(style);
  const width = Math.round((SHEETS[perPage].w / 25.4) * PRINT_DPI);
  const design = designById(style.design);
  const color = normalizeColor(style.color);
  const canvas = document.createElement('canvas');
  const images = new Map<number, SheetImage>();
  for (const table of tables) {
    paint(canvas, style, table, width, logo);
    const blob = await toBlob(canvas, 'image/jpeg', 0.95);
    images.set(table, {
      jpeg: new Uint8Array(await blob.arrayBuffer()),
      width: canvas.width,
      height: canvas.height,
      bleed: design.bleed(color),
      bleedTop: design.bleedTop?.(color),
      topShare: design.topShare,
    });
    onProgress(images.size);
  }
  return new Blob([buildSheetPdf({ tables, perPage, images, title: `${style.shopName} QR ${tables[0]}-${tables[tables.length - 1]}` })], { type: 'application/pdf' });
}
