import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/models/models.dart';
import '../../core/models/payment_models.dart';
import '../../core/motion/gsap_timeline.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../core/notifications/platform_push_service.dart';
import '../../core/notifications/firebase_bootstrap.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';

class PlatformAdminShellScreen extends StatefulWidget {
  const PlatformAdminShellScreen({
    super.key,
    required this.api,
    required this.strings,
    this.isStandaloneAdminApp = false,
    this.onLoggedOut,
    this.onLangToggle,
    this.onThemeCycle,
    this.themeIcon,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final bool isStandaloneAdminApp;
  final VoidCallback? onLoggedOut;
  final VoidCallback? onLangToggle;
  final VoidCallback? onThemeCycle;
  final IconData? themeIcon;

  @override
  State<PlatformAdminShellScreen> createState() => _PlatformAdminShellScreenState();
}

class _PlatformAdminShellScreenState extends State<PlatformAdminShellScreen> with WidgetsBindingObserver {
  String _tab = 'overview';
  bool _loading = true;
  bool _showArchived = false;
  String _searchQuery = '';
  PlatformOverviewModel? _overview;
  List<PlatformShopRecord> _shops = const [];
  List<PaymentRequestModel> _payments = const [];
  List<SignupRequestModel> _signups = const [];
  List<PlatformNotificationModel> _notifications = const [];
  Set<String>? _seenPendingIds;
  Timer? _pollTimer;
  bool _reloadInProgress = false;
  bool _refreshAfterResume = false;
  StreamSubscription<dynamic>? _pushSub;

  // حقول إعدادات المنصة
  final TextEditingController _platformNameCtrl = TextEditingController();
  final TextEditingController _platformDescCtrl = TextEditingController();
  final TextEditingController _supportEmailCtrl = TextEditingController();
  final TextEditingController _monthlyPriceCtrl = TextEditingController();
  final TextEditingController _paymentInstructionsCtrl = TextEditingController();
  final TextEditingController _freeItemsCtrl = TextEditingController();
  final TextEditingController _freeOrdersCtrl = TextEditingController();
  bool _shopCreationEnabled = true;
  bool _savingSettings = false;
  bool _savedBanner = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _reloadAll();
    _initPush();
    _startPolling();
  }

  Future<void> _initPush() async {
    await initializeFirebase();
    if (!mounted) return;
    const push = PlatformPushService();
    push.registerIfPlatformAdmin(widget.api);
    _pushSub = push.listenForegroundAlerts((title, body) {
      SystemSound.play(SystemSoundType.alert);
      HapticFeedback.mediumImpact();
      _showToast('$title — $body');
      _reloadAll(silent: true);
    });
  }

  void _startPolling() {
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 20), (_) => _reloadAll(silent: true));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _startPolling();
      if (_reloadInProgress) {
        _refreshAfterResume = true;
      } else {
        _reloadAll(silent: true);
      }
    } else {
      _refreshAfterResume = false;
      _pollTimer?.cancel();
      _pollTimer = null;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _pollTimer?.cancel();
    _pushSub?.cancel();
    _platformNameCtrl.dispose();
    _platformDescCtrl.dispose();
    _supportEmailCtrl.dispose();
    _monthlyPriceCtrl.dispose();
    _paymentInstructionsCtrl.dispose();
    _freeItemsCtrl.dispose();
    _freeOrdersCtrl.dispose();
    super.dispose();
  }

  Future<void> _reloadAll({bool silent = false}) async {
    if (_reloadInProgress) return;
    _reloadInProgress = true;
    try {
      if (!silent) setState(() => _loading = true);
      final results = await Future.wait<Object>([
        widget.api.fetchPlatformOverview(),
        widget.api.fetchPlatformShops(query: _searchQuery, archived: _showArchived),
        widget.api.fetchPlatformSettings(),
        widget.api.fetchPaymentRequests(),
        widget.api.fetchPlatformNotifications(),
        widget.api.fetchSignupRequests(),
      ]);
      if (!mounted) return;
      final overview = results[0] as PlatformOverviewModel;
      final shops = results[1] as List<PlatformShopRecord>;
      final settings = results[2] as PlatformSettingsModel;
      final payments = results[3] as List<PaymentRequestModel>;
      final notifications = results[4] as List<PlatformNotificationModel>;
      final signups = results[5] as List<SignupRequestModel>;

      final currentPending = <String>{
        ...payments.where((p) => p.status == 'pending').map((p) => 'pay:${p.id}'),
        ...signups.where((r) => r.status == 'pending').map((r) => 'sig:${r.id}'),
        ...notifications.where((n) => n.isUnread).map((n) => 'ntf:${n.id}'),
      };
      if (_seenPendingIds != null && currentPending.difference(_seenPendingIds!).isNotEmpty) {
        SystemSound.play(SystemSoundType.alert);
        HapticFeedback.mediumImpact();
      }
      _seenPendingIds = currentPending;

      if (!silent) {
        _platformNameCtrl.text = settings.platformName;
        _platformDescCtrl.text = settings.platformDescription;
        _supportEmailCtrl.text = settings.supportEmail;
        _monthlyPriceCtrl.text = settings.monthlyPrice.round().toString();
        _paymentInstructionsCtrl.text = settings.paymentInstructions;
        _freeItemsCtrl.text = settings.freeItemLimit.toString();
        _freeOrdersCtrl.text = settings.freeOrderLimit.toString();
      }

      setState(() {
        _overview = overview;
        _shops = shops;
        _payments = payments;
        _signups = signups;
        _notifications = notifications;
        _shopCreationEnabled = settings.shopCreationEnabled;
        _loading = false;
      });
    } finally {
      _reloadInProgress = false;
      if (_refreshAfterResume && mounted) {
        _refreshAfterResume = false;
        unawaited(_reloadAll(silent: true));
      }
    }
  }

  Future<void> _refreshShopsOnly() async {
    final shops = await widget.api.fetchPlatformShops(
      query: _searchQuery,
      archived: _showArchived,
    );
    final overview = await widget.api.fetchPlatformOverview();
    if (!mounted) return;
    setState(() {
      _shops = shops;
      _overview = overview;
    });
  }

  void _showToast(String message, {bool success = true}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Row(
          children: [
            if (success)
              const AnimatedStrokeCheck(
                style: CheckStyle.badge,
                size: 20,
                color: AppleTokens.lightAccent,
              )
            else
              const Icon(Icons.error_outline_rounded, color: Colors.amberAccent, size: 20),
            const SizedBox(width: 10),
            Expanded(child: Text(message, style: const TextStyle(fontWeight: FontWeight.w700))),
          ],
        ),
      ),
    );
  }

  Future<void> _openCreateShopSheet() async {
    final nameCtrl = TextEditingController();
    final slugCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final emailCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    final tablesCtrl = TextEditingController(text: '10');
    String currency = 'EGP';
    bool submitting = false;
    String? sheetError;

    final created = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) {
        final s = widget.strings;
        return StatefulBuilder(
          builder: (ctx, setSheet) {
            return Padding(
              padding: EdgeInsets.fromLTRB(
                20,
                20,
                20,
                MediaQuery.viewInsetsOf(ctx).bottom + 24,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      s.isAr ? 'إنشاء متجر جديد ومالكه' : 'Create New Shop & Owner',
                      style: Theme.of(ctx).textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.w900,
                          ),
                    ),
                    const SizedBox(height: 14),
                    if (sheetError != null)
                      Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AppleTokens.lightDanger.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          sheetError!,
                          style: const TextStyle(
                            color: AppleTokens.lightDanger,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    TextField(
                      controller: nameCtrl,
                      decoration: InputDecoration(
                        labelText: s.isAr ? 'اسم المتجر (مثال: كافيه النيل)' : 'Shop Name',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: slugCtrl,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(
                        labelText: s.isAr ? 'الرابط المختصر slug (مثال: nile-cafe)' : 'Shop Slug',
                      ),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          flex: 2,
                          child: TextField(
                            controller: phoneCtrl,
                            keyboardType: TextInputType.phone,
                            textDirection: TextDirection.ltr,
                            decoration: InputDecoration(
                              labelText: s.isAr ? 'رقم هاتف المتجر' : 'Shop Phone',
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextField(
                            controller: tablesCtrl,
                            keyboardType: TextInputType.number,
                            textDirection: TextDirection.ltr,
                            decoration: InputDecoration(
                              labelText: s.isAr ? 'الطاولات' : 'Tables',
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    LiquidSegmented<String>(
                      value: currency,
                      onChanged: (v) => setSheet(() => currency = v),
                      items: const [
                        LiquidSegmentItem(value: 'EGP', label: 'EGP ج.م'),
                        LiquidSegmentItem(value: 'SAR', label: 'SAR ر.س'),
                        LiquidSegmentItem(value: 'AED', label: 'AED د.إ'),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: emailCtrl,
                      keyboardType: TextInputType.emailAddress,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(
                        labelText: s.isAr ? 'بريد مالك المتجر' : 'Owner Email',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: passCtrl,
                      obscureText: true,
                      textDirection: TextDirection.ltr,
                      decoration: InputDecoration(
                        labelText:
                            s.isAr ? 'كلمة مرور المالك المبدئية (8+ أحرف)' : 'Initial Password',
                      ),
                    ),
                    const SizedBox(height: 16),
                    MorphActionPill(
                      leadingIcon: Icons.add_business_rounded,
                      label: submitting
                          ? '...'
                          : (s.isAr ? 'إنشاء المتجر الآن' : 'Create Shop Now'),
                      enabled: !submitting,
                      onPressed: () async {
                        setSheet(() {
                          submitting = true;
                          sheetError = null;
                        });
                        final res = await widget.api.createPlatformShop(
                          name: nameCtrl.text,
                          slug: slugCtrl.text,
                          phone: phoneCtrl.text,
                          ownerEmail: emailCtrl.text,
                          ownerPassword: passCtrl.text,
                          currency: currency,
                          tableCount: int.tryParse(tablesCtrl.text.trim()) ?? 10,
                        );
                        if (!ctx.mounted) return;
                        if (res.ok) {
                          Navigator.of(ctx).pop(true);
                        } else {
                          setSheet(() {
                            submitting = false;
                            sheetError = res.error;
                          });
                        }
                      },
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    if (created == true) {
      await _refreshShopsOnly();
      _showToast(
        widget.strings.isAr ? 'تم إنشاء المتجر وتوليد طاولاته بنجاح' : 'Shop created successfully',
      );
    }
  }

  Future<void> _handleResetOwnerPassword(PlatformShopRecord shop) async {
    final res = await widget.api.resetShopOwnerPassword(shop.id);
    if (!mounted) return;
    if (!res.ok || res.generatedPassword == null) {
      _showToast(res.error ?? (widget.strings.isAr ? 'تعذر إعادة التعيين' : 'Could not reset'), success: false);
      return;
    }
    final s = widget.strings;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Row(
          children: [
            const KineticIcon(Icons.key_rounded, color: AppleTokens.lightAccent, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                s.isAr ? 'كلمة مرور المالك الجديدة' : 'New Owner Password',
                style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17),
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              s.isAr
                  ? 'تُعرض هذه الكلمة مرة واحدة فقط. انسخها وأرسلها لمالك المتجر (${res.ownerEmail ?? shop.ownerEmail ?? ''}):'
                  : 'Shown once only. Copy and share with the shop owner:',
              style: const TextStyle(fontSize: 13),
            ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              decoration: BoxDecoration(
                color: AppleTokens.lightAccent.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(14),
              ),
              child: SelectableText(
                res.generatedPassword!,
                textAlign: TextAlign.center,
                textDirection: TextDirection.ltr,
                style: const TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 18,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ),
          ],
        ),
        actions: [
          TextButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: res.generatedPassword!));
              if (ctx.mounted) Navigator.of(ctx).pop();
              _showToast(s.isAr ? 'تم نسخ كلمة المرور الجديدة' : 'Password copied');
            },
            icon: const Icon(Icons.copy_rounded, size: 18),
            label: Text(s.isAr ? 'نسخ وإغلاق' : 'Copy & Close'),
          ),
        ],
      ),
    );
  }

  Future<void> _saveSettings() async {
    setState(() {
      _savingSettings = true;
      _savedBanner = false;
    });
    final res = await widget.api.updatePlatformSettings({
      'platform_name': _platformNameCtrl.text.trim(),
      'platform_description': _platformDescCtrl.text.trim(),
      'support_email': _supportEmailCtrl.text.trim(),
      'monthly_price': double.tryParse(_monthlyPriceCtrl.text.trim()) ?? 399,
      'payment_instructions': _paymentInstructionsCtrl.text.trim(),
      'free_item_limit': int.tryParse(_freeItemsCtrl.text.trim()) ?? 50,
      'free_order_limit': int.tryParse(_freeOrdersCtrl.text.trim()) ?? 200,
      'shop_creation_enabled': _shopCreationEnabled,
    });
    if (!mounted) return;
    setState(() {
      _savingSettings = false;
      _savedBanner = res.ok;
    });
    if (res.ok) {
      _showToast(
        widget.strings.isAr ? 'تم حفظ إعدادات المنصة بنجاح' : 'Platform settings saved',
      );
      await _reloadAll();
    } else {
      _showToast(res.error ?? (widget.strings.isAr ? 'تعذر الحفظ' : 'Could not save'), success: false);
    }
  }

  Future<void> _reviewPayment(PaymentRequestModel request, String decision) async {
    final reason = decision == 'rejected' ? (widget.strings.isAr ? 'إثبات غير واضح' : 'Proof is unclear') : null;
    final result = await widget.api.reviewPaymentRequest(request.id, decision, reason: reason);
    if (!mounted) return;
    _showToast(result.ok ? (widget.strings.isAr ? 'تم تحديث طلب الدفع' : 'Payment updated') : (result.error ?? 'تعذر تحديث الطلب'), success: result.ok);
    if (result.ok) await _reloadAll();
  }

  Future<void> _reviewSignup(SignupRequestModel reqItem, String decision) async {
    final s = widget.strings;
    String? customSlug = reqItem.suggestedSlug;
    String? reason;
    if (decision == 'approved') {
      final ctrl = TextEditingController(text: reqItem.suggestedSlug);
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(
            s.isAr ? 'تفعيل حساب «${reqItem.shopName}»' : 'Activate "${reqItem.shopName}"',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                s.isAr
                    ? 'سيدخل المالك بنفس كلمة المرور واسم المستخدم (${reqItem.usernameNormalized}). يمكنك تعديل الرابط المختصر:'
                    : 'Owner will sign in with (${reqItem.usernameNormalized}). Customize slug if needed:',
                style: const TextStyle(fontSize: 13),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: ctrl,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(
                  labelText: s.isAr ? 'الرابط المختصر (slug)' : 'Shop slug',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: Text(s.isAr ? 'إلغاء' : 'Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: Text(s.isAr ? 'قبول وتفعيل' : 'Approve & Activate'),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
      customSlug = ctrl.text.trim().toLowerCase();
    } else {
      reason = s.isAr ? 'تم رفض الطلب من إدارة المنصة' : 'Declined by platform admin';
    }

    final out = await widget.api.reviewSignupRequest(
      reqItem.id,
      decision,
      slug: decision == 'approved' ? customSlug : null,
      reason: reason,
    );
    if (!mounted) return;
    _showToast(
      out.ok
          ? (decision == 'approved'
              ? (s.isAr ? 'تم تفعيل الحساب وإنشاء المتجر بنجاح' : 'Account activated & shop created')
              : (s.isAr ? 'تم رفض الطلب' : 'Request declined'))
          : (out.error ?? 'تعذر معالجة الطلب'),
      success: out.ok,
    );
    if (out.ok) await _reloadAll();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final isDemo = widget.api.isDemoSession;
    final pendingSignups = _signups.where((r) => r.status == 'pending').length;
    final pendingPayments = _payments.where((p) => p.status == 'pending').length;
    final unreadNotifs = _notifications.where((n) => n.isUnread).toList();

    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: !widget.isStandaloneAdminApp,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.isStandaloneAdminApp
                  ? (s.isAr ? 'Z QR Admin · السوبر أدمن' : 'Z QR Admin · Super Admin')
                  : s.platformOwnerPortal,
              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
            ),
            Text(
              isDemo
                  ? (s.isAr ? 'وضع المعاينة التفاعلية' : 'Interactive Demo')
                  : widget.api.baseUrl.replaceFirst('https://', ''),
              style: const TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: AppleTokens.lightAccent,
              ),
            ),
          ],
        ),
        backgroundColor: Colors.transparent,
        actions: [
          if (widget.onThemeCycle != null)
            IconButton(
              tooltip: s.isAr ? 'تبديل المظهر' : 'Theme',
              onPressed: widget.onThemeCycle,
              icon: Icon(widget.themeIcon ?? Icons.brightness_auto_rounded),
            ),
          if (widget.onLangToggle != null)
            TextButton(
              onPressed: widget.onLangToggle,
              child: Text(
                s.isAr ? 'EN' : 'ع',
                style: const TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          IconButton(
            tooltip: s.isAr ? 'تحديث' : 'Refresh',
            onPressed: _reloadAll,
            icon: const Icon(Icons.refresh_rounded),
          ),
          IconButton(
            tooltip: s.isAr ? 'تسجيل الخروج' : 'Logout',
            onPressed: () async {
              await widget.api.logout();
              if (widget.onLoggedOut != null) {
                widget.onLoggedOut!();
              } else if (context.mounted) {
                Navigator.of(context).pop();
              }
            },
            icon: const Icon(Icons.logout_rounded),
          ),
        ],
      ),
      body: Column(
        children: [
          if (unreadNotifs.isNotEmpty || pendingSignups > 0 || pendingPayments > 0)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 2, 14, 8),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: AppleTokens.lightAccent.withValues(alpha: 0.11),
                  borderRadius: BorderRadius.circular(18),
                  border: Border.all(color: AppleTokens.lightAccent.withValues(alpha: 0.3)),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.notifications_active_rounded, color: AppleTokens.lightAccent, size: 20),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            unreadNotifs.isNotEmpty
                                ? unreadNotifs.first.title
                                : (s.isAr ? 'شريط إشعارات المنصة' : 'Platform Alerts'),
                            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12),
                          ),
                          Text(
                            unreadNotifs.isNotEmpty
                                ? unreadNotifs.first.body
                                : (s.isAr
                                    ? 'حسابات بانتظار التفعيل: $pendingSignups · دفعات معلقة: $pendingPayments'
                                    : 'Pending signups: $pendingSignups · Pending payments: $pendingPayments'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 11),
                          ),
                        ],
                      ),
                    ),
                    if (pendingSignups > 0)
                      TextButton(
                        onPressed: () => setState(() => _tab = 'signups'),
                        child: Text(
                          s.isAr ? 'الحسابات ($pendingSignups)' : 'Signups ($pendingSignups)',
                          style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12),
                        ),
                      ),
                    if (unreadNotifs.isNotEmpty)
                      IconButton(
                        tooltip: s.isAr ? 'تمت القراءة' : 'Mark read',
                        icon: const Icon(Icons.done_all_rounded, size: 18),
                        onPressed: () async {
                          await widget.api.markAllPlatformNotificationsRead();
                          await _reloadAll(silent: true);
                        },
                      ),
                  ],
                ),
              ),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 4, 14, 10),
            child: LiquidSegmented<String>(
              value: _tab,
              onChanged: (v) => setState(() => _tab = v),
              items: [
                LiquidSegmentItem(
                  value: 'overview',
                  icon: Icons.space_dashboard_rounded,
                  label: s.overviewTab,
                ),
                LiquidSegmentItem(
                  value: 'signups',
                  icon: Icons.person_add_alt_1_rounded,
                  label: pendingSignups > 0 ? '${s.signupsTab} ($pendingSignups)' : s.signupsTab,
                ),
                LiquidSegmentItem(
                  value: 'shops',
                  icon: Icons.store_mall_directory_rounded,
                  label: s.shopsTab,
                ),
                LiquidSegmentItem(
                  value: 'payments',
                  icon: Icons.payments_rounded,
                  label: pendingPayments > 0
                      ? '${s.isAr ? 'الدفع' : 'Pay'} ($pendingPayments)'
                      : (s.isAr ? 'الدفع' : 'Payments'),
                ),
                LiquidSegmentItem(
                  value: 'settings',
                  icon: Icons.tune_rounded,
                  label: s.settingsTab,
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading && _overview == null
                ? const QmSkeletonList()
                : switch (_tab) {
                    'overview' => _buildOverviewTab(s),
                    'signups' => _buildSignupsTab(s),
                    'shops' => _buildShopsTab(s),
                    'payments' => _buildPaymentsTab(s),
                    _ => _buildSettingsTab(s),
                  },
          ),
        ],
      ),
    );
  }

  Widget _buildSignupsTab(AppStrings s) {
    return RefreshIndicator(
      onRefresh: _reloadAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
        children: [
          Text(
            s.isAr ? 'طلبات تسجيل الحسابات الجديدة' : 'New Cafe Account Requests',
            style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 4),
          Text(
            s.isAr
                ? 'طلبات العملاء المسجلة بالبريد الإلكتروني أو رقم الهاتف مع كلمة مرور مشفرة جاهزة للتفعيل الفوري.'
                : 'Visitor signup requests via email or phone number, ready for one-tap activation.',
            style: const TextStyle(fontSize: 12, color: Colors.grey),
          ),
          const SizedBox(height: 12),
          if (_signups.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 28),
              child: Center(
                child: Text(
                  s.isAr ? 'لا توجد طلبات تسجيل حسابات حاليًا.' : 'No signup requests yet.',
                  style: const TextStyle(color: Colors.grey, fontWeight: FontWeight.w700),
                ),
              ),
            )
          else
            ..._signups.map((reqItem) {
              final pending = reqItem.status == 'pending';
              final kindLabel = reqItem.identifierKind == 'phone'
                  ? (s.isAr ? 'هاتف' : 'Phone')
                  : (s.isAr ? 'بريد' : 'Email');
              final statusLabel = reqItem.status == 'pending'
                  ? (s.isAr ? 'قيد المراجعة' : 'Pending')
                  : reqItem.status == 'approved'
                      ? (s.isAr ? 'تم التفعيل' : 'Approved')
                      : (s.isAr ? 'مرفوض' : 'Rejected');
              return Card(
                margin: const EdgeInsets.only(bottom: 10),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              reqItem.shopName,
                              style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: pending
                                  ? Colors.amber.withValues(alpha: 0.16)
                                  : (reqItem.status == 'approved'
                                      ? Colors.green.withValues(alpha: 0.16)
                                      : Colors.red.withValues(alpha: 0.14)),
                              borderRadius: BorderRadius.circular(99),
                            ),
                            child: Text(
                              statusLabel,
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      SelectableText(
                        '$kindLabel: ${reqItem.usernameNormalized}',
                        textDirection: TextDirection.ltr,
                        style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700, fontSize: 12),
                      ),
                      if (reqItem.createdSlug != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(
                            '/${reqItem.createdSlug}',
                            textDirection: TextDirection.ltr,
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                              color: AppleTokens.lightAccent,
                            ),
                          ),
                        ),
                      if (reqItem.rejectionReason != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(
                            reqItem.rejectionReason!,
                            style: const TextStyle(fontSize: 12, color: Colors.red),
                          ),
                        ),
                      if (pending) ...[
                        const SizedBox(height: 10),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            TextButton(
                              onPressed: () => _reviewSignup(reqItem, 'rejected'),
                              child: Text(s.isAr ? 'رفض' : 'Reject'),
                            ),
                            const SizedBox(width: 8),
                            FilledButton.icon(
                              onPressed: () => _reviewSignup(reqItem, 'approved'),
                              icon: const Icon(Icons.check_circle_outline_rounded, size: 17),
                              label: Text(s.isAr ? 'قبول وتفعيل' : 'Approve'),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildPaymentsTab(AppStrings s) {
    return RefreshIndicator(
      onRefresh: _reloadAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
        children: [
          Text(s.isAr ? 'صندوق إشعارات المنصة' : 'Platform notification inbox', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          if (_notifications.isEmpty)
            Text(s.isAr ? 'لا توجد إشعارات جديدة.' : 'No notifications.', style: const TextStyle(color: Colors.grey))
          else
            ..._notifications.take(5).map((n) => Card(child: ListTile(leading: const Icon(Icons.notifications_active_rounded), title: Text(n.title, style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: Text(n.body)))),
          const SizedBox(height: 18),
          Text(s.isAr ? 'طلبات الدفع' : 'Payment requests', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
          const SizedBox(height: 8),
          if (_payments.isEmpty)
            Text(s.isAr ? 'لا توجد طلبات دفع.' : 'No payment requests.', style: const TextStyle(color: Colors.grey))
          else
            ..._payments.map((request) {
              final pending = request.status == 'pending';
              final label = request.status == 'pending' ? (s.isAr ? 'جارٍ التحقق' : 'Pending') : request.status == 'approved' ? (s.isAr ? 'مقبول' : 'Approved') : (s.isAr ? 'مرفوض' : 'Rejected');
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${request.shopId} · ${request.amount.round()} ${request.currency}', style: const TextStyle(fontWeight: FontWeight.w900)),
                    const SizedBox(height: 4),
                    Text('${request.proofFilename} · $label'),
                    if (request.rejectionReason != null) Text(request.rejectionReason!, style: const TextStyle(color: Colors.red)),
                    if (pending) Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                      TextButton(onPressed: () => _reviewPayment(request, 'rejected'), child: Text(s.isAr ? 'رفض' : 'Reject')),
                      FilledButton(onPressed: () => _reviewPayment(request, 'approved'), child: Text(s.isAr ? 'قبول وتفعيل' : 'Approve & activate')),
                    ]),
                  ]),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildOverviewTab(AppStrings s) {
    final ov = _overview!;
    final kpis = <({String label, num value, IconData icon, Color tint})>[
      (
        label: s.isAr ? 'إجمالي المتاجر' : 'Total Shops',
        value: ov.shopsTotal,
        icon: Icons.storefront_rounded,
        tint: AppleTokens.lightAccent,
      ),
      (
        label: s.isAr ? 'خطة Pro المدفوعة' : 'Pro Plan Shops',
        value: ov.shopsPro,
        icon: Icons.workspace_premium_rounded,
        tint: const Color(0xFF0EA5E9),
      ),
      (
        label: s.isAr ? 'متاجر نشطة' : 'Active Shops',
        value: ov.shopsActive,
        icon: Icons.verified_rounded,
        tint: AppleTokens.lightAccent,
      ),
      (
        label: s.isAr ? 'فترة تجريبية' : 'Trial Shops',
        value: ov.shopsTrial,
        icon: Icons.hourglass_top_rounded,
        tint: const Color(0xFFF59E0B),
      ),
      (
        label: s.isAr ? 'طلبات اليوم' : 'Orders Today',
        value: ov.ordersToday,
        icon: Icons.receipt_long_rounded,
        tint: const Color(0xFF8B5CF6),
      ),
      (
        label: s.isAr ? 'طلبات الشهر' : 'Monthly Orders',
        value: ov.ordersMonth,
        icon: Icons.insights_rounded,
        tint: const Color(0xFFEC4899),
      ),
    ];

    return RefreshIndicator(
      onRefresh: _reloadAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 32),
        children: [
          GsapReveal(
            index: 0,
            totalCount: 4,
            child: LiquidGlassSurface(
              floating: true,
              borderRadius: BorderRadius.circular(26),
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 42,
                        height: 42,
                        decoration: BoxDecoration(
                          color: AppleTokens.lightAccent.withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: const KineticIcon(
                          Icons.account_balance_wallet_rounded,
                          color: AppleTokens.lightAccent,
                          size: 22,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              s.isAr
                                  ? 'الإيراد الشهري المتكرر المتوقع (MRR)'
                                  : 'Estimated Monthly Recurring Revenue (MRR)',
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 2),
                            RollingNumberText(
                              value: ov.mrrEstimate,
                              suffix: s.isAr ? ' ج.م / شهر' : ' EGP / mo',
                              style: const TextStyle(
                                fontSize: 26,
                                fontWeight: FontWeight.w900,
                                color: AppleTokens.lightAccent,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  MorphActionPill(
                    leadingIcon: Icons.add_business_rounded,
                    label: s.isAr ? 'إضافة متجر جديد للمنصة' : 'Add New Shop to Platform',
                    onPressed: _openCreateShopSheet,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: kpis.length,
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 1.48,
            ),
            itemBuilder: (context, idx) {
              final item = kpis[idx];
              return GsapReveal(
                index: idx + 1,
                totalCount: kpis.length + 1,
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Row(
                          children: [
                            Container(
                              width: 32,
                              height: 32,
                              decoration: BoxDecoration(
                                color: item.tint.withValues(alpha: 0.14),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Icon(item.icon, size: 18, color: item.tint),
                            ),
                            const Spacer(),
                            RollingNumberText(
                              value: item.value.toDouble(),
                              style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900),
                            ),
                          ],
                        ),
                        Text(
                          item.label,
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildShopsTab(AppStrings s) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 10),
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      onChanged: (val) {
                        _searchQuery = val;
                        _refreshShopsOnly();
                      },
                      decoration: InputDecoration(
                        prefixIcon: const Icon(Icons.search_rounded),
                        hintText: s.isAr
                            ? 'ابحث بالاسم أو المعرّف أو البريد…'
                            : 'Search name, slug, or owner email…',
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  FilledButton.icon(
                    onPressed: _openCreateShopSheet,
                    icon: const Icon(Icons.add_rounded),
                    label: Text(s.isAr ? 'متجر جديد' : 'New Shop'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              LiquidSegmented<bool>(
                value: _showArchived,
                onChanged: (arch) {
                  setState(() => _showArchived = arch);
                  _refreshShopsOnly();
                },
                items: [
                  LiquidSegmentItem(
                    value: false,
                    icon: Icons.storefront_rounded,
                    label: s.isAr ? 'المتاجر الحالية' : 'Active List',
                  ),
                  LiquidSegmentItem(
                    value: true,
                    icon: Icons.inventory_2_outlined,
                    label: s.isAr ? 'الأرشيف' : 'Archived',
                  ),
                ],
              ),
            ],
          ),
        ),
        Expanded(
          child: _shops.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(28),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const KineticIcon(
                          Icons.store_mall_directory_outlined,
                          size: 46,
                          color: AppleTokens.lightAccent,
                        ),
                        const SizedBox(height: 10),
                        Text(
                          s.isAr
                              ? 'لا توجد متاجر مطابقة حاليًا — اضغط «متجر جديد» لإنشاء أول متجر'
                              : 'No shops yet — tap "New Shop" to create the first shop',
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 28),
                  itemCount: _shops.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 12),
                  itemBuilder: (context, idx) {
                    final shop = _shops[idx];
                    final isPro = shop.plan == 'pro';
                    return Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        shop.name,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w900,
                                          fontSize: 16,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '/${shop.slug} · ${shop.ownerEmail ?? '—'} · ${shop.tableCount} ${s.tableLabel}',
                                        style: const TextStyle(fontSize: 12),
                                      ),
                                    ],
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: isPro
                                        ? AppleTokens.lightAccent.withValues(alpha: 0.14)
                                        : Colors.grey.withValues(alpha: 0.16),
                                    borderRadius: BorderRadius.circular(99),
                                  ),
                                  child: Text(
                                    isPro ? 'PRO' : 'FREE',
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w900,
                                      color: isPro ? AppleTokens.lightAccent : null,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                FilledButton.tonalIcon(
                                  onPressed: () async {
                                    final res = await widget.api.markShopPaid(shop.id, months: 1);
                                    if (res.ok) {
                                      await _refreshShopsOnly();
                                      _showToast(
                                        s.isAr
                                            ? 'تم تفعيل الاشتراك لشهر إضافي (${res.invoiceNumber ?? 'PAID'})'
                                            : 'Marked paid (+1 month)',
                                      );
                                    } else {
                                      _showToast(res.error ?? (widget.strings.isAr ? 'خطأ' : 'Something went wrong'), success: false);
                                    }
                                  },
                                  icon: const Icon(Icons.payments_rounded, size: 17),
                                  label: Text(s.isAr ? 'تم الدفع (+شهر)' : 'Mark Paid (+1m)'),
                                ),
                                OutlinedButton.icon(
                                  onPressed: () async {
                                    final nextPlan = isPro ? 'free' : 'pro';
                                    final ok = await widget.api.setShopPlan(shop.id, nextPlan);
                                    if (ok) {
                                      await _refreshShopsOnly();
                                      _showToast(
                                        s.isAr
                                            ? 'تم تحويل الخطة إلى ${nextPlan.toUpperCase()}'
                                            : 'Switched plan to ${nextPlan.toUpperCase()}',
                                      );
                                    }
                                  },
                                  icon: const Icon(Icons.swap_horiz_rounded, size: 17),
                                  label: Text(isPro ? (widget.strings.isAr ? 'إلى FREE' : 'Downgrade to FREE') : (widget.strings.isAr ? 'ترقية PRO' : 'Upgrade to PRO')),
                                ),
                                OutlinedButton.icon(
                                  onPressed: () async {
                                    final nextLocked = !shop.locked;
                                    final ok = await widget.api.setShopLocked(shop.id, nextLocked);
                                    if (ok) {
                                      await _refreshShopsOnly();
                                      _showToast(
                                        nextLocked
                                            ? (s.isAr ? 'تم إيقاف المتجر مؤقتًا' : 'Shop locked')
                                            : (s.isAr ? 'تم فتح المتجر' : 'Shop unlocked'),
                                      );
                                    }
                                  },
                                  icon: Icon(
                                    shop.locked ? Icons.lock_open_rounded : Icons.lock_outline_rounded,
                                    size: 17,
                                  ),
                                  label: Text(
                                    shop.locked
                                        ? (s.isAr ? 'إلغاء القفل' : 'Unlock')
                                        : (s.isAr ? 'قفل مؤقت' : 'Lock'),
                                  ),
                                ),
                                OutlinedButton.icon(
                                  onPressed: () => _handleResetOwnerPassword(shop),
                                  icon: const Icon(Icons.key_rounded, size: 17),
                                  label: Text(s.isAr ? 'كلمة مرور المالك' : 'Reset Password'),
                                ),
                                TextButton.icon(
                                  onPressed: () async {
                                    final nextArch = !shop.archived;
                                    final ok = await widget.api.setShopArchived(shop.id, nextArch);
                                    if (ok) {
                                      await _refreshShopsOnly();
                                      _showToast(
                                        nextArch
                                            ? (s.isAr ? 'نُقل المتجر للأرشيف' : 'Shop archived')
                                            : (s.isAr ? 'تمت استعادة المتجر' : 'Shop restored'),
                                      );
                                    }
                                  },
                                  icon: Icon(
                                    shop.archived ? Icons.restore_rounded : Icons.archive_outlined,
                                    size: 17,
                                  ),
                                  label: Text(
                                    shop.archived
                                        ? (s.isAr ? 'استعادة' : 'Restore')
                                        : (s.isAr ? 'أرشفة' : 'Archive'),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _buildSettingsTab(AppStrings s) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 32),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  s.isAr ? 'هوية المنصة والتسعير الشهري' : 'Platform Identity & Pricing',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w900,
                      ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: _platformNameCtrl,
                  decoration: InputDecoration(
                    labelText: s.isAr ? 'اسم المنصة' : 'Platform Name',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _platformDescCtrl,
                  decoration: InputDecoration(
                    labelText: s.isAr ? 'وصف المنصة المختصر' : 'Platform Description',
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _monthlyPriceCtrl,
                        keyboardType: TextInputType.number,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'اشتراك Pro الشهري' : 'Monthly Pro Price',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _supportEmailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'بريد الدعم' : 'Support Email',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _paymentInstructionsCtrl,
                  maxLines: 3,
                  decoration: InputDecoration(
                    labelText: s.isAr
                        ? 'تعليمات التحويل والدفع (InstaPay / المحفظة)'
                        : 'Payment Instructions',
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  s.isAr ? 'حدود الخطة المجانية والحوكمة' : 'Free Tier Limits & Governance',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w900,
                      ),
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _freeItemsCtrl,
                        keyboardType: TextInputType.number,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'حد أصناف الخطة المجانية' : 'Free Item Limit',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextField(
                        controller: _freeOrdersCtrl,
                        keyboardType: TextInputType.number,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'حد الطلبات الشهري المجاني' : 'Free Monthly Orders',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        s.isAr
                            ? 'السماح بإنشاء متاجر جديدة على المنصة'
                            : 'Allow creating new shops on platform',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    StretchSwitch(
                      value: _shopCreationEnabled,
                      onChanged: (v) => setState(() => _shopCreationEnabled = v),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 18),
        if (_savedBanner)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const AnimatedStrokeCheck(style: CheckStyle.badge, size: 20),
                const SizedBox(width: 8),
                Text(
                  s.isAr ? 'تم حفظ التعديلات على الخادم' : 'Changes saved',
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    color: AppleTokens.lightAccent,
                  ),
                ),
              ],
            ),
          ),
        MorphActionPill(
          leadingIcon: Icons.save_rounded,
          label: _savingSettings
              ? '...'
              : (s.isAr ? 'حفظ إعدادات المنصة' : 'Save Platform Settings'),
          enabled: !_savingSettings,
          onPressed: _saveSettings,
        ),
      ],
    );
  }
}
