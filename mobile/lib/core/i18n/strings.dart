/// قاموس اللغتين (العربية RTL + الإنجليزية LTR) وتنسيق العملات — خالٍ تمامًا من رموز الإيموجي النصية
enum AppLang { ar, en }

class AppStrings {
  const AppStrings(this.lang);

  final AppLang lang;
  bool get isAr => lang == AppLang.ar;

  String get appTitle => 'Z QR Code';
  String get trustedBadge =>
      isAr ? 'تطبيق موثّق ومحمي (HTTPS + App Links)' : 'Verified & Protected App (HTTPS + App Links)';
  String get scanQr => isAr ? 'امسح رمز QR الطاولة' : 'Scan Table QR Code';
  String get openDemoMenu => isAr ? 'جرّب منيو كافيه النيل' : 'Try Nile Cafe Demo';
  String get merchantPortal => isAr ? 'لوحة التاجر والمطبخ' : 'Merchant & Kitchen Portal';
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
  String get callWaiter => isAr ? 'نداء النادل' : 'Call Waiter';
  String get waiterCalled =>
      isAr ? 'تم إشعار النادل — قادم إليك' : 'Waiter notified — on the way';
  String get askMenuAi => isAr ? 'اسأل المنيو بالذكاء الاصطناعي' : 'Ask Menu AI';

  // التاجر وشاشة المطبخ ونقطة البيع
  String get loginTitle => isAr ? 'دخول لوحة المحل' : 'Merchant Sign In';
  String get loginSubtitle =>
      isAr ? 'قوائم QR وطلبات لحظية لمحلك بواجهة Liquid Glass' : 'Live QR menus & instant orders with Liquid Glass';
  String get email => isAr ? 'البريد الإلكتروني' : 'Email';
  String get password => isAr ? 'كلمة المرور' : 'Password';
  String get signIn => isAr ? 'تسجيل الدخول' : 'Sign In';
  String get mfaCode => isAr ? 'رمز التحقق بخطوتين (6 أرقام)' : '2FA Verification Code (6 digits)';
  String get twoFactorCode => mfaCode;
  String get verify => isAr ? 'تحقق ومتابعة' : 'Verify & Continue';
  String get demoOwnerFill => isAr ? 'تعبئة حساب تجريبي سريع' : 'Fill Demo Owner Account';
  String get demoFillOwner => demoOwnerFill;
  String get ordersTab => isAr ? 'الطلبات' : 'Orders';
  String get kdsTab => isAr ? 'المطبخ' : 'Kitchen';
  String get posTab => isAr ? 'نقطة البيع' : 'POS';
  String get analyticsTab => isAr ? 'التحليلات' : 'Analytics';
  String get settingsTab => isAr ? 'الإعدادات' : 'Settings';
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
