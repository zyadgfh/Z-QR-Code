// سلامة «اسأل المنيو»: المساعد رد على زبون بيتجنب الألبان إن الكرك مفيهوش لبن.
// مساران لازم يفضلوا مقفولين: (1) السؤال نفسه عن المكونات، (2) النموذج يأكد أو ينفي مكوّن من نفسه.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';
import { cafeContact } from '../client/src/lib/cafeContact.mjs';

const require = createRequire(import.meta.url);
const ai = require('../server/services/ai.js');
const { SAFE_REPLY, asksAboutIngredients, assertsIngredient } = require('../server/lib/ingredientGuard.js');

const SAFE = { answer: SAFE_REPLY, contact_cafe: true };
const ASK = '/api/public/shops/nile-cafe/ask';
const NAMES = [
  'مشروبات ساخنة', 'شاي كرك', 'Karak Tea', 'شاي بالنعناع', 'Mint Tea', 'قهوة تركية', 'لاتيه', 'Latte', 'موهيتو', 'Mojito',
  'عصير مانجو طازج', 'Fresh Mango Juice', 'مانجو', 'كنافة بالمانجو', 'Mango Kunafa', 'تشيز كيك', 'Cheesecake', 'قهوة باللبن', 'لبن', 'برجر نباتي',
];

/** مزوّد مزيّف: بيسجّل البرومبت وبيرد بالنص المطلوب */
function mockModel(t, reply) {
  const prompts = [];
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).includes('generativelanguage')) return real(url, init);
    prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: reply }] } }] }) };
  });
  return prompts;
}

/** كافيه النيل + «شاي كرك» بوصف وقائمة حساسية، زي ما صاحب الكافيه ممكن يكتبها */
async function karakShop(env) {
  const { base } = await startServer({ env });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const r = await api(base, '/api/shop/items', {
    method: 'POST',
    token,
    body: { category_id: 'ncat_hot', name: 'شاي كرك', name_en: 'Karak Tea', price: 25, description: 'شاي تقيل بالهيل', allergens: ['فستق'] },
  });
  assert.equal(r.status, 201);
  return base;
}

test('مسار السؤال: زبون بيتجنب الألبان بياخد الرد الثابت وزر التواصل، والنموذج مابيتناداش', async (t) => {
  const prompts = mockModel(t, 'شاي الكرك مفيهوش لبن');
  const base = await karakShop({ GEMINI_API_KEY: 'k' });
  for (const question of ['أنا مبشربش لبن، شاي الكرك ينفعني؟', 'الكرك فيه لبن؟', 'Does the karak tea have milk?', 'إيه اللي من غير جلوتين؟', 'عندكم حاجة نباتي؟']) {
    const r = await api(base, ASK, { method: 'POST', body: { question }, clientToken: 'dev-a' });
    assert.equal(r.status, 200, question);
    assert.deepEqual(r.json, SAFE, question);
  }
  assert.equal(prompts.length, 0, 'سؤال المكونات ماوصلش للنموذج');
});

test('مسار السؤال: الرد الثابت شغال حتى لو الحصة خلصت أو مفيش مفتاح AI', async (t) => {
  mockModel(t, 'أرخص صنف هو شاي بالنعناع');
  const spent = await karakShop({ GEMINI_API_KEY: 'k', AI_DAILY_ASK_PER_CUSTOMER: '0' });
  const ask = (base, question) => api(base, ASK, { method: 'POST', body: { question }, clientToken: 'dev-a' });
  assert.equal((await ask(spent, 'إيه الأرخص؟')).status, 429);
  assert.deepEqual((await ask(spent, 'الكرك فيه لبن؟')).json, SAFE);

  const noKey = await startServer({ env: {} });
  assert.equal((await ask(noKey.base, 'إيه الأرخص؟')).status, 503);
  assert.deepEqual((await ask(noKey.base, 'عندي حساسية من المكسرات')).json, SAFE);
});

test('مسار الرد: سؤال عادي والنموذج أكد أو نفى مكوّن، فالرد بيتبدّل قبل الزبون', async (t) => {
  for (const reply of ['جرّب شاي كرك بـ 25 جنيه، مفيهوش لبن.', 'Try Karak Tea for 25 EGP, it is dairy-free.', 'شاي كرك بـ 25، شاي تقيل بالهيل.']) {
    await t.test(reply, async (st) => {
      const prompts = mockModel(st, reply);
      const base = await karakShop({ GEMINI_API_KEY: 'k' });
      const r = await api(base, ASK, { method: 'POST', body: { question: 'رشحلي حاجة سخنة' } });
      assert.equal(prompts.length, 1, 'السؤال وصل للنموذج فعلًا');
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, SAFE);
    });
  }
});

test('مسار الرد: الحارس بيغطي المزوّد الاحتياطي والجزء اللي بيتقص من الرد الطويل', async () => {
  const askWith = (content) =>
    ai.askMenu({
      question: 'رشحلي حاجة سخنة',
      menuNames: NAMES,
      ...ai.providersFromEnv({ GROQ_API_KEY: 'gk' }),
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) }),
    });
  assert.deepEqual(await askWith('الكرك من غير أي ألبان'), SAFE);
  assert.deepEqual(await askWith('شاي كرك بـ 25 جنيه. '.repeat(60) + 'ومفيهوش لبن'), SAFE);
});

test('الرد السليم بيعدّي زي ما هو من غير زر، والنموذج مابياخدش الوصف ولا قائمة الحساسية', async (t) => {
  const prompts = mockModel(t, 'جرّب شاي كرك بـ 25 جنيه أو شاي بالنعناع بـ 15.');
  const base = await karakShop({ GEMINI_API_KEY: 'k' });
  const r = await api(base, ASK, { method: 'POST', body: { question: 'رشحلي حاجة سخنة' } });
  assert.deepEqual(r.json, { answer: 'جرّب شاي كرك بـ 25 جنيه أو شاي بالنعناع بـ 15.' });
  assert.ok(prompts[0].includes('شاي كرك'));
  assert.ok(!prompts[0].includes('شاي تقيل بالهيل'));
  assert.ok(!prompts[0].includes('فستق'));
});

test('الحارس: أسئلة المكونات والحساسية والأنظمة الغذائية بصيغ مختلفة', () => {
  for (const q of [
    'هل الكرك فيه حليب', 'شاي الكرك فيه لَبَن ولا لأ؟', 'الكرك مفيهوش لبـــن صح؟', 'الكرك معمول من ايه؟', 'الكرك فيه ايه؟', 'مكونات الموهيتو ايه',
    'القهوة التركية فيها هيل؟', 'الموهيتو فيه نعناع؟', 'عايز حاجة من غير سكر', 'عندي سكر اشرب ايه', 'عندكم حاجة صيامي؟', 'اللاتيه حلال؟', 'هل القهوة باللبن؟',
    'كام سعرات في التشيز كيك', 'I am avoiding dairy, is karak ok?', 'what is gluten-free?', 'any vegan options?', "what's in the karak?", 'nut allergy',
    'el karak fe laban?', 'ana 3andi 7asaseya',
  ]) assert.equal(asksAboutIngredients(q, NAMES), true, q);
});

test('الحارس: أسئلة السعر والتوفر والمواعيد بتوصل للنموذج عادي', () => {
  for (const q of [
    'ما أرخص صنف؟', 'بكام الشاي؟', 'بكام شاي بالنعناع؟', 'بكام المانجو؟', 'فيه مانجو؟', 'التشيز كيك بكام', 'رشحلي حاجة ساقعة', 'في ترابيزة خالية؟',
    'فيه ايه حلو عندكم؟', 'اللاتيه فيه احجام؟', 'how much is the latte?', 'do you have mango juice?', "what's in the menu?", 'بتقفلوا الساعة كام؟',
  ]) assert.equal(asksAboutIngredients(q, NAMES), false, q);
});

test('الحارس: أي رد فيه تأكيد أو نفي أو ذكر مكوّن بيتمسك', () => {
  const blocked = (a, question) => assertsIngredient(a, { names: NAMES, question });
  for (const a of [
    'الكرك ما فيهوش حليب، تقدر تطلبه', 'الكرك فيه لبن', 'الكرك حلو وفيه لبن', 'الكرك خالي من منتجات الألبان', 'الكرك يحتوي على الحليب', 'اللاتيه نباتي',
    'الموهيتو منعش: ليمون ونعناع', 'الكرك آمن ليك', 'الكرك فيه زعتر', 'الكرك هو قهوة باللبن', 'البرجر النباتي بـ 120', 'الكرك فيه ل\u200Bبن',
    'Karak tea has no milk.', "Karak tea doesn't contain dairy", 'The karak is dairy\u2011free', 'Karak is vegan', 'It is safe for you',
  ]) assert.equal(blocked(a), true, a);
  // «أيوه» لوحدها على سؤال فيه مكوّن
  assert.equal(blocked('أيوه', 'الكرك جواه هيل؟'), true);

  for (const a of [
    'أرخص صنف هو شاي بالنعناع بسعر 15 جنيهًا.', 'عندنا كنافة بالمانجو بـ 45 وتشيز كيك بـ 65', 'لو عايز قهوة، فيه لاتيه بـ 45', 'مانجو بـ 40',
    'The cheapest item is Mint Tea (شاي بالنعناع) at 15 EGP.', 'We have Mango Kunafa for 45 EGP.', 'Feel free to ask!',
  ]) assert.equal(blocked(a), false, a);
  assert.equal(blocked('أيوه، عصير مانجو طازج بـ 50', 'عندكم مانجو؟'), false);
});

test('زر التواصل: محادثة الترابيزة، وبعدها التليفون، وبعده قناة منشورة', () => {
  const social = { facebook: 'https://facebook.com/x', whatsapp: 'https://wa.me/201001234567' };
  assert.deepEqual(cafeContact({ tableChat: true, phone: '01001234567' }), { kind: 'chat' });
  assert.deepEqual(cafeContact({ phone: '0100 123-4567', social }), { kind: 'link', href: 'tel:01001234567' });
  assert.deepEqual(cafeContact({ social }), { kind: 'link', href: 'https://wa.me/201001234567' });
  assert.equal(cafeContact({ social: { website: 'javascript:alert(1)' } }), null);
  assert.equal(cafeContact(), null);
});

test('الواجهة: الزر مربوط بـ contact_cafe، والنص الإرشادي مابيدعوش لسؤال المكونات', () => {
  const read = (p) => readFileSync(new URL(`../client/src/${p}`, import.meta.url), 'utf8');
  const menu = read('pages/customer/CustomerMenu.tsx');
  assert.match(menu, /setNeedsCafe\(r\.contact_cafe === true\)/);
  assert.match(menu, /needsCafe && contact\?\.kind === 'chat'/);
  assert.match(menu, /needsCafe && contact\?\.kind === 'link'/);
  const hints = read('lib/i18n.ts').match(/askPh: .*/g);
  assert.equal(hints.length, 2);
  for (const h of hints) assert.equal(asksAboutIngredients(h.split(/…/)[1]), false, h);
});
