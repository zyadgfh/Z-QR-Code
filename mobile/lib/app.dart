import 'dart:async';
import 'package:app_links/app_links.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'core/api/api_client.dart';
import 'core/i18n/strings.dart';
import 'core/theme/apple_tokens.dart';
import 'features/admin/platform_admin_shell_screen.dart';
import 'features/customer/customer_menu_screen.dart';
import 'features/home/home_hub_screen.dart';
import 'features/home/qr_scanner_sheet.dart';
import 'features/merchant/merchant_login_screen.dart';
import 'features/merchant/force_change_password_screen.dart';
import 'widgets/ui_moments/ui_moments_widgets.dart';

/// إصدار التطبيق:
/// - subscriber: تطبيق العملاء والزوار والكافيهات المشتركة (com.zqrmenu.app)
/// - superAdmin: تطبيق مخصص حصريًا للسوبر أدمن وإدارة المنصة (com.zqrmenu.admin)
enum AppEdition { subscriber, superAdmin }

class ZQrCodeApp extends StatefulWidget {
  const ZQrCodeApp({
    super.key,
    ZQrApiClient? apiClient,
    this.edition = AppEdition.subscriber,
  }) : _injectedApi = apiClient;

  final ZQrApiClient? _injectedApi;
  final AppEdition edition;

  @override
  State<ZQrCodeApp> createState() => _ZQrCodeAppState();
}

class _ZQrCodeAppState extends State<ZQrCodeApp> {
  final GlobalKey<NavigatorState> _navKey = GlobalKey<NavigatorState>();
  late final ZQrApiClient _api;
  ThemeMode _themeMode = ThemeMode.system;
  AppLang _lang = AppLang.ar;
  StreamSubscription<Uri>? _linkSub;

  @override
  void initState() {
    super.initState();
    _api = widget._injectedApi ?? ZQrApiClient();
    _api.initSavedEndpoint();
    if (widget.edition == AppEdition.subscriber) {
      _initVerifiedAppLinks();
    }
  }

  /// الاستماع لروابط Android App Links / iOS Universal Links الموثّقة (لنسخة المشتركين والزبائن)
  Future<void> _initVerifiedAppLinks() async {
    try {
      final appLinks = AppLinks();
      final initial = await appLinks.getInitialLink();
      if (initial != null) _routeIncomingUri(initial);
      _linkSub = appLinks.uriLinkStream.listen(_routeIncomingUri, onError: (_) {});
    } catch (_) {
      // في بيئة الاختبارات بدون المنصة الأصلية نتجاهل القناة بهدوء
    }
  }

  void _routeIncomingUri(Uri uri) {
    final parsed = QrScannerSheet.parseQrUrl(uri.toString());
    if (parsed == null) return;
    final nav = _navKey.currentState;
    if (nav == null) return;
    nav.push(
      MaterialPageRoute<void>(
        builder: (_) => CustomerMenuScreen(
          api: _api,
          strings: AppStrings(_lang),
          slug: parsed.slug,
          tableNumber: parsed.table,
        ),
      ),
    );
  }

  @override
  void dispose() {
    _linkSub?.cancel();
    super.dispose();
  }

  void _toggleLang() {
    setState(() {
      _lang = _lang == AppLang.ar ? AppLang.en : AppLang.ar;
      _api.lang = _lang == AppLang.ar ? 'ar' : 'en';
    });
  }

  void _cycleTheme() {
    setState(() {
      _themeMode = switch (_themeMode) {
        ThemeMode.system => ThemeMode.light,
        ThemeMode.light => ThemeMode.dark,
        ThemeMode.dark => ThemeMode.system,
      };
    });
  }

  IconData get _themeIcon => switch (_themeMode) {
        ThemeMode.light => Icons.light_mode_rounded,
        ThemeMode.dark => Icons.dark_mode_rounded,
        ThemeMode.system => Icons.brightness_auto_rounded,
      };

  @override
  Widget build(BuildContext context) {
    final strings = AppStrings(_lang);
    final isAdminEdition = widget.edition == AppEdition.superAdmin;

    return MaterialApp(
      navigatorKey: _navKey,
      debugShowCheckedModeBanner: false,
      title: isAdminEdition ? 'Z QR Admin' : strings.appTitle,
      theme: AppleTokens.lightTheme(),
      darkTheme: AppleTokens.darkTheme(),
      themeMode: _themeMode,
      locale: Locale(_lang == AppLang.ar ? 'ar' : 'en'),
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: isAdminEdition
          ? SuperAdminRootGate(
              api: _api,
              strings: strings,
              onLangToggle: _toggleLang,
              onThemeCycle: _cycleTheme,
              themeIcon: _themeIcon,
            )
          : HomeHubScreen(
              api: _api,
              strings: strings,
              themeMode: _themeMode,
              onThemeModeChanged: (mode) => setState(() => _themeMode = mode),
              onToggleLang: _toggleLang,
            ),
    );
  }
}

/// بوابة الإقلاع الحصرية لتطبيق السوبر أدمن (Z QR Admin):
/// لا تعرض واجهة العملاء أو المنيو، وتوجّه مباشرة لتسجيل دخول السوبر أدمن أو لوحة المنصة.
class SuperAdminRootGate extends StatefulWidget {
  const SuperAdminRootGate({
    super.key,
    required this.api,
    required this.strings,
    required this.onLangToggle,
    required this.onThemeCycle,
    required this.themeIcon,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final VoidCallback onLangToggle;
  final VoidCallback onThemeCycle;
  final IconData themeIcon;

  @override
  State<SuperAdminRootGate> createState() => _SuperAdminRootGateState();
}

class _SuperAdminRootGateState extends State<SuperAdminRootGate> {
  bool _checkingSession = true;
  bool _authenticatedAdmin = false;

  @override
  void initState() {
    super.initState();
    _restoreAdminSession();
  }

  Future<void> _restoreAdminSession() async {
    final token = await widget.api.readToken();
    final role = await widget.api.readRole();
    if (token != null && token.isNotEmpty && role == 'platform_admin') {
      // BUG-02: تغيير إجباري لكلمة مؤقتة قبل فتح لوحة الأدمن المستعادة
      if (await widget.api.fetchMustChangePassword()) {
        if (!mounted) return;
        final ok = await ForceChangePasswordScreen.guard(context, widget.api, widget.strings);
        if (!ok) {
          if (mounted) {
            setState(() {
              _authenticatedAdmin = false;
              _checkingSession = false;
            });
          }
          return;
        }
      }
      if (mounted) {
        setState(() {
          _authenticatedAdmin = true;
          _checkingSession = false;
        });
      }
      return;
    }
    if (token != null && token.isNotEmpty && role != 'platform_admin') {
      await widget.api.logout();
    }
    if (mounted) {
      setState(() {
        _authenticatedAdmin = false;
        _checkingSession = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_checkingSession) {
      return Scaffold(
        body: Center(
          child: Semantics(
            liveRegion: true,
            label: widget.strings.loading,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.qr_code_2_rounded,
                  size: 56,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(height: 18),
                const QmSkeleton(width: 132, height: 10),
              ],
            ),
          ),
        ),
      );
    }
    if (_authenticatedAdmin) {
      return PlatformAdminShellScreen(
        api: widget.api,
        strings: widget.strings,
        isStandaloneAdminApp: true,
        onLangToggle: widget.onLangToggle,
        onThemeCycle: widget.onThemeCycle,
        themeIcon: widget.themeIcon,
        onLoggedOut: () {
          if (mounted) setState(() => _authenticatedAdmin = false);
        },
      );
    }
    return MerchantLoginScreen(
      api: widget.api,
      strings: widget.strings,
      initialRole: 'platform_admin',
      lockRole: true,
      isStandaloneAdminApp: true,
      onLangToggle: widget.onLangToggle,
      onThemeCycle: widget.onThemeCycle,
      themeIcon: widget.themeIcon,
      onAuthenticated: (role) {
        if (role == 'platform_admin' && mounted) {
          setState(() => _authenticatedAdmin = true);
        }
      },
    );
  }
}
