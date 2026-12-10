import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/models/models.dart';
import '../../core/theme/apple_tokens.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';

class OrderStatusScreen extends StatefulWidget {
  const OrderStatusScreen({
    super.key,
    required this.api,
    required this.strings,
    required this.currency,
    required this.initialTicket,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String currency;
  final OrderTicket initialTicket;

  @override
  State<OrderStatusScreen> createState() => _OrderStatusScreenState();
}

class _OrderStatusScreenState extends State<OrderStatusScreen> with WidgetsBindingObserver {
  late OrderTicket _ticket;
  Timer? _pollTimer;
  bool _refreshing = false;
  bool _offline = false;
  bool _refreshAfterResume = false;
  int _stars = 0;
  bool _ratingSent = false;

  @override
  void initState() {
    super.initState();
    _ticket = widget.initialTicket;
    WidgetsBinding.instance.addObserver(this);
    _startPolling();
  }

  void _startPolling() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 5), (_) => _refresh());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _startPolling();
      if (_refreshing) {
        _refreshAfterResume = true;
      } else {
        _refresh();
      }
    } else {
      _refreshAfterResume = false;
      _pollTimer?.cancel();
      _pollTimer = null;
    }
  }

  Future<void> _refresh() async {
    if (_refreshing) return;
    _refreshing = true;
    try {
      final next = await widget.api.fetchOrderStatus(_ticket.id, _ticket);
      if (mounted) {
        setState(() {
          _ticket = next;
          _offline = false;
        });
      }
    } on Object {
      // الفشل لا يوقف الشاشة: نُبقي آخر حالة معروفة ونعلن انقطاع التتبع
      if (mounted) setState(() => _offline = true);
    } finally {
      _refreshing = false;
      if (_refreshAfterResume && mounted) {
        _refreshAfterResume = false;
        unawaited(_refresh());
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _pollTimer?.cancel();
    super.dispose();
  }

  bool get _isAccepted => _ticket.status != 'pending' && _ticket.status != 'waiting';

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;

    return Scaffold(
      appBar: AppBar(
        title: Text('#${_ticket.id}', style: const TextStyle(fontWeight: FontWeight.w900)),
        backgroundColor: Colors.transparent,
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_offline)
            Semantics(
              liveRegion: true,
              child: Container(
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.errorContainer,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.cloud_off_rounded,
                      size: 18,
                      color: Theme.of(context).colorScheme.onErrorContainer,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        widget.strings.offlineTracking,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: Theme.of(context).colorScheme.onErrorContainer,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              gradient: _isAccepted
                  ? const LinearGradient(colors: [AppleTokens.lightAccent, AppleTokens.lightAccentStrong])
                  : null,
              color: _isAccepted ? null : Theme.of(context).cardTheme.color,
              borderRadius: BorderRadius.circular(28),
              boxShadow: AppleTokens.shadowApple(Theme.of(context).brightness == Brightness.dark),
            ),
            child: Column(
              children: [
                if (!_isAccepted)
                  const SizedBox(
                    width: 36,
                    height: 36,
                    child: CircularProgressIndicator(strokeWidth: 3),
                  )
                else
                  const AnimatedStrokeCheck(
                    style: CheckStyle.celebrate,
                    size: 56,
                    color: Colors.white,
                    strokeColor: AppleTokens.lightAccent,
                  ),
                const SizedBox(height: 12),
                Text(
                  _isAccepted
                      ? s.acceptedEta(_ticket.etaMinutes ?? 15)
                      : s.waitingApproval,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontWeight: FontWeight.w900,
                    fontSize: 17,
                    color: _isAccepted ? Colors.white : null,
                  ),
                ),
                if (!_isAccepted) ...[
                  const SizedBox(height: 12),
                  TextButton(
                    onPressed: () {
                      setState(() {
                        _ticket.status = 'accepted';
                        _ticket.etaMinutes = 12;
                      });
                    },
                    child: Text(
                      s.isAr ? 'محاكاة قبول الكاشير فورًا (معاينة)' : 'Simulate instant cashier accept',
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: StepTrackWidget(
                activeStep: _isAccepted ? 1 : 0,
                labels: s.isAr
                    ? const ['تم الإرسال', 'مقبول ويُحضّر', 'التقديم']
                    : const ['Sent', 'Preparing', 'Serving'],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ..._ticket.linesSummary.map(
                    (line) => Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Text(line, style: const TextStyle(fontWeight: FontWeight.w700)),
                    ),
                  ),
                  const Divider(height: 20),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(s.total, style: const TextStyle(fontWeight: FontWeight.w900)),
                      Text(
                        s.money(_ticket.total, widget.currency),
                        style: const TextStyle(
                          fontWeight: FontWeight.w900,
                          color: AppleTokens.lightAccent,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          if (_isAccepted) ...[
            const SizedBox(height: 16),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: _ratingSent
                    ? Center(
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const AnimatedStarBadge(size: 20),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                s.thanksRating,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w900,
                                  color: AppleTokens.lightAccent,
                                ),
                              ),
                            ),
                          ],
                        ),
                      )
                    : Column(
                        children: [
                          Text(s.rateOrder, style: const TextStyle(fontWeight: FontWeight.w800)),
                          const SizedBox(height: 12),
                          PebbleRating(
                            value: _stars,
                            onChanged: (v) => setState(() => _stars = v),
                          ),
                          const SizedBox(height: 14),
                          MorphActionPill(
                            label: s.submitRating,
                            enabled: _stars > 0,
                            onPressed: () async {
                              await widget.api.submitRating(_ticket.id, _stars, '');
                              if (mounted) setState(() => _ratingSent = true);
                            },
                          ),
                        ],
                      ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
