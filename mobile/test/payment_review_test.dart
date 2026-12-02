import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/i18n/strings.dart';
import 'package:z_qr_code_mobile/core/models/payment_models.dart';
import 'package:z_qr_code_mobile/core/theme/apple_tokens.dart';
import 'package:z_qr_code_mobile/features/admin/platform_admin_shell_screen.dart';

void main() {
  test('payment request model preserves terminal review state without proof bytes', () {
    final rejected = PaymentRequestModel.fromJson({
      'id': 'req-1',
      'shop_id': 'shop-1',
      'status': 'rejected',
      'amount': 399,
      'currency': 'EGP',
      'proof_filename': 'receipt.pdf',
      'proof_mime': 'application/pdf',
      'created_at': 100,
      'rejection_reason': 'غير واضح',
    });
    expect(rejected.status, 'rejected');
    expect(rejected.amount, 399);
    expect(rejected.rejectionReason, 'غير واضح');
  });

  test('notification model never requires or exposes an FCM token', () {
    final notification = PlatformNotificationModel.fromJson({
      'id': 'n-1',
      'title': 'طلب دفع جديد',
      'body': 'shop-1',
      'created_at': 100,
      'token': 'must-not-be-used',
    });
    expect(notification.title, 'طلب دفع جديد');
    expect(notification.body, 'shop-1');
  });

  test('FCM registration is denied for demo or non-platform sessions', () async {
    final api = ZQrApiClient(baseUrl: 'https://invalid.local.test');
    await api.activateInstantDemoSession('owner');
    expect(await api.registerPlatformAdminFcmToken('fcm-token-that-is-long-enough-123456'), isFalse);
    await api.activateInstantDemoSession('platform_admin');
    expect(await api.registerPlatformAdminFcmToken('fcm-token-that-is-long-enough-123456'), isFalse);
  });

  testWidgets('platform admin payment tab renders and remains available in demo mode', (tester) async {
    final api = ZQrApiClient(baseUrl: 'https://invalid.local.test');
    await api.activateInstantDemoSession('platform_admin');
    await tester.pumpWidget(MaterialApp(
      theme: AppleTokens.lightTheme(),
      home: PlatformAdminShellScreen(api: api, strings: const AppStrings(AppLang.ar)),
    ));
    await tester.pumpAndSettle();
    expect(find.text('الدفع'), findsOneWidget);
    await tester.tap(find.text('الدفع'));
    await tester.pumpAndSettle();
    expect(find.text('طلبات الدفع'), findsOneWidget);
    expect(find.text('لا توجد طلبات دفع.'), findsOneWidget);
  });
}
