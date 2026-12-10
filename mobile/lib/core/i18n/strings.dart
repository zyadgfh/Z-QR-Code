/// قاموس اللغتين (العربية RTL + الإنجليزية LTR) وتنسيق العملات — خالٍ تمامًا من رموز الإيموجي النصية
enum AppLang { ar, en }

class AppStrings {
  const AppStrings(this.lang);

  final AppLang lang;
  bool get isAr => lang == AppLang.ar;

  String get retry => isAr ? 'إعادة المحاولة' : 'Retry';
  String get loadMenuFailed => isAr ? 'تعذّر تحميل المنيو' : 'Could not load the menu';
  String get checkConnection =>
      isAr ? 'تحقّق من اتصالك ثم أعد المحاولة' : 'Check your connection and try again';
  String get orderNotSent => isAr ? 'لم يصل طلبك' : 'Your order was not sent';
  String get offlineTracking =>
      isAr ? 'التتبع متوقف مؤقتًا — تحقّق من الاتصال' : 'Tracking paused — check your connection';
  String get noResults => isAr ? 'لا توجد نتائج' : 'No results';
  String get noResultsDesc => isAr
      ? 'جرّب كلمة أخرى أو اختر قسمًا مختلفًا'
      : 'Try another word or pick a different category';
  String get emptyCartDesc => isAr
      ? 'أضف صنفًا من المنيو لتبدأ طلبك'
      : 'Add an item from the menu to start your order';
  String get browseMenu => isAr ? 'رجوع للمنيو' : 'Back to menu';
  String get openNow => isAr ? 'مفتوح الآن' : 'Open now';
  String get closedNow => isAr ? 'خارج أوقات العمل' : 'Closed now';
  String get welcomeTagline => isAr
      ? 'أهلًا بك في واجهة الكافيه الرقمية — تصفح المنيو الكامل واطلب مباشرة.'
      : 'Welcome to our digital café storefront — browse the menu and order directly.';
  String get takeawayDelivery => isAr ? 'تيك أواي · توصيل' : 'Takeaway · Delivery';
  String get loyaltyPoints => isAr ? 'نقاط ولاء مفعّلة' : 'Loyalty points';
  String prepTime(int minutes) => isAr ? 'التحضير ~$minutes د' : '~${minutes}m prep';
  String itemsCount(int count) => isAr ? '$count صنف' : '$count items';
  String get simulateAccept => isAr ? 'محاكاة قبول الكاشير فورًا (معاينة)' : 'Simulate instant cashier accept';
  List<String> get orderSteps =>
      isAr ? const ['تم الإرسال', 'مقبول ويُحضّر', 'التقديم'] : const ['Sent', 'Preparing', 'Serving'];
  String get increaseQty => isAr ? 'زيادة الكمية' : 'Increase quantity';
  String get decreaseQty => isAr ? 'تقليل الكمية' : 'Decrease quantity';
  String get loading => isAr ? 'جارٍ التحميل' : 'Loading';
  String get showPassword => isAr ? 'إظهار كلمة المرور' : 'Show password';
  String get hidePassword => isAr ? 'إخفاء كلمة المرور' : 'Hide password';
  String get close => isAr ? 'إغلاق' : 'Close';
  String get copy => isAr ? 'نسخ' : 'Copy';
  String get appTitle => 'Z QR Code';
  String get trustedBadge =>
      isAr ? 'تطبيق موثّق ومحمي (HTTPS + App Links)' : 'Verified & Protected App (HTTPS + App Links)';
  String get scanQr => isAr ? 'امسح رمز QR الطاولة' : 'Scan Table QR Code';
  String get openDemoMenu => isAr ? 'جرّب منيو كافيه النيل' : 'Try Nile Cafe Demo';
  String get merchantPortal => isAr ? 'إدارة المطعم والمطبخ' : 'Restaurant & Kitchen';
  String get platformOwnerPortal =>
      isAr ? 'إدارة المنصة' : 'Platform Console';
  String get platformOwnerSubtitle => isAr
      ? 'إدارة المتاجر · تفعيل الاشتراكات · الخطط · إعدادات المنصة'
      : 'Manage Shops · Subscriptions · Plans · Platform Settings';
  String get enterSlugHint => isAr ? 'معرّف المحل (مثال: nile-cafe)' : 'Shop slug (e.g. nile-cafe)';
  String get tableNumberHint => isAr ? 'رقم الطاولة' : 'Table #';
  String get openMenu => isAr ? 'فتح المنيو' : 'Open Menu';
  String get searchMenu => isAr ? 'ابحث في المنيو…' : 'Search menu…';
  String get tableLabel => isAr ? 'طاولة' : 'Table';
  String get takeaway => isAr ? 'تيك أواي' : 'Takeaway';
  String get delivery => isAr ? 'توصيل' : 'Delivery';
  String get addToCart => isAr ? 'أضف للسلة' : 'Add to Cart';
  String get added => isAr ? 'تمت الإضافة' : 'Added';
  String get viewCart => isAr ? 'عرض السلة' : 'View Cart';
  String get cart => isAr ? 'سلة الطلب' : 'Your Cart';
  String get emptyCart => isAr ? 'السلة فارغة حاليًا' : 'Your cart is empty';
  String get swipeToSend => isAr ? 'اسحب لتأكيد وإرسال الطلب' : 'Swipe to confirm & send order';
  String get sendingOrder => isAr ? 'جارٍ إرسال الطلب…' : 'Sending order…';
  String get orderNoteHint => isAr ? 'ملاحظة للمطبخ (اختياري)…' : 'Note for the kitchen (optional)…';
  String get discountCodeHint => isAr ? 'كود خصم (مثل SAVE10)' : 'Discount code (e.g. SAVE10)';
  String get tipTitle => isAr ? 'إكرامية اختيارية' : 'Optional Tip';
  String get noTip => isAr ? 'بدون' : 'None';
  String get total => isAr ? 'الإجمالي' : 'Total';
  String get waitingApproval =>
      isAr ? 'وصل طلبك للكاشير، بانتظار القبول…' : 'Order received, waiting for confirmation…';
  String acceptedEta(int min) =>
      isAr ? 'تم قبول طلبك — جاهز خلال ~$min دقيقة' : 'Order accepted — ready in ~$min min';
  String get rateOrder => isAr ? 'كيف كانت تجربتك؟' : 'How was your experience?';
  String get submitRating => isAr ? 'إرسال التقييم' : 'Submit Rating';
  String get thanksRating => isAr ? 'شكرًا لتقييمك!' : 'Thanks for your rating!';
  String get callWaiter => isAr ? 'نداء الويتر' : 'Call Waiter';
  String get waiterCalled =>
      isAr ? 'تم إشعار الويتر — قادم إليك' : 'Waiter notified — on the way';
  String get askMenuAi => isAr ? 'مساعد المنيو' : 'Menu Assistant';

  // التاجر ومالك المنصة والدخول الموحّد
  String get loginTitle => isAr ? 'دخول لوحة المحل' : 'Merchant Sign In';
  String get platformLoginTitle => isAr ? 'دخول مالك المنصة' : 'Platform Owner Sign In';
  String get loginSubtitle =>
      isAr ? 'قوائم QR وطلبات لحظية لمحلك بواجهة Liquid Glass' : 'Live QR menus & instant orders with Liquid Glass';
  String get roleMerchantTab => isAr ? 'تاجر / كاشير' : 'Merchant / Staff';
  String get rolePlatformTab => isAr ? 'مالك المنصة' : 'Platform Owner';
  String get email => isAr ? 'البريد الإلكتروني' : 'Email';
  String get emailOrPhone =>
      isAr ? 'البريد الإلكتروني أو رقم الهاتف' : 'Email or phone number';
  String get createNewAccount =>
      isAr ? 'تسجيل حساب كافيه جديد' : 'Create New Cafe Account';
  String get signupsTab => isAr ? 'الحسابات' : 'Signups';
  String get password => isAr ? 'كلمة المرور' : 'Password';
  String get signIn => isAr ? 'تسجيل الدخول' : 'Sign In';
  String get mfaCode =>
      isAr ? 'رمز التحقق بخطوتين (6 أرقام أو كود استرداد)' : '2FA Code (6 digits or recovery code)';
  String get twoFactorCode => mfaCode;
  String get verify => isAr ? 'تحقق ومتابعة' : 'Verify & Continue';
  String get demoOwnerFill => isAr ? 'دخول تجريبي سريع كصاحب محل' : 'Quick Demo Merchant Login';
  String get demoFillOwner => demoOwnerFill;
  String get demoPlatformFill =>
      isAr ? 'دخول تجريبي سريع كمالك المنصة' : 'Quick Demo Platform Owner Login';
  String get ordersTab => isAr ? 'الطلبات' : 'Orders';
  String get kdsTab => isAr ? 'المطبخ' : 'Kitchen';
  String get posTab => isAr ? 'نقطة البيع' : 'POS';
  String get analyticsTab => isAr ? 'التحليلات' : 'Analytics';
  String get settingsTab => isAr ? 'الإعدادات' : 'Settings';
  String get overviewTab => isAr ? 'نظرة عامة' : 'Overview';
  String get shopsTab => isAr ? 'المتاجر' : 'Shops';
  String get liveOrders => ordersTab;
  String get kitchenKds => kdsTab;
  String get posCounter => posTab;
  String get analytics => analyticsTab;
  String get settings => settingsTab;
  String get acceptOrder => isAr ? 'اسحب لقبول الطلب' : 'Swipe to Accept';
  String get completedOrder => isAr ? 'تم التسليم' : 'Completed';
  String get readyBump => isAr ? 'جاهز للتقديم' : 'Mark Ready';

  String money(num amount, [String currency = 'EGP']) {
    final formatted = amount == amount.roundToDouble()
        ? amount.toInt().toString()
        : amount.toStringAsFixed(2);
    if (currency == 'EGP') {
      return isAr ? '$formatted ج.م' : '$formatted EGP';
    }
    if (currency == 'SAR') {
      return isAr ? '$formatted ر.س' : '$formatted SAR';
    }
    if (currency == 'AED') {
      return isAr ? '$formatted د.إ' : '$formatted AED';
    }
    return '$formatted $currency';
  }
}
