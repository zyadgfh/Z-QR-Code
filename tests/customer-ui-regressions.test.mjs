import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// حراسة تراجعات على واجهة الزبون: كل بند هنا يقابل عيبًا بلّغ عنه المالك
// (شاشة 320px، صفحة كود غلط، التركيز في الشيت، تباين الشريط، السحب، زر شات مكرر، أيقونات ديمو).
// فحوص على المصدر لا على المتصفح: لا متصفح في بيئة CI، لكن الانحدارات دي راجعة لنفس الملفات.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MENU = read('client/src/pages/customer/CustomerMenu.tsx');
const STATUS = read('client/src/pages/customer/OrderStatus.tsx');
const CART = read('client/src/pages/customer/CartPage.tsx');
const MOMENTS = read('client/src/components/ui-moments.tsx');

test('320px: رأس منيو الزبون يعطي الاسم مساحة ولا يعرض نصًا طويلًا في الشريط', () => {
  // الاسم قابل للاقتطاع لكن له flex-1 وmin-w-0 حتى لا يُسحق إلى «…afe»
  assert.match(MENU, /<p className="truncate text-\[14px\][^"]*leading-tight[^"]*">\{shop\?\.name\}<\/p>/);
  assert.match(MENU, /className="flex min-w-0 flex-1 items-center gap-2\.5 text-start/);
  // نص «تيك أواي · اختر طاولة» محجوب على الموبايل ويظهر من sm فقط
  assert.match(MENU, /hidden whitespace-nowrap sm:inline/);
});

test('320px: بطاقات الحقائق الأربع لا تقصّ الأرقام', () => {
  const cards = MENU.slice(MENU.indexOf('grid grid-cols-2 gap-2.5 sm:grid-cols-4'), MENU.indexOf('<NearbyOffer'));
  assert.ok(cards.length > 0, 'لم يتم العثور على شبكة بطاقات الحقائق');
  assert.equal(cards.includes('truncate text-xs font-extrabold'), false, 'بطاقة ما زالت تقصّ نصها');
  assert.match(cards, /leading-snug text-label break-words/);
});

test('عناوين المحل في صفحة الطلب والسلة لا تزحم الأرقام', () => {
  assert.match(STATUS, /<h1 className="min-w-0 flex-1 truncate[^"]*">\{st\.shop\?\.name\}<\/h1>/);
  assert.match(CART, /<span className="truncate">\{t\('cart'\)\}<\/span>/);
});

test('كود QR غلط: صفحة واضحة فيها رجوع للرئيسية وإعادة محاولة', () => {
  assert.match(MENU, /if \(notFound\)/);
  const block = MENU.slice(MENU.indexOf('if (notFound)'), MENU.indexOf('if (!data)'));
  assert.match(block, /to="\/"/);
  assert.match(block, /window\.location\.reload\(\)/);
  assert.match(block, /t\('notFound'\)/);
  // وصفحة «المنيو مقفول» كذلك لها مخرج
  const unavailable = MENU.slice(MENU.indexOf('export function Unavailable'), MENU.indexOf('function CartBar'));
  assert.match(unavailable, /to="\/"/);
});

test('الشيت السفلي يلتقط التركيز ويرجّعه (كيبورد)', () => {
  // منطق التركيز اتنقل لهوك مشترك (client/src/lib/dialogFocus.ts) وبيستخدمه الشيت والدرج والنوافذ
  const FOCUS = read('client/src/lib/dialogFocus.ts');
  assert.match(MOMENTS, /role="dialog"[\s\S]{0,200}tabIndex=\{-1\}/);
  assert.match(MOMENTS, /useDialogFocus\(open, onClose, panelRef\)/);
  assert.match(FOCUS, /const previous = \(document\.activeElement/);
  assert.match(FOCUS, /if \(e\.key !== 'Tab'\) return;/);
  assert.match(FOCUS, /previous\.focus\(\{ preventScroll: true \}\)/);
});

test('شريط الحالة: تباين AA للخطوات غير المكتملة', () => {
  const track = MOMENTS.slice(MOMENTS.indexOf('export function StepTrack'), MOMENTS.indexOf('export function FluidSheet'));
  assert.equal(track.includes(": 'text-stone-400'"), false, 'ما زال يستخدم stone-400 منخفض التباين في الوضع الفاتح');
  assert.match(track, /text-stone-500 dark:text-stone-400/);
});

test('السحب للتأكيد لا يتفعّل بالنقر العادي', () => {
  const swipe = MOMENTS.slice(MOMENTS.indexOf('export function SwipeConfirmTrack'), MOMENTS.indexOf('PebbleRating'));
  assert.equal(/onClick=\{[^}]*onConfirm\(\)/.test(swipe), false, 'النقر على المسار ما زال يؤكد');
  assert.equal(swipe.includes('cursor-pointer'), false);
  // الكيبورد يظل قادرًا على التأكيد من المقبض
  assert.match(swipe, /if \(\(e\.key === 'Enter' \|\| e\.key === ' '\)/);
});

test('زر محادثة واحد فقط في صفحة الطلب', () => {
  assert.equal(STATUS.includes('اتكلم مع الكاشير'), false, 'زر الشات المكرر ما زال موجودًا');
  assert.equal(STATUS.includes('chatSignal'), false, 'بقايا حالة الزر المكرر');
  assert.equal((STATUS.match(/<ChatWidget/g) || []).length, 1);
});

test('أيقونات sparkles لا تتكرر في منيو الزبون', () => {
  assert.equal(MENU.includes('name="sparkles"'), false, 'ما زالت أيقونة sparkles في منيو الزبون');
});
