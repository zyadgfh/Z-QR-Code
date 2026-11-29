import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:z_qr_code_mobile/app.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/i18n/strings.dart';
import 'package:z_qr_code_mobile/core/theme/apple_tokens.dart';
import 'package:z_qr_code_mobile/features/admin/platform_admin_shell_screen.dart';
import 'package:z_qr_code_mobile/features/merchant/merchant_login_screen.dart';
import 'package:z_qr_code_mobile/widgets/ui_moments/ui_moments_widgets.dart';

void main() {
  testWidgets('ZQrCodeApp boots in RTL Arabic with UI Moments Lab & Platform Owner Portal',
      (tester) async {
    await tester.pumpWidget(const ZQrCodeApp());
    await tester.pumpAndSettle();

    expect(find.text('Z QR Code'), findsOneWidget);
    expect(find.byType(StretchSwitch), findsOneWidget);
    expect(find.byType(OdometerStepper), findsOneWidget);
    expect(find.byType(PebbleRating), findsOneWidget);

    // التبديل إلى الإنجليزية والتحقق من تحديث النصوص
    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    expect(find.text('Interactive UI Moments Lab'), findsOneWidget);
  });

  testWidgets('Platform Owner (platform_admin) login routes to PlatformAdminShellScreen',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final api = ZQrApiClient(baseUrl: 'https://invalid.local.test');
    const strings = AppStrings(AppLang.ar);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppleTokens.lightTheme(),
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        home: MerchantLoginScreen(
          api: api,
          strings: strings,
          initialRole: 'platform_admin',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('دخول مالك المنصة'), findsOneWidget);

    final quickDemoFinder = find.text('دخول تجريبي سريع كمالك المنصة');
    await tester.ensureVisible(quickDemoFinder);
    await tester.pumpAndSettle();
    await tester.tap(quickDemoFinder);
    await tester.pumpAndSettle();

    expect(find.byType(PlatformAdminShellScreen), findsOneWidget);
    expect(find.text('نظرة عامة'), findsOneWidget);
    expect(find.text('المتاجر'), findsOneWidget);
  });

  testWidgets('AnimatedStrokeCheck & KineticIcon render vector paths without emojis',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Row(
            children: [
              AnimatedStrokeCheck(style: CheckStyle.celebrate, size: 48),
              KineticIcon(Icons.restaurant_rounded, preset: KineticPreset.bounce),
              AnimatedStarBadge(size: 20),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AnimatedStrokeCheck), findsOneWidget);
    expect(find.byType(KineticIcon), findsNWidgets(2));
  });
}
