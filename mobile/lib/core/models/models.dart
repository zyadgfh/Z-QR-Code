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
  });

  factory ShopMenuPayload.fromJson(String fallbackSlug, Map<String, dynamic> json) {
    final shop = (json['shop'] as Map<String, dynamic>?) ?? const {};
    return ShopMenuPayload(
      open: json['open'] != false,
      slug: '${shop['slug'] ?? fallbackSlug}',
      shopName: '${shop['name'] ?? fallbackSlug}',
      currency: '${shop['currency'] ?? 'EGP'}',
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
  final List<MenuCategory> categories;
  final List<MenuItemModel> items;

  static ShopMenuPayload demo(String slug) {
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
  String status; // pending | preparing | ready | done | accepted
  final int tableNumber;
  final double total;
  final int createdAtMs;
  int? etaMinutes;
  final String note;
  final List<String> linesSummary;
}
