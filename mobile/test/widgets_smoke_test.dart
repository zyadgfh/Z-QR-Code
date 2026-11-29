import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:z_qr_code_mobile/app.dart';
import 'package:z_qr_code_mobile/widgets/ui_moments/ui_moments_widgets.dart';

void main() {
  testWidgets('ZQrCodeApp boots in RTL Arabic with UI Moments Lab & Trusted Badge',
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
