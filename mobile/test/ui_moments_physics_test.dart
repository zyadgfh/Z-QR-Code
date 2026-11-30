import 'package:flutter_test/flutter_test.dart';
import 'package:z_qr_code_mobile/core/motion/gsap_timeline.dart';
import 'package:z_qr_code_mobile/core/motion/ui_moments_physics.dart';
import 'package:z_qr_code_mobile/features/home/qr_scanner_sheet.dart';

void main() {
  group('UI Moments Analytical Physics Engine', () {
    test('MomentSpring starts at initial displacement and settles to 0', () {
      const spring = MomentSpring.rubber;
      final atZero = spring.sample(0.0, x0: 1.0);
      expect(atZero.position, closeTo(1.0, 1e-6));

      final atSettled = spring.sample(2.0, x0: 1.0);
      expect(atSettled.settled, isTrue);
      expect(atSettled.position, equals(0.0));
    });

    test('squashVolume preserves 2D area (sx * sy == 1)', () {
      for (final s in [-0.3, -0.12, 0.0, 0.14, 0.28]) {
        final pair = squashVolume(s);
        expect(pair.sx * pair.sy, closeTo(1.0, 1e-9));
      }
    });

    test('rubberBand asymptotically caps displacement at maxPull', () {
      final pulled = rubberBand(10000, 48);
      expect(pulled, lessThan(48));
      expect(pulled, greaterThan(30));
    });
  });

  group('GSAP Stagger Cap & QR Deep-Link Parser', () {
    test('gsapCapStagger caps total stagger budget to <= 350ms on long menus', () {
      final perItem = gsapCapStagger(itemCount: 30);
      expect(perItem.inMilliseconds * 29, lessThanOrEqualTo(350));
    });

    test('QrScannerSheet.parseQrUrl parses /<slug>/t/<table> deep links', () {
      final parsed = QrScannerSheet.parseQrUrl('https://z-qr-menu.vercel.app/nile-cafe/t/12');
      expect(parsed?.slug, equals('nile-cafe'));
      expect(parsed?.table, equals(12));
    });
  });
}
