#!/usr/bin/env node
'use strict';

/**
 * فحص تراخيص الاعتماديات (المرحلة 6، البند 7) — بلا أي حزمة إضافية وبلا شبكة.
 *
 * بيقرا package-lock.json (v2/v3) وبيدوّر ترخيص كل حزمة مثبتة من package.json
 * بتاعها (وأحيانًا من سجل القفل نفسه)، وبيقيّم تعبير SPDX تقييمًا بسيطًا:
 *   A OR B  → مقبول لو أحد الطرفين مقبول
 *   A AND B → مقبول لو الطرفان مقبولان
 *
 * الفشل (exit 1) عند: ترخيص في القائمة الممنوعة، أو ترخيص غير معروف/غير موجود.
 * الاستثناءات المقصودة تُكتب في .license-allowlist.json باسم الحزمة والسبب،
 * فتبقى ظاهرة في المستودع وقابلة للمراجعة بدل ما تتخفي.
 *
 * التشغيل: npm run check:licenses   (يحتاج node_modules — أي بعد npm ci)
 */

const fs = require('node:fs');
const path = require('node:path');

// تراخيص مسموحة: كلها تسمح الاستخدام التجاري وإعادة التوزيع مع نسبة الإسناد
const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'Artistic-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'ISC',
  'MIT',
  'MIT-0',
  // MPL-2.0: كوبي-ليفت على مستوى الملف فقط — لا يفرض شيئًا على كودنا
  'MPL-2.0',
  // OFL-1.1: خطوط (SIL Open Font) — الاستخدام والتضمين مسموحان
  'OFL-1.1',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'X11',
  'Zlib',
]);

// تراخيص ممنوعة صراحة: كوبي-ليفت يفرض شروطًا على كودنا، أو ترخيص تجاري/مقيّد
const DENIED = new Set([
  'AGPL-3.0',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'BUSL-1.1',
  'CC-BY-NC-4.0',
  'Commons-Clause',
  'Elastic-2.0',
  'GPL-2.0',
  'GPL-2.0-only',
  'GPL-3.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'LGPL-2.1',
  'LGPL-3.0',
  'SSPL-1.0',
]);

function normalize(expr) {
  return String(expr || '')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** يقيّم تعبير SPDX: OR أعلى أولوية من AND (كما في مواصفة SPDX) */
function isAllowed(expr) {
  const clean = normalize(expr);
  if (!clean) return false;
  return clean.split(/\s+OR\s+/i).some((branch) =>
    branch
      .split(/\s+AND\s+/i)
      .map((part) => part.trim())
      .filter(Boolean)
      .every((part) => ALLOWED.has(canonical(part)))
  );
}

function isDenied(expr) {
  const clean = normalize(expr);
  if (!clean) return false;
  // تعبير ممنوع لو كل بديل فيه جزء ممنوع (OR: لو فيه بديل مسموح فالحزمة مقبولة)
  return !clean.split(/\s+OR\s+/i).some((branch) =>
    branch
      .split(/\s+AND\s+/i)
      .map((p) => canonical(p.trim()))
      .filter(Boolean)
      .every((p) => ALLOWED.has(p))
  ) && clean.split(/\s+AND\s+/i).some((p) => DENIED.has(canonical(p.trim())));
}

function canonical(part) {
  const p = String(part || '').trim();
  const lower = p.toLowerCase();
  // أسماء شائعة بأحرف مختلفة
  if (lower === 'mit license') return 'MIT';
  if (lower === 'apache 2.0' || lower === 'apache-2') return 'Apache-2.0';
  if (lower === 'bsd') return 'BSD-3-Clause';
  if (lower === 'isc license') return 'ISC';
  // نسخة أو صيغة مثل "MIT*" أو "SEE LICENSE IN LICENSE"
  if (p.endsWith('*')) return canonical(p.slice(0, -1));
  return p;
}

function licenseOf(root, key, lockEntry) {
  const pkgPath = path.join(root, key, 'package.json');
  let pkg = null;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    pkg = null;
  }
  const fromPkg = pkg && (pkg.license || pkg.licenses);
  if (typeof fromPkg === 'string' && fromPkg.trim()) return fromPkg.trim();
  if (Array.isArray(fromPkg) && fromPkg.length) {
    const parts = fromPkg.map((x) => (typeof x === 'string' ? x : x && x.type)).filter(Boolean);
    if (parts.length) return parts.join(' OR ');
  }
  if (fromPkg && typeof fromPkg === 'object' && fromPkg.type) return String(fromPkg.type);
  if (lockEntry && typeof lockEntry.license === 'string' && lockEntry.license.trim()) return lockEntry.license.trim();
  return '';
}

function nameFromKey(key) {
  const at = key.lastIndexOf('node_modules/');
  return at === -1 ? key : key.slice(at + 'node_modules/'.length);
}

function main() {
  const root = path.resolve(__dirname, '..');
  const lockPath = path.join(root, 'package-lock.json');
  if (!fs.existsSync(lockPath)) {
    console.error('package-lock.json غير موجود — شغّل npm ci أولًا');
    process.exit(2);
  }
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const packages = lock.packages || {};

  let allowlist = {};
  const allowPath = path.join(root, '.license-allowlist.json');
  if (fs.existsSync(allowPath)) {
    try {
      allowlist = JSON.parse(fs.readFileSync(allowPath, 'utf8')) || {};
    } catch (err) {
      console.error('.license-allowlist.json غير صالح:', err.message);
      process.exit(2);
    }
  }

  const rows = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (!key || !key.includes('node_modules/')) continue; // الجذر وworkspaces المحلية
    if (entry && entry.link) continue;
    const name = nameFromKey(key);
    const license = licenseOf(root, key, entry);
    rows.push({ name, version: (entry && entry.version) || '', license });
  }

  const violations = [];
  const counts = new Map();
  for (const row of rows) {
    const label = row.license || '(بدون ترخيص)';
    counts.set(label, (counts.get(label) || 0) + 1);
    if (allowlist[row.name]) continue;
    if (isAllowed(row.license)) continue;
    if (isDenied(row.license)) violations.push({ ...row, reason: 'ترخيص ممنوع' });
    else violations.push({ ...row, reason: row.license ? 'ترخيص غير مسموح/غير معروف' : 'ترخيص غير مذكور' });
  }

  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log(`الحزم المثبتة: ${rows.length}`);
  console.log('التوزيع: ' + top.map(([k, v]) => `${k}=${v}`).join(' · '));

  if (violations.length) {
    console.error(`\nفشل: ${violations.length} حزمة بترخيص غير مقبول:`);
    for (const v of violations.slice(0, 60)) {
      console.error(`  - ${v.name}@${v.version} → ${v.license || 'بدون ترخيص'} (${v.reason})`);
    }
    if (violations.length > 60) console.error(`  … و${violations.length - 60} أخرى`);
    console.error('\nالحل: استبدل الحزمة، أو أضفها إلى .license-allowlist.json مع السبب.');
    process.exit(1);
  }
  console.log('كل التراخيص مقبولة.');
}

if (require.main === module) main();

module.exports = { isAllowed, isDenied, canonical, normalize };
