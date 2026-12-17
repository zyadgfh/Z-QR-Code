/**
 * The ar/en string table and the money formatter, ported from
 * `mobile/lib/core/i18n/strings.dart`.
 *
 * Money is formatted with the Arabic suffixes the Flutter app uses (ج.م, ر.س,
 * د.إ) and the English ones (EGP, SAR, AED). Whole amounts drop the decimals.
 * The device locale formatter is never used: it produces the wrong currency.
 */

export type AppLang = 'ar' | 'en';

export interface Strings {
  lang: AppLang;
  isAr: boolean;
  retry: string;
  loadMenuFailed: string;
  checkConnection: string;
  orderNotSent: string;
  offlineTracking: string;
  noResults: string;
  noResultsDesc: string;
  emptyCartDesc: string;
  browseMenu: string;
  openNow: string;
  closedNow: string;
  welcomeTagline: string;
  takeawayDelivery: string;
  loyaltyPoints: string;
  prepTime: (minutes: number) => string;
  itemsCount: (count: number) => string;
  simulateAccept: string;
  orderSteps: [string, string, string];
  increaseQty: string;
  decreaseQty: string;
  loading: string;
  showPassword: string;
  hidePassword: string;
  close: string;
  copy: string;
  appTitle: string;
  trustedBadge: string;
  scanQr: string;
  openDemoMenu: string;
  merchantPortal: string;
  platformOwnerPortal: string;
  platformOwnerSubtitle: string;
  enterSlugHint: string;
  tableNumberHint: string;
  openMenu: string;
  searchMenu: string;
  tableLabel: string;
  takeaway: string;
  delivery: string;
  addToCart: string;
  added: string;
  viewCart: string;
  cart: string;
  emptyCart: string;
  swipeToSend: string;
  sendingOrder: string;
  orderNoteHint: string;
  discountCodeHint: string;
  tipTitle: string;
  noTip: string;
  total: string;
  waitingApproval: string;
  acceptedEta: (min: number) => string;
  rateOrder: string;
  submitRating: string;
  thanksRating: string;
  callWaiter: string;
  waiterCalled: string;
  loginTitle: string;
  platformLoginTitle: string;
  loginSubtitle: string;
  roleMerchantTab: string;
  rolePlatformTab: string;
  email: string;
  emailOrPhone: string;
  createNewAccount: string;
  signupsTab: string;
  password: string;
  signIn: string;
  mfaCode: string;
  twoFactorCode: string;
  verify: string;
  demoOwnerFill: string;
  demoFillOwner: string;
  demoPlatformFill: string;
  ordersTab: string;
  kdsTab: string;
  posTab: string;
  analyticsTab: string;
  settingsTab: string;
  overviewTab: string;
  shopsTab: string;
  liveOrders: string;
  kitchenKds: string;
  posCounter: string;
  analytics: string;
  settings: string;
  acceptOrder: string;
  completedOrder: string;
  readyBump: string;
  shopPickerTitle: string;
  shopPickerHint: string;
  switchShop: string;
  money: (amount: number, currency?: string) => string;
}

export function money(lang: AppLang, amount: number, currency = 'EGP'): string {
  const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  const ar = lang === 'ar';
  if (currency === 'EGP') return ar ? `${formatted} ج.م` : `${formatted} EGP`;
  if (currency === 'SAR') return ar ? `${formatted} ر.س` : `${formatted} SAR`;
  if (currency === 'AED') return ar ? `${formatted} د.إ` : `${formatted} AED`;
  return `${formatted} ${currency}`;
}

export function strings(lang: AppLang): Strings {
  const isAr = lang === 'ar';
  const t = (ar: string, en: string): string => (isAr ? ar : en);

  return {
    lang,
    isAr,
    retry: t('إعادة المحاولة', 'Retry'),
    loadMenuFailed: t('تعذّر تحميل المنيو', 'Could not load the menu'),
    checkConnection: t('تحقّق من اتصالك ثم أعد المحاولة', 'Check your connection and try again'),
    orderNotSent: t('لم يصل طلبك', 'Your order was not sent'),
    offlineTracking: t('التتبع متوقف مؤقتًا — تحقّق من الاتصال', 'Tracking paused — check your connection'),
    noResults: t('لا توجد نتائج', 'No results'),
    noResultsDesc: t('جرّب كلمة أخرى أو اختر قسمًا مختلفًا', 'Try another word or pick a different category'),
    emptyCartDesc: t('أضف صنفًا من المنيو لتبدأ طلبك', 'Add an item from the menu to start your order'),
    browseMenu: t('رجوع للمنيو', 'Back to menu'),
    openNow: t('مفتوح الآن', 'Open now'),
    closedNow: t('خارج أوقات العمل', 'Closed now'),
    welcomeTagline: t(
      'أهلًا بك في واجهة الكافيه الرقمية — تصفح المنيو الكامل واطلب مباشرة.',
      'Welcome to our digital café storefront — browse the menu and order directly.',
    ),
    takeawayDelivery: t('تيك أواي · توصيل', 'Takeaway · Delivery'),
    loyaltyPoints: t('نقاط ولاء مفعّلة', 'Loyalty points'),
    prepTime: (minutes: number) => t(`التحضير ~${minutes} د`, `~${minutes}m prep`),
    itemsCount: (count: number) => t(`${count} صنف`, `${count} items`),
    simulateAccept: t('محاكاة قبول الكاشير فورًا (معاينة)', 'Simulate instant cashier accept'),
    orderSteps: isAr ? ['تم الإرسال', 'مقبول ويُحضّر', 'التقديم'] : ['Sent', 'Preparing', 'Serving'],
    increaseQty: t('زيادة الكمية', 'Increase quantity'),
    decreaseQty: t('تقليل الكمية', 'Decrease quantity'),
    loading: t('جارٍ التحميل', 'Loading'),
    showPassword: t('إظهار كلمة المرور', 'Show password'),
    hidePassword: t('إخفاء كلمة المرور', 'Hide password'),
    close: t('إغلاق', 'Close'),
    copy: t('نسخ', 'Copy'),
    appTitle: 'Z QR Code',
    trustedBadge: t('تطبيق موثّق ومحمي (HTTPS + App Links)', 'Verified & Protected App (HTTPS + App Links)'),
    scanQr: t('امسح رمز QR الطاولة', 'Scan Table QR Code'),
    openDemoMenu: t('جرّب منيو كافيه النيل', 'Try Nile Cafe Demo'),
    merchantPortal: t('إدارة المطعم والمطبخ', 'Restaurant & Kitchen'),
    platformOwnerPortal: t('إدارة المنصة', 'Platform Console'),
    platformOwnerSubtitle: t(
      'إدارة المتاجر · تفعيل الاشتراكات · الخطط · إعدادات المنصة',
      'Manage Shops · Subscriptions · Plans · Platform Settings',
    ),
    enterSlugHint: t('معرّف المحل (مثال: nile-cafe)', 'Shop slug (e.g. nile-cafe)'),
    tableNumberHint: t('رقم الطاولة', 'Table #'),
    openMenu: t('فتح المنيو', 'Open Menu'),
    searchMenu: t('ابحث في المنيو…', 'Search menu…'),
    tableLabel: t('طاولة', 'Table'),
    takeaway: t('تيك أواي', 'Takeaway'),
    delivery: t('توصيل', 'Delivery'),
    addToCart: t('أضف للسلة', 'Add to Cart'),
    added: t('تمت الإضافة', 'Added'),
    viewCart: t('عرض السلة', 'View Cart'),
    cart: t('سلة الطلب', 'Your Cart'),
    emptyCart: t('السلة فارغة حاليًا', 'Your cart is empty'),
    swipeToSend: t('اسحب لتأكيد وإرسال الطلب', 'Swipe to confirm & send order'),
    sendingOrder: t('جارٍ إرسال الطلب…', 'Sending order…'),
    orderNoteHint: t('ملاحظة للمطبخ (اختياري)…', 'Note for the kitchen (optional)…'),
    discountCodeHint: t('كود خصم (مثل SAVE10)', 'Discount code (e.g. SAVE10)'),
    tipTitle: t('إكرامية اختيارية', 'Optional Tip'),
    noTip: t('بدون', 'None'),
    total: t('الإجمالي', 'Total'),
    waitingApproval: t('وصل طلبك للكاشير، بانتظار القبول…', 'Order received, waiting for confirmation…'),
    acceptedEta: (min: number) =>
      t(`تم قبول طلبك — جاهز خلال ~${min} دقيقة`, `Order accepted — ready in ~${min} min`),
    rateOrder: t('كيف كانت تجربتك؟', 'How was your experience?'),
    submitRating: t('إرسال التقييم', 'Submit Rating'),
    thanksRating: t('شكرًا لتقييمك!', 'Thanks for your rating!'),
    callWaiter: t('نداء الويتر', 'Call Waiter'),
    waiterCalled: t('تم إشعار الويتر — قادم إليك', 'Waiter notified — on the way'),
    loginTitle: t('دخول لوحة المحل', 'Merchant Sign In'),
    platformLoginTitle: t('دخول مالك المنصة', 'Platform Owner Sign In'),
    loginSubtitle: t(
      'قوائم QR وطلبات لحظية لمحلك بواجهة Liquid Glass',
      'Live QR menus & instant orders with Liquid Glass',
    ),
    roleMerchantTab: t('تاجر / كاشير', 'Merchant / Staff'),
    rolePlatformTab: t('مالك المنصة', 'Platform Owner'),
    email: t('البريد الإلكتروني', 'Email'),
    emailOrPhone: t('البريد الإلكتروني أو رقم الهاتف', 'Email or phone number'),
    createNewAccount: t('تسجيل حساب كافيه جديد', 'Create New Cafe Account'),
    signupsTab: t('الحسابات', 'Signups'),
    password: t('كلمة المرور', 'Password'),
    signIn: t('تسجيل الدخول', 'Sign In'),
    mfaCode: t('رمز التحقق بخطوتين (6 أرقام أو كود استرداد)', '2FA Code (6 digits or recovery code)'),
    twoFactorCode: t('رمز التحقق بخطوتين (6 أرقام أو كود استرداد)', '2FA Code (6 digits or recovery code)'),
    verify: t('تحقق ومتابعة', 'Verify & Continue'),
    demoOwnerFill: t('دخول تجريبي سريع كصاحب محل', 'Quick Demo Merchant Login'),
    demoFillOwner: t('دخول تجريبي سريع كصاحب محل', 'Quick Demo Merchant Login'),
    demoPlatformFill: t('دخول تجريبي سريع كمالك المنصة', 'Quick Demo Platform Owner Login'),
    ordersTab: t('الطلبات', 'Orders'),
    kdsTab: t('المطبخ', 'Kitchen'),
    posTab: t('نقطة البيع', 'POS'),
    analyticsTab: t('التحليلات', 'Analytics'),
    settingsTab: t('الإعدادات', 'Settings'),
    overviewTab: t('نظرة عامة', 'Overview'),
    shopsTab: t('المتاجر', 'Shops'),
    liveOrders: t('الطلبات', 'Orders'),
    kitchenKds: t('المطبخ', 'Kitchen'),
    posCounter: t('نقطة البيع', 'POS'),
    analytics: t('التحليلات', 'Analytics'),
    settings: t('الإعدادات', 'Settings'),
    acceptOrder: t('اسحب لقبول الطلب', 'Swipe to Accept'),
    completedOrder: t('تم التسليم', 'Completed'),
    readyBump: t('جاهز للتقديم', 'Mark Ready'),
    shopPickerTitle: t('اختار المحل', 'Choose a shop'),
    shopPickerHint: t('حسابك مرتبط بأكتر من محل — اختار اللي بتشتغل عليه دلوقتي.', 'Your account has more than one shop — pick the one you are working on.'),
    switchShop: t('تغيير المحل', 'Switch shop'),
    money: (amount: number, currency = 'EGP') => money(lang, amount, currency),
  };
}

/** Number and price glyphs stay Western in both languages. */
export function westernDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
