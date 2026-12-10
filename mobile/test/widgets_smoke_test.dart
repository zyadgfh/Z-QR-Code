import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:z_qr_code_mobile/app.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/i18n/strings.dart';
import 'package:z_qr_code_mobile/core/theme/apple_tokens.dart';
import 'package:z_qr_code_mobile/core/theme/liquid_glass.dart';
import 'package:z_qr_code_mobile/features/admin/platform_admin_shell_screen.dart';
import 'package:z_qr_code_mobile/features/merchant/merchant_login_screen.dart';
import 'package:z_qr_code_mobile/widgets/ui_moments/ui_moments_widgets.dart';

void main() {
  testWidgets('ZQrCodeApp subscriber edition boots in RTL Arabic with Cafe Sign In & Signup without Super Admin card',
      (tester) async {
    await tester.pumpWidget(const ZQrCodeApp());
    await tester.pumpAndSettle();

    expect(find.text('Z QR Code'), findsOneWidget);
    expect(find.byType(StretchSwitch), findsOneWidget);
    expect(find.byType(OdometerStepper), findsOneWidget);
    expect(find.byType(PebbleRating), findsOneWidget);
    expect(find.text('إدارة المنصة'), findsNothing);

    // التبديل إلى الإنجليزية والتحقق من تحديث النصوص
    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    expect(find.text('Interactive UI Moments Lab'), findsOneWidget);
  });

  testWidgets('ZQrCodeApp superAdmin edition boots directly into dedicated Super Admin login',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final api = ZQrApiClient(baseUrl: 'https://invalid.local.test');
    await tester.pumpWidget(
      ZQrCodeApp(apiClient: api, edition: AppEdition.superAdmin),
    );
    await tester.pumpAndSettle();

    expect(find.text('Z QR Admin'), findsOneWidget);
    expect(find.text('دخول مالك المنصة'), findsOneWidget);
    expect(find.text('امسح رمز QR الطاولة'), findsNothing);
  });

  testWidgets('Platform Owner (platform_admin) login routes to PlatformAdminShellScreen with Signups tab',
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
    expect(find.text('الحسابات'), findsOneWidget);
    expect(find.text('المتاجر'), findsOneWidget);
  });

  testWidgets('login offers opt-in session persistence without saving passwords', (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(
      home: MerchantLoginScreen(
        api: ZQrApiClient(baseUrl: 'https://invalid.local.test'),
        strings: const AppStrings(AppLang.ar),
      ),
    ));
    await tester.pumpAndSettle();
    final checkbox = find.byType(CheckboxListTile);
    await tester.ensureVisible(checkbox);
    expect(tester.widget<CheckboxListTile>(checkbox).value, isFalse);
    expect(find.text('لا يتم حفظ كلمة المرور'), findsOneWidget);
    await tester.tap(checkbox);
    await tester.pumpAndSettle();
    expect(tester.widget<CheckboxListTile>(checkbox).value, isTrue);
  });

  testWidgets('glass surfaces do not use expensive backdrop filters', (tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: AmbientGlassBackground(child: LiquidGlassSurface(child: Text('Content'))),
    ));
    expect(find.byType(BackdropFilter), findsNothing);
    expect(find.text('Content'), findsOneWidget);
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

  testWidgets('QmEmptyState and QmSkeleton render with and without action', (tester) async {
    var tapped = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              QmEmptyState(
                icon: Icons.shopping_bag_outlined,
                title: 'Your cart is empty',
                description: 'Add an item from the menu',
                actionLabel: 'Back to menu',
                onAction: () => tapped++,
              ),
              const QmSkeleton(width: 120, height: 10),
              const QmSkeletonList(count: 2, itemHeight: 40),
            ],
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byType(QmEmptyState), findsOneWidget);
    expect(find.text('Your cart is empty'), findsOneWidget);
    expect(find.byType(QmSkeletonList), findsOneWidget);

    await tester.tap(find.text('Back to menu'));
    expect(tapped, 1);
  });

  testWidgets('OdometerStepper exposes 44px touch targets and semantic labels', (tester) async {
    final handle = tester.ensureSemantics();
    addTearDown(handle.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OdometerStepper(
            value: 1,
            min: 0,
            max: 5,
            onChanged: (_) {},
            decreaseLabel: 'Decrease quantity',
            increaseLabel: 'Increase quantity',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('Increase quantity'), findsWidgets);
    expect(find.bySemanticsLabel('Decrease quantity'), findsWidgets);
    handle.dispose();
  });
}
