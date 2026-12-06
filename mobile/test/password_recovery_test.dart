import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/i18n/strings.dart';
import 'package:z_qr_code_mobile/features/merchant/password_recovery_screen.dart';

void main() {
  testWidgets('Password recovery: user picks Telegram, receives code, sets a new password', (tester) async {
    await tester.binding.setSurfaceSize(const Size(430, 1400));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final calls = <String, Map<String, dynamic>>{};
    final client = MockClient((req) async {
      calls[req.url.path] = jsonDecode(req.body) as Map<String, dynamic>;
      if (req.url.path == '/api/auth/recovery/telegram/send') {
        return http.Response(jsonEncode({'ok': true, 'message': 'sent'}), 200, headers: {'content-type': 'application/json'});
      }
      if (req.url.path == '/api/auth/recovery/reset') {
        return http.Response(jsonEncode({'ok': true, 'mfa_required_on_login': false}), 200, headers: {'content-type': 'application/json'});
      }
      return http.Response('{}', 404);
    });
    final api = ZQrApiClient(baseUrl: 'https://recovery.test', httpClient: client);
    bool? result;

    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async {
              result = await Navigator.of(context).push<bool>(MaterialPageRoute<bool>(
                builder: (_) => PasswordRecoveryScreen(api: api, strings: const AppStrings(AppLang.en), initialIdentifier: 'owner@nile.app'),
              ));
            },
            child: const Text('open'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    expect(find.text('Telegram bot'), findsOneWidget);
    expect(find.text('Google Authenticator'), findsOneWidget);
    await tester.tap(find.text('Telegram bot'));
    await tester.pump();
    await tester.tap(find.text('Send code on Telegram'));
    await tester.pumpAndSettle();
    expect(calls['/api/auth/recovery/telegram/send']?['identifier'], 'owner@nile.app');

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), '123456');
    await tester.enterText(fields.at(1), 'brand-new-pass');
    await tester.enterText(fields.at(2), 'brand-new-pass');
    await tester.tap(find.text('Change password'));
    await tester.pumpAndSettle();

    final body = calls['/api/auth/recovery/reset']!;
    expect(body['method'], 'telegram');
    expect(body['code'], '123456');
    expect(body['new_password'], 'brand-new-pass');
    expect(result, isTrue);
  });
}
