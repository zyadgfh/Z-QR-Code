import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * بوابة ثابتة لقواعد التخزين (بوابة 4) — تمنع انحبار الأمان الصامت.
 *
 * دلالات التداخل في قواعد Firebase هي OR: أي قاعدة مطابقة تسمح تفوز حتى لو
 * قاعدة أخرى حجبت (توثيق Firebase: Overlapping match statements). لذلك أي
 * قاعدة قراءة شاملة {allPaths=**} مع allow read تفتح إثباتات الدفع الخاصة
 * للعامة بغض النظر عن بلوك الحجب. هذا الاختبار يضبط الشروط الثلاثة:
 * 1) لا قراءة شاملة إطلاقًا (default-deny فقط).
 * 2) القراءة العامة محصورة ببادئة shops/ فقط.
 * 3) بلوك الحجب الصريح لإثباتات الدفع موجود.
 */

const rules = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'storage.rules'), 'utf8');

test('قواعد التخزين: لا قراءة شاملة — default-deny فقط', () => {
  // أي match شامل مع allow read يفتح كل شيء بغض النظر عن بلوكات الحجب الأخرى
  const catchAllRead = /match\s*\/\{\s*allPaths=\*\*\s*\}\s*\{[^}]*allow\s+read[^;]*;/s.test(rules);
  assert.equal(catchAllRead, false, 'ممنوع قاعدة قراءة شاملة — هي OR-تفوز على أي حجب');
});

test('قواعد التخزين: القراءة العامة محصورة ببادئة shops/ فقط', () => {
  const matches = [...rules.matchAll(/match\s*\/([a-zA-Z0-9_\-]+)\/\{\s*allPaths=\*\*\s*\}\s*\{/g)].map((m) => m[1]);
  assert.ok(matches.includes('shops'), 'بادئة الصور العامة shops/ مطلوبة');
  for (const m of matches) {
    assert.ok(['shops', 'private-payment-proofs'].includes(m), `بادئة غير متوقعة في القواعد: ${m}`);
  }
});

test('قواعد التخزين: بلوك الحجب الصريح لإثباتات الدفع موجود', () => {
  assert.match(rules, /match\s*\/private-payment-proofs\/\{\s*allPaths=\*\*\s*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/s);
});
