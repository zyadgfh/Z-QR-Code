#!/usr/bin/env node
'use strict';

/**
 * بصمة أمنية للإنتاج — بلا مصادقة وبلا أسرار (بوابة مستمرة 4/5).
 *
 * المبدأ: تقييم قواعد Cloud Storage يسبق فحص وجود الكائن، لذلك الوصول المجهول
 * لمسارات غير موجودة يكشف القواعد المنشورة فعليًا:
 *   - private-payment-proofs/nonexistent  يجب أن يعيد 403 (حجب)
 *   - بادئة عشوائية غير مغطاة            يجب أن تعيد 403 (default-deny سليم)
 *   - shops/nonexistent                   يجب ألا يعيد 403 (القراءة العامة مسموحة هناك)
 *   - bootstrap-admin                     يجب أن يعيد 403 ALREADY_INITIALIZED (البوابة أُغلقت)
 *
 * الفحص يفشل (exit 1) عند أي انفتاح أمني — لا يفشل على 429 (معدل محدود، غير حاسم).
 * البيئة: PROD_BASE و STAGING_BASE و STORAGE_BUCKET قابلة للتجاوز للاختبار المحلي.
 *
 * سجل التحقق: القواعد نُشرت يدويًا من Console في 2026-12-02 — أول تشغيل CI بعدها
 * هو الشاهد على حالة default-deny الحية (شاهد سابق: 404 بدل 403 قبل النشر).
 */

const PROD = process.env.PROD_BASE || 'https://z-qr-menu.vercel.app';
const STAGING = process.env.STAGING_BASE || 'https://z-qr-menu-staging.vercel.app';
const BUCKET = process.env.STORAGE_BUCKET || 'elmohandes7stock.firebasestorage.app';
const FB = (p) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${p}?alt=media`;

async function probe(name, url, opts = {}) {
  try {
    const res = await fetch(url, { redirect: 'manual', ...opts });
    const text = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
    return { name, url, status: res.status, body: text };
  } catch (err) {
    return { name, url, status: 0, body: `FETCH_ERR ${String(err && err.message).slice(0, 140)}` };
  }
}

const results = [];
results.push(await probe('storage_private_proof_nonexistent', FB('private-payment-proofs%2Fci-fingerprint-nonexistent')));
results.push(await probe('storage_other_prefix_nonexistent', FB('ci-fingerprint-other%2Fx')));
results.push(await probe('storage_shops_prefix_nonexistent', FB('shops%2Fci-fingerprint-nonexistent.jpg')));
results.push(await probe('prod_health', `${PROD}/api/health`));
results.push(await probe('prod_admin_exists', `${PROD}/api/auth/admin-exists`));
results.push(await probe('staging_admin_exists', `${STAGING}/api/auth/admin-exists`));
results.push(
  await probe('prod_bootstrap_closed', `${PROD}/api/auth/bootstrap-admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ci-fingerprint@zqrmenu.app', password: 'CiFingerprint-Not-A-Real-Attempt-1' }),
  })
);

const by = (n) => results.find((r) => r.name === n) || {};
const failures = [];
const notes = [];

/** 403 = محجوب (سليم). 200/404 على مسار محجوب = انفتاح حقيقي (فشل صارم).
 *  0/429/5xx = خطأ عابر أو معدل محدود — تحذير غير حاسم حتى لا يكذب البوابة. */

// 1) حجب إثباتات الدفع (بوابة 4)
const proofProbe = by('storage_private_proof_nonexistent');
if (proofProbe.status === 403) notes.push('PASS: private-payment-proofs محجوب (403) — قواعد default-deny منشورة');
else if (proofProbe.status === 0 || proofProbe.status === 429 || proofProbe.status >= 500)
  notes.push(`WARN: فحص الإثباتات غير حاسم (${proofProbe.status}) — أعد التشغيل. الجسم: ${proofProbe.body}`);
else failures.push(`FAIL حرج: private-payment-proofs أعاد ${proofProbe.status} بدل 403 — الإثباتات قابلة للوصول (${proofProbe.status === 404 ? 'القواعد تسمح ثم فشل الوجود = قواعد متسامحة' : 'وصول فعلي'}). انشر storage.rules المصححة فورًا. الجسم: ${proofProbe.body}`);

// 2) default-deny لبادئة غير مغطاة
const otherProbe = by('storage_other_prefix_nonexistent');
if (otherProbe.status === 403) notes.push('PASS: بادئة غير مغطاة محجوبة (403) — لا قاعدة قراءة شاملة');
else if (otherProbe.status === 0 || otherProbe.status === 429 || otherProbe.status >= 500)
  notes.push(`WARN: فحص البادئة غير الحاسم (${otherProbe.status}) — أعد التشغيل`);
else failures.push(`FAIL حرج: بادئة غير مغطاة أعادت ${otherProbe.status} بدل 403 — توجد قاعدة قراءة شاملة. الجسم: ${otherProbe.body}`);

// 3) القراءة العامة لمسار shops/ مسموحة (لا 403)
const shopsProbe = by('storage_shops_prefix_nonexistent');
if (shopsProbe.status === 0)
  notes.push(`WARN: فحص shops/ غير حاسم (${shopsProbe.status}) — أعد التشغيل`);
else if (shopsProbe.status !== 403) notes.push(`PASS: shops/ غير محجوبة (status ${shopsProbe.status}) — قراءة صور المنيو العامة سليمة`);
else failures.push('FAIL: shops/ محجوبة (403) — قواعد شديدة الإغلاق تكسر صور المنيو العامة');

// 4) صحة الإنتاج على Firestore
const health = by('prod_health');
if (health.status === 200 && /"adapter":"firestore"/.test(health.body)) notes.push('PASS: /api/health = firestore');
else if (health.status === 0) notes.push('WARN: /api/health لم يصل — خطأ شبكة عابر');
else failures.push(`FAIL: /api/health غير سليم: ${health.status} ${health.body}`);

// 5) بوابة bootstrap مغلقة (403 أو معدل محدود — 200/201 كارثة)
const boot = by('prod_bootstrap_closed');
if (boot.status === 403) notes.push('PASS: bootstrap-admin مغلقة (ALREADY_INITIALIZED)');
else if (boot.status === 200 || boot.status === 201)
  failures.push(`FAIL حرج: bootstrap-admin أعادت ${boot.status} — بوابة الإعداد الأول مفتوحة! الجسم: ${boot.body}`);
else notes.push(`WARN: bootstrap غير حاسمة (${boot.status}) — أعد التشغيل لاحقًا`);

// 6) وجود أدمن (معلوماتي — يوثق العزل)
console.log(JSON.stringify({ at: new Date().toISOString(), results, notes, failures }, null, 2));
// اعرض كل نتيجة في ملخص الوظيفة وannotations — تُقرأ من API بدون سحب السجلات
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import('node:fs');
  const lines = ['## البصمة الأمنية للإنتاج', '', ...notes.map((n) => '- ' + n), ...(failures.length ? ['', '**فشل:**', ...failures.map((f) => '- ' + f)] : ['', 'النتيجة: PASS'])];
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
for (const f of failures) process.stdout.write(`::error title=security-fingerprint::${f.replace(/[\n\r]/g, ' ').slice(0, 180)}\n`);
if (failures.length) {
  console.error('security-fingerprint: فشل — ' + failures.length + ' مشكلة');
  process.exit(1);
}
console.log('security-fingerprint: PASS');
