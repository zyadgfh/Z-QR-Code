import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/models/models.dart';
import '../../core/theme/apple_tokens.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import 'order_status_screen.dart';

class CartCheckoutScreen extends StatefulWidget {
  const CartCheckoutScreen({
    super.key,
    required this.api,
    required this.strings,
    required this.slug,
    required this.tableNumber,
    required this.currency,
    required this.lines,
    required this.onCartMutated,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String slug;
  final int? tableNumber;
  final String currency;
  final List<CartLineModel> lines;
  final VoidCallback onCartMutated;

  @override
  State<CartCheckoutScreen> createState() => _CartCheckoutScreenState();
}

class _CartCheckoutScreenState extends State<CartCheckoutScreen> {
  final TextEditingController _noteCtrl = TextEditingController();
  final TextEditingController _discountCtrl = TextEditingController();
  String _service = 'takeaway';
  int _tip = 0;
  bool _sending = false;

  @override
  void dispose() {
    _noteCtrl.dispose();
    _discountCtrl.dispose();
    super.dispose();
  }

  double get _subtotal => widget.lines.fold<double>(0, (s, l) => s + l.lineTotal);
  double get _grandTotal => _subtotal + _tip;

  Future<void> _submitOrder() async {
    if (widget.lines.isEmpty || _sending) return;
    setState(() => _sending = true);
    final OrderTicket ticket;
    try {
      ticket = await widget.api.submitPublicOrder(
        slug: widget.slug,
        tableNumber: widget.tableNumber,
        service: widget.tableNumber == null ? _service : null,
        lines: List<CartLineModel>.from(widget.lines),
        note: _noteCtrl.text.trim(),
        tip: _tip.toDouble(),
        discountCode: _discountCtrl.text.trim(),
      );
    } on ApiOfflineException {
      if (!mounted) return;
      setState(() => _sending = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(widget.strings.orderNotSent),
          action: SnackBarAction(
            label: widget.strings.retry,
            onPressed: _submitOrder,
          ),
        ),
      );
      return;
    }
    widget.lines.clear();
    widget.onCartMutated();
    if (!mounted) return;
    setState(() => _sending = false);
    await Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => OrderStatusScreen(
          api: widget.api,
          strings: widget.strings,
          currency: widget.currency,
          initialTicket: ticket,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const KineticIcon(
              Icons.shopping_bag_rounded,
              size: 20,
              color: AppleTokens.lightAccent,
              preset: KineticPreset.bounce,
            ),
            const SizedBox(width: 8),
            Text(s.cart, style: const TextStyle(fontWeight: FontWeight.w900)),
          ],
        ),
        backgroundColor: Colors.transparent,
      ),
      body: widget.lines.isEmpty
          ? QmEmptyState(
              icon: Icons.shopping_bag_outlined,
              title: s.emptyCart,
              description: s.emptyCartDesc,
              actionLabel: s.browseMenu,
              onAction: () => Navigator.of(context).maybePop(),
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 120),
              children: [
                ...widget.lines.map((line) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    line.item.label(s.isAr),
                                    style: const TextStyle(fontWeight: FontWeight.w800),
                                  ),
                                  if (line.options.isNotEmpty)
                                    Text(
                                      line.options.map((o) => o.label(s.isAr)).join(' · '),
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: AppleTokens.lightTextMuted,
                                      ),
                                    ),
                                  const SizedBox(height: 4),
                                  Text(
                                    s.money(line.lineTotal, widget.currency),
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      color: AppleTokens.lightAccent,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            OdometerStepper(
                              value: line.qty,
                              min: 0,
                              max: 10,
                              decreaseLabel: s.decreaseQty,
                              increaseLabel: s.increaseQty,
                              onChanged: (next) {
                                setState(() {
                                  if (next <= 0) {
                                    widget.lines.remove(line);
                                  } else {
                                    line.qty = next;
                                  }
                                });
                                widget.onCartMutated();
                              },
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }),
                if (widget.tableNumber == null) ...[
                  const SizedBox(height: 8),
                  LiquidSegmented<String>(
                    value: _service,
                    onChanged: (v) => setState(() => _service = v),
                    items: [
                      LiquidSegmentItem(
                        value: 'takeaway',
                        icon: Icons.takeout_dining_rounded,
                        label: s.takeaway,
                      ),
                      LiquidSegmentItem(
                        value: 'delivery',
                        icon: Icons.delivery_dining_rounded,
                        label: s.delivery,
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 12),
                TextField(
                  controller: _noteCtrl,
                  maxLines: 2,
                  decoration: InputDecoration(labelText: s.orderNoteHint),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _discountCtrl,
                  textDirection: TextDirection.ltr,
                  decoration: InputDecoration(labelText: s.discountCodeHint),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    const KineticIcon(
                      Icons.volunteer_activism_rounded,
                      size: 17,
                      color: Color(0xFFE11D48),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      s.tipTitle,
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                LiquidSegmented<int>(
                  value: _tip,
                  onChanged: (v) => setState(() => _tip = v),
                  items: [
                    LiquidSegmentItem(value: 0, label: s.noTip),
                    const LiquidSegmentItem(value: 5, label: '+5'),
                    const LiquidSegmentItem(value: 10, label: '+10'),
                    const LiquidSegmentItem(value: 15, label: '+15'),
                  ],
                ),
                const SizedBox(height: 18),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(s.total, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
                        RollingNumberText(
                          value: _grandTotal,
                          suffix: ' ${widget.currency}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w900,
                            fontSize: 19,
                            color: AppleTokens.lightAccent,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
      bottomNavigationBar: widget.lines.isEmpty
          ? null
          : SafeArea(
              minimum: const EdgeInsets.fromLTRB(16, 8, 16, 16),
              child: SwipeConfirmTrack(
                busy: _sending,
                busyLabel: s.sendingOrder,
                label: '${s.swipeToSend} · ${s.money(_grandTotal, widget.currency)}',
                onConfirm: _submitOrder,
              ),
            ),
    );
  }
}
