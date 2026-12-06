// مهلة صريحة للملف: على محاكي iOS يشمل «التحميل» pod install + بناء Xcode (قد يتجاوز مهلة flutter الافتراضية 12 دقيقة)
@Timeout(Duration(minutes: 30))
library;

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:integration_test/integration_test.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';
import 'package:z_qr_code_mobile/core/i18n/strings.dart';
import 'package:z_qr_code_mobile/features/merchant/merchant_login_screen.dart';

// This test uses the real platform secure-storage plugin in the test app, but a
// deterministic fake auth server. It never connects to production accounts.
const _storage = FlutterSecureStorage(
  aOptions: AndroidOptions(encryptedSharedPreferences: true),
);
const _endpoint = 'https://integration.local.test';
final _challengeAttempts = <String>[];

ZQrApiClient _client() => ZQrApiClient(
      baseUrl: _endpoint,
      secureStorage: _storage,
      httpClient: MockClient((request) async {
        final path = request.url.path;
        final body = request.body.isEmpty
            ? <String, dynamic>{}
            : jsonDecode(request.body) as Map<String, dynamic>;
        if (path == '/api/auth/login') {
          final email = body['email'];
          if (email == 'challenge@example.test') {
            return http.Response(jsonEncode({
              'mfa_required': true,
              'mfa_token': 'temporary-challenge',
              'user': {'role': 'platform_admin'},
            }), 200);
          }
          if (email == 'setup@example.test') {
            return http.Response(jsonEncode({
              'token': 'setup-token',
              'user': {'role': 'platform_admin', 'mfa_enforced': true, 'mfa_enabled': false},
            }), 200);
          }
          return http.Response(jsonEncode({
            'token': 'merchant-token',
            'user': {'role': 'owner', 'mfa_enforced': false, 'mfa_enabled': false},
          }), 200);
        }
        if (path == '/api/auth/2fa/challenge') {
          _challengeAttempts.add('${body['code']}');
          if (body['code'] != '123456') {
            return http.Response(jsonEncode({'error': {'message': 'Invalid code'}}), 401);
          }
          return http.Response(jsonEncode({
            'token': 'challenge-verified',
            'user': {'role': 'platform_admin', 'email': 'challenge@example.test'},
          }), 200);
        }
        if (path == '/api/auth/2fa/setup') {
          return http.Response(jsonEncode({'secret': 'TESTSECRET', 'otpauth': 'test'}), 200);
        }
        if (path == '/api/auth/2fa/verify') {
          return http.Response(jsonEncode({'token': 'setup-verified', 'recovery_codes': []}), 200);
        }
        return http.Response('{}', 404);
      }),
    );

Future<void> _waitFor(WidgetTester tester, bool Function() condition) async {
  for (var i = 0; i < 100 && !condition(); i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  final visibleText = tester.widgetList<Text>(find.byType(Text)).map((w) => w.data).whereType<String>().join(' | ');
  expect(condition(), isTrue, reason: 'Timed out waiting for login UI. Challenge attempts: $_challengeAttempts. Visible: $visibleText');
}

Future<void> _tapVisible(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pump();
}

Future<void> _mountLogin(
  WidgetTester tester,
  ZQrApiClient api,
  String role,
  ValueChanged<String> onAuthenticated,
) async {
  await tester.pumpWidget(MaterialApp(
    locale: const Locale('en'),
    supportedLocales: const [Locale('en'), Locale('ar')],
    localizationsDelegates: const [
      GlobalMaterialLocalizations.delegate,
      GlobalWidgetsLocalizations.delegate,
      GlobalCupertinoLocalizations.delegate,
    ],
    home: MerchantLoginScreen(
      api: api,
      strings: const AppStrings(AppLang.en),
      initialRole: role,
      lockRole: true,
      onAuthenticated: onAuthenticated,
    ),
  ));
  await tester.pumpAndSettle();
}

Future<void> _enterCredentials(WidgetTester tester, String email, {bool remember = false}) async {
  await tester.enterText(find.byType(TextField).at(0), email);
  await tester.enterText(find.byType(TextField).at(1), 'integration-password');
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  if (remember) await _tapVisible(tester, find.byType(CheckboxListTile));
  await _tapVisible(tester, find.text('Sign In'));
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    _challengeAttempts.clear();
    await _storage.deleteAll();
  });
  tearDown(() async => _storage.deleteAll());

  testWidgets('merchant opt-out stays in memory; opt-in restores and logout clears', (tester) async {
    var role = '';
    final api = _client();
    await _mountLogin(tester, api, 'merchant', (value) => role = value);
    await _enterCredentials(tester, 'merchant@example.test');
    await _waitFor(tester, () => role == 'owner');
    expect(await api.readToken(), 'merchant-token');
    expect(await _client().readToken(), isNull);

    role = '';
    await tester.pumpWidget(const SizedBox.shrink());
    await _mountLogin(tester, _client(), 'merchant', (value) => role = value);
    await _enterCredentials(tester, 'merchant@example.test', remember: true);
    await _waitFor(tester, () => role == 'owner');
    final restored = _client();
    expect(await restored.readToken(), 'merchant-token');
    expect(await restored.readRole(), 'owner');
    expect(await restored.readEmail(), 'merchant@example.test');
    expect((await _storage.readAll()).values, isNot(contains('integration-password')));
    await restored.logout();
    expect(await _client().readToken(), isNull);
  });

  testWidgets('admin challenge rejects wrong code and stores only verified session', (tester) async {
    var role = '';
    await _mountLogin(tester, _client(), 'platform_admin', (value) => role = value);
    await _enterCredentials(tester, 'challenge@example.test', remember: true);
    await _waitFor(tester, () => find.text('Verify & Continue').evaluate().isNotEmpty);
    expect(await _client().readToken(), isNull);
    await tester.enterText(find.byType(TextField), '000000');
    FocusManager.instance.primaryFocus?.unfocus();
    await _tapVisible(tester, find.text('Verify & Continue'));
    await _waitFor(tester, () => find.text('Invalid code').evaluate().isNotEmpty);
    expect(role, isEmpty);
    expect(await _client().readToken(), isNull);
    // Avoid platform keyboard focus races during the retry; exercise the same
    // controller that the challenge form reads when Verify is tapped.
    tester.widget<TextField>(find.byType(TextField)).controller!.text = '123456';
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, '123456');
    FocusManager.instance.primaryFocus?.unfocus();
    await _tapVisible(tester, find.text('Verify & Continue'));
    await _waitFor(tester, () => role == 'platform_admin');
    expect(await _client().readToken(), 'challenge-verified');
    expect((await _storage.readAll()).values, isNot(contains('temporary-challenge')));
  });

  testWidgets('mandatory MFA setup is not saved before confirmation', (tester) async {
    var role = '';
    await _mountLogin(tester, _client(), 'platform_admin', (value) => role = value);
    await _enterCredentials(tester, 'setup@example.test', remember: true);
    await _waitFor(tester, () => find.text('Activate & Open Portal').evaluate().isNotEmpty);
    expect(await _client().readToken(), isNull);
    await tester.enterText(find.byType(TextField), '123456');
    FocusManager.instance.primaryFocus?.unfocus();
    await _tapVisible(tester, find.text('Activate & Open Portal'));
    await _waitFor(tester, () => role == 'platform_admin');
    expect(await _client().readToken(), 'setup-verified');
  });

  testWidgets('switching servers discards a remembered session', (tester) async {
    var role = '';
    final api = _client();
    await _mountLogin(tester, api, 'merchant', (value) => role = value);
    await _enterCredentials(tester, 'merchant@example.test', remember: true);
    await _waitFor(tester, () => role == 'owner');
    await api.setCustomBaseUrl('https://another.local.test');
    expect(await api.readToken(), isNull);
    expect(await _client().readToken(), isNull);
  });
}
