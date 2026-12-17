'use strict';

/**
 * ترحيل المال من الجنيه (فاصلة عائمة) إلى القروش (عدد صحيح) — D6.
 *
 * بيمشي على كل مجموعة فيها مال، وبيحوّل كل حقل مالي قديم `total` إلى
 * `total_minor` بعد ضربه في 100. الشكل الجديد هو اللي طبقة التخزين
 * (server/db/moneyStore.js) بتقراه، فالكود بيشتغل قبل الترحيل وبعده.
 *
 * أمان التشغيل:
 * - مكرر بأمان (idempotent): الوثيقة اللي اترحّلت بتتخطى في المرة الجاية،
 *   والتشغيل التاني بلا أي كتابة.
 * - بيرفض أي قيمة مش قرش كامل (أكثر من خانتين عشريتين)، أو مش رقم، أو سالبة
 *   في حقل مش مسموح له بالسالب — وبيوقف بكامله قبل ما يكتب حاجة، إلا لو
 *   اتداه `--skip-bad` فيسيب الوثيقة دي زي ما هي ويقول عليها.
 * - `--dry-run` الافتراضي: بيقرا ويحسب ويقول الأرقام، وبلا كتابة.
 *
 * الاستخدام:
 *   node server/scripts/migrate-money-minor.js --dry-run
 *   node server/scripts/migrate-money-minor.js --apply --shop shop_xxx
 * ملاحظة: بيمشي على المحوّل الخام (createDB)، مش الغلاف، عشان يقرا الشكل
 * المخزَّن الحقيقي. ما بيتشغّلش على الإنتاج غير بموافقة صاحب المشروع.
 */

const money = require('../lib/money');
const { SCHEMA } = require('../db/moneyStore');

const SIGNED = new Set(['difference']); // الحقل الوحيد المسموح له بالسالب (فرق الوردية)

/** هل القيمة القديمة قرش كامل؟ */
function cleanMajor(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const scaled = n * 100;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  const minor = Math.round(scaled);
  if (!Number.isSafeInteger(minor)) return null;
  return minor;
}

function fieldName(field) {
  return typeof field === 'string' ? field : field.name;
}
function applies(field, doc) {
  return typeof field === 'string' || !field.when || field.when(doc);
}

/**
 * يحوّل وثيقة واحدة. بيرجع { doc, changed, bad }.
 * `changed` معناه في حقول اتحولت؛ `bad` قايمة مشاكل تمنع الكتابة.
 */
function convertDoc(schema, doc) {
  const out = { ...doc };
  const bad = [];
  let changed = false;

  for (const field of schema.fields || []) {
    const name = fieldName(field);
    if (!applies(field, out)) continue;
    if (out[`${name}_minor`] !== undefined) {
      if (out[name] !== undefined) {
        delete out[name];
        changed = true;
      }
      continue;
    }
    if (out[name] === undefined || out[name] === null) continue;
    const minor = cleanMajor(out[name]);
    if (minor === null || (minor < 0 && !SIGNED.has(name))) {
      bad.push(`${name}=${String(out[name])}`);
      continue;
    }
    out[`${name}_minor`] = minor;
    delete out[name];
    changed = true;
  }

  for (const [listName, sub] of Object.entries(schema.lists || {})) {
    if (!Array.isArray(out[listName])) continue;
    out[listName] = out[listName].map((row) => {
      const res = convertDoc(sub, row || {});
      if (res.bad.length) bad.push(`${listName}[].${res.bad.join(',')}`);
      if (res.changed) changed = true;
      return res.doc;
    });
  }

  for (const [mapName, keys] of Object.entries(schema.maps || {})) {
    const source = out[mapName];
    if (!source || typeof source !== 'object') continue;
    const next = { ...source };
    for (const key of keys) {
      if (next[`${key}_minor`] !== undefined) {
        if (next[key] !== undefined) {
          delete next[key];
          changed = true;
        }
        continue;
      }
      if (next[key] === undefined || next[key] === null) continue;
      const minor = cleanMajor(next[key]);
      if (minor === null) {
        bad.push(`${mapName}.${key}=${String(next[key])}`);
        continue;
      }
      next[`${key}_minor`] = minor;
      delete next[key];
      changed = true;
    }
    out[mapName] = next;
  }

  return { doc: out, changed, bad };
}

/**
 * الترحيل على محوّل قاعدة بيانات خام.
 * بيرجع تقريرًا: كم وثيقة اترحّلت، كم اتخطت، والوثائق المرفوضة.
 */
async function migrate(db, { apply = false, skipBad = false, shopId = null, collections = null } = {}) {
  const report = { applied: apply, scanned: 0, changed: 0, skipped: 0, refused: [], written: 0, by_collection: {} };
  const targets = collections && collections.length ? collections : Object.keys(SCHEMA);
  const plan = [];

  // الجولة الأولى: قراءة وتحقق بس — أي قيمة مش قرش كامل بتوقف الترحيل كله
  // قبل ما يتكتب حرف واحد.
  for (const collection of targets) {
    const schema = SCHEMA[collection];
    if (!schema) continue;
    const filters = shopId ? [{ field: 'shop_id', value: shopId }] : [];
    const rows = await db.query(collection, filters);
    const stat = { scanned: rows.length, changed: 0, skipped: 0, refused: 0 };
    for (const row of rows) {
      report.scanned += 1;
      const { doc, changed, bad } = convertDoc(schema, row);
      if (bad.length) {
        report.refused.push({ collection, id: row.id, problems: bad });
        stat.refused += 1;
        continue;
      }
      if (!changed) {
        report.skipped += 1;
        stat.skipped += 1;
        continue;
      }
      report.changed += 1;
      stat.changed += 1;
      plan.push({ collection, id: row.id, doc });
    }
    report.by_collection[collection] = stat;
  }

  if (report.refused.length && !skipBad) return report;

  // الجولة التانية: الكتابة، وبس بعد ما التحقق كله عدّى
  if (apply) {
    for (const step of plan) {
      await db.set(step.collection, step.id, step.doc);
      report.written += 1;
    }
  }
  return report;
}


/**
 * الرجوع: `_minor` ← الحقل القديم بالجنيه. عكسي تمامًا لأن المخزَّن عدد صحيح
 * بالقروش، فالقسمة على 100 مضبوطة بلا فقد.
 */
function revertDoc(schema, doc) {
  const out = { ...doc };
  let changed = false;
  for (const field of schema.fields || []) {
    const name = fieldName(field);
    if (!applies(field, out)) continue;
    const stored = out[`${name}_minor`];
    if (stored === undefined) continue;
    if (stored !== null) out[name] = money.toMajor(money.assertMinor(stored));
    delete out[`${name}_minor`];
    changed = true;
  }
  for (const [listName, sub] of Object.entries(schema.lists || {})) {
    if (!Array.isArray(out[listName])) continue;
    out[listName] = out[listName].map((row) => {
      const res = revertDoc(sub, row || {});
      if (res.changed) changed = true;
      return res.doc;
    });
  }
  for (const [mapName, keys] of Object.entries(schema.maps || {})) {
    const source = out[mapName];
    if (!source || typeof source !== 'object') continue;
    const next = { ...source };
    for (const key of keys) {
      if (next[`${key}_minor`] === undefined) continue;
      next[key] = money.toMajor(money.assertMinor(next[`${key}_minor`]));
      delete next[`${key}_minor`];
      changed = true;
    }
    out[mapName] = next;
  }
  return { doc: out, changed, bad: [] };
}

async function revert(db, { apply = false, shopId = null } = {}) {
  const report = { rollback: true, applied: apply, scanned: 0, changed: 0, written: 0 };
  const plan = [];
  for (const collection of Object.keys(SCHEMA)) {
    const schema = SCHEMA[collection];
    const filters = shopId ? [{ field: 'shop_id', value: shopId }] : [];
    for (const row of await db.query(collection, filters)) {
      report.scanned += 1;
      const { doc, changed } = revertDoc(schema, row);
      if (!changed) continue;
      report.changed += 1;
      plan.push({ collection, id: row.id, doc });
    }
  }
  if (apply) {
    for (const step of plan) {
      await db.set(step.collection, step.id, step.doc);
      report.written += 1;
    }
  }
  return report;
}

async function main(argv = process.argv.slice(2)) {
  const apply = argv.includes('--apply');
  const rollback = argv.includes('--rollback');
  const skipBad = argv.includes('--skip-bad');
  const shopArg = argv.indexOf('--shop');
  const shopId = shopArg >= 0 ? argv[shopArg + 1] : null;
  if (apply && !process.env.FIREBASE_PROJECT_ID && process.env.DB_ADAPTER !== 'firestore') {
    console.error('الترحيل على قاعدة حقيقية محتاج DB_ADAPTER=firestore وبيانات اعتماد Firebase Admin.');
  }
  const { createDB } = require('../db');
  const db = createDB(process.env);
  const report = rollback ? await revert(db, { apply, shopId }) : await migrate(db, { apply, skipBad, shopId });
  console.log(JSON.stringify(report, null, 2));
  if (report.refused.length) {
    console.error(`اتوقفت: ${report.refused.length} وثيقة فيها قيم مش قروش كاملة. ما اتكتبش حاجة.`);
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  });
}

module.exports = { migrate, revert, convertDoc, revertDoc, cleanMajor };
