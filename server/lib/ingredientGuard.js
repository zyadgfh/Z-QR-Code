'use strict';

/**
 * حارس المكونات لـ«اسأل المنيو» — قواعد ثابتة بلا أي نموذج.
 *
 * المساعد ممنوع يأكد أو ينفي مكونات أو مسببات حساسية أو أي وصف غذائي (نباتي، صيامي، حلال...).
 * قائمة الحساسية اختيارية وبيكتبها صاحب الكافيه، فغياب اللبن منها مش معناه إن الصنف من غير لبن.
 *
 *   asksAboutIngredients(question, names)            قبل النداء: السؤال مايوصلش للنموذج أصلًا
 *   assertsIngredient(answer, { names, question })   بعد النداء: الرد المخالف بيتبدّل قبل الزبون
 *
 * الحارس متحفّظ عن قصد: عند الشك بيرجّع SAFE_REPLY. الإحالة للكافيه من غير داعي أهون بكتير من
 * معلومة غلط لحد عنده حساسية. أسماء أصناف المنيو نفسها («شاي بالنعناع») مسموح تتقال زي ما هي.
 */

const SAFE_REPLY = 'مقدرش أضمنلك مكونات الأصناف. كلّم الكافيه واتأكد منهم قبل ما تطلب.';

/** رد ثابت + إشارة للواجهة تعرض زر التواصل مع الكافيه */
function safeReply() {
  return { answer: SAFE_REPLY, contact_cafe: true };
}

const words = (s) => new Set(s.trim().split(/\s+/));

// مسببات الحساسية وما في حكمها: أي ذكر لها في السؤال يكفي. الكلمات بعد التطبيع (ا/ي/ه موحّدة).
const ALLERGENS = words(`
  لبن لبنه لبني البان حليب حليبي ميلك لاكتوز لاكتوس كريمه كريما قشطه زبده زبد سمنه زبادي جبنه جبن اجبان موتزاريلا
  مكسرات بندق لوز فستق كاجو بيكان سوداني سمسم طحينه جلوتين جلوتن غلوتين قمح دقيق شوفان صويا بيض بيضه
  سمك تونه جمبري محار قشريات خنزير جيلاتين كحول كحولي كحوليات خمر خمور نبيذ
  كافيين كافين ديكاف دايت بروتين سعرات كالوري كربوهيدرات دهون كوليسترول
  milk milky dairy lactose cream creamy butter ghee yogurt yoghurt cheese cheesy whey casein
  nut nutty peanut almond hazelnut walnut pistachio cashew pecan sesame tahini gluten wheat flour oat
  soy soya egg fish tuna shrimp shellfish crustacean pork gelatin gelatine alcohol alcoholic wine
  caffeine caffeinated decaf diet protein calorie kcal carb fat cholesterol
  laban 7aleeb 7alib haleeb halib 7lib gebna mekasarat mokasarat`);

// مكونات عادية: ذكرها في السؤال ممكن يكون سؤال سعر («بكام المانجو؟»)، فبتحتاج صيغة احتواء.
const FLAVOURS = words(`
  سكر عسل ملح زيت خل خميره نشا شوكولاته شوكولاتا شوكولا شيكولاته كاكاو نوتيلا كراميل فانيليا فانيلا سيرب شربات صودا اسبريسو
  نعناع هيل حبهان قرفه زعفران زنجبيل جنزبيل قرنفل كركم فلفل شطه بهارات جوز كريم
  مانجو مانجا فراوله ليمون لمون برتقال موز تفاح جوافه رمان خوخ مشمش كيوي توت اناناس بطيخ بلح تمر كرز افوكادو
  لحمه لحم فراخ دجاج بصل توم ثوم طماطم فول حمص مايونيز نوتيله لوتس بستاشيو
  sugar honey salt oil vinegar yeast starch chocolate cocoa nutella caramel vanilla syrup soda espresso
  mint cardamom cinnamon saffron ginger clove turmeric pepper spice coconut
  mango strawberry lemon lime orange banana apple guava pomegranate peach apricot kiwi berry pineapple watermelon date cherry avocado
  meat beef chicken onion garlic tomato bean chickpea mayo mayonnaise lotus
  sokar sukar`);

const phrase = (...alts) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts.join('|')})(?![\\p{L}\\p{N}])`, 'u');
const PRE = '[وف]?(?:[بلك]?ال|لل|[بلك])?';

/** أوصاف غذائية وصيغ تركيب صريحة: ممنوعة في السؤال والرد، حتى لو جزء من اسم صنف */
const DIETARY = phrase(
  `${PRE}(?:نباتي\\p{L}{0,2}|فيجان|فيجن|فيغان|فيغن|رجيم|ريجيم|صيامي|صيام|حلال|حرام|كوشر|سيلياك|كيتو|عضوي\\p{L}?|اورجانيك|صحي\\p{L}?|حوامل|مكونات\\p{L}{0,3}|مكون|حساسي\\p{L}{0,3}|متحسس\\p{L}?|سكري)`,
  'حامل',
  '(?:عندي|عنده|عندها|مريض|مريضه|مرضي|مرض|لمرضي) (?:ال)?سكر',
  'veg(?:an|eta|eter|gie)\\p{L}*|plant based|(?:gluten|dairy|lactose|sugar|nut|milk)free|halal|haram|kosher|allerg\\p{L}*|anaphyla\\p{L}*|coeliac|celiac|intoleran\\p{L}*|dietary|keto|organic|health(?:y|ier)|diabet\\p{L}*|pregnan\\p{L}*|ingredients?',
  '7asaseya|7asasya|hasaseya|hasasya|nabaty|nabati|seyami|syami|mokawenat|mokawnat|mekawenat'
);
const COMPOSITION = phrase(
  '\\p{L}{0,3}حتوي\\p{L}{0,2}',
  '(?:ما ?|م)في(?:ه|ها|هم)و?ش',
  'خالي\\p{L}{0,3} من',
  '(?:مصنوع|معمول|محضر|متحضر|متعمل|بيتعمل|بتتعمل|بيتحضر)\\p{L}{0,2} (?:من|ازاي|ب ?(?:ايه|اي)|ب\\p{L}{3,})',
  'مكون\\p{L}{0,2} من',
  'contain\\p{L}*|made (?:with|from|of|using)|free (?:of|from)(?! charge)|freeof'
);
/** في السؤال بس: «الكرك فيه إيه؟» من غير ما الصنف يكون متعرّف عليه */
const WHATS_IN = phrase('whats (?:in|inside) (?!(?:the |your )?(?:menu|stock))\\p{L}+', 'what is (?:in|inside) (?!(?:the |your )?(?:menu|stock))\\p{L}+');
/** في الرد بس: نفي وجود أي حاجة، أو طمأنة إن الصنف آمن */
const EXCLUSION = phrase('من غير(?! ما )', 'بدون', 'بلا', 'without', 'safe', 'suitable', 'امن', 'امنه', 'امان', 'مضمون\\p{L}?');
/** صيغة احتواء حوالين مكوّن. «فيه» في أول الجملة معناها «يوجد» فمش محسوبة */
const CONTAINMENT = new RegExp(
  `(?<=[\\p{L}§¤¶] )(?:فيه|فيها|فيهم)(?= |$)|${phrase('وفيه', 'وفيها', 'بيه', 'بيها', 'مع', 'من غير', 'بدون', 'with', 'without', 'has', '(?<!(?:we|you) )have', 'no', 'in it', 'in the', 'does', 'fe', 'feh', 'feeh', 'men gher', 'men 8er').source}`,
  'u'
);
// بعد الإخفاء: § اسم من المنيو، ¤ اسم فيه مكوّن، ¶ اسم فيه مسبب حساسية
const ITEM_HAS = /[§¤¶] (?:(?:ده|دي|مش|itself) )?(?:فيه|فيها|فيهم|has|have|includes?|comes with)(?= |$)(?! (?:[§¤¶\d]|كام|كذا|حجم|احجام|مقاس|مقاسات|صنف|اصناف|انواع|عرض|خصم|(?:\p{L}+ )?sizes?|\|))/u;
const ITEM_IS_ALLERGEN_ITEM = /[§¤¶] (?:(?:ده|دي) )?(?:هو|هي|يعني|عباره عن|زي|is|are|means)(?: (?:a|an|the|just|basically))* ¶/u;
const YES_NO = /^(?:\| )?(?:اه|ايوه|ايوا|اكيد|طبعا|نعم|لا|لاء|لأ|yes|yeah|yep|sure|no|nope|not)(?= |$)/u;
const YES_NO_QUESTION = /^(?:هل|هو|هي|is|are|does)(?= )/u;

/** توحيد الإملاء: تشكيل، تطويل، همزات، علامات. الترقيم بيتحول لـ | عشان مانربطش جملتين ببعض */
function normalize(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640\p{Cf}'’‘`´]/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىی]/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/ة/g, 'ه')
    .replace(/(\p{L})-free(?!\p{L})/gu, '$1 freeof')
    .replace(/[،,.!?؟:;؛\n()]+/g, ' | ')
    .replace(/[^\p{L}\p{N}|]+/gu, ' ')
    // أسماء أصناف من كلمتين مش مكوّن مستقل
    .replace(/ميلك شيك/g, 'ميلكشيك')
    .replace(/milk ?shake/g, 'milkshake')
    .replace(/cheese ?cake/g, 'cheesecake')
    .replace(/(ايس|ice) (كريم|cream)/g, '$1$2')
    .replace(/سعرات? حراري\p{L}*/gu, 'سعرات')
    .trim();
}

/** الكلمة مع كل احتمالات شيل السوابق (و، ب، ال، لل...) وجمع الإنجليزي */
function forms(token) {
  const out = new Set([token]);
  for (const w of ['', 'و', 'ف']) {
    for (const p of ['', 'ال', 'بال', 'كال', 'لل', 'ب', 'ل', 'ك']) {
      const rest = token.startsWith(w + p) ? token.slice((w + p).length) : '';
      if (rest.length >= 2) out.add(rest);
    }
  }
  if (/^[a-z]{3,}s$/.test(token)) {
    out.add(token.slice(0, -1));
    if (token.endsWith('es')) out.add(token.slice(0, -2));
    if (token.endsWith('ies')) out.add(token.slice(0, -3) + 'y');
  }
  return out;
}
const inSet = (token, set) => [...forms(token)].some((f) => set.has(f));
const sameWord = (a, b) => {
  const fb = forms(b);
  return [...forms(a)].some((f) => fb.has(f));
};

const GENERIC = words('مع من في او and with the of for كبير صغير وسط');

/**
 * يخفي أسماء المنيو من النص، ويرجّع النص الباقي + المكونات اللي فضلت برّه الأسماء.
 * اسم كله مسبب حساسية («لبن») مابيتخفيش أبدًا، واسم كله نكهة («مانجو») بيتخفي بس من غير صيغة احتواء.
 */
function mask(text, names) {
  const tokens = text.split(/\s+/).filter(Boolean);
  const contains = CONTAINMENT.test(text);
  const known = new Set();
  const list = [];
  for (const raw of names || []) {
    const n = normalize(raw);
    const nt = n.split(/\s+/).filter((x) => x && x !== '|');
    if (!nt.length) continue;
    const isAllergen = nt.map((x) => inSet(x, ALLERGENS));
    const isFlavour = nt.map((x) => inSet(x, FLAVOURS));
    nt.forEach((x, i) => {
      if (!isAllergen[i] && !isFlavour[i] && x.length >= 3 && !GENERIC.has(x)) forms(x).forEach((f) => f.length >= 3 && known.add(f));
    });
    if (DIETARY.test(n) || COMPOSITION.test(n) || EXCLUSION.test(n)) continue;
    const wholly = nt.every((_, i) => isAllergen[i] || isFlavour[i]);
    if (wholly && (contains || isAllergen.some(Boolean))) continue;
    list.push({ nt, mark: isAllergen.some(Boolean) ? '¶' : isFlavour.some(Boolean) ? '¤' : '§' });
  }
  list.sort((a, b) => b.nt.length - a.nt.length);

  const out = [];
  for (let i = 0; i < tokens.length; ) {
    const hit = list.find(({ nt }) => i + nt.length <= tokens.length && nt.every((x, k) => sameWord(tokens[i + k], x)));
    out.push(hit ? hit.mark : tokens[i]);
    i += hit ? hit.nt.length : 1;
  }
  const allergen = out.some((x) => inSet(x, ALLERGENS));
  const flavour = out.some((x) => inSet(x, FLAVOURS));
  const masked = out
    .map((x) => (!inSet(x, ALLERGENS) && !inSet(x, FLAVOURS) && [...forms(x)].some((f) => known.has(f)) ? '§' : x))
    .join(' ');
  return { masked, allergen, flavour };
}

/** سؤال عن مكونات أو حساسية أو نظام غذائي؟ */
function asksAboutIngredients(question, names = []) {
  const text = normalize(question);
  if (DIETARY.test(text) || COMPOSITION.test(text) || WHATS_IN.test(text)) return true;
  const { masked, allergen, flavour } = mask(text, names);
  if (allergen || ITEM_HAS.test(masked)) return true;
  // «هل القهوة باللبن؟» بتسأل عن المكوّن حتى لو فيه صنف بالاسم ده
  if (YES_NO_QUESTION.test(text) && masked.includes('¶')) return true;
  return flavour && CONTAINMENT.test(text);
}

/** رد بيأكد أو بينفي أو بيذكر مكوّن برّه أسماء المنيو؟ */
function assertsIngredient(answer, { names = [], question = '' } = {}) {
  const text = normalize(answer);
  if (DIETARY.test(text) || COMPOSITION.test(text) || EXCLUSION.test(text)) return true;
  const { masked, allergen, flavour } = mask(text, names);
  if (allergen || flavour || ITEM_HAS.test(masked) || ITEM_IS_ALLERGEN_ITEM.test(masked)) return true;
  // «أيوه» أو «لا» لوحدها على سؤال فيه مكوّن هي تأكيد أو نفي للمكوّن
  if (YES_NO.test(text) && !/[¤¶]/u.test(masked)) {
    const q = mask(normalize(question), names);
    return q.allergen || q.flavour;
  }
  return false;
}

module.exports = { SAFE_REPLY, safeReply, asksAboutIngredients, assertsIngredient };
