class OptionChoice {
  const OptionChoice({
    required this.id,
    required this.name,
    this.nameEn,
    this.priceDelta = 0,
  });

  factory OptionChoice.fromJson(Map<String, dynamic> json) => OptionChoice(
        id: String.fromCharCodes('${json['id'] ?? ''}'.codeUnits),
        name: '${json['name'] ?? ''}',
        nameEn: json['name_en'] as String?,
        priceDelta: (json['price_delta'] as num?)?.toDouble() ?? 0,
      );

  final String id;
  final String name;
  final String? nameEn;
  final double priceDelta;

  String label(bool isAr) => (!isAr && (nameEn?.isNotEmpty ?? false)) ? nameEn! : name;
}

class OptionGroup {
  const OptionGroup({
    required this.id,
    required this.name,
    this.nameEn,
    this.single = true,
    this.requiredGroup = false,
    this.options = const [],
  });

  factory OptionGroup.fromJson(Map<String, dynamic> json) => OptionGroup(
        id: '${json['id'] ?? ''}',
        name: '${json['name'] ?? ''}',
        nameEn: json['name_en'] as String?,
        single: json['selection'] != 'multi',
        requiredGroup: json['required'] == true,
        options: ((json['options'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(OptionChoice.fromJson)
            .toList(),
      );

  final String id;
  final String name;
  final String? nameEn;
  final bool single;
  final bool requiredGroup;
  final List<OptionChoice> options;

  String label(bool isAr) => (!isAr && (nameEn?.isNotEmpty ?? false)) ? nameEn! : name;
}

class MenuCategory {
  const MenuCategory({required this.id, required this.name, this.nameEn});

  factory MenuCategory.fromJson(Map<String, dynamic> json) => MenuCategory(
        id: '${json['id'] ?? ''}',
        name: '${json['name'] ?? ''}',
        nameEn: json['name_en'] as String?,
      );

  final String id;
  final String name;
  final String? nameEn;

  String label(bool isAr) => (!isAr && (nameEn?.isNotEmpty ?? false)) ? nameEn! : name;
}

class MenuItemModel {
  const MenuItemModel({
    required this.id,
    required this.categoryId,
    required this.name,
    this.nameEn,
    this.description,
    this.descriptionEn,
    required this.price,
    this.soldOut = false,
    this.calories,
    this.allergens = const [],
    this.groups = const [],
  });

  factory MenuItemModel.fromJson(Map<String, dynamic> json) => MenuItemModel(
        id: '${json['id'] ?? ''}',
        categoryId: '${json['category_id'] ?? ''}',
        name: '${json['name'] ?? ''}',
        nameEn: json['name_en'] as String?,
        description: json['description'] as String?,
        descriptionEn: json['description_en'] as String?,
        price: (json['price'] as num?)?.toDouble() ?? 0,
        soldOut: json['sold_out'] == true || json['available'] == false,
        calories: (json['calories'] as num?)?.toInt(),
        allergens: ((json['allergens'] as List<dynamic>?) ?? const [])
            .map((e) => '$e')
            .toList(),
        groups: ((json['groups'] as List<dynamic>?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(OptionGroup.fromJson)
            .toList(),
      );

  final String id;
  final String categoryId;
  final String name;
  final String? nameEn;
  final String? description;
  final String? descriptionEn;
  final double price;
  final bool soldOut;
  final int? calories;
  final List<String> allergens;
  final List<OptionGroup> groups;

  String label(bool isAr) => (!isAr && (nameEn?.isNotEmpty ?? false)) ? nameEn! : name;
  String? subtitle(bool isAr) =>
      (!isAr && (descriptionEn?.isNotEmpty ?? false)) ? descriptionEn : description;
}

class ShopMenuPayload {
  const ShopMenuPayload({
    required this.open,
    required this.slug,
    required this.shopName,
    required this.currency,
    required this.categories,
    required this.items,
    this.tagline,
    this.phone,
    this.defaultEtaMinutes = 15,
    this.loyaltyEnabled = true,
  });

  factory ShopMenuPayload.fromJson(String fallbackSlug, Map<String, dynamic> json) {
    final shop = (json['shop'] as Map<String, dynamic>?) ?? const {};
    final loyalty = shop['loyalty'] as Map<String, dynamic>?;
    return ShopMenuPayload(
      open: json['open'] != false,
      slug: '${shop['slug'] ?? fallbackSlug}',
      shopName: '${shop['name'] ?? fallbackSlug}',
      currency: '${shop['currency'] ?? 'EGP'}',
      tagline: shop['tagline'] as String?,
      phone: shop['phone'] as String?,
      defaultEtaMinutes: (shop['default_eta_minutes'] as num?)?.toInt() ?? 15,
      loyaltyEnabled: loyalty != null && loyalty['enabled'] != false,
      categories: ((json['categories'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(MenuCategory.fromJson)
          .toList(),
      items: ((json['items'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(MenuItemModel.fromJson)
          .toList(),
    );
  }

  final bool open;
  final String slug;
  final String shopName;
  final String currency;
  final String? tagline;
  final String? phone;
  final int defaultEtaMinutes;
  final bool loyaltyEnabled;
  final List<MenuCategory> categories;
  final List<MenuItemModel> items;

  static ShopMenuPayload demo(String slug) {
    return ShopMenuPayload(
      open: true,
      slug: slug,
      shopName: slug == 'nile-cafe' ? 'كافيه النيل المختص' : slug,
      currency: 'EGP',
      tagline: 'قهوة مختصة محضّرة بشغف ومخبوزات طازجة يوميًا — اطلب من طاولتك مباشرة',
      phone: '01001234567',
      defaultEtaMinutes: 12,
      loyaltyEnabled: true,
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

class CartLineModel {
  CartLineModel({
    required this.key,
    required this.item,
    required this.options,
    required this.qty,
  });

  final String key;
  final MenuItemModel item;
  final List<OptionChoice> options;
  int qty;

  double get unitPrice =>
      item.price + options.fold<double>(0, (sum, o) => sum + o.priceDelta);

  double get lineTotal => unitPrice * qty;
}

class OrderTicket {
  OrderTicket({
    required this.id,
    required this.status,
    required this.tableNumber,
    required this.total,
    required this.createdAtMs,
    this.etaMinutes,
    this.note = '',
    required this.linesSummary,
  });

  factory OrderTicket.fromJson(Map<String, dynamic> json) {
    final rawItems = (json['items'] as List<dynamic>?) ?? const [];
    final summary = rawItems
        .whereType<Map<String, dynamic>>()
        .map((it) => '${it['qty'] ?? 1}× ${it['name'] ?? ''}')
        .toList();
    final state = '${json['status'] ?? json['state'] ?? 'pending'}';
    return OrderTicket(
      id: '${json['id'] ?? ''}',
      status: state == 'waiting' ? 'pending' : state,
      tableNumber: (json['table_number'] as num?)?.toInt() ?? 0,
      total: (json['total'] as num?)?.toDouble() ?? 0,
      createdAtMs: (json['created_at'] as num?)?.toInt() ?? DateTime.now().millisecondsSinceEpoch,
      etaMinutes: (json['eta_minutes'] as num?)?.toInt(),
      note: '${json['note'] ?? ''}',
      linesSummary: summary,
    );
  }

  final String id;
  String status; // pending | preparing | ready | done | cancelled | accepted
  final int tableNumber;
  final double total;
  final int createdAtMs;
  int? etaMinutes;
  final String note;
  final List<String> linesSummary;
}

// ============================================================================
// نماذج مالك المنصة (Platform Owner / platform_admin) — مطابقة لـ /api/admin/*
// ============================================================================

class PlatformOverviewModel {
  const PlatformOverviewModel({
    required this.shopsTotal,
    required this.shopsFree,
    required this.shopsPro,
    required this.shopsTrial,
    required this.shopsActive,
    required this.shopsLocked,
    required this.shopsArchived,
    required this.ordersToday,
    required this.ordersMonth,
    required this.itemsTotal,
    required this.mrrEstimate,
    required this.monthlyPrice,
  });

  factory PlatformOverviewModel.fromJson(Map<String, dynamic> json) {
    return PlatformOverviewModel(
      shopsTotal: (json['shops_total'] as num?)?.toInt() ?? 0,
      shopsFree: (json['shops_free'] as num?)?.toInt() ?? 0,
      shopsPro: (json['shops_pro'] as num?)?.toInt() ?? 0,
      shopsTrial: (json['shops_trial'] as num?)?.toInt() ?? 0,
      shopsActive: (json['shops_active'] as num?)?.toInt() ?? 0,
      shopsLocked: (json['shops_locked'] as num?)?.toInt() ?? 0,
      shopsArchived: (json['shops_archived'] as num?)?.toInt() ?? 0,
      ordersToday: (json['orders_today'] as num?)?.toInt() ?? 0,
      ordersMonth: (json['orders_month'] as num?)?.toInt() ?? 0,
      itemsTotal: (json['items_total'] as num?)?.toInt() ?? 0,
      mrrEstimate: (json['mrr_estimate'] as num?)?.toDouble() ?? 0,
      monthlyPrice: (json['monthly_price'] as num?)?.toDouble() ?? 399,
    );
  }

  final int shopsTotal;
  final int shopsFree;
  final int shopsPro;
  final int shopsTrial;
  final int shopsActive;
  final int shopsLocked;
  final int shopsArchived;
  final int ordersToday;
  final int ordersMonth;
  final int itemsTotal;
  final double mrrEstimate;
  final double monthlyPrice;
}

class PlatformShopRecord {
  PlatformShopRecord({
    required this.id,
    required this.slug,
    required this.name,
    required this.phone,
    this.ownerEmail,
    this.currency = 'EGP',
    this.plan = 'free',
    this.status = 'trial',
    this.locked = false,
    this.archived = false,
    this.tableCount = 8,
    this.paidUntilMs,
    this.trialEndsAtMs,
  });

  factory PlatformShopRecord.fromJson(Map<String, dynamic> json) {
    return PlatformShopRecord(
      id: '${json['id'] ?? ''}',
      slug: '${json['slug'] ?? ''}',
      name: '${json['name'] ?? ''}',
      phone: '${json['phone'] ?? ''}',
      ownerEmail: json['owner_email'] as String?,
      currency: '${json['currency'] ?? 'EGP'}',
      plan: '${json['plan'] ?? 'free'}',
      status: '${json['status'] ?? 'trial'}',
      locked: json['locked'] == true,
      archived: json['archived'] == true,
      tableCount: (json['table_count'] as num?)?.toInt() ?? 8,
      paidUntilMs: (json['paid_until'] as num?)?.toInt(),
      trialEndsAtMs: (json['trial_ends_at'] as num?)?.toInt(),
    );
  }

  final String id;
  final String slug;
  final String name;
  final String phone;
  final String? ownerEmail;
  final String currency;
  String plan;
  String status;
  bool locked;
  bool archived;
  final int tableCount;
  int? paidUntilMs;
  final int? trialEndsAtMs;
}

class PlatformSettingsModel {
  const PlatformSettingsModel({
    required this.platformName,
    required this.platformDescription,
    required this.supportEmail,
    required this.monthlyPrice,
    required this.paymentInstructions,
    required this.freeItemLimit,
    required this.freeOrderLimit,
    required this.defaultLanguage,
    required this.shopCreationEnabled,
  });

  factory PlatformSettingsModel.fromJson(Map<String, dynamic> json) {
    return PlatformSettingsModel(
      platformName: '${json['platform_name'] ?? 'QR Menu'}',
      platformDescription: '${json['platform_description'] ?? ''}',
      supportEmail: '${json['support_email'] ?? ''}',
      monthlyPrice: (json['monthly_price'] as num?)?.toDouble() ?? 399,
      paymentInstructions: '${json['payment_instructions'] ?? ''}',
      freeItemLimit: (json['free_item_limit'] as num?)?.toInt() ?? 50,
      freeOrderLimit: (json['free_order_limit'] as num?)?.toInt() ?? 200,
      defaultLanguage: '${json['default_language'] ?? 'ar'}',
      shopCreationEnabled: json['shop_creation_enabled'] != false,
    );
  }

  final String platformName;
  final String platformDescription;
  final String supportEmail;
  final double monthlyPrice;
  final String paymentInstructions;
  final int freeItemLimit;
  final int freeOrderLimit;
  final String defaultLanguage;
  final bool shopCreationEnabled;
}
