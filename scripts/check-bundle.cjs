#!/usr/bin/env node
'use strict';

/**
 * بوابة ميزانية حزمة العميل (جولة لوحات القيادة — جودة صارمة).
 * يقيس مجموع JS gzipped للملفات المشار إليها من dist/index.html (حزمة الإقلاع
 * الأولية التي ينزّلها المتصفح عند أول زيارة) ويفشل إن تجاوزت السقف.
 * الافتراضي 200KB — قابل للتجاوز عبر BUNDLE_BUDGET_KB.
 * الاستخدام: npm run check:bundle (بعد npm run build)
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const dist = path.join(__dirname, '..', 'client', 'dist');
const html = path.join(dist, 'index.html');
const BUDGET_KB = Number(process.env.BUNDLE_BUDGET_KB || 200);

if (!fs.existsSync(html)) {
  console.error('check:bundle: dist/index.html غير موجود — شغّل npm run build أولًا');
  process.exit(1);
}

const htmlSrc = fs.readFileSync(html, 'utf8');
const files = [...new Set(htmlSrc.match(/assets\/[A-Za-z0-9_.-]+\.js/g) || [])];
if (!files.length) {
  console.error('check:bundle: لا توجد حزم JS في dist/index.html');
  process.exit(1);
}

let total = 0;
const rows = [];
for (const rel of files) {
  const buf = fs.readFileSync(path.join(dist, rel));
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  total += gz;
  rows.push({ rel, gz, raw: buf.length });
}

rows.sort((a, b) => b.gz - a.gz);
for (const r of rows) {
  console.log(`  ${r.rel.padEnd(44)} gzip ${(r.gz / 1024).toFixed(1).padStart(7)} KB | raw ${(r.raw / 1024).toFixed(1)} KB`);
}
const totalKb = total / 1024;
console.log(`  ${'-'.repeat(78)}`);
console.log(`  حزمة الإقلاع الأولية: ${totalKb.toFixed(1)} KB gzipped من ${rows.length} ملف — السقف ${BUDGET_KB} KB`);

if (totalKb > BUDGET_KB) {
  console.error(`check:bundle: فشل — تجاوز السقف بـ ${(totalKb - BUDGET_KB).toFixed(1)} KB. راجع التقسيم الكسول في vite.config.ts و App.tsx`);
  process.exit(1);
}
console.log('check:bundle: PASS');
