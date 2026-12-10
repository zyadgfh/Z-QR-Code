import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import '../models/models.dart';
import '../models/payment_models.dart';

typedef LoginResult = ({
  bool ok,
  String role,
  bool requires2Fa,
  String? mfaToken,
  bool needsMfaSetup,
  String? error,
});

/// عميل الشبكة الموثّق والآمن:
/// - متصل افتراضيًا بخادم الإنتاج الفعلي على Vercel (https://z-qr-menu.vercel.app) مع إمكانية تخصيص النطاق.
/// - يفرض تشفير HTTPS في نسخ الإنتاج (kReleaseMode) لمنع أي اتصال غير مشفر.
/// - يدعم الأدوار الثلاثة الكاملة: مالك المنصة (platform_admin)، مالك المحل (owner)، والموظف (staff) مع 2FA الكامل.
/// - يتضمن بيانات محلية تجريبية غنية (Offline Demo Fallback) ليعمل التطبيق بسلاسة حتى بلا اتصال خادم.
/// يُرمى عندما يفشل الاتصال ولا يُسمح ببيانات الديمو.
/// وجوده مقصود: الفشل يجب أن يظهر للزبون، لا أن يتحول إلى طلب وهمي.
class ApiOfflineException implements Exception {
  final String message;
  const ApiOfflineException([this.message = 'تعذّر الاتصال بالخادم']);
  @override
  String toString() => message;
}

class ZQrApiClient {
  ZQrApiClient({
    String? baseUrl,
    http.Client? httpClient,
    FlutterSecureStorage? secureStorage,
  })  : _useStorageInTests = secureStorage != null,
        _baseUrl = _sanitizeBaseUrl(
          baseUrl ??
              const String.fromEnvironment(
                'ZQR_API_BASE_URL',
                defaultValue: const String.fromEnvironment(
                  'API_BASE_URL',
                  defaultValue: 'https://z-qr-menu.vercel.app',
                ),
              ),
        ),
        _http = httpClient ?? http.Client(),
        _storage = secureStorage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
            );

  String _baseUrl;
  final http.Client _http;
  final FlutterSecureStorage _storage;
  final bool _useStorageInTests;
  bool get _skipStorage => _isTestBinding && !_useStorageInTests;
  bool _sessionLoaded = false;
  String? _memoryToken;
  String? _memoryRole;
  String? _memoryEmail;
  bool _persistSession = false;
  Future<void>? _endpointInitialization;

  static const _kTokenKey = 'zqr_merchant_jwt';
  static const _kRoleKey = 'zqr_session_role';
  static const _kEmailKey = 'zqr_session_email';
  static const _kCustomUrlKey = 'zqr_custom_base_url';
  static const _kSessionUrlKey = 'zqr_session_base_url';
  static const _kClientSessionPrefix = 'zqr_client_session_';

  static const _demoAdminToken = 'demo_platform_admin_session';
  static const _demoMerchantToken = 'demo_verified_session';

  static String _sanitizeBaseUrl(String raw) {
    final trimmed = raw.trim().replaceAll(RegExp(r'/+$'), '');
    if (kReleaseMode && trimmed.startsWith('http://')) {
      throw ArgumentError('Plain HTTP is forbidden in production builds; use HTTPS only.');
    }
    return trimmed;
  }

  String get baseUrl => _baseUrl;

  bool get isDemoSession =>
      _memoryToken == _demoAdminToken || _memoryToken == _demoMerchantToken;

  /// لغة رسائل الأخطاء التي تُعرض للمستخدم — يزامنها التطبيق مع لغة الواجهة.
  String lang = 'ar';

  /// يختار النص العربي أو الإنجليزي حسب لغة التطبيق الحالية.
  String _t(String ar, String en) => lang == 'en' ? en : ar;

  /// كود المتجر التجريبي المدمج — الطلب منه يبقى على بيانات الديمو.
  static const demoShopSlug = 'nile-cafe';

  /// هل يُسمح بالسقوط إلى بيانات الديمو عند فشل الشبكة؟
  /// نعم فقط في جلسة ديمو أو متجر الديمو أو عند بناء صريح بـ
  /// `--dart-define=ZQR_ALLOW_OFFLINE_DEMO=true`.
  static const _allowOfflineDemoFlag = bool.fromEnvironment(
    'ZQR_ALLOW_OFFLINE_DEMO',
    defaultValue: false,
  );

  bool _demoFallbackAllowed(String? slug) =>
      isDemoSession || _allowOfflineDemoFlag || slug == demoShopSlug;

  Future<String?> _readClientSession(String scope, String id) async {
    try {
      return await _storage.read(key: '$_kClientSessionPrefix$scope:$id');
    } catch (_) {
      return null;
    }
  }

  Future<void> _saveClientSession(String scope, String id, String? token) async {
    if (token == null || token.isEmpty) return;
    try {
      await _storage.write(key: '$_kClientSessionPrefix$scope:$id', value: token);
    } catch (_) {}
  }

  static bool get _isTestBinding {
    try {
      return WidgetsBinding.instance.runtimeType.toString().contains('Test');
    } catch (_) {
      return false;
    }
  }

  Future<void> initSavedEndpoint() => _endpointInitialization ??= _loadSavedEndpoint();

  Future<void> _loadSavedEndpoint() async {
    if (_skipStorage) return;
    try {
      final saved = await _storage.read(key: _kCustomUrlKey);
      if (saved != null && saved.trim().isNotEmpty) {
        _baseUrl = _sanitizeBaseUrl(saved);
      }
    } catch (_) {}
  }

  Future<void> setCustomBaseUrl(String rawUrl) async {
    final clean = _sanitizeBaseUrl(rawUrl);
    await initSavedEndpoint();
    if (clean != _baseUrl) await logout();
    _baseUrl = clean;
    if (_skipStorage) return;
    try {
      await _storage.write(key: _kCustomUrlKey, value: clean);
    } catch (_) {}
  }

  Future<String?> readToken() async {
    await initSavedEndpoint();
    if (_sessionLoaded || _skipStorage) return _memoryToken;
    try {
      final sessionUrl = await _storage.read(key: _kSessionUrlKey);
      if (sessionUrl != _baseUrl) {
        await logout();
        return null;
      }
      _memoryToken = await _storage.read(key: _kTokenKey);
      _sessionLoaded = true;
      _persistSession = _memoryToken != null;
      return _memoryToken;
    } catch (_) {
      return _memoryToken;
    }
  }

  Future<String> readRole() async {
    await readToken();
    if (_memoryRole != null && _memoryRole!.isNotEmpty) return _memoryRole!;
    if (!_skipStorage) {
      try {
        final stored = await _storage.read(key: _kRoleKey);
        if (stored != null && stored.isNotEmpty) {
          _memoryRole = stored;
          return stored;
        }
      } catch (_) {}
    }
    final tok = await readToken();
    if (tok == _demoAdminToken) return 'platform_admin';
    return 'owner';
  }

  Future<String?> readEmail() async {
    await readToken();
    if (_memoryEmail != null || _skipStorage) return _memoryEmail;
    try {
      _memoryEmail = await _storage.read(key: _kEmailKey);
      return _memoryEmail;
    } catch (_) {
      return _memoryEmail;
    }
  }

  Future<void> saveSession({
    required String? token,
    String? role,
    String? email,
  }) async {
    _sessionLoaded = true;
    _memoryToken = token;
    _memoryRole = role;
    _memoryEmail = email;
    if (_skipStorage) return;
    try {
      if (token == null || token.isEmpty || !_persistSession) {
        await _storage.delete(key: _kTokenKey);
        await _storage.delete(key: _kRoleKey);
        await _storage.delete(key: _kEmailKey);
        await _storage.delete(key: _kSessionUrlKey);
      } else {
        await _storage.write(key: _kSessionUrlKey, value: _baseUrl);
        await _storage.write(key: _kTokenKey, value: token);
        if (role != null && role.isNotEmpty) {
          await _storage.write(key: _kRoleKey, value: role);
        }
        if (email != null && email.isNotEmpty) {
          await _storage.write(key: _kEmailKey, value: email);
        }
      }
    } catch (_) {
      // في بيئة الاختبارات بدون قنوات أصلية نكتفي بالنسخة الآمنة في الذاكرة
    }
  }

  Future<void> saveToken(String? token) => saveSession(token: token);

  /// Only persist an authenticated session after all required MFA steps.
  Future<void> rememberCurrentSession() async {
    if (_memoryToken == null || _memoryToken!.isEmpty) return;
    _persistSession = true;
    await saveSession(token: _memoryToken, role: _memoryRole, email: _memoryEmail);
  }

  Future<void> logout() async {
    _persistSession = false;
    await saveSession(token: null, role: null, email: null);
  }

  // ===========================================================================
  // المصادقة الموحدة (مالك المنصة platform_admin + التاجر owner + الموظف staff)
  // ===========================================================================

  static ({String token, String role})? _matchBuiltInDemoAccount(String email, String password) {
    final normalized = email.trim().toLowerCase();
    // حساب مالك المنصة القياسي في server/seed.js
    if (normalized == 'admin@qrmenu.app' && password == 'admin123') {
      return (token: _demoAdminToken, role: 'platform_admin');
    }
    // حسابات التاجر والموظف القياسية في server/seed.js + اختصار المعاينة
    if (normalized == 'owner@nile.app' && (password == 'owner123' || password == 'demo1234')) {
      return (token: _demoMerchantToken, role: 'owner');
    }
    if (normalized == 'staff@nile.app' && password == 'staff123') {
      return (token: _demoMerchantToken, role: 'staff');
    }
    return null;
  }

  Future<LoginResult> loginPortal({
    required String email,
    required String password,
  }) async {
    await initSavedEndpoint();
    await logout();
    final trimmedEmail = email.trim().toLowerCase();
    final demoMatch = _matchBuiltInDemoAccount(trimmedEmail, password);

    try {
      final uri = Uri.parse('$_baseUrl/api/auth/login');
      final res = await _http
          .post(
            uri,
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({
              'email': trimmedEmail,
              'password': password,
            }),
          )
          .timeout(const Duration(seconds: 7));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        final userMap = decoded['user'] as Map<String, dynamic>? ?? const {};
        final role = '${userMap['role'] ?? 'owner'}';
        if (decoded['mfa_required'] == true) {
          return (
            ok: false,
            role: role,
            requires2Fa: true,
            mfaToken: '${decoded['mfa_token'] ?? ''}',
            needsMfaSetup: false,
            error: null,
          );
        }
        final tok = '${decoded['token'] ?? ''}';
        final mfaEnabled = userMap['mfa_enabled'] == true;
        final mfaEnforced = userMap['mfa_enforced'] == true;
        await saveSession(token: tok, role: role, email: trimmedEmail);
        return (
          ok: true,
          role: role,
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: mfaEnforced && !mfaEnabled,
          error: null,
        );
      }

      // إن أدخل المستخدم بيانات الحساب التجريبي المدمج ولم تكن مبذورة في قاعدة الإنتاج، نفتح وضع المعاينة الفورية لنفس الدور
      if (demoMatch != null) {
        await saveSession(
          token: demoMatch.token,
          role: demoMatch.role,
          email: trimmedEmail,
        );
        return (
          ok: true,
          role: demoMatch.role,
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: false,
          error: null,
        );
      }

      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        role: 'owner',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: '${errObj?['message'] ?? _t('بيانات الدخول غير صحيحة', 'Invalid credentials')}',
      );
    } catch (_) {
      if (demoMatch != null) {
        await saveSession(
          token: demoMatch.token,
          role: demoMatch.role,
          email: trimmedEmail,
        );
        return (
          ok: true,
          role: demoMatch.role,
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: false,
          error: null,
        );
      }
      return (
        ok: false,
        role: 'owner',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: _t('تعذر الوصول للخادم — تأكد من الاتصال بالإنترنت أو استخدم زر المعاينة السريعة', 'Cannot reach the server — check your connection or use quick preview'),
      );
    }
  }

  /// متوافق مع الاستدعاءات السابقة مع إرجاع الدور ومعلومات 2FA
  Future<({bool ok, bool requires2Fa, String? mfaToken, String? error})> loginMerchant({
    required String email,
    required String password,
    String? totpCode,
  }) async {
    final res = await loginPortal(email: email, password: password);
    return (
      ok: res.ok,
      requires2Fa: res.requires2Fa,
      mfaToken: res.mfaToken,
      error: res.error,
    );
  }

  /// التحقق من رمز 2FA أثناء تسجيل الدخول عبر POST /api/auth/2fa/challenge
  Future<({bool ok, String role, String? error})> verify2FaChallenge({
    required String mfaToken,
    required String code,
    String? emailHint,
  }) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/auth/2fa/challenge');
      final res = await _http
          .post(
            uri,
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $mfaToken',
            },
            body: jsonEncode({'code': code.trim()}),
          )
          .timeout(const Duration(seconds: 7));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        final tok = '${decoded['token'] ?? ''}';
        final userMap = decoded['user'] as Map<String, dynamic>? ?? const {};
        final role = '${userMap['role'] ?? 'owner'}';
        final email = '${userMap['email'] ?? emailHint ?? ''}';
        await saveSession(token: tok, role: role, email: email);
        return (ok: true, role: role, error: null);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        role: 'owner',
        error: '${errObj?['message'] ?? _t('رمز التحقق غير صحيح', 'Invalid verification code')}',
      );
    } catch (_) {
      return (ok: false, role: 'owner', error: _t('تعذر التحقق من الرمز — حاول مرة أخرى', 'Could not verify the code — try again'));
    }
  }

  /// بدء إعداد التحقق بخطوتين الإلزامي لأول مرة (POST /api/auth/2fa/setup)
  Future<({String? secret, String? otpauth, String? error})> start2FaSetup() async {
    final token = await readToken();
    if (token == null || isDemoSession) {
      return (secret: null, otpauth: null, error: null);
    }
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/auth/2fa/setup'),
            headers: {'authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 7));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        return (
          secret: '${decoded['secret'] ?? ''}',
          otpauth: '${decoded['otpauth'] ?? ''}',
          error: null,
        );
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        secret: null,
        otpauth: null,
        error: '${errObj?['message'] ?? _t('تعذر بدء إعداد التحقق بخطوتين', 'Could not start two-step verification setup')}',
      );
    } catch (_) {
      return (secret: null, otpauth: null, error: _t('تعذر الاتصال بالخادم لإعداد 2FA', 'Cannot reach the server to set up 2FA'));
    }
  }

  /// تأكيد تفعيل 2FA وحفظ الجلسة الموثقة الجديدة (POST /api/auth/2fa/verify)
  Future<({bool ok, List<String> recoveryCodes, String? error})> confirm2FaSetup(
    String code,
  ) async {
    final token = await readToken();
    if (token == null) {
      return (ok: false, recoveryCodes: const <String>[], error: _t('الجلسة منتهية', 'Session expired'));
    }
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/auth/2fa/verify'),
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $token',
            },
            body: jsonEncode({'code': code.trim()}),
          )
          .timeout(const Duration(seconds: 7));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        final newTok = '${decoded['token'] ?? token}';
        final role = await readRole();
        final email = await readEmail();
        await saveSession(token: newTok, role: role, email: email);
        final codes = (decoded['recovery_codes'] as List<dynamic>? ?? const [])
            .map((e) => '$e')
            .toList();
        return (ok: true, recoveryCodes: codes, error: null);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        recoveryCodes: const <String>[],
        error: '${errObj?['message'] ?? _t('رمز التأكيد غير صحيح', 'Invalid confirmation code')}',
      );
    } catch (_) {
      return (ok: false, recoveryCodes: const <String>[], error: _t('تعذر تأكيد التفعيل', 'Could not confirm activation'));
    }
  }

  /// هل يلزم تغيير كلمة المرور قبل دخول اللوحة؟ (BUG-02 — بعد إعادة تعيينها من المالك/الأدمن)
  /// يقرأ GET /api/auth/me: علم الحساب أو أي عضوية. جلسات المعاينة والأخطاء ترجع false حتى لا تحبس المستخدم.
  Future<bool> fetchMustChangePassword() async {
    final token = await readToken();
    if (token == null || token.isEmpty || isDemoSession) return false;
    try {
      final res = await _http
          .get(
            Uri.parse('$_baseUrl/api/auth/me'),
            headers: {'authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 7));
      if (res.statusCode != 200) return false;
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      final user = decoded['user'] as Map<String, dynamic>? ?? const {};
      if (user['must_change_password'] == true) return true;
      final mems = decoded['memberships'] as List<dynamic>? ?? const [];
      return mems.whereType<Map<String, dynamic>>().any((m) => m['must_change_password'] == true);
    } catch (_) {
      return false;
    }
  }

  /// استعادة كلمة المرور — الخطوة 1 لطريقة تيليجرام: يطلب إرسال رمز للمحادثة المربوطة.
  /// الخادم يرد بنفس الرسالة سواء كان الحساب موجودًا/مربوطًا أم لا.
  Future<({bool ok, String? message})> sendRecoveryTelegramCode(String identifier) async {
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/auth/recovery/telegram/send'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'identifier': identifier.trim()}),
          )
          .timeout(const Duration(seconds: 10));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        return (ok: true, message: decoded['message'] as String?);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (ok: false, message: '${errObj?['message'] ?? _t('تعذر إرسال الرمز', 'Could not send the code')}');
    } catch (_) {
      return (ok: false, message: _t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'));
    }
  }

  /// استعادة كلمة المرور — الخطوة 2: method = 'telegram' أو 'totp' (Google Authenticator).
  /// لا يسجل الدخول تلقائيًا؛ mfaRequired = true يعني أن الدخول التالي سيطلب رمز المصادق.
  Future<({bool ok, String? error, bool mfaRequired})> resetPasswordWithRecovery({
    required String identifier,
    required String method,
    required String code,
    required String newPassword,
  }) async {
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/auth/recovery/reset'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({
              'identifier': identifier.trim(),
              'method': method,
              'code': code.trim(),
              'new_password': newPassword,
            }),
          )
          .timeout(const Duration(seconds: 12));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        return (ok: true, error: null, mfaRequired: decoded['mfa_required_on_login'] == true);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (ok: false, error: '${errObj?['message'] ?? _t('تعذر تغيير كلمة المرور', 'Could not change the password')}', mfaRequired: false);
    } catch (_) {
      return (ok: false, error: _t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'), mfaRequired: false);
    }
  }

  /// تغيير كلمة المرور (PUT /api/auth/password): يبطل الجلسات الأخرى ويحفظ التوكن الجديد.
  Future<({bool ok, String? error})> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final token = await readToken();
    if (token == null || token.isEmpty) {
      return (ok: false, error: _t('الجلسة منتهية — سجّل الدخول مرة أخرى', 'Session expired — sign in again'));
    }
    try {
      final res = await _http
          .put(
            Uri.parse('$_baseUrl/api/auth/password'),
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $token',
            },
            body: jsonEncode({
              'current_password': currentPassword,
              'new_password': newPassword,
            }),
          )
          .timeout(const Duration(seconds: 10));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        final newTok = '${decoded['token'] ?? ''}';
        if (newTok.isNotEmpty) {
          final role = await readRole();
          final email = await readEmail();
          await saveSession(token: newTok, role: role, email: email);
        }
        return (ok: true, error: null);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (ok: false, error: '${errObj?['message'] ?? _t('تعذر تغيير كلمة المرور', 'Could not change the password')}');
    } catch (_) {
      return (ok: false, error: _t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'));
    }
  }

  /// دخول معاينة فوري بدون انتظار الشبكة (للأزرار السريعة والاختبارات)
  Future<void> activateInstantDemoSession(String role) async {
    final isPlatform = role == 'platform_admin';
    await saveSession(
      token: isPlatform ? _demoAdminToken : _demoMerchantToken,
      role: isPlatform ? 'platform_admin' : 'owner',
      email: isPlatform ? 'admin@qrmenu.app' : 'owner@nile.app',
    );
  }

  /// فحص وجود أول مالك منصة على الخادم (GET /api/auth/admin-exists)
  Future<bool?> checkAdminExists() async {
    await initSavedEndpoint();
    if (_baseUrl.endsWith('.local.test')) return true;
    try {
      final res = await _http
          .get(Uri.parse('$_baseUrl/api/auth/admin-exists'))
          .timeout(const Duration(seconds: 5));
      if (res.statusCode == 200) {
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        return decoded['exists'] == true;
      }
    } catch (_) {}
    return null;
  }

  /// تهيئة أول مالك منصة على الخادم الجديد (POST /api/auth/bootstrap-admin)
  Future<LoginResult> bootstrapFirstAdmin({
    required String email,
    required String password,
  }) async {
    await initSavedEndpoint();
    await logout();
    final trimmedEmail = email.trim().toLowerCase();
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/auth/bootstrap-admin'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'email': trimmedEmail, 'password': password}),
          )
          .timeout(const Duration(seconds: 7));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 201 || res.statusCode == 200) {
        final tok = '${decoded['token'] ?? ''}';
        final userMap = decoded['user'] as Map<String, dynamic>? ?? const {};
        final mfaEnforced = userMap['mfa_enforced'] == true;
        final mfaEnabled = userMap['mfa_enabled'] == true;
        await saveSession(token: tok, role: 'platform_admin', email: trimmedEmail);
        return (
          ok: true,
          role: 'platform_admin',
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: mfaEnforced && !mfaEnabled,
          error: null,
        );
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        role: 'platform_admin',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: '${errObj?['message'] ?? _t('تعذر إنشاء حساب مالك المنصة', 'Could not create the platform owner account')}',
      );
    } catch (_) {
      return (
        ok: false,
        role: 'platform_admin',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: _t('تعذر الوصول للخادم لإتمام التهيئة', 'Cannot reach the server to finish setup'),
      );
    }
  }

  // ===========================================================================
  // مسارات مالك المنصة (Platform Owner — /api/admin/*)
  // ===========================================================================

  Future<PlatformOverviewModel> fetchPlatformOverview() async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .get(
              Uri.parse('$_baseUrl/api/admin/overview'),
              headers: {'authorization': 'Bearer $token'},
            )
            .timeout(const Duration(seconds: 6));
        if (res.statusCode == 200) {
          final decoded = jsonDecode(res.body) as Map<String, dynamic>;
          return PlatformOverviewModel.fromJson(decoded);
        }
      } catch (_) {}
    }
    final activeShops = _demoPlatformShops.where((s) => !s.archived).toList();
    final proCount = activeShops.where((s) => s.plan == 'pro').length;
    return PlatformOverviewModel(
      shopsTotal: activeShops.length,
      shopsFree: activeShops.where((s) => s.plan != 'pro').length,
      shopsPro: proCount,
      shopsTrial: activeShops.where((s) => s.status == 'trial').length,
      shopsActive: activeShops.where((s) => s.status == 'active').length,
      shopsLocked: activeShops.where((s) => s.locked).length,
      shopsArchived: _demoPlatformShops.where((s) => s.archived).length,
      ordersToday: 28,
      ordersMonth: 642,
      itemsTotal: 94,
      mrrEstimate: proCount * _demoPlatformSettings.monthlyPrice,
      monthlyPrice: _demoPlatformSettings.monthlyPrice,
    );
  }

  Future<List<PlatformShopRecord>> fetchPlatformShops({
    String query = '',
    bool archived = false,
  }) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final uri = Uri.parse('$_baseUrl/api/admin/shops').replace(
          queryParameters: {
            if (query.trim().isNotEmpty) 'q': query.trim(),
            if (archived) 'archived': '1',
          },
        );
        final res = await _http
            .get(uri, headers: {'authorization': 'Bearer $token'})
            .timeout(const Duration(seconds: 6));
        if (res.statusCode == 200) {
          final list = jsonDecode(res.body) as List<dynamic>;
          return list
              .whereType<Map<String, dynamic>>()
              .map(PlatformShopRecord.fromJson)
              .toList();
        }
      } catch (_) {}
    }
    final q = query.trim().toLowerCase();
    return _demoPlatformShops.where((s) {
      if (s.archived != archived) return false;
      if (q.isEmpty) return true;
      return s.name.toLowerCase().contains(q) ||
          s.slug.toLowerCase().contains(q) ||
          (s.ownerEmail ?? '').toLowerCase().contains(q);
    }).toList();
  }

  Future<({bool ok, String? error})> createPlatformShop({
    required String name,
    required String slug,
    required String phone,
    required String ownerEmail,
    required String ownerPassword,
    String currency = 'EGP',
    int tableCount = 10,
  }) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode({
                'name': name.trim(),
                'slug': slug.trim().toLowerCase(),
                'phone': phone.trim(),
                'owner_email': ownerEmail.trim().toLowerCase(),
                'owner_password': ownerPassword,
                'currency': currency,
                'table_count': tableCount,
              }),
            )
            .timeout(const Duration(seconds: 8));
        if (res.statusCode >= 200 && res.statusCode < 300) {
          return (ok: true, error: null);
        }
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        final errObj = decoded['error'] as Map<String, dynamic>?;
        return (ok: false, error: '${errObj?['message'] ?? _t('تعذر إنشاء المتجر', 'Could not create the shop')}');
      } catch (_) {
        return (ok: false, error: _t('تعذر الاتصال بالخادم لإنشاء المتجر', 'Cannot reach the server to create the shop'));
      }
    }
    _demoPlatformShops.insert(
      0,
      PlatformShopRecord(
        id: 'shop_${DateTime.now().millisecondsSinceEpoch}',
        slug: slug.trim().toLowerCase(),
        name: name.trim(),
        phone: phone.trim(),
        ownerEmail: ownerEmail.trim().toLowerCase(),
        currency: currency,
        plan: 'free',
        status: 'trial',
        tableCount: tableCount,
        trialEndsAtMs: DateTime.now().add(const Duration(days: 14)).millisecondsSinceEpoch,
      ),
    );
    return (ok: true, error: null);
  }

  Future<({bool ok, String? invoiceNumber, String? error})> markShopPaid(
    String shopId, {
    int months = 1,
  }) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops/$shopId/mark-paid'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode({'months': months}),
            )
            .timeout(const Duration(seconds: 7));
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        if (res.statusCode == 200) {
          final inv = decoded['invoice'] as Map<String, dynamic>?;
          return (ok: true, invoiceNumber: inv?['number'] as String?, error: null);
        }
        final errObj = decoded['error'] as Map<String, dynamic>?;
        return (ok: false, invoiceNumber: null, error: '${errObj?['message'] ?? _t('تعذر التسجيل', 'Could not register')}');
      } catch (_) {
        return (ok: false, invoiceNumber: null, error: _t('تعذر الاتصال بالخادم', 'Cannot reach the server'));
      }
    }
    final target = _demoPlatformShops.where((s) => s.id == shopId).firstOrNull;
    if (target != null) {
      target.status = 'active';
      target.locked = false;
      target.plan = 'pro';
      target.paidUntilMs =
          DateTime.now().add(Duration(days: 30 * months)).millisecondsSinceEpoch;
    }
    return (ok: true, invoiceNumber: 'INV-DEMO-${months}M', error: null);
  }

  Future<bool> setShopPlan(String shopId, String plan) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops/$shopId/plan'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode({'plan': plan}),
            )
            .timeout(const Duration(seconds: 6));
        return res.statusCode == 200;
      } catch (_) {
        return false;
      }
    }
    final target = _demoPlatformShops.where((s) => s.id == shopId).firstOrNull;
    if (target != null) target.plan = plan;
    return true;
  }

  Future<bool> setShopLocked(String shopId, bool locked) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops/$shopId/lock'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode({'locked': locked}),
            )
            .timeout(const Duration(seconds: 6));
        return res.statusCode == 200;
      } catch (_) {
        return false;
      }
    }
    final target = _demoPlatformShops.where((s) => s.id == shopId).firstOrNull;
    if (target != null) {
      target.locked = locked;
      target.status = locked ? 'locked' : 'active';
    }
    return true;
  }

  Future<bool> setShopArchived(String shopId, bool archived) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops/$shopId/archive'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode({'archived': archived}),
            )
            .timeout(const Duration(seconds: 6));
        return res.statusCode == 200;
      } catch (_) {
        return false;
      }
    }
    final target = _demoPlatformShops.where((s) => s.id == shopId).firstOrNull;
    if (target != null) target.archived = archived;
    return true;
  }

  Future<({bool ok, String? generatedPassword, String? ownerEmail, String? error})>
      resetShopOwnerPassword(String shopId) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .post(
              Uri.parse('$_baseUrl/api/admin/shops/$shopId/reset-owner-password'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode(const <String, dynamic>{}),
            )
            .timeout(const Duration(seconds: 7));
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        if (res.statusCode == 200) {
          return (
            ok: true,
            generatedPassword: '${decoded['password'] ?? ''}',
            ownerEmail: '${decoded['owner_email'] ?? ''}',
            error: null,
          );
        }
        final errObj = decoded['error'] as Map<String, dynamic>?;
        return (
          ok: false,
          generatedPassword: null,
          ownerEmail: null,
          error: '${errObj?['message'] ?? _t('تعذر إعادة التعيين', 'Could not reset')}',
        );
      } catch (_) {
        return (
          ok: false,
          generatedPassword: null,
          ownerEmail: null,
          error: _t('تعذر الاتصال بالخادم', 'Cannot reach the server'),
        );
      }
    }
    final target = _demoPlatformShops.where((s) => s.id == shopId).firstOrNull;
    return (
      ok: true,
      generatedPassword: 'nile-7429-qr88',
      ownerEmail: target?.ownerEmail ?? 'owner@nile.app',
      error: null,
    );
  }

  Future<PlatformSettingsModel> fetchPlatformSettings() async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .get(
              Uri.parse('$_baseUrl/api/admin/settings'),
              headers: {'authorization': 'Bearer $token'},
            )
            .timeout(const Duration(seconds: 6));
        if (res.statusCode == 200) {
          final decoded = jsonDecode(res.body) as Map<String, dynamic>;
          return PlatformSettingsModel.fromJson(decoded);
        }
      } catch (_) {}
    }
    return _demoPlatformSettings;
  }

  Future<bool> registerPlatformAdminFcmToken(String token, {String platform = 'android'}) async {
    final role = await readRole();
    final session = await readToken();
    if (role != 'platform_admin' || session == null || session.isEmpty || isDemoSession) return false;
    try {
      final res = await _http.post(
        Uri.parse('$_baseUrl/api/admin/notifications/fcm-token'),
        headers: {'content-type': 'application/json', 'authorization': 'Bearer $session'},
        body: jsonEncode({'token': token, 'platform': platform}),
      ).timeout(const Duration(seconds: 7));
      return res.statusCode == 201;
    } catch (_) {
      return false;
    }
  }

  Future<List<PaymentRequestModel>> fetchPaymentRequests() async {
    final token = await readToken();
    if (token == null || token.isEmpty || (await readRole()) != 'platform_admin') return const [];
    try {
      final res = await _http.get(Uri.parse('$_baseUrl/api/admin/payment-requests'), headers: {'authorization': 'Bearer $token'}).timeout(const Duration(seconds: 7));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return (data['items'] as List<dynamic>? ?? const []).whereType<Map<String, dynamic>>().map(PaymentRequestModel.fromJson).toList();
      }
    } catch (_) {}
    return const [];
  }

  Future<({bool ok, String? error})> reviewPaymentRequest(String id, String decision, {String? reason}) async {
    final token = await readToken();
    if (token == null || (await readRole()) != 'platform_admin') return (ok: false, error: _t('غير مصرح', 'Not authorized'));
    try {
      final res = await _http.post(Uri.parse('$_baseUrl/api/admin/payment-requests/$id/review'), headers: {'content-type': 'application/json', 'authorization': 'Bearer $token'}, body: jsonEncode({'decision': decision, if (reason != null) 'reason': reason})).timeout(const Duration(seconds: 7));
      if (res.statusCode == 200) return (ok: true, error: null);
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      return (ok: false, error: '${(data['error'] as Map<String, dynamic>?)?['message'] ?? _t('تعذر المراجعة', 'Could not review')}');
    } catch (_) { return (ok: false, error: _t('تعذر الاتصال بالخادم', 'Cannot reach the server')); }
  }

  Future<List<PlatformNotificationModel>> fetchPlatformNotifications() async {
    final token = await readToken();
    if (token == null || (await readRole()) != 'platform_admin') return const [];
    try {
      final res = await _http.get(Uri.parse('$_baseUrl/api/admin/notifications'), headers: {'authorization': 'Bearer $token'}).timeout(const Duration(seconds: 7));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return (data['items'] as List<dynamic>? ?? const []).whereType<Map<String, dynamic>>().map(PlatformNotificationModel.fromJson).toList();
      }
    } catch (_) {}
    return const [];
  }

  Future<void> markAllPlatformNotificationsRead() async {
    if (isDemoSession) return;
    final token = await readToken();
    if (token == null || (await readRole()) != 'platform_admin') return;
    try {
      await _http
          .post(
            Uri.parse('$_baseUrl/api/admin/notifications/read-all'),
            headers: {'authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 6));
    } catch (_) {}
  }

  Future<({bool ok, String? normalizedUsername, String? error})> submitSignupRequest({
    required String shopName,
    required String username,
    required String password,
  }) async {
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/public/signup-requests'),
            headers: {'content-type': 'application/json'},
            body: jsonEncode({
              'shop_name': shopName.trim(),
              'username': username.trim(),
              'password': password,
            }),
          )
          .timeout(const Duration(seconds: 8));
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 201 || res.statusCode == 200) {
        return (
          ok: true,
          normalizedUsername: '${data['username_normalized'] ?? username.trim()}',
          error: null,
        );
      }
      final errObj = data['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        normalizedUsername: null,
        error: '${errObj?['message'] ?? _t('تعذر إرسال طلب التسجيل', 'Could not submit the signup request')}',
      );
    } catch (_) {
      return (
        ok: false,
        normalizedUsername: null,
        error: _t('تعذر الاتصال بالخادم لإرسال طلب فتح الحساب', 'Cannot reach the server to submit the account request'),
      );
    }
  }

  Future<List<SignupRequestModel>> fetchSignupRequests({String? status}) async {
    if (isDemoSession) return const [];
    final token = await readToken();
    if (token == null || (await readRole()) != 'platform_admin') return const [];
    try {
      final q = (status != null && status.isNotEmpty) ? '?status=${Uri.encodeQueryComponent(status)}' : '';
      final res = await _http
          .get(
            Uri.parse('$_baseUrl/api/admin/signup-requests$q'),
            headers: {'authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 7));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return (data['items'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(SignupRequestModel.fromJson)
            .toList();
      }
    } catch (_) {}
    return const [];
  }

  Future<({bool ok, String? error})> reviewSignupRequest(
    String id,
    String decision, {
    String? slug,
    String? reason,
  }) async {
    final token = await readToken();
    if (token == null || (await readRole()) != 'platform_admin') {
      return (ok: false, error: _t('غير مصرح', 'Not authorized'));
    }
    try {
      final res = await _http
          .post(
            Uri.parse('$_baseUrl/api/admin/signup-requests/$id/review'),
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $token',
            },
            body: jsonEncode({
              'decision': decision,
              if (slug != null && slug.trim().isNotEmpty) 'slug': slug.trim(),
              if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
            }),
          )
          .timeout(const Duration(seconds: 8));
      if (res.statusCode == 200) return (ok: true, error: null);
      final data = jsonDecode(res.body) as Map<String, dynamic>;
      final errObj = data['error'] as Map<String, dynamic>?;
      return (ok: false, error: '${errObj?['message'] ?? _t('تعذر مراجعة الطلب', 'Could not review the request')}');
    } catch (_) {
      return (ok: false, error: _t('تعذر الاتصال بالخادم', 'Cannot reach the server'));
    }
  }

  Future<({bool ok, PlatformSettingsModel? settings, String? error})> updatePlatformSettings(
    Map<String, dynamic> patch,
  ) async {
    final token = await readToken();
    if (token != null && token != _demoAdminToken && token != _demoMerchantToken) {
      try {
        final res = await _http
            .put(
              Uri.parse('$_baseUrl/api/admin/settings'),
              headers: {
                'content-type': 'application/json',
                'authorization': 'Bearer $token',
              },
              body: jsonEncode(patch),
            )
            .timeout(const Duration(seconds: 7));
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        if (res.statusCode == 200) {
          return (
            ok: true,
            settings: PlatformSettingsModel.fromJson(decoded),
            error: null,
          );
        }
        final errObj = decoded['error'] as Map<String, dynamic>?;
        return (
          ok: false,
          settings: null,
          error: '${errObj?['message'] ?? _t('تعذر حفظ الإعدادات', 'Could not save the settings')}',
        );
      } catch (_) {
        return (ok: false, settings: null, error: _t('تعذر الاتصال بالخادم لحفظ الإعدادات', 'Cannot reach the server to save the settings'));
      }
    }
    _demoPlatformSettings = PlatformSettingsModel(
      platformName: '${patch['platform_name'] ?? _demoPlatformSettings.platformName}',
      platformDescription:
          '${patch['platform_description'] ?? _demoPlatformSettings.platformDescription}',
      supportEmail: '${patch['support_email'] ?? _demoPlatformSettings.supportEmail}',
      monthlyPrice:
          (patch['monthly_price'] as num?)?.toDouble() ?? _demoPlatformSettings.monthlyPrice,
      paymentInstructions:
          '${patch['payment_instructions'] ?? _demoPlatformSettings.paymentInstructions}',
      freeItemLimit:
          (patch['free_item_limit'] as num?)?.toInt() ?? _demoPlatformSettings.freeItemLimit,
      freeOrderLimit:
          (patch['free_order_limit'] as num?)?.toInt() ?? _demoPlatformSettings.freeOrderLimit,
      defaultLanguage:
          '${patch['default_language'] ?? _demoPlatformSettings.defaultLanguage}',
      shopCreationEnabled:
          (patch['shop_creation_enabled'] as bool?) ?? _demoPlatformSettings.shopCreationEnabled,
    );
    return (ok: true, settings: _demoPlatformSettings, error: null);
  }

  // ===========================================================================
  // مسارات الزبون والتاجر (المنيو، الطلبات، التقييم، نداء الويتر)
  // ===========================================================================

  Future<ShopMenuPayload> fetchPublicMenu(String slug) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/shops/$slug/menu');
      final res = await _http.get(uri).timeout(const Duration(seconds: 6));
      if (res.statusCode == 200) {
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        return ShopMenuPayload.fromJson(slug, decoded);
      }
    } catch (_) {
      // لا سقوط صامت: الفشل يظهر للزبون بدل منيو وهمي
    }
    if (_demoFallbackAllowed(slug)) return _demoMenu(slug);
    throw ApiOfflineException(_t('تعذّر تحميل المنيو — تحقّق من الاتصال وأعد المحاولة', 'Could not load the menu — check your connection and try again'));
  }

  Future<OrderTicket> submitPublicOrder({
    required String slug,
    required int? tableNumber,
    required String? service,
    required List<CartLineModel> lines,
    String note = '',
    double tip = 0,
    String discountCode = '',
  }) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/shops/$slug/orders');
      final body = <String, dynamic>{
        'note': note,
        if (tableNumber != null) 'table': tableNumber else 'service': service ?? 'takeaway',
        if (tip > 0) 'tip': tip,
        if (discountCode.trim().isNotEmpty) 'discount_code': discountCode.trim(),
        'items': lines
            .map(
              (l) => {
                'item_id': l.item.id,
                'qty': l.qty,
                'option_ids': l.options.map((o) => o.id).toList(),
              },
            )
            .toList(),
      };
      final res = await _http
          .post(
            uri,
            headers: const {'content-type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 6));
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final orderId = '${data['id'] ?? 'ord_live'}';
        await _saveClientSession('order', orderId, data['client_token'] as String?);
        final sum = lines.fold<double>(0, (s, l) => s + l.lineTotal) + tip;
        return OrderTicket(
          id: orderId,
          status: 'pending',
          tableNumber: tableNumber ?? 0,
          total: sum,
          createdAtMs: DateTime.now().millisecondsSinceEpoch,
          note: note,
          linesSummary: lines.map((l) => '${l.qty}× ${l.item.name}').toList(),
        );
      }
    } catch (_) {
      // لا نجاح وهمي: الفشل يُرمى ويُعرض للزبون
    }
    if (!_demoFallbackAllowed(slug)) {
      throw ApiOfflineException(_t('لم يصل طلبك — تحقّق من الاتصال وأعد المحاولة', 'Your order did not arrive — check your connection and try again'));
    }
    final sum = lines.fold<double>(0, (s, l) => s + l.lineTotal) + tip;
    final ticket = OrderTicket(
      id: 'ord_${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}',
      status: 'pending',
      // لا نخترع رقم ترابيزة: صفر عند عدم تحديده
      tableNumber: tableNumber ?? 0,
      total: sum,
      createdAtMs: DateTime.now().millisecondsSinceEpoch,
      note: note,
      linesSummary: lines.map((l) => '${l.qty}× ${l.item.name}').toList(),
    );
    _demoOrders.insert(0, ticket);
    return ticket;
  }

  Future<OrderTicket> fetchOrderStatus(String orderId, OrderTicket fallback) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/orders/$orderId');
      final res = await _http.get(uri).timeout(const Duration(seconds: 5));
      if (res.statusCode == 200) {
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        return OrderTicket.fromJson(decoded);
      }
    } catch (_) {
      if (!_demoFallbackAllowed(null)) rethrow;
    }
    final match = _demoOrders.where((o) => o.id == orderId).firstOrNull;
    return match ?? fallback;
  }

  Future<void> submitRating(String orderId, int stars, String comment) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/orders/$orderId/rating');
      final clientToken = await _readClientSession('order', orderId);
      await _http
          .post(
            uri,
            headers: {
              'content-type': 'application/json',
              if (clientToken != null) 'x-client-session': clientToken,
            },
            body: jsonEncode({'stars': stars, if (comment.isNotEmpty) 'comment': comment}),
          )
          .timeout(const Duration(seconds: 5));
    } catch (_) {}
  }

  Future<void> callWaiter(String slug, int tableNumber) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/shops/$slug/waiter-call');
      final scope = '$slug:$tableNumber';
      final clientToken = await _readClientSession('waiter', scope);
      final res = await _http
          .post(
            uri,
            headers: {
              'content-type': 'application/json',
              if (clientToken != null) 'x-client-session': clientToken,
            },
            body: jsonEncode({'table': tableNumber}),
          )
          .timeout(const Duration(seconds: 5));
      if (res.statusCode >= 200 && res.statusCode < 300) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        await _saveClientSession('waiter', scope, data['client_token'] as String?);
      }
    } catch (_) {}
  }

  Future<List<OrderTicket>> fetchMerchantOrders() async {
    final token = await readToken();
    if (token != null && token != _demoMerchantToken && token != _demoAdminToken) {
      try {
        final uri = Uri.parse('$_baseUrl/api/shop/orders');
        final res = await _http
            .get(uri, headers: {'authorization': 'Bearer $token'})
            .timeout(const Duration(seconds: 5));
        if (res.statusCode == 200) {
          final list = jsonDecode(res.body) as List<dynamic>;
          return list
              .whereType<Map<String, dynamic>>()
              .map(OrderTicket.fromJson)
              .toList();
        }
      } catch (_) {}
    }
    return List<OrderTicket>.from(_demoOrders);
  }

  Future<void> updateOrderStage(OrderTicket order, String nextStatus, {int eta = 15}) async {
    final token = await readToken();
    order.status = nextStatus;
    if (nextStatus == 'preparing') order.etaMinutes = eta;
    if (token != null && token != _demoMerchantToken && token != _demoAdminToken) {
      try {
        if (nextStatus == 'preparing') {
          await _http.post(
            Uri.parse('$_baseUrl/api/shop/orders/${order.id}/accept'),
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $token',
            },
            body: jsonEncode({'eta_minutes': eta}),
          );
        } else {
          await _http.post(
            Uri.parse('$_baseUrl/api/shop/orders/${order.id}/stage'),
            headers: {
              'content-type': 'application/json',
              'authorization': 'Bearer $token',
            },
            body: jsonEncode({'stage': nextStatus}),
          );
        }
      } catch (_) {}
    }
  }

  Future<void> callOrderPickup(OrderTicket order) async {
    final token = await readToken();
    if (token != null && token != _demoMerchantToken && token != _demoAdminToken) {
      try {
        await _http.post(
          Uri.parse('$_baseUrl/api/shop/orders/${order.id}/call-pickup'),
          headers: {
            'content-type': 'application/json',
            'authorization': 'Bearer $token',
          },
        );
      } catch (_) {}
    }
  }

  Future<void> sendBaristaAlert({required String target, required String message}) async {
    final token = await readToken();
    if (token != null && token != _demoMerchantToken && token != _demoAdminToken) {
      try {
        await _http.post(
          Uri.parse('$_baseUrl/api/shop/staff-alerts'),
          headers: {
            'content-type': 'application/json',
            'authorization': 'Bearer $token',
          },
          body: jsonEncode({'target': target, 'message': message}),
        );
      } catch (_) {}
    }
  }

  PlatformSettingsModel _demoPlatformSettings = const PlatformSettingsModel(
    platformName: 'Z QR Code',
    platformDescription: 'منصة قوائم QR والطلبات اللحظية للمطاعم والكافيهات',
    supportEmail: 'support@qrmenu.app',
    monthlyPrice: 300,
    paymentInstructions: 'التحويل عبر InstaPay أو فودافون كاش ثم الضغط على تفعيل الدفع',
    freeItemLimit: 50,
    freeOrderLimit: 200,
    defaultLanguage: 'ar',
    shopCreationEnabled: true,
  );

  final List<PlatformShopRecord> _demoPlatformShops = [
    PlatformShopRecord(
      id: 'shop_nile',
      slug: 'nile-cafe',
      name: 'كافيه النيل المختص',
      phone: '01000000000',
      ownerEmail: 'owner@nile.app',
      currency: 'EGP',
      plan: 'pro',
      status: 'active',
      tableCount: 12,
      paidUntilMs: DateTime.now().add(const Duration(days: 26)).millisecondsSinceEpoch,
    ),
    PlatformShopRecord(
      id: 'shop_roast',
      slug: 'cairo-roastery',
      name: 'محمصة القاهرة المختصة',
      phone: '01012345678',
      ownerEmail: 'owner@roastery.app',
      currency: 'EGP',
      plan: 'free',
      status: 'trial',
      tableCount: 8,
      trialEndsAtMs: DateTime.now().add(const Duration(days: 9)).millisecondsSinceEpoch,
    ),
    PlatformShopRecord(
      id: 'shop_bistro',
      slug: 'zamalek-bistro',
      name: 'بيسترو الزمالك',
      phone: '01122334455',
      ownerEmail: 'hello@zamalekbistro.eg',
      currency: 'EGP',
      plan: 'pro',
      status: 'active',
      tableCount: 18,
      paidUntilMs: DateTime.now().add(const Duration(days: 54)).millisecondsSinceEpoch,
    ),
  ];

  final List<OrderTicket> _demoOrders = [
    OrderTicket(
      id: 'ord_9041',
      status: 'pending',
      tableNumber: 3,
      total: 165,
      createdAtMs: DateTime.now().subtract(const Duration(minutes: 2)).millisecondsSinceEpoch,
      note: 'سكر خفيف مع ثلج إضافي',
      linesSummary: const ['2× لاتيه مثلج كراميل', '1× كرواسون زبدة طازج'],
    ),
    OrderTicket(
      id: 'ord_9038',
      status: 'preparing',
      tableNumber: 7,
      total: 210,
      etaMinutes: 12,
      createdAtMs: DateTime.now().subtract(const Duration(minutes: 6)).millisecondsSinceEpoch,
      linesSummary: const ['1× تشيز كيك التوت', '2× قهوة مختصة V60'],
    ),
    OrderTicket(
      id: 'ord_9032',
      status: 'ready',
      tableNumber: 1,
      total: 95,
      etaMinutes: 10,
      createdAtMs: DateTime.now().subtract(const Duration(minutes: 11)).millisecondsSinceEpoch,
      linesSummary: const ['1× ماتشا لاتيه بارد'],
    ),
  ];

  static ShopMenuPayload _demoMenu(String slug) {
    return ShopMenuPayload(
      open: true,
      slug: slug,
      shopName: slug == 'nile-cafe' ? 'كافيه النيل المختص' : slug,
      currency: 'EGP',
      categories: const [
        MenuCategory(id: 'cat_coffee', name: 'القهوة المختصة', nameEn: 'Specialty Coffee'),
        MenuCategory(id: 'cat_iced', name: 'مشروبات باردة', nameEn: 'Iced Drinks'),
        MenuCategory(id: 'cat_bakery', name: 'مخبوزات وحلويات', nameEn: 'Bakery & Desserts'),
      ],
      items: const [
        MenuItemModel(
          id: 'it_v60',
          categoryId: 'cat_coffee',
          name: 'قهوة مقطرة V60 إثيوبي',
          nameEn: 'Ethiopian V60 Pour Over',
          description: 'إيحاءات الياسمين والخوخ الأبيض، تحميص فاتح متوازن',
          descriptionEn: 'Jasmine & white peach notes, balanced light roast',
          price: 75,
          calories: 5,
          groups: [
            OptionGroup(
              id: 'grp_temp',
              name: 'طريقة التقديم',
              nameEn: 'Serving Style',
              requiredGroup: true,
              options: [
                OptionChoice(id: 'opt_hot', name: 'ساخن', nameEn: 'Hot'),
                OptionChoice(
                  id: 'opt_ice',
                  name: 'مقطر على الثلج',
                  nameEn: 'Iced Pour Over',
                  priceDelta: 5,
                ),
              ],
            ),
          ],
        ),
        MenuItemModel(
          id: 'it_latte',
          categoryId: 'cat_iced',
          name: 'لاتيه مثلج كراميل مملح',
          nameEn: 'Iced Salted Caramel Latte',
          description: 'إسبريسو مزدوج مع حليب مخملي وصوص كراميل طبيعي',
          descriptionEn: 'Double espresso with velvety milk & house salted caramel',
          price: 65,
          calories: 210,
          allergens: ['حليب'],
          groups: [
            OptionGroup(
              id: 'grp_milk',
              name: 'نوع الحليب',
              nameEn: 'Milk Choice',
              requiredGroup: true,
              options: [
                OptionChoice(id: 'opt_full', name: 'حليب كامل الدسم', nameEn: 'Whole Milk'),
                OptionChoice(id: 'opt_oat', name: 'حليب شوفان', nameEn: 'Oat Milk', priceDelta: 20),
              ],
            ),
          ],
        ),
        MenuItemModel(
          id: 'it_matcha',
          categoryId: 'cat_iced',
          name: 'ماتشا لاتيه احتفالية',
          nameEn: 'Ceromonai Matcha Latte',
          description: 'ماتشا يابانية أصلية من أوجي مخفوقة يدويًا',
          descriptionEn: 'Authentic Uji ceremonial grade matcha whisked to order',
          price: 95,
          calories: 160,
          allergens: ['حليب'],
        ),
        MenuItemModel(
          id: 'it_croissant',
          categoryId: 'cat_bakery',
          name: 'كرواسون زبدة فرنسية طازج',
          nameEn: 'Artisan Butter Croissant',
          description: 'مورّق ومخبوز يوميًا بزبدة طبيعية 100%',
          descriptionEn: 'Flaky layers baked fresh daily with 100% pure butter',
          price: 55,
          calories: 310,
          allergens: ['جلوتين', 'حليب'],
        ),
        MenuItemModel(
          id: 'it_cheesecake',
          categoryId: 'cat_bakery',
          name: 'سان سيباستيان تشيز كيك',
          nameEn: 'San Sebastian Cheesecake',
          description: 'قوام كريمي غني يقدم مع صوص الشوكولاتة البلجيكية',
          descriptionEn: 'Creamy Basque cheesecake served with Belgian chocolate',
          price: 85,
          calories: 420,
          allergens: ['حليب', 'بيض'],
        ),
      ],
    );
  }
}
