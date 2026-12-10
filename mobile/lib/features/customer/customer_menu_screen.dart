import 'package:flutter/material.dart';
import 'package:shimmer/shimmer.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/models/models.dart';
import '../../core/motion/gsap_timeline.dart';
import '../../core/motion/ui_moments_physics.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import 'cart_checkout_screen.dart';

class CustomerMenuScreen extends StatefulWidget {
  const CustomerMenuScreen({
    super.key,
    required this.api,
    required this.strings,
    required this.slug,
    this.tableNumber,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String slug;
  final int? tableNumber;

  @override
  State<CustomerMenuScreen> createState() => _CustomerMenuScreenState();
}

class _CustomerMenuScreenState extends State<CustomerMenuScreen> {
  ShopMenuPayload? _menu;
  String? _selectedCatId;
  String _query = '';
  bool _waiterNotified = false;
  bool _loadFailed = false;
  final List<CartLineModel> _cart = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loadFailed = false);
    try {
      final data = await widget.api.fetchPublicMenu(widget.slug);
      if (!mounted) return;
      setState(() {
        _menu = data;
        _selectedCatId = data.categories.firstOrNull?.id;
      });
    } on ApiOfflineException {
      if (!mounted) return;
      setState(() => _loadFailed = true);
    }
  }

  int get _cartCount => _cart.fold<int>(0, (s, l) => s + l.qty);
  double get _cartTotal => _cart.fold<double>(0, (s, l) => s + l.lineTotal);

  void _addToCart(MenuItemModel item, List<OptionChoice> options, int qty) {
    final optIds = options.map((o) => o.id).toList()..sort();
    final key = '${item.id}:${optIds.join(",")}';
    setState(() {
      final existing = _cart.where((l) => l.key == key).firstOrNull;
      if (existing != null) {
        existing.qty = (existing.qty + qty).clamp(1, 10);
      } else {
        _cart.add(CartLineModel(key: key, item: item, options: options, qty: qty));
      }
    });
  }

  void _openItemSheet(MenuItemModel item) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _ItemCustomizeSheet(
        item: item,
        currency: _menu?.currency ?? 'EGP',
        strings: widget.strings,
        onAdd: (opts, qty) => _addToCart(item, opts, qty),
      ),
    );
  }

  Future<void> _openCart() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => CartCheckoutScreen(
          api: widget.api,
          strings: widget.strings,
          slug: widget.slug,
          tableNumber: widget.tableNumber,
          currency: _menu?.currency ?? 'EGP',
          lines: _cart,
          onCartMutated: () => setState(() {}),
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  Future<void> _callWaiter() async {
    if (widget.tableNumber == null) return;
    HapticMoments.commit();
    await widget.api.callWaiter(widget.slug, widget.tableNumber!);
    if (!mounted) return;
    setState(() => _waiterNotified = true);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Row(
          children: [
            const KineticIcon(
              Icons.directions_walk_rounded,
              size: 18,
              color: Colors.white,
              preset: KineticPreset.glide,
              mirrorInRtl: true,
            ),
            const SizedBox(width: 8),
            Expanded(child: Text(widget.strings.waiterCalled)),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final menu = _menu;

    return Scaffold(
      body: Stack(
        children: [
          CustomScrollView(
            slivers: [
              SliverAppBar(
                pinned: true,
                expandedHeight: 122,
                backgroundColor: Colors.transparent,
                flexibleSpace: LiquidGlassSurface(
                  borderRadius: BorderRadius.zero,
                  padding: EdgeInsets.only(
                    top: MediaQuery.paddingOf(context).top + 8,
                    left: 16,
                    right: 16,
                    bottom: 10,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Row(
                        children: [
                          const SizedBox(width: 36),
                          Expanded(
                            child: Text(
                              menu?.shopName ?? widget.slug,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18),
                            ),
                          ),
                          if (widget.tableNumber != null)
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: AppleTokens.lightAccent,
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Text(
                                '${s.tableLabel} ${widget.tableNumber}',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                          if (widget.tableNumber != null) ...[
                            const SizedBox(width: 8),
                            IconButton(
                              tooltip: s.callWaiter,
                              onPressed: _callWaiter,
                              icon: Icon(
                                _waiterNotified
                                    ? Icons.notifications_active_rounded
                                    : Icons.room_service_rounded,
                                color: AppleTokens.lightAccent,
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 8),
                      SizedBox(
                        height: 38,
                        child: TextField(
                          onChanged: (v) => setState(() => _query = v),
                          decoration: InputDecoration(
                            hintText: s.searchMenu,
                            prefixIcon: const Icon(Icons.search_rounded, size: 18),
                            contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (menu == null && _loadFailed)
                SliverFillRemaining(
                  hasScrollBody: false,
                  child: Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Semantics(
                            label: widget.strings.loadMenuFailed,
                            child: Icon(
                              Icons.wifi_off_rounded,
                              size: 48,
                              color: Theme.of(context).colorScheme.error,
                            ),
                          ),
                          const SizedBox(height: 12),
                          Text(
                            widget.strings.loadMenuFailed,
                            textAlign: TextAlign.center,
                            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            widget.strings.checkConnection,
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 13,
                              color: Theme.of(context).colorScheme.onSurfaceVariant,
                            ),
                          ),
                          const SizedBox(height: 16),
                          FilledButton.icon(
                            onPressed: _load,
                            icon: const Icon(Icons.refresh_rounded),
                            label: Text(widget.strings.retry),
                          ),
                        ],
                      ),
                    ),
                  ),
                )
              else if (menu == null)
                SliverPadding(
                  padding: const EdgeInsets.all(16),
                  sliver: SliverList.list(
                    children: List.generate(
                      4,
                      (_) => Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Shimmer.fromColors(
                          baseColor: Colors.grey.shade300,
                          highlightColor: Colors.grey.shade100,
                          child: Container(
                            height: 92,
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(22),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                )
              else ...[
                // قسم البطل لصفحة هبوط الكافيه أعلى المنيو التفاعلي
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  width: 52,
                                  height: 52,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: AppleTokens.lightAccent,
                                    borderRadius: BorderRadius.circular(16),
                                  ),
                                  child: Text(
                                    menu.shopName.trim().isEmpty
                                        ? 'M'
                                        : menu.shopName.trim().substring(0, 1),
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w900,
                                      fontSize: 22,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Container(
                                            width: 8,
                                            height: 8,
                                            decoration: BoxDecoration(
                                              color: menu.open
                                                  ? const Color(0xFF34C759)
                                                  : const Color(0xFFFF9F0A),
                                              shape: BoxShape.circle,
                                            ),
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            menu.open
                                                ? (s.isAr ? 'مفتوح الآن' : 'Open now')
                                                : (s.isAr ? 'خارج أوقات العمل' : 'Closed now'),
                                            style: const TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w800,
                                              color: AppleTokens.lightAccent,
                                            ),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        menu.shopName,
                                        style: const TextStyle(
                                          fontSize: 19,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Text(
                              (menu.tagline != null && menu.tagline!.trim().isNotEmpty)
                                  ? menu.tagline!
                                  : (s.isAr
                                      ? 'أهلًا بك في واجهة الكافيه الرقمية — تصفح المنيو الكامل واطلب مباشرة.'
                                      : 'Welcome to our digital café storefront — browse the menu and order directly.'),
                              style: TextStyle(
                                fontSize: 13,
                                height: 1.4,
                                color: Theme.of(context).colorScheme.onSurfaceVariant,
                              ),
                            ),
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                _LandingFactChip(
                                  icon: Icons.schedule_rounded,
                                  label: s.isAr
                                      ? 'التحضير ~${menu.defaultEtaMinutes} د'
                                      : '~${menu.defaultEtaMinutes}m prep',
                                ),
                                _LandingFactChip(
                                  icon: widget.tableNumber != null
                                      ? Icons.table_restaurant_rounded
                                      : Icons.shopping_bag_outlined,
                                  label: widget.tableNumber != null
                                      ? '${s.tableLabel} ${widget.tableNumber}'
                                      : (s.isAr ? 'تيك أواي · توصيل' : 'Takeaway · Delivery'),
                                ),
                                _LandingFactChip(
                                  icon: Icons.restaurant_menu_rounded,
                                  label: s.isAr
                                      ? '${menu.items.length} صنف'
                                      : '${menu.items.length} items',
                                ),
                                if (menu.loyaltyEnabled)
                                  _LandingFactChip(
                                    icon: Icons.card_giftcard_rounded,
                                    label: s.isAr ? 'نقاط ولاء مفعّلة' : 'Loyalty points',
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                if (menu.categories.length > 1)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                      child: LiquidSegmented<String>(
                        value: _selectedCatId ?? menu.categories.first.id,
                        onChanged: (v) => setState(() => _selectedCatId = v),
                        items: menu.categories
                            .map((c) => LiquidSegmentItem(value: c.id, label: c.label(s.isAr)))
                            .toList(),
                      ),
                    ),
                  ),
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 120),
                  sliver: Builder(
                    builder: (context) {
                      final q = _query.trim().toLowerCase();
                      final visible = menu.items.where((it) {
                        final matchesCat = q.isNotEmpty ||
                            _selectedCatId == null ||
                            it.categoryId == _selectedCatId;
                        final matchesQ = q.isEmpty ||
                            it.name.toLowerCase().contains(q) ||
                            (it.nameEn?.toLowerCase().contains(q) ?? false) ||
                            (it.description?.toLowerCase().contains(q) ?? false);
                        return matchesCat && matchesQ;
                      }).toList();

                      if (visible.isEmpty) {
                        return SliverFillRemaining(
                          hasScrollBody: false,
                          child: QmEmptyState(
                            icon: Icons.search_off_rounded,
                            title: widget.strings.noResults,
                            description: widget.strings.noResultsDesc,
                          ),
                        );
                      }

                      return SliverList.builder(
                        itemCount: visible.length,
                        itemBuilder: (context, idx) {
                          final item = visible[idx];
                          return GsapReveal(
                            index: idx,
                            totalCount: visible.length,
                            child: Padding(
                              padding: const EdgeInsets.only(bottom: 10),
                              child: Card(
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(AppleTokens.radiusCard),
                                  onTap: item.soldOut ? null : () => _openItemSheet(item),
                                  child: Padding(
                                    padding: const EdgeInsets.all(14),
                                    child: Row(
                                      children: [
                                        Container(
                                          width: 60,
                                          height: 60,
                                          alignment: Alignment.center,
                                          decoration: BoxDecoration(
                                            color: AppleTokens.lightAccent.withValues(alpha: 0.1),
                                            borderRadius: BorderRadius.circular(18),
                                          ),
                                          child: const KineticIcon(
                                            Icons.restaurant_rounded,
                                            size: 26,
                                            color: AppleTokens.lightAccent,
                                            preset: KineticPreset.pop,
                                          ),
                                        ),
                                        const SizedBox(width: 12),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                item.label(s.isAr),
                                                style: const TextStyle(
                                                  fontWeight: FontWeight.w800,
                                                  fontSize: 15,
                                                ),
                                              ),
                                              if (item.subtitle(s.isAr) != null)
                                                Padding(
                                                  padding: const EdgeInsets.only(top: 2),
                                                  child: Text(
                                                    item.subtitle(s.isAr)!,
                                                    maxLines: 2,
                                                    overflow: TextOverflow.ellipsis,
                                                    style: const TextStyle(
                                                      fontSize: 12,
                                                      color: AppleTokens.lightTextMuted,
                                                    ),
                                                  ),
                                                ),
                                              const SizedBox(height: 6),
                                              Text(
                                                s.money(item.price, menu.currency),
                                                style: const TextStyle(
                                                  fontWeight: FontWeight.w900,
                                                  color: AppleTokens.lightAccent,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        Container(
                                          width: 34,
                                          height: 34,
                                          alignment: Alignment.center,
                                          decoration: BoxDecoration(
                                            color: AppleTokens.lightAccent.withValues(alpha: 0.12),
                                            shape: BoxShape.circle,
                                          ),
                                          child: const Icon(
                                            Icons.add_rounded,
                                            color: AppleTokens.lightAccent,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      );
                    },
                  ),
                ),
              ],
            ],
          ),

          // شريط السلة العائم بتأثير Liquid Glass
          if (_cartCount > 0)
            Positioned(
              left: 16,
              right: 16,
              bottom: MediaQuery.paddingOf(context).bottom + 14,
              child: GestureDetector(
                onTap: _openCart,
                child: LiquidGlassSurface(
                  floating: true,
                  borderRadius: BorderRadius.circular(22),
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
                  child: Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppleTokens.lightAccent,
                          borderRadius: BorderRadius.circular(99),
                        ),
                        child: RollingNumberText(
                          value: _cartCount,
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w900,
                            fontSize: 12,
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      const KineticIcon(
                        Icons.shopping_bag_rounded,
                        size: 18,
                        color: AppleTokens.lightAccent,
                        preset: KineticPreset.bounce,
                      ),
                      const SizedBox(width: 7),
                      Expanded(
                        child: Text(
                          s.viewCart,
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
                        ),
                      ),
                      RollingNumberText(
                        value: _cartTotal,
                        suffix: ' ${menu?.currency ?? "EGP"}',
                        style: const TextStyle(
                          fontWeight: FontWeight.w900,
                          color: AppleTokens.lightAccent,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _ItemCustomizeSheet extends StatefulWidget {
  const _ItemCustomizeSheet({
    required this.item,
    required this.currency,
    required this.strings,
    required this.onAdd,
  });

  final MenuItemModel item;
  final String currency;
  final AppStrings strings;
  final void Function(List<OptionChoice> options, int qty) onAdd;

  @override
  State<_ItemCustomizeSheet> createState() => _ItemCustomizeSheetState();
}

class _ItemCustomizeSheetState extends State<_ItemCustomizeSheet> {
  final Map<String, Set<String>> _chosen = {};
  int _qty = 1;
  bool _added = false;

  @override
  void initState() {
    super.initState();
    for (final g in widget.item.groups) {
      if (g.requiredGroup && g.options.isNotEmpty) {
        _chosen[g.id] = {g.options.first.id};
      }
    }
  }

  List<OptionChoice> get _pickedOptions {
    final out = <OptionChoice>[];
    for (final g in widget.item.groups) {
      final ids = _chosen[g.id] ?? const <String>{};
      for (final o in g.options) {
        if (ids.contains(o.id)) out.add(o);
      }
    }
    return out;
  }

  double get _unitPrice =>
      widget.item.price + _pickedOptions.fold<double>(0, (s, o) => s + o.priceDelta);

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final item = widget.item;

    return Container(
      decoration: BoxDecoration(
        color: Theme.of(context).scaffoldBackgroundColor,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(AppleTokens.radiusSheet)),
      ),
      padding: EdgeInsets.fromLTRB(20, 14, 20, MediaQuery.paddingOf(context).bottom + 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              width: 44,
              height: 5,
              decoration: BoxDecoration(
                color: Colors.grey.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(item.label(s.isAr), style: Theme.of(context).textTheme.titleLarge),
          if (item.subtitle(s.isAr) != null) ...[
            const SizedBox(height: 4),
            Text(item.subtitle(s.isAr)!),
          ],
          if (item.calories != null || item.allergens.isNotEmpty) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                if (item.calories != null)
                  Chip(
                    avatar: const KineticIcon(
                      Icons.local_fire_department_rounded,
                      size: 16,
                      color: Color(0xFFF97316),
                    ),
                    label: Text('${item.calories} kcal'),
                  ),
                ...item.allergens.map(
                  (a) => Chip(
                    avatar: const KineticIcon(
                      Icons.warning_amber_rounded,
                      size: 16,
                      color: Color(0xFFD97706),
                      preset: KineticPreset.ring,
                    ),
                    label: Text(a),
                  ),
                ),
              ],
            ),
          ],
          for (final g in item.groups) ...[
            const SizedBox(height: 14),
            Text(g.label(s.isAr), style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: g.options.map((o) {
                final selected = (_chosen[g.id] ?? const <String>{}).contains(o.id);
                return ChoiceChip(
                  label: Text(
                    o.priceDelta > 0
                        ? '${o.label(s.isAr)} (+${o.priceDelta.toInt()})'
                        : o.label(s.isAr),
                  ),
                  selected: selected,
                  onSelected: (_) {
                    HapticMoments.tick();
                    setState(() {
                      if (g.single) {
                        _chosen[g.id] = {o.id};
                      } else {
                        final set = Set<String>.from(_chosen[g.id] ?? const <String>{});
                        if (selected) {
                          set.remove(o.id);
                        } else {
                          set.add(o.id);
                        }
                        _chosen[g.id] = set;
                      }
                    });
                  },
                );
              }).toList(),
            ),
          ],
          const SizedBox(height: 20),
          Row(
            children: [
              OdometerStepper(
                value: _qty,
                min: 1,
                max: 10,
                onChanged: (v) => setState(() => _qty = v),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: MorphActionPill(
                  done: _added,
                  doneLabel: s.added,
                  label: '${s.addToCart} · ${s.money(_unitPrice * _qty, widget.currency)}',
                  onPressed: () {
                    widget.onAdd(_pickedOptions, _qty);
                    setState(() => _added = true);
                    Future<void>.delayed(const Duration(milliseconds: 360), () {
                      if (mounted) Navigator.of(context).pop();
                    });
                  },
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _LandingFactChip extends StatelessWidget {
  const _LandingFactChip({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: AppleTokens.lightAccent.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: AppleTokens.lightAccent),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w800,
              color: AppleTokens.lightAccent,
            ),
          ),
        ],
      ),
    );
  }
}
