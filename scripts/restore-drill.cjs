#!/usr/bin/env node
'use strict';

/**
 * تدريب الاستعادة (المرحلة 6، البند 3) — بيتنفّذ فعلًا، مش على الورق.
 *
 * الخطوات على مسار الكود الحقيقي نفسه اللي بيستخدمه الكرون واللوحة:
 *   1. مصدر بيانات (محل حقيقي من بذرة الديمو، أو ملف نسخة جاهز بـ--artifact)
 *   2. buildBackup ثم encodeBackup  → ملف gzip على القرص (النسخة الفعلية)
 *   3. قاعدة جديدة فاضية تمامًا (مساحة مؤقتة تُرمى بعد التدريب)
 *   4. decodeBackup ثم restoreIntoNewShop → الاسترجاع الحقيقي
 *   5. مقارنة العدد والحقول بين الأصل والمسترجَع، ورفض النسخ التالفة بصوت عالٍ
 *
 * لا يلمس Firestore الحقيقي ولا أي بيانات حية، ولا يحتاج شبكة ولا مفاتيح.
 * أي اختلاف = exit 1 مع بيان الفرق.
 *
 * التشغيل:
 *   node scripts/restore-drill.cjs                          # تدريب على بذرة الديمو
 *   node scripts/restore-drill.cjs --artifact /path/b.gz    # تدريب على نسخة حقيقية
 *   node scripts/restore-drill.cjs --keep                   # يحتفظ بملف النسخة ويطبع مساره
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MemoryDB } = require('../server/db/memory');
const { seedDemo } = require('../server/seed');
const backup = require('../server/services/backup');

const COLLECTIONS = [
  'categories',
  'items',
  'option_groups',
  'options',
  'branches',
  'discounts',
  'orders',
  'loyalty_accounts',
  'finance_events',
  'finance_shifts',
];

function argOf(argv, name) {
  const i = argv.indexOf(name);
  return i === -1 ? null : argv[i + 1] || null;
}

function sortedStrings(values) {
  return values.map((v) => String(v == null ? '' : v)).sort();
}

/** يبني مصدرًا فيه محل واحد على الأقل بأصناف وطلبات — أو يرمي لو البذرة غير صالحة */
async function buildSource() {
  const db = new MemoryDB();
  await seedDemo(db);
  const shops = await db.query('shops', []);
  if (!shops.length) throw new Error('بذرة الديمو ما فيهاش أي محل — التدريب محتاج مصدرًا');

  let chosen = null;
  let best = -1;
  for (const shop of shops) {
    // eslint-disable-next-line no-await-in-loop
    const orders = await db.query('orders', [{ field: 'shop_id', value: shop.id }]);
    if (orders.length > best) {
      best = orders.length;
      chosen = shop;
    }
  }
  if (!chosen) throw new Error('مفيش محل صالح في البذرة');

  const items = await db.query('items', [{ field: 'shop_id', value: chosen.id }]);
  if (!items.length) throw new Error('المحل المختار بلا أصناف — النسخة هتكون فارغة والتدريب بلا معنى');

  if (!best) {
    // نسخة بلا طلبات لا تثبت استرجاع المال: نضيف طلبًا واحدًا كجزء من بيانات المصدر
    const now = Date.now();
    await db.set('orders', 'ord_drill_seed', {
      id: 'ord_drill_seed',
      shop_id: chosen.id,
      number: 9001,
      table_number: 1,
      status: 'done',
      total: 4150,
      subtotal: 4150,
      created_at: now - 3600_000,
      items: [{ item_id: items[0].id, name: items[0].name, qty: 1, price: 4150, line_total: 4150 }],
    });
  }
  return { db, shopId: chosen.id };
}

async function countsFor(db, shopId) {
  const out = {};
  for (const col of COLLECTIONS) {
    // eslint-disable-next-line no-await-in-loop
    out[col] = (await db.query(col, [{ field: 'shop_id', value: shopId }])).length;
  }
  return out;
}

function diff(label, expected, actual, failures) {
  const a = JSON.stringify(expected);
  const b = JSON.stringify(actual);
  if (a === b) return;
  failures.push(`${label}: الأصل ${a.slice(0, 300)} ≠ المسترجَع ${b.slice(0, 300)}`);
}

/** الحقول اللي بتثبت إن الاسترجاع نقل المحتوى نفسه مش عدّادات فاضية */
async function fingerprint(db, shopId) {
  const [cats, items, orders] = await Promise.all([
    db.query('categories', [{ field: 'shop_id', value: shopId }]),
    db.query('items', [{ field: 'shop_id', value: shopId }]),
    db.query('orders', [{ field: 'shop_id', value: shopId }]),
  ]);
  return {
    category_names: sortedStrings(cats.map((c) => c.name)),
    item_names: sortedStrings(items.map((i) => i.name)),
    item_prices: sortedStrings(items.map((i) => i.price)),
    order_totals: sortedStrings(orders.map((o) => o.total)),
    order_statuses: sortedStrings(orders.map((o) => o.status)),
  };
}

/** النسخ التالفة لازم تفشل بصوت عالٍ بكود معروف — مش ترجع نجاحًا صامتًا */
function assertRejects(label, fn, expectedCode, failures) {
  return Promise.resolve()
    .then(fn)
    .then(() => failures.push(`${label}: المفروض يرفض، لكنه نجح`))
    .catch((err) => {
      const code = err && err.code ? String(err.code) : '';
      if (expectedCode && code !== expectedCode) {
        failures.push(`${label}: متوقع ${expectedCode} وطلع ${code || (err && err.message) || 'خطأ بلا كود'}`);
      }
    });
}

/**
 * @param {{artifactPath?: string, keep?: boolean}} opts
 * @returns {Promise<{ok: boolean, artifact: string, counts: object, checks: string[], failures: string[]}>}
 */
async function runDrill(opts = {}) {
  const checks = [];
  const failures = [];

  let artifactPath = opts.artifactPath || null;
  let sourceCounts = null;
  let sourcePrint = null;
  let tmpDir = null;

  if (!artifactPath) {
    const { db, shopId } = await buildSource();
    const built = await backup.buildBackup(db, shopId);
    sourceCounts = backup.countsOf(built);
    sourcePrint = await fingerprint(db, shopId);
    const bytes = backup.encodeBackup(built);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-drill-'));
    artifactPath = path.join(tmpDir, 'backup.gz');
    fs.writeFileSync(artifactPath, bytes);
    checks.push(`نسخة مبنية من كود الإنتاج: ${bytes.length} بايت (gzip)`);
  } else {
    const bytes = fs.readFileSync(artifactPath);
    checks.push(`نسخة جاهزة من القرص: ${bytes.length} بايت`);
  }

  // قاعدة الاسترجاع فاضية تمامًا — لو الاسترجاع نجح فهذا يعني أن الملف وحده كافٍ
  const target = new MemoryDB();
  const decoded = backup.decodeBackup(fs.readFileSync(artifactPath));
  checks.push(`schema=${decoded.schema}، تاريخ النسخة=${decoded.exported_at || 'غير مذكور'}`);

  const restored = await backup.restoreIntoNewShop(target, decoded, {
    name: `${decoded.shop.name} (drill)`.slice(0, 60),
    slug: 'restore-drill',
    ownerEmail: 'drill@example.test',
    ownerPasswordHash: 'scrypt:drill:not-a-real-hash',
  });
  checks.push(`استُرجعت في محل جديد ${restored.shop_id} (${restored.slug}) — غير محل المصدر`);

  if (restored.shop_id === decoded.shop.slug) {
    failures.push('الاسترجاع كتب فوق معرّف المصدر بدل مساحة جديدة');
  }

  const targetCounts = await countsFor(target, restored.shop_id);
  if (sourceCounts) {
    for (const col of COLLECTIONS) {
      if ((sourceCounts[col] || 0) !== (targetCounts[col] || 0)) {
        failures.push(`عدد ${col}: الأصل ${sourceCounts[col] || 0} ≠ المسترجَع ${targetCounts[col] || 0}`);
      }
    }
    checks.push(`الأعداد مطابقة: ${COLLECTIONS.map((c) => `${c}=${targetCounts[c]}`).join(' · ')}`);
  } else {
    // نسخة جاهزة: المرجع هو أعداد النسخة نفسها (meta.counts) — لو الاسترجاع أسقط
    // مجموعة كاملة، الفرق يظهر هنا.
    const meta = (decoded.meta && decoded.meta.counts) || {};
    for (const col of COLLECTIONS) {
      if (meta[col] === undefined) continue;
      if (Number(meta[col]) !== Number(targetCounts[col] || 0)) {
        failures.push(`عدد ${col}: النسخة تقول ${meta[col]} والمسترجَع ${targetCounts[col] || 0}`);
      }
    }
    checks.push(`أعداد المسترجَع مطابقة لِما في النسخة: ${COLLECTIONS.map((c) => `${c}=${targetCounts[c]}`).join(' · ')}`);
  }

  if (sourcePrint) {
    const targetPrint = await fingerprint(target, restored.shop_id);
    for (const key of Object.keys(sourcePrint)) diff(key, sourcePrint[key], targetPrint[key], failures);
    checks.push('أسماء الأصناف والفئات وأسعارها وإجماليات الطلبات مطابقة حقلًا بحقل');
  }

  // المال: أي حقل نقدي مسترجع لازم يفضل عددًا صحيحًا (قروش)
  const restoredOrders = await target.query('orders', [{ field: 'shop_id', value: restored.shop_id }]);
  const badMoney = restoredOrders.filter((o) => typeof o.total === 'number' && !Number.isInteger(o.total));
  if (badMoney.length) failures.push(`${badMoney.length} طلب بإجمالي غير صحيح (كسور في القروش)`);
  else checks.push('كل إجماليات الطلبات المسترجعة أعداد صحيحة');

  // نسخ تالفة: لازم ترفض بكود صريح
  await assertRejects(
    'ملف ليس gzip',
    () => Promise.resolve().then(() => backup.decodeBackup(Buffer.from('not-a-backup'))),
    'INVALID_BACKUP',
    failures
  );
  await assertRejects(
    'schema غير مدعوم',
    () => {
      const zlib = require('node:zlib');
      const bad = zlib.gzipSync(Buffer.from(JSON.stringify({ schema: 'other-1', shop: { name: 'محل' } })));
      return Promise.resolve().then(() => backup.decodeBackup(bad));
    },
    'UNSUPPORTED_SCHEMA',
    failures
  );
  await assertRejects(
    'نسخة بلا اسم محل',
    () => {
      const zlib = require('node:zlib');
      const bad = zlib.gzipSync(
        Buffer.from(JSON.stringify({ schema: 'z-qr-code-backup-1', shop: { name: '' }, items: [] }))
      );
      return Promise.resolve().then(() => backup.decodeBackup(bad));
    },
    'INVALID_BACKUP',
    failures
  );
  await assertRejects(
    'استرجاع بلا كلمة سر مالك',
    () => backup.restoreIntoNewShop(new MemoryDB(), decoded, { ownerEmail: 'x@example.test' }),
    'PASSWORD_REQUIRED',
    failures
  );
  checks.push('أربع حالات نسخ تالفة/ناقصة رُفضت بأكوادها الصحيحة');

  if (!opts.keep && tmpDir) {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ملفات مؤقتة — فشل الحذف لا يفشل التدريب */
    }
  }

  // مسار النسخة يُطبع فقط عند طلب الاحتفاظ بها؛ بعد الحذف لا معنى لطبع مسار ميت
  return { ok: failures.length === 0, artifact: opts.keep ? artifactPath : null, counts: targetCounts, checks, failures };
}

async function main() {
  const argv = process.argv.slice(2);
  const artifactPath = argOf(argv, '--artifact');
  const keep = argv.includes('--keep');
  if (artifactPath && !fs.existsSync(artifactPath)) {
    console.error(`ملف النسخة غير موجود: ${artifactPath}`);
    process.exit(2);
  }
  let out;
  try {
    out = await runDrill({ artifactPath, keep });
  } catch (err) {
    console.error('فشل التدريب:', (err && err.stack) || err);
    process.exit(1);
  }
  for (const line of out.checks) console.log(`  OK ${line}`);
  if (out.artifact) console.log(`  النسخة: ${out.artifact}`);
  if (!out.ok) {
    console.error('\nفشل تدريب الاستعادة:');
    for (const f of out.failures) console.error(`  FAIL ${f}`);
    process.exit(1);
  }
  console.log('\nتدريب الاستعادة نجح: النسخة رجعت بالكامل في قاعدة فاضية.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('فشل التدريب:', (err && err.stack) || err);
    process.exit(1);
  });
}

module.exports = { runDrill, COLLECTIONS };
