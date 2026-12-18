import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// حراسة إتاحة الوصول في الويب (المرحلة 5، بند «الوصولية» في docs/IMPLEMENTATION_PLAN.md):
// كيبورد، حبس التركيز في الحوارات، أسماء عربية للأزرار الأيقونية، رابط تخطي، معالم الصفحة،
// ومناطق حية لحالة الطلب وإجمالي السلة. فحوص على المصدر — بيئة CI بلا متصفح.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const FOCUS = read('client/src/lib/dialogFocus.ts');
const MOMENTS = read('client/src/components/ui-moments.tsx');
const UI = read('client/src/components/ui.tsx');
const MENU = read('client/src/pages/customer/CustomerMenu.tsx');
const CART = read('client/src/pages/customer/CartPage.tsx');
const STATUS = read('client/src/pages/customer/OrderStatus.tsx');
const LAYOUT = read('client/src/pages/dash/DashLayout.tsx');
const ORDERS = read('client/src/pages/dash/DashOrders.tsx');

test('هوك التركيز المشترك: يدخل الحوار، يحبس Tab، يقفل بـEscape، ويرجّع التركيز', () => {
  assert.match(FOCUS, /export function useDialogFocus/);
  assert.match(FOCUS, /if \(e\.key === 'Escape'\)/);
  assert.match(FOCUS, /e\.shiftKey && \(active === first \|\| active === panel\)/);
  assert.match(FOCUS, /previous\.focus\(\{ preventScroll: true \}\)/);
  assert.match(FOCUS, /el\.offsetWidth > 0 \|\| el\.offsetHeight > 0/);
});

test('كل حوار في اللوحة والزبون بيستخدم الهوك (مش حوار مفتوح بلا إدارة تركيز)', () => {
  assert.match(LAYOUT, /useDialogFocus\(accountOpen, \(\) => setAccountOpen\(false\), accountRef\)/);
  assert.match(LAYOUT, /role="dialog"[\s\S]{0,200}ref=\{accountRef\} tabIndex=\{-1\}/);
  assert.match(read('client/src/pages/admin/AdminPanel.tsx'), /useDialogFocus\(menuOpen/);
  assert.match(read('client/src/components/WelcomeGate.tsx'), /useDialogFocus\(true, \(\) => finish\('later'\), panelRef/);
  // الحوار لازم يكون له اسم مقروء: aria-labelledby على كل شيت في منيو الزبون
  assert.equal((MENU.match(/ariaLabelledBy="/g) || []).length, 4);
});

test('أسماء عربية للأزرار الأيقونية (مفيش aria-label إنجليزي ثابت)', () => {
  assert.equal(MENU.includes('aria-label="close"'), false);
  assert.equal(MENU.includes('aria-label="clear search"'), false);
  assert.equal(UI.includes('aria-label="close"'), false);
  assert.match(MENU, /aria-label=\{lang === 'ar' \? 'إغلاق' : 'Close'\}/);
  assert.match(MENU, /aria-label=\{lang === 'ar' \? 'مسح البحث' : 'Clear search'\}/);
  // أزرار +/- في كروت الأصناف
  assert.match(MENU, /aria-label=\{lang === 'ar' \? 'أضف للسلة' : 'Add to cart'\}/);
  assert.match(MENU, /aria-label=\{lang === 'ar' \? 'أنقص واحد' : 'Remove one'\}/);
});

test('السحب للتأكيد له بديل كيبورد حقيقي موصوف لقارئ الشاشة', () => {
  const swipe = MOMENTS.slice(MOMENTS.indexOf('export function SwipeConfirmTrack'), MOMENTS.indexOf('export function PebbleRating'));
  assert.match(swipe, /onKeyDown=\{\(e\) => \{/);
  assert.match(swipe, /e\.key === 'Enter' \|\| e\.key === ' '/);
  assert.match(swipe, /aria-describedby=\{hintId\}/);
  assert.match(swipe, /className="sr-only"/);
  // المقبض زر ظاهر مش input مخفي
  assert.match(swipe, /<button[\s\S]{0,600}onKeyDown/);
});

test('رابط تخطي ومعالم الصفحة في منيو الزبون والسلة وحالة الطلب واللوحة', () => {
  for (const [name, src, anchor] of [
    ['منيو الزبون', MENU, '#menu-explore'],
    ['السلة', CART, '#cart-main'],
    ['حالة الطلب', STATUS, '#order-main'],
    ['اللوحة', LAYOUT, '#dash-main'],
  ]) {
    assert.match(src, new RegExp(`href="${anchor}"`), `${name}: رابط التخطي ناقص`);
    assert.match(src, /focus:not-sr-only/, `${name}: رابط التخطي مش بيظهر عند التركيز`);
  }
  assert.match(MENU, /<main className="mx-auto mt-4/);
  assert.match(CART, /<main id="cart-main"/);
  assert.match(STATUS, /<main id="order-main"/);
  assert.match(LAYOUT, /<main id="dash-main"/);
  // الهيدر والشريط الجانبي معالم مسماة
  assert.match(LAYOUT, /<nav aria-label=/);
});

test('مناطق حية: حالة الطلب وإجمالي السلة بيتنطقوا', () => {
  assert.match(STATUS, /role="status" aria-live="polite" aria-atomic="true" className="sr-only"/);
  assert.match(STATUS, /stateAnnouncement/);
  assert.match(CART, /role="status" aria-live="polite" aria-atomic="true" className="qm-price text-lg"/);
});

test('320px: كارت الصنف والاسم والإجمالي ما يتقصّوش', () => {
  // كارت الصنف: min-w-0 على عنصر الشبكة، والاسم بيلف سطرين بدل ما يتقص
  assert.match(MENU, /m-item group flex w-full min-w-0 cursor-pointer/);
  assert.equal(MENU.includes('truncate text-[16px] font-extrabold'), false, 'اسم الصنف لسه بيتقص بـtruncate');
  assert.match(MENU, /line-clamp-2 min-w-0 text-\[16px\] font-extrabold/);
  // شريط السلة العائم: النص بيتقص من غير ما السعر يتقص
  const bar = MENU.slice(MENU.indexOf('function CartBar'), MENU.indexOf('function ItemSheet'));
  assert.match(bar, /className="min-w-0 truncate"/);
  assert.match(bar, /shrink-0 whitespace-nowrap ps-2/);
  // زر «استعرض المنيو واطلب الآن» بياخد سطر كامل على الموبايل بدل ما يتكوّر
  assert.match(MENU, /btn-tint inline-flex min-h-11 w-full items-center justify-center gap-2/);
});

test('كارت الصنف: مفيش role=button جوه كارت فيه أزرار (زر جوه زر)', () => {
  const card = MENU.slice(MENU.indexOf('className={`m-item group'), MENU.indexOf('{inCartQty > 0 && !sold ? ('));
  assert.equal(card.includes('role="button"'), false, 'الكارت لسه role=button حوالين أزرار جوه');
  assert.equal(card.includes('tabIndex={0}'), false, 'الكارت لسه بيتوقف عليه بالكيبورد كأنه زر');
  assert.match(card, /<button[\s\S]{0,200}setSelected\(it\)/);
});

test('شاشات الطلبات في اللوحة: أزرار الأيقونات بأسماء وأزرار القبول نصية', () => {
  assert.match(ORDERS, /aria-label=\{t\('print'\)\}/);
  assert.match(ORDERS, /aria-label=\{lang === 'ar' \? 'تعديل الطلب' : 'Edit order'\}/);
  assert.match(ORDERS, /aria-label=\{lang === 'ar' \? 'إلغاء الطلب' : 'Cancel order'\}/);
});
