import 'package:animations/animations.dart';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/motion/gsap_timeline.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import '../customer/customer_menu_screen.dart';
import '../merchant/merchant_login_screen.dart';
import '../merchant/merchant_shell_screen.dart';
import 'qr_scanner_sheet.dart';
import '../merchant/force_change_password_screen.dart';

class HomeHubScreen extends StatefulWidget {
  const HomeHubScreen({
    super.key,
    required this.api,
    required this.strings,
    required this.themeMode,
    required this.onThemeModeChanged,
    required this.onToggleLang,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final ThemeMode themeMode;
  final ValueChanged<ThemeMode> onThemeModeChanged;
  final VoidCallback onToggleLang;

  @override
  State<HomeHubScreen> createState() => _HomeHubScreenState();
}

class _HomeHubScreenState extends State<HomeHubScreen> {
  final TextEditingController _slugCtrl = TextEditingController(text: 'nile-cafe');
  final TextEditingController _tableCtrl = TextEditingController(text: '3');

  // معاينة UI Moments التفاعلية على الشاشة الرئيسية
  bool _demoSound = true;
  int _demoQty = 2;
  int _demoStars = 5;

  @override
  void dispose() {
    _slugCtrl.dispose();
    _tableCtrl.dispose();
    super.dispose();
  }

  void _openShop(String slug, int? table) {
    final cleanSlug = slug.trim().isEmpty ? 'nile-cafe' : slug.trim();
    Navigator.of(context).push(
      PageRouteBuilder<void>(
        pageBuilder: (_, __, ___) => CustomerMenuScreen(
          api: widget.api,
          strings: widget.strings,
          slug: cleanSlug,
          tableNumber: table,
        ),
        transitionsBuilder: (_, anim, secAnim, child) => SharedAxisTransition(
          animation: anim,
          secondaryAnimation: secAnim,
          transitionType: SharedAxisTransitionType.horizontal,
          child: child,
        ),
      ),
    );
  }

  Future<void> _scanQr() async {
    final result = await showModalBottomSheet<({String slug, int? table})>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => QrScannerSheet(strings: widget.strings),
    );
    if (result != null && mounted) {
      _openShop(result.slug, result.table);
    }
  }

  Future<void> _openMerchantPortal() async {
    final existingToken = await widget.api.readToken();
    final existingRole = await widget.api.readRole();
    if (!mounted) return;

    var hasSession = existingToken != null && existingToken.isNotEmpty && existingRole != 'platform_admin';
    // BUG-02: جلسة محفوظة لكن الكلمة أُعيد تعيينها ← تغيير إجباري أولًا (أو خروج)
    if (hasSession) {
      final canContinue = await ForceChangePasswordScreen.guard(context, widget.api, widget.strings);
      if (!mounted) return;
      if (!canContinue) hasSession = false;
    }

    final Widget page = hasSession
        ? MerchantShellScreen(api: widget.api, strings: widget.strings, role: existingRole)
        : MerchantLoginScreen(
            api: widget.api,
            strings: widget.strings,
            initialRole: 'merchant',
            lockRole: true,
          );

    Navigator.of(context).push(
      PageRouteBuilder<void>(
        pageBuilder: (_, __, ___) => page,
        transitionsBuilder: (_, anim, secAnim, child) => SharedAxisTransition(
          animation: anim,
          secondaryAnimation: secAnim,
          transitionType: SharedAxisTransitionType.vertical,
          child: child,
        ),
      ),
    );
  }

  Future<void> _openSignupRequestSheet() async {
    final s = widget.strings;
    final shopCtrl = TextEditingController();
    final userCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    bool obscure = true;
    bool submitting = false;
    String? errText;
    String? successUser;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            8,
            20,
            MediaQuery.viewInsetsOf(ctx).bottom + 24,
          ),
          child: SingleChildScrollView(
            child: successUser != null
                ? Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const AnimatedStrokeCheck(
                        style: CheckStyle.celebrate,
                        size: 44,
                        color: AppleTokens.lightAccent,
                      ),
                      const SizedBox(height: 12),
                      Text(
                        s.isAr ? 'تم إرسال طلب فتح الحساب بنجاح' : 'Account Request Sent',
                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        s.isAr
                            ? 'وصل طلبك فورًا لإدارة المنصة للتفعيل. بعد الموافقة ادخل من بوابة الكافيه بنفس كلمة المرور واسم المستخدم:'
                            : 'Sent to Platform Admin. Once approved, sign in with:',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 13),
                      ),
                      const SizedBox(height: 10),
                      SelectableText(
                        successUser!,
                        textDirection: TextDirection.ltr,
                        style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w900),
                      ),
                      const SizedBox(height: 16),
                      FilledButton(
                        onPressed: () => Navigator.of(ctx).pop(),
                        child: Text(s.isAr ? 'حسناً' : 'Done'),
                      ),
                    ],
                  )
                : Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        s.createNewAccount,
                        style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        s.isAr
                            ? 'أنشئ اسم المستخدم (ببريدك الإلكتروني أو رقم هاتفك) وكلمة المرور لإرسال طلبك للسوبر أدمن.'
                            : 'Choose an email or phone number and password to send an account request.',
                        style: const TextStyle(fontSize: 12, color: Colors.grey),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: shopCtrl,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'اسم الكافيه أو المطعم' : 'Cafe / Restaurant Name',
                          prefixIcon: const Icon(Icons.storefront_rounded),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: userCtrl,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.emailOrPhone,
                          hintText: 'owner@cafe.com / 01012345678',
                          prefixIcon: const Icon(Icons.alternate_email_rounded),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: passCtrl,
                        obscureText: obscure,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'كلمة المرور (8 أحرف على الأقل)' : 'Password (min 8 chars)',
                          prefixIcon: const Icon(Icons.lock_outline_rounded),
                          suffixIcon: IconButton(
                            tooltip: obscure ? s.showPassword : s.hidePassword,
                            onPressed: () => setSheet(() => obscure = !obscure),
                            icon: Icon(obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                          ),
                        ),
                      ),
                      if (errText != null) ...[
                        const SizedBox(height: 10),
                        Text(
                          errText!,
                          style: const TextStyle(
                            color: AppleTokens.lightDanger,
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                      const SizedBox(height: 16),
                      FilledButton.icon(
                        style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                        onPressed: submitting
                            ? null
                            : () async {
                                if (shopCtrl.text.trim().length < 2) {
                                  setSheet(() => errText = s.isAr ? 'اكتب اسم الكافيه (حرفين على الأقل)' : 'Enter cafe name');
                                  return;
                                }
                                if (passCtrl.text.length < 8) {
                                  setSheet(() => errText = s.isAr ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be 8+ chars');
                                  return;
                                }
                                setSheet(() {
                                  submitting = true;
                                  errText = null;
                                });
                                final out = await widget.api.submitSignupRequest(
                                  shopName: shopCtrl.text,
                                  username: userCtrl.text,
                                  password: passCtrl.text,
                                );
                                setSheet(() {
                                  submitting = false;
                                  if (out.ok) {
                                    successUser = out.normalizedUsername ?? userCtrl.text.trim();
                                  } else {
                                    errText = out.error;
                                  }
                                });
                              },
                        icon: const Icon(Icons.rocket_launch_rounded, size: 18),
                        label: Text(
                          submitting
                              ? '...'
                              : (s.isAr ? 'إرسال طلب فتح الحساب' : 'Submit Account Request'),
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Scaffold(
      body: AmbientGlassBackground(
        child: SafeArea(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
            children: [
              // شريط علوي زجاجي مع تبديل المظهر واللغة
              LiquidGlassSurface(
                borderRadius: BorderRadius.circular(99),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                child: Row(
                  children: [
                    Container(
                      width: 34,
                      height: 34,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [AppleTokens.lightAccent, AppleTokens.lightAccentStrong],
                        ),
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: const Text(
                        'Q',
                        style: TextStyle(color: Colors.white, fontWeight: FontWeight.w900),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        s.appTitle,
                        style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
                      ),
                    ),
                    TextButton(
                      onPressed: widget.onToggleLang,
                      child: Text(
                        s.isAr ? 'EN' : 'عربي',
                        style: const TextStyle(fontWeight: FontWeight.w900),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              LiquidSegmented<ThemeMode>(
                value: widget.themeMode,
                onChanged: widget.onThemeModeChanged,
                items: [
                  LiquidSegmentItem(
                    value: ThemeMode.light,
                    icon: Icons.wb_sunny_rounded,
                    label: s.isAr ? 'فاتح' : 'Light',
                  ),
                  LiquidSegmentItem(
                    value: ThemeMode.dark,
                    icon: Icons.dark_mode_rounded,
                    label: s.isAr ? 'داكن' : 'Dark',
                  ),
                  LiquidSegmentItem(
                    value: ThemeMode.system,
                    icon: Icons.devices_rounded,
                    label: s.isAr ? 'النظام' : 'Auto',
                  ),
                ],
              ),
              const SizedBox(height: 22),

              // شارة التطبيق الموثّق والآمن
              GsapReveal(
                index: 0,
                totalCount: 4,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                    decoration: BoxDecoration(
                      color: AppleTokens.lightAccent.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.verified_user_rounded, size: 16, color: AppleTokens.lightAccent),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            s.trustedBadge,
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: isDark ? AppleTokens.darkAccentStrong : AppleTokens.lightAccentStrong,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 16),

              GsapReveal(
                index: 1,
                totalCount: 4,
                child: Text(
                  s.isAr
                      ? 'منيو QR ذكي وطلبات لحظية بلمسة آبل الزجاجية'
                      : 'Fluid QR Menus & Live Orders with Apple Liquid Glass',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontSize: 26),
                ),
              ),
              const SizedBox(height: 20),

              // بطاقة مسح QR والدخول السريع لطاولة زبون
              GsapReveal(
                index: 2,
                totalCount: 4,
                child: LiquidGlassSurface(
                  floating: true,
                  borderRadius: BorderRadius.circular(28),
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      MorphActionPill(
                        leadingIcon: Icons.qr_code_scanner_rounded,
                        label: s.scanQr,
                        onPressed: _scanQr,
                      ),
                      const SizedBox(height: 14),
                      Row(
                        children: [
                          Expanded(
                            flex: 2,
                            child: TextField(
                              controller: _slugCtrl,
                              textDirection: TextDirection.ltr,
                              decoration: InputDecoration(labelText: s.enterSlugHint),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: TextField(
                              controller: _tableCtrl,
                              keyboardType: TextInputType.number,
                              textDirection: TextDirection.ltr,
                              decoration: InputDecoration(labelText: s.tableNumberHint),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size.fromHeight(48),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
                        ),
                        onPressed: () => _openShop(
                          _slugCtrl.text,
                          int.tryParse(_tableCtrl.text.trim()),
                        ),
                        icon: const Icon(Icons.restaurant_menu_rounded),
                        label: Text(
                          s.openDemoMenu,
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 18),

              // استعراض تفاعلي حي لمكونات UI Moments الفيزيائية
              GsapReveal(
                index: 3,
                totalCount: 4,
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(18),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                s.isAr ? 'معمل UI Moments التفاعلي' : 'Interactive UI Moments Lab',
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                            ),
                            StretchSwitch(
                              value: _demoSound,
                              onChanged: (v) => setState(() => _demoSound = v),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    s.isAr ? 'لاتيه مثلج كراميل' : 'Iced Caramel Latte',
                                    style: const TextStyle(fontWeight: FontWeight.w800),
                                  ),
                                  RollingNumberText(
                                    value: _demoQty * 65,
                                    suffix: s.isAr ? ' ج.م' : ' EGP',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      color: AppleTokens.lightAccent,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            OdometerStepper(
                              value: _demoQty,
                              min: 1,
                              max: 10,
                              decreaseLabel: s.decreaseQty,
                              increaseLabel: s.increaseQty,
                              onChanged: (v) => setState(() => _demoQty = v),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                        Center(
                          child: PebbleRating(
                            value: _demoStars,
                            onChanged: (v) => setState(() => _demoStars = v),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 18),

              // بوابة الكافيهات المشتركة (المالك والفريق) + طلب تسجيل حساب كافيه جديد
              Card(
                child: ListTile(
                  contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
                  leading: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: AppleTokens.lightAccent.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: const Icon(Icons.storefront_rounded, color: AppleTokens.lightAccent),
                  ),
                  title: Text(
                    s.merchantPortal,
                    style: const TextStyle(fontWeight: FontWeight.w900),
                  ),
                  subtitle: Text(
                    s.isAr
                        ? 'دخول الكافيهات المشتركة · الطلبات اللحظية · المطبخ KDS · الكاشير POS'
                        : 'Subscribed Cafes Sign In · Live Orders · Kitchen KDS · POS',
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _openMerchantPortal,
                ),
              ),
              const SizedBox(height: 12),

              // تسجيل حساب كافيه جديد (يصل الطلب للسوبر أدمن عبر تيليجرام وتطبيق السوبر أدمن)
              Card(
                child: ListTile(
                  contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
                  leading: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: const Color(0xFF0EA5E9).withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: const Icon(
                      Icons.person_add_alt_1_rounded,
                      color: Color(0xFF0EA5E9),
                    ),
                  ),
                  title: Text(
                    s.createNewAccount,
                    style: const TextStyle(fontWeight: FontWeight.w900),
                  ),
                  subtitle: Text(
                    s.isAr
                        ? 'أنشئ اسم المستخدم ببريدك أو رقم هاتفك وكلمة المرور للتفعيل الفوري'
                        : 'Sign up with email or phone number & password for quick activation',
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _openSignupRequestSheet,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
