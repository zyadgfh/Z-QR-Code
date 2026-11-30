import 'package:animations/animations.dart';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/motion/gsap_timeline.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import '../admin/platform_admin_shell_screen.dart';
import '../customer/customer_menu_screen.dart';
import '../merchant/merchant_login_screen.dart';
import '../merchant/merchant_shell_screen.dart';
import 'qr_scanner_sheet.dart';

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

  Future<void> _openPortal(String targetRole) async {
    final existingToken = await widget.api.readToken();
    final existingRole = await widget.api.readRole();
    if (!mounted) return;

    Widget page;
    if (existingToken != null && existingToken.isNotEmpty) {
      if (targetRole == 'platform_admin' && existingRole == 'platform_admin') {
        page = PlatformAdminShellScreen(api: widget.api, strings: widget.strings);
      } else if (targetRole != 'platform_admin' && existingRole != 'platform_admin') {
        page = MerchantShellScreen(api: widget.api, strings: widget.strings, role: existingRole);
      } else {
        page = MerchantLoginScreen(
          api: widget.api,
          strings: widget.strings,
          initialRole: targetRole,
        );
      }
    } else {
      page = MerchantLoginScreen(
        api: widget.api,
        strings: widget.strings,
        initialRole: targetRole,
      );
    }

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

              // بوابة التاجر وشاشة المطبخ ونقطة البيع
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
                        ? 'الطلبات اللحظية · شاشة المطبخ KDS · نقطة البيع POS · التحليلات'
                        : 'Live Orders · Kitchen KDS · Counter POS · Analytics',
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => _openPortal('merchant'),
                ),
              ),
              const SizedBox(height: 12),

              // بوابة مالك المنصة (platform_admin)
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
                      Icons.admin_panel_settings_rounded,
                      color: Color(0xFF0EA5E9),
                    ),
                  ),
                  title: Text(
                    s.platformOwnerPortal,
                    style: const TextStyle(fontWeight: FontWeight.w900),
                  ),
                  subtitle: Text(
                    s.platformOwnerSubtitle,
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => _openPortal('platform_admin'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
