import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ai = require('../server/ai');
const port = require('../server/ai/port');
const gemini = require('../server/ai/adapters/gemini');
const groq = require('../server/ai/adapters/groq');
const noop = require('../server/ai/adapters/noop');
const service = require('../server/services/ai');

// كل محوّل يُسجّل هنا يجب أن يطبّق العقد — إضافة مزوّد ناقص تُفشل هذا الاختبار فورًا
test('كل محوّل AI يطبّق العقد المعلن في CAPABILITIES', () => {
  for (const [name, adapter] of Object.entries(ai.PROVIDERS)) {
    const check = port.validateAdapter(adapter);
    assert.equal(check.ok, true, `المحوّل ${name} ناقص: ${check.missing.join(', ')}`);
    assert.equal(adapter.NAME, name);
  }
});

test('اختيار المزوّد من البيئة: افتراضي Gemini، وnoop صريح، ومجهول يعود لـGemini بتحذير', () => {
  assert.equal(ai.providerName({}), 'gemini');
  assert.equal(ai.providerName({ AI_PROVIDER: 'GROQ' }), 'groq'); // تطبيع الحالة
  assert.equal(ai.providerName({ AI_PROVIDER: 'noop' }), 'noop');
  // قيمة مجهولة: نعود للافتراضي لكن نعلنها (لا تعطّل صامت)
  assert.equal(ai.providerName({ AI_PROVIDER: 'openai' }), 'gemini');
  assert.equal(ai.isUnknownProvider({ AI_PROVIDER: 'openai' }), true);
  assert.equal(ai.isUnknownProvider({ AI_PROVIDER: 'gemini' }), false);
  assert.equal(ai.isUnknownProvider({}), false);
});

test('القدرات تعكس المفاتيح الفعلية لا وجود المتغير', () => {
  const withGemini = ai.capabilities({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' });
  assert.deepEqual(
    { provider: withGemini.provider, text: withGemini.text, vision: withGemini.vision, image: withGemini.image },
    { provider: 'gemini', text: true, vision: true, image: true }
  );

  const groqOnly = ai.capabilities({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'k' });
  assert.equal(groqOnly.text, true);
  assert.equal(groqOnly.vision, false, 'Groq لا يقرأ صورًا');

  const disabled = ai.capabilities({ AI_PROVIDER: 'noop', GEMINI_API_KEY: 'k' });
  assert.equal(disabled.configured, false);
  assert.equal(disabled.text, false);
});

test('AI_PROVIDER=noop يرمي 503 عربيًا واضحًا بدل نداء شبكة', async () => {
  await assert.rejects(
    () => noop.generateContent({ apiKey: 'k', parts: [], msgs: {} }),
    (err) => {
      assert.equal(err.status, 503);
      assert.equal(err.code, 'AI_DISABLED');
      assert.match(err.message, /متوقفة/);
      return true;
    }
  );
});

test('خدمة AI تحترم AI_PROVIDER: noop بلا مفاتيح، وgroq يجعل Gemini احتياطيًا', () => {
  const noopMode = service.providersFromEnv({ AI_PROVIDER: 'noop', GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' }, { random: () => 0 });
  assert.equal(noopMode.apiKey, '');
  assert.equal(noopMode.fallbacks.length, 0);

  const groqMode = service.providersFromEnv({ AI_PROVIDER: 'groq', GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' }, { random: () => 0 });
  assert.equal(groqMode.apiKey, '', 'Gemini لا يكون المزوّد الأساسي في وضع groq');
  assert.equal(groqMode.fallbacks.length, 1);
  assert.equal(groqMode.fallbacks[0].name, 'groq');

  // السلوك الافتراضي لم يتغير (توافق خلفي للاختبارات القائمة)
  const def = service.providersFromEnv({ GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' }, { random: () => 0 });
  assert.equal(def.apiKey, 'g');
  assert.equal(def.fallbacks.length, 1);
});

test('اسم المزوّد ورابطه لا يظهران خارج server/ai/adapters (حجر الأساس لقابلية الاستبدال)', () => {
  const offenders = [];
  const roots = [path.join(ROOT, 'server'), path.join(ROOT, 'client', 'src'), path.join(ROOT, 'api')];
  const needles = [
    'generativelanguage.googleapis.com',
    'api.groq.com',
    'x-goog-api-key',
  ];
  const skipDirs = new Set(['node_modules', 'dist', 'build', '.git']);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(js|cjs|mjs|ts|tsx)$/.test(entry.name)) continue;
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (rel.startsWith('server/ai/adapters/')) continue;
      // relay الحافة على Vercel = كود خادم بمفتاح مشترك (نفس حدود الثقة)؛
      // العميل لا يحمل أي اسم مزوّد أو رابط — قاعدة قابلية الاستبدال تبقى سارية
      // لكل ملفات العميل وباقي api/ (أي ملف جديد ما زال يُفحص ويُرفض).
      if (rel === 'api/ai-proxy.mjs') continue;
      if (rel.startsWith('tests/')) continue;
      const src = fs.readFileSync(full, 'utf8');
      for (const needle of needles) {
        if (src.includes(needle)) offenders.push(`${rel} -> ${needle}`);
      }
    }
  };
  for (const root of roots) if (fs.existsSync(root)) walk(root);
  assert.deepEqual(offenders, [], `مزوّد AI تسرّب خارج المحوّلات:\n${offenders.join('\n')}`);
});
