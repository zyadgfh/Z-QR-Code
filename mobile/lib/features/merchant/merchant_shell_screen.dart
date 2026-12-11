import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/models/models.dart';
import '../../core/motion/gsap_timeline.dart';
import '../../core/theme/apple_tokens.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';

class MerchantShellScreen extends StatefulWidget {
  const MerchantShellScreen({
    super.key,
    required this.api,
    required this.strings,
    this.role = 'owner',
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String role;

  @override
  State<MerchantShellScreen> createState() => _MerchantShellScreenState();
}

class _MerchantShellScreenState extends State<MerchantShellScreen> {
  String _tab = 'orders';
  int _selectedEta = 15;
  bool _soundAlerts = true;
  bool _onlineOrdering = true;
  bool _autoPrintKitchen = true;

  // بيانات حيّة مع تهيئة فورية لضمان تجربة سلسة
  final List<OrderTicket> _orders = [
    OrderTicket(
      id: 'ORD-4091',
      status: 'pending',
      tableNumber: 4,
      total: 245,
      createdAtMs: DateTime.now().subtract(const Duration(minutes: 2)).millisecondsSinceEpoch,
      linesSummary: const ['2 × برجر واجيو مشوي', '1 × لاتيه مثلج كراميل'],
    ),
    OrderTicket(
      id: 'ORD-4090',
      status: 'preparing',
      tableNumber: 7,
      etaMinutes: 15,
      total: 195,
      createdAtMs: DateTime.now().subtract(const Duration(minutes: 9)).millisecondsSinceEpoch,
      linesSummary: const ['1 × بيتزا مارغريتا نابولي', '1 × تشيز كيك التوت'],
    ),
  ];

  final Map<String, int> _posCart = {};

  bool get _isOwner => widget.role == 'owner';
  bool get _isCashier => widget.role == 'cashier' || widget.role == 'staff';
  bool get _isBarista => widget.role == 'barista';
  bool get _isWaiter => widget.role == 'waiter';

  List<OrderTicket> get _visibleOrders {
    if (_isOwner) return _orders;
    if (_isCashier) return _orders.where((o) => o.status != 'done' && o.status != 'cancelled').toList();
    if (_isBarista) return _orders.where((o) => o.status == 'preparing').toList();
    if (_isWaiter) return _orders.where((o) => o.status == 'preparing' || o.status == 'ready').toList();
    return const [];
  }

  final Set<String> _calledOrderIds = <String>{};

  void _triggerAlertSound() {
    if (!_soundAlerts) return;
    SystemSound.play(SystemSoundType.alert);
    HapticFeedback.mediumImpact();
  }

  Future<void> _openBaristaReportDialog(AppStrings s) async {
    String target = 'both';
    final controller = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: Text(s.isAr ? 'تنبيه للمدير أو الكاشير' : 'Notify Manager or Cashier'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DropdownButtonFormField<String>(
                value: target,
                items: [
                  DropdownMenuItem(value: 'both', child: Text(s.isAr ? 'المدير والكاشير' : 'Manager & Cashier')),
                  DropdownMenuItem(value: 'owner', child: Text(s.isAr ? 'المدير فقط' : 'Manager only')),
                  DropdownMenuItem(value: 'cashier', child: Text(s.isAr ? 'الكاشير فقط' : 'Cashier only')),
                ],
                onChanged: (v) => setModalState(() => target = v ?? 'both'),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: controller,
                maxLines: 3,
                maxLength: 400,
                decoration: InputDecoration(
                  hintText: s.isAr
                      ? 'اكتب ما يحتاج تعديلًا أو تجهيزًا…'
                      : 'Write what needs attention or adjustment…',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: Text(s.isAr ? 'إلغاء' : 'Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                final text = controller.text.trim();
                if (text.length < 2) return;
                await widget.api.sendBaristaAlert(target: target, message: text);
                _triggerAlertSound();
                if (ctx.mounted) Navigator.of(ctx).pop();
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(s.isAr ? 'تم إرسال التنبيه فورًا' : 'Alert sent immediately')),
                  );
                }
              },
              child: Text(s.isAr ? 'إرسال' : 'Send'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _loadOrders();
  }

  Future<void> _loadOrders() async {
    final loaded = await widget.api.fetchMerchantOrders();
    if (!mounted || loaded.isEmpty) return;
    setState(() {
      _orders
        ..clear()
        ..addAll(loaded);
    });
  }

  String get _roleLabel => switch (widget.role) {
        'cashier' || 'staff' => widget.strings.isAr ? 'كاشير' : 'Cashier',
        'barista' => widget.strings.isAr ? 'باريستا' : 'Barista',
        'waiter' => widget.strings.isAr ? 'ويتر' : 'Waiter',
        _ => widget.strings.isAr ? 'مالك المحل' : 'Owner',
      };

  double get _todaySales =>
      12840 + _orders.where((o) => o.status != 'pending').fold<double>(0, (s, o) => s + o.total);

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final demoMenu = ShopMenuPayload.demo('nile-cafe');

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(s.merchantPortal, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
            Text(
              '$_roleLabel · ${s.isAr ? 'تشغيل المطعم' : 'Restaurant operations'}',
              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppleTokens.lightAccent),
            ),
          ],
        ),
        backgroundColor: Colors.transparent,
        actions: [
          if (_isBarista || _isOwner)
            IconButton(
              tooltip: s.isAr ? 'تنبيه للمدير / الكاشير' : 'Notify Manager / Cashier',
              onPressed: () => _openBaristaReportDialog(s),
              icon: const Icon(Icons.campaign_outlined),
            ),
          IconButton(
            tooltip: 'Logout',
            onPressed: () async {
              await widget.api.logout();
              if (context.mounted) Navigator.of(context).pop();
            },
            icon: const Icon(Icons.logout_rounded),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 12, 10),
            child: LiquidSegmented<String>(
              value: _tab,
              onChanged: (v) => setState(() => _tab = v),
              items: [
                LiquidSegmentItem(value: 'orders', label: s.liveOrders),
                if (_isOwner || _isBarista) LiquidSegmentItem(value: 'kds', label: s.kitchenKds),
                if (_isOwner || _isCashier) LiquidSegmentItem(value: 'pos', label: s.posCounter),
                if (_isOwner) LiquidSegmentItem(value: 'analytics', label: s.analytics),
                if (_isOwner) LiquidSegmentItem(value: 'settings', label: s.settings),
              ],
            ),
          ),
          Expanded(
            child: switch (_tab) {
              'orders' => _buildLiveOrders(s),
              'kds' => _buildKitchenKds(s),
              'pos' => _buildCounterPos(s, demoMenu),
              'analytics' => _buildAnalytics(s),
              _ => _buildSettings(s),
            },
          ),
        ],
      ),
    );
  }

  Widget _buildLiveOrders(AppStrings s) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        LiquidSegmented<int>(
          value: _selectedEta,
          onChanged: (v) => setState(() => _selectedEta = v),
          items: const [
            LiquidSegmentItem(value: 10, icon: Icons.timer_outlined, label: '10m'),
            LiquidSegmentItem(value: 15, icon: Icons.timer_outlined, label: '15m'),
            LiquidSegmentItem(value: 20, icon: Icons.timer_outlined, label: '20m'),
            LiquidSegmentItem(value: 30, icon: Icons.timer_outlined, label: '30m'),
          ],
        ),
        const SizedBox(height: 14),
        ..._visibleOrders.map((ord) {
          final isPending = ord.status == 'pending';
          return Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          '#${ord.id} · ${ord.tableNumber > 0 ? "${s.tableLabel} ${ord.tableNumber}" : s.takeaway}',
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
                        ),
                        Text(
                          s.money(ord.total, 'EGP'),
                          style: const TextStyle(
                            fontWeight: FontWeight.w900,
                            color: AppleTokens.lightAccent,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    ...ord.linesSummary.map(
                      (l) => Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text(l, style: const TextStyle(fontWeight: FontWeight.w700)),
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (isPending && (_isOwner || _isCashier))
                      SwipeConfirmTrack(
                        label: '${s.acceptOrder} ($_selectedEta ${s.isAr ? 'د' : 'min'})',
                        onConfirm: () {
                          setState(() {
                            ord.status = 'preparing';
                            ord.etaMinutes = _selectedEta;
                            widget.api.updateOrderStage(ord, 'preparing', eta: _selectedEta);
                          });
                        },
                      )
                    else if (ord.status == 'preparing' && _isBarista)
                      MorphActionPill(
                        leadingIcon: Icons.notifications_active_outlined,
                        label: _calledOrderIds.contains(ord.id)
                            ? (s.isAr ? 'إعادة نداء الويتر والكاشير' : 'Ring Waiter & Cashier Again')
                            : (s.isAr ? 'نداء الويتر والكاشير للاستلام' : 'Call Waiter & Cashier'),
                        onPressed: () {
                          setState(() => _calledOrderIds.add(ord.id));
                          _triggerAlertSound();
                          widget.api.callOrderPickup(ord);
                        },
                      )
                    else if (ord.status == 'preparing' && (_isOwner || _isWaiter || _isCashier))
                      MorphActionPill(
                        label: s.isAr ? 'تم الاستلام للتقديم' : 'Picked Up (Ready)',
                        onPressed: () {
                          setState(() => ord.status = 'ready');
                          _triggerAlertSound();
                          widget.api.updateOrderStage(ord, 'ready');
                        },
                      )
                    else if (ord.status == 'ready' && (_isOwner || _isWaiter || _isCashier))
                      MorphActionPill(
                        label: s.completedOrder,
                        onPressed: () {
                          setState(() => ord.status = 'done');
                          widget.api.updateOrderStage(ord, 'done');
                        },
                      ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }

  /// شاشة المطبخ KDS عالية التباين (Operational Dark Board)
  Widget _buildKitchenKds(AppStrings s) {
    final active = _isOwner
        ? _orders.where((o) => o.status != 'done' && o.status != 'cancelled').toList()
        : _orders.where((o) => o.status == 'preparing').toList();
    return Container(
      color: AppleTokens.darkBg,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: active.length,
        itemBuilder: (_, idx) {
          final ord = active[idx];
          return Container(
            margin: const EdgeInsets.only(bottom: 14),
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: AppleTokens.darkSurface,
              borderRadius: BorderRadius.circular(22),
              border: Border.all(
                color: ord.status == 'pending'
                    ? AppleTokens.lightWarning
                    : AppleTokens.darkAccent,
                width: 1.5,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      '${s.tableLabel} ${ord.tableNumber > 0 ? ord.tableNumber : "-"} · #${ord.id}',
                      style: const TextStyle(
                        color: AppleTokens.darkTextPrimary,
                        fontWeight: FontWeight.w900,
                        fontSize: 18,
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: AppleTokens.darkAccent.withValues(alpha: 0.2),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        '${ord.etaMinutes ?? 15} min',
                        style: const TextStyle(
                          color: AppleTokens.darkAccent,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                ...ord.linesSummary.map(
                  (line) => Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Text(
                      line,
                      style: const TextStyle(
                        color: AppleTokens.darkTextPrimary,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                if (ord.status == 'preparing' && (_isOwner || _isBarista))
                  MorphActionPill(
                    leadingIcon: Icons.notifications_active_outlined,
                    label: _calledOrderIds.contains(ord.id)
                        ? (s.isAr ? 'إعادة نداء الويتر والكاشير' : 'Ring Waiter & Cashier Again')
                        : (s.isAr ? 'نداء الويتر والكاشير للاستلام' : 'Call Waiter & Cashier'),
                    onPressed: () {
                      setState(() => _calledOrderIds.add(ord.id));
                      _triggerAlertSound();
                      widget.api.callOrderPickup(ord);
                    },
                  ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _buildCounterPos(AppStrings s, ShopMenuPayload menu) {
    final posTotal = menu.items.fold<double>(
      0,
      (sum, it) => sum + (_posCart[it.id] ?? 0) * it.price,
    );

    return Column(
      children: [
        Expanded(
          child: ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: menu.items.length,
            itemBuilder: (_, idx) {
              final it = menu.items[idx];
              final qty = _posCart[it.id] ?? 0;
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                it.label(s.isAr),
                                style: const TextStyle(fontWeight: FontWeight.w800),
                              ),
                              Text(
                                s.money(it.price, menu.currency),
                                style: const TextStyle(
                                  color: AppleTokens.lightAccent,
                                  fontWeight: FontWeight.w900,
                                ),
                              ),
                            ],
                          ),
                        ),
                        OdometerStepper(
                          value: qty,
                          min: 0,
                          max: 20,
                          decreaseLabel: s.decreaseQty,
                          increaseLabel: s.increaseQty,
                          onChanged: (v) => setState(() => _posCart[it.id] = v),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        if (posTotal > 0)
          SafeArea(
            minimum: const EdgeInsets.all(16),
            child: MorphActionPill(
              label: '${s.isAr ? "تحصيل وإرسال للمطبخ" : "Charge & Send"} · ${s.money(posTotal, menu.currency)}',
              onPressed: () {
                final summary = menu.items
                    .where((it) => (_posCart[it.id] ?? 0) > 0)
                    .map((it) => '${_posCart[it.id]} × ${it.label(s.isAr)}')
                    .toList();
                setState(() {
                  _orders.insert(
                    0,
                    OrderTicket(
                      id: 'POS-${DateTime.now().second + 100}',
                      status: 'accepted',
                      tableNumber: 0,
                      etaMinutes: 10,
                      total: posTotal,
                      createdAtMs: DateTime.now().millisecondsSinceEpoch,
                      linesSummary: summary,
                    ),
                  );
                  _posCart.clear();
                });
              },
            ),
          ),
      ],
    );
  }

  Widget _buildAnalytics(AppStrings s) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        s.isAr ? 'مبيعات اليوم' : "Today's Revenue",
                        style: const TextStyle(fontSize: 12, color: AppleTokens.lightTextMuted),
                      ),
                      const SizedBox(height: 6),
                      RollingNumberText(
                        value: _todaySales,
                        suffix: ' EGP',
                        style: const TextStyle(
                          fontWeight: FontWeight.w900,
                          fontSize: 20,
                          color: AppleTokens.lightAccent,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        s.isAr ? 'متوسط التقييم' : 'Guest Rating',
                        style: const TextStyle(fontSize: 12, color: AppleTokens.lightTextMuted),
                      ),
                      const SizedBox(height: 6),
                      const Row(
                        children: [
                          AnimatedStarBadge(size: 20),
                          SizedBox(width: 5),
                          Text(
                            '4.9 / 5.0',
                            style: TextStyle(fontWeight: FontWeight.w900, fontSize: 20),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  s.isAr ? 'الأصناف الأعلى طلبًا' : 'Top Performing Dishes',
                  style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
                ),
                const SizedBox(height: 14),
                _meterRow(s.isAr ? 'برجر واجيو مشوي' : 'Grilled Wagyu Burger', 0.92, '92%'),
                const SizedBox(height: 12),
                _meterRow(s.isAr ? 'لاتيه مثلج كراميل' : 'Iced Caramel Latte', 0.78, '78%'),
                const SizedBox(height: 12),
                _meterRow(s.isAr ? 'بيتزا مارغريتا نابولي' : 'Neapolitan Margherita', 0.64, '64%'),
                const SizedBox(height: 12),
                _meterRow(s.isAr ? 'تشيز كيك التوت' : 'Berry Basque Cheesecake', 0.49, '49%'),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _meterRow(String title, double fraction, String pct) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
            Text(pct, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12)),
          ],
        ),
        const SizedBox(height: 6),
        GsapMeterBar(ratio: fraction),
      ],
    );
  }

  Widget _buildSettings(AppStrings s) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                _switchRow(
                  s.isAr ? 'استقبال طلبات الطاولات أونلاين' : 'Accept Table QR Orders',
                  _onlineOrdering,
                  (v) => setState(() => _onlineOrdering = v),
                ),
                const Divider(height: 24),
                _switchRow(
                  s.isAr ? 'التنبيه الصوتي للطلبات الجديدة' : 'New Order Sound Chime',
                  _soundAlerts,
                  (v) => setState(() => _soundAlerts = v),
                ),
                const Divider(height: 24),
                _switchRow(
                  s.isAr ? 'إرسال تلقائي لشاشة المطبخ KDS' : 'Auto-route to Kitchen KDS',
                  _autoPrintKitchen,
                  (v) => setState(() => _autoPrintKitchen = v),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _switchRow(String label, bool value, ValueChanged<bool> onChanged) {
    return Row(
      children: [
        Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w800))),
        StretchSwitch(value: value, onChanged: onChanged),
      ],
    );
  }
}
