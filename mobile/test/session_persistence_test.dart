import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:z_qr_code_mobile/core/api/api_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const storage = FlutterSecureStorage();
  const endpoint = 'https://example.test';

  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  ZQrApiClient client({http.Client? httpClient}) => ZQrApiClient(
        baseUrl: endpoint,
        secureStorage: storage,
        httpClient: httpClient,
      );

  test('sessions stay in memory unless explicitly remembered; logout clears them', () async {
    final api = client();
    await api.saveSession(token: 'token', role: 'platform_admin', email: 'admin@example.test');
    expect(await api.readToken(), 'token');
    expect(await client().readToken(), isNull);

    await api.rememberCurrentSession();
    final restored = client();
    expect(await restored.readToken(), 'token');
    expect(await restored.readRole(), 'platform_admin');
    expect(await restored.readEmail(), 'admin@example.test');

    await restored.logout();
    expect(await client().readToken(), isNull);
  });

  test('changing the server clears the session', () async {
    final api = client();
    await api.saveSession(token: 'token', role: 'owner');
    await api.rememberCurrentSession();
    await api.setCustomBaseUrl('https://other.example.test');
    expect(await api.readToken(), isNull);
    expect(await client().readToken(), isNull);
  });

  test('MFA challenge does not persist until verification and opt-in', () async {
    final api = client(httpClient: MockClient((request) async {
      if (request.url.path == '/api/auth/login') {
        return http.Response(jsonEncode({'mfa_required': true, 'mfa_token': 'challenge'}), 200);
      }
      return http.Response(jsonEncode({
        'token': 'verified',
        'user': {'role': 'owner', 'email': 'owner@example.test'},
      }), 200);
    }));
    final result = await api.loginPortal(email: 'owner@example.test', password: 'secret');
    expect(result.requires2Fa, isTrue);
    expect(await client().readToken(), isNull);
    final verified = await api.verify2FaChallenge(mfaToken: result.mfaToken!, code: '123456');
    expect(verified.ok, isTrue);
    expect(await client().readToken(), isNull);
    await api.rememberCurrentSession();
    expect(await client().readToken(), 'verified');
    final all = await storage.readAll();
    expect(all.values, isNot(contains('secret')));
    expect(all.values, isNot(contains('challenge')));
  });
  test('legacy sessions without a server binding are not restored', () async {
    FlutterSecureStorage.setMockInitialValues({
      'zqr_merchant_jwt': 'legacy',
      'zqr_session_role': 'platform_admin',
    });
    expect(await client().readToken(), isNull);
    expect(await storage.read(key: 'zqr_merchant_jwt'), isNull);
  });

  test('mandatory MFA setup persists only the verified token', () async {
    final api = client(httpClient: MockClient((request) async {
      if (request.url.path == '/api/auth/login') {
        return http.Response(jsonEncode({
          'token': 'setup-token',
          'user': {'role': 'platform_admin', 'mfa_enforced': true, 'mfa_enabled': false},
        }), 200);
      }
      return http.Response(jsonEncode({'token': 'fully-verified', 'recovery_codes': []}), 200);
    }));
    final result = await api.loginPortal(email: 'admin@example.test', password: 'secret');
    expect(result.needsMfaSetup, isTrue);
    expect(await client().readToken(), isNull);
    final verified = await api.confirm2FaSetup('123456');
    expect(verified.ok, isTrue);
    await api.rememberCurrentSession();
    expect(await client().readToken(), 'fully-verified');
  });

}
