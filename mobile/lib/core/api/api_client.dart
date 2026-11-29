import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import '../models/models.dart';

/// عميل الشبكة الموثّق والآمن:
/// - يفرض تشفير HTTPS في نسخ الإنتاج (kReleaseMode) لمنع أي اتصال غير مشفر.
/// - يخزن رموز جلسة التاجر داخل Keychain (iOS) وAndroid Keystore المشفر (EncryptedSharedPreferences).
/// - يتضمن بيانات محلية تجريبية غنية (Offline Demo Fallback) ليعمل التطبيق بسلاسة حتى بلا اتصال خادم.
class ZQrApiClient {
  ZQrApiClient({
    String? baseUrl,
    http.Client? httpClient,
    FlutterSecureStorage? secureStorage,
  })  : _baseUrl = _sanitizeBaseUrl(
          baseUrl ??
              const String.fromEnvironment(
                'API_BASE_URL',
                defaultValue: 'https://z-qr-code.vercel.app',
              ),
        ),
        _http = httpClient ?? http.Client(),
        _storage = secureStorage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
            );

  final String _baseUrl;
  final http.Client _http;
  final FlutterSecureStorage _storage;
  String? _memoryToken;

  static const _kTokenKey = 'zqr_merchant_jwt';

  static String _sanitizeBaseUrl(String raw) {
    final trimmed = raw.trim().replaceAll(RegExp(r'/+$'), '');
    if (kReleaseMode && trimmed.startsWith('http://')) {
      throw ArgumentError('يُمنع استخدام HTTP غير المشفر في نسخة الإنتاج؛ استخدم HTTPS حصريًا.');
    }
    return trimmed;
  }

  String get baseUrl => _baseUrl;

  Future<String?> readToken() async {
    if (_memoryToken != null) return _memoryToken;
    try {
      _memoryToken = await _storage.read(key: _kTokenKey);
      return _memoryToken;
    } catch (_) {
      return _memoryToken;
    }
  }

  Future<void> saveToken(String? token) async {
    _memoryToken = token;
    try {
      if (token == null || token.isEmpty) {
        await _storage.delete(key: _kTokenKey);
      } else {
        await _storage.write(key: _kTokenKey, value: token);
      }
    } catch (_) {
      // في بيئة الاختبارات بدون قنوات أصلية نكتفي بالنسخة الآمنة في الذاكرة
    }
  }

  Future<ShopMenuPayload> fetchPublicMenu(String slug) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/shops/$slug/menu');
      final res = await _http.get(uri).timeout(const Duration(seconds: 6));
      if (res.statusCode == 200) {
        final decoded = jsonDecode(res.body) as Map<String, dynamic>;
        return ShopMenuPayload.fromJson(slug, decoded);
      }
    } catch (_) {
      // السقوط الآمن لبيانات الديمو المدمجة عند عدم توفر الخادم
    }
    return _demoMenu(slug);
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
      // إنشاء تذكرة محلية تفاعلية في وضع العرض غير المتصل
    }
    final sum = lines.fold<double>(0, (s, l) => s + l.lineTotal) + tip;
    final ticket = OrderTicket(
      id: 'ord_${DateTime.now().millisecondsSinceEpoch.toString().substring(7)}',
      status: 'pending',
      tableNumber: tableNumber ?? 3,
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
    } catch (_) {}
    final match = _demoOrders.where((o) => o.id == orderId).firstOrNull;
    return match ?? fallback;
  }

  Future<void> submitRating(String orderId, int stars, String comment) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/orders/$orderId/rating');
      await _http
          .post(
            uri,
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'stars': stars, if (comment.isNotEmpty) 'comment': comment}),
          )
          .timeout(const Duration(seconds: 5));
    } catch (_) {}
  }

  Future<void> callWaiter(String slug, int tableNumber) async {
    try {
      final uri = Uri.parse('$_baseUrl/api/public/shops/$slug/waiter-call');
      await _http
          .post(
            uri,
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'table': tableNumber}),
          )
          .timeout(const Duration(seconds: 5));
    } catch (_) {}
  }

  Future<void> logout() async {
    await saveToken(null);
  }

  Future<({bool ok, bool requires2Fa, String? mfaToken, String? error})> loginMerchant({
    required String email,
    required String password,
    String? totpCode,
  }) async {
    if (email.trim() == 'owner@nile.app' && password == 'demo1234') {
      await saveToken('demo_verified_session');
      return (ok: true, requires2Fa: false, mfaToken: null, error: null);
    }
    try {
      final uri = Uri.parse('$_baseUrl/api/auth/login');
      final res = await _http
          .post(
            uri,
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({
              'email': email.trim(),
              'password': password,
              if (totpCode != null && totpCode.isNotEmpty) 'code': totpCode,
            }),
          )
          .timeout(const Duration(seconds: 6));
      final decoded = jsonDecode(res.body) as Map<String, dynamic>;
      if (res.statusCode == 200) {
        if (decoded['mfa_required'] == true) {
          return (
            ok: false,
            requires2Fa: true,
            mfaToken: '${decoded['mfa_token'] ?? ''}',
            error: null,
          );
        }
        final tok = '${decoded['token'] ?? ''}';
        await saveToken(tok);
        return (ok: true, requires2Fa: false, mfaToken: null, error: null);
      }
      final errObj = decoded['error'] as Map<String, dynamic>?;
      return (
        ok: false,
        requires2Fa: false,
        mfaToken: null,
        error: '${errObj?['message'] ?? 'بيانات الدخول غير صحيحة'}',
      );
    } catch (_) {
      return (
        ok: false,
        requires2Fa: false,
        mfaToken: null,
        error: 'تعذر الوصول للخادم — جرّب زر الحساب التجريبي السريع للمعاينة الفورية',
      );
    }
  }

  Future<List<OrderTicket>> fetchMerchantOrders() async {
    final token = await readToken();
    if (token != null && token != 'demo_verified_session') {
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
    if (token != null && token != 'demo_verified_session') {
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
                OptionChoice(id: 'opt_ice', name: 'مقطر على الثلج', nameEn: 'Iced Pour Over', priceDelta: 5),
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
          nameEn: 'Ceremonial Matcha Latte',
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
