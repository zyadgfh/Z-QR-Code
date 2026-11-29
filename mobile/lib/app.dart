import 'dart:async';
import 'package:app_links/app_links.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'core/api/api_client.dart';
import 'core/i18n/strings.dart';
import 'core/theme/apple_tokens.dart';
import 'features/customer/customer_menu_screen.dart';
import 'features/home/home_hub_screen.dart';
import 'features/home/qr_scanner_sheet.dart';

class ZQrCodeApp extends StatefulWidget {
  const ZQrCodeApp({super.key, ZQrApiClient? apiClient}) : _injectedApi = apiClient;

  final ZQrApiClient? _injectedApi;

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
    _initVerifiedAppLinks();
  }

  /// الاستماع لروابط Android App Links / iOS Universal Links الموثّقة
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

  @override
  Widget build(BuildContext context) {
    final strings = AppStrings(_lang);

    return MaterialApp(
      navigatorKey: _navKey,
      debugShowCheckedModeBanner: false,
      title: strings.appTitle,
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
      home: HomeHubScreen(
        api: _api,
        strings: strings,
        themeMode: _themeMode,
        onThemeModeChanged: (mode) => setState(() => _themeMode = mode),
        onToggleLang: () => setState(() {
          _lang = _lang == AppLang.ar ? AppLang.en : AppLang.ar;
        }),
      ),
    );
  }
}
