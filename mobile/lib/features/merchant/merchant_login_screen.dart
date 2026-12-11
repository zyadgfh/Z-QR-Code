import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import '../admin/platform_admin_shell_screen.dart';
import 'force_change_password_screen.dart';
import 'merchant_shell_screen.dart';
import 'password_recovery_screen.dart';

class MerchantLoginScreen extends StatefulWidget {
  const MerchantLoginScreen({
    super.key,
    required this.api,
    required this.strings,
    this.initialRole = 'merchant',
    this.lockRole = false,
    this.isStandaloneAdminApp = false,
    this.onAuthenticated,
    this.onLangToggle,
    this.onThemeCycle,
    this.themeIcon,
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String initialRole; // 'merchant' | 'platform_admin'
  final bool lockRole;
  final bool isStandaloneAdminApp;
  final ValueChanged<String>? onAuthenticated;
  final VoidCallback? onLangToggle;
  final VoidCallback? onThemeCycle;
  final IconData? themeIcon;

  @override
  State<MerchantLoginScreen> createState() => _MerchantLoginScreenState();
}

enum _AuthStage { credentials, challenge2Fa, setup2Fa }

class _MerchantLoginScreenState extends State<MerchantLoginScreen> {
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _passCtrl = TextEditingController();
  final TextEditingController _totpCtrl = TextEditingController();

  late String _roleTab;
  _AuthStage _stage = _AuthStage.credentials;
  String? _pendingMfaToken;
  String _resolvedRole = 'owner';
  String? _setupSecret;
  bool? _adminExistsOnServer;
  bool _bootstrapMode = false;
  bool _obscurePass = true;
  bool _rememberSession = false;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _roleTab = widget.initialRole == 'platform_admin' ? 'platform_admin' : 'merchant';
    if (_roleTab == 'platform_admin') {
      _probeAdminExists();
    }
  }

  Future<void> _probeAdminExists() async {
    final exists = await widget.api.checkAdminExists();
    if (!mounted) return;
    setState(() {
      _adminExistsOnServer = exists;
      if (exists == false) _bootstrapMode = true;
    });
  }

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    _totpCtrl.dispose();
    super.dispose();
  }

  Future<void> _navigateForRole(String role) async {
    if (!mounted) return;
    final s = widget.strings;
    if (widget.lockRole) {
      if (widget.initialRole == 'platform_admin' && role != 'platform_admin') {
        await widget.api.logout();
        if (!mounted) return;
        setState(() {
          _stage = _AuthStage.credentials;
          _error = s.isAr
              ? 'هذا التطبيق مخصص حصريًا للسوبر أدمن (إدارة المنصة)'
              : 'This app is exclusively for the Platform Super Admin';
        });
        return;
      }
      if (widget.initialRole != 'platform_admin' && role == 'platform_admin') {
        await widget.api.logout();
        if (!mounted) return;
        setState(() {
          _stage = _AuthStage.credentials;
          _error = s.isAr
              ? 'حساب السوبر أدمن يعمل عبر تطبيق Z QR Admin المخصص فقط'
              : 'Please sign in using the dedicated Z QR Admin app';
        });
        return;
      }
    }

    // BUG-02: كلمة مرور مؤقتة أعاد المالك/الأدمن تعيينها ← تغيير إجباري قبل اللوحة
    final canContinue = await ForceChangePasswordScreen.guard(context, widget.api, s);
    if (!mounted) return;
    if (!canContinue) {
      setState(() {
        _stage = _AuthStage.credentials;
        _passCtrl.clear();
        _error = null;
      });
      return;
    }

    if (_rememberSession) {
      await widget.api.rememberCurrentSession();
      if (!mounted) return;
    }

    if (widget.onAuthenticated != null) {
      widget.onAuthenticated!(role);
      return;
    }

    final Widget destination = role == 'platform_admin'
        ? PlatformAdminShellScreen(
            api: widget.api,
            strings: widget.strings,
            isStandaloneAdminApp: widget.isStandaloneAdminApp,
          )
        : MerchantShellScreen(api: widget.api, strings: widget.strings, role: role);
    await Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(builder: (_) => destination),
    );
  }

  Future<void> _beginMandatory2FaSetup(String role) async {
    setState(() {
      _loading = true;
      _error = null;
      _resolvedRole = role;
    });
    final setup = await widget.api.start2FaSetup();
    if (!mounted) return;
    setState(() {
      _loading = false;
      if (setup.secret != null && setup.secret!.isNotEmpty) {
        _setupSecret = setup.secret;
        _totpCtrl.clear();
        _stage = _AuthStage.setup2Fa;
      } else {
        _error = setup.error;
      }
    });
    if (setup.secret == null && setup.error == null) {
      await _navigateForRole(role);
    }
  }

  Future<void> _submitCredentials() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    final LoginResult res = (_roleTab == 'platform_admin' && _bootstrapMode)
        ? await widget.api.bootstrapFirstAdmin(
            email: _emailCtrl.text.trim(),
            password: _passCtrl.text,
          )
        : await widget.api.loginPortal(
            email: _emailCtrl.text.trim(),
            password: _passCtrl.text,
          );

    if (!mounted) return;
    setState(() => _loading = false);

    if (res.requires2Fa && res.mfaToken != null) {
      setState(() {
        _pendingMfaToken = res.mfaToken;
        _resolvedRole = res.role;
        _totpCtrl.clear();
        _stage = _AuthStage.challenge2Fa;
      });
      return;
    }

    if (!res.ok) {
      setState(() => _error = res.error ?? (widget.strings.isAr ? 'فشل تسجيل الدخول' : 'Sign-in failed'));
      return;
    }

    if (res.needsMfaSetup) {
      await _beginMandatory2FaSetup(res.role);
      return;
    }

    await _navigateForRole(res.role);
  }

  Future<void> _submit2FaChallenge() async {
    final mfaTok = _pendingMfaToken;
    if (mfaTok == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.verify2FaChallenge(
      mfaToken: mfaTok,
      code: _totpCtrl.text.trim(),
      emailHint: _emailCtrl.text.trim(),
    );
    if (!mounted) return;
    setState(() => _loading = false);
    if (!res.ok) {
      setState(() => _error = res.error ?? (widget.strings.isAr ? 'رمز التحقق غير صحيح' : 'Invalid verification code'));
      return;
    }
    await _navigateForRole(res.role);
  }

  Future<void> _submit2FaSetupVerify() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.confirm2FaSetup(_totpCtrl.text.trim());
    if (!mounted) return;
    setState(() => _loading = false);
    if (!res.ok) {
      setState(() => _error = res.error ?? (widget.strings.isAr ? 'رمز التأكيد غير صحيح' : 'Invalid confirmation code'));
      return;
    }
    if (res.recoveryCodes.isNotEmpty && mounted) {
      final s = widget.strings;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(
            s.isAr ? 'احتفظ برموز الاسترداد الاحتياطية' : 'Save Your Recovery Codes',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17),
          ),
          content: SelectableText(
            res.recoveryCodes.join('\n'),
            textDirection: TextDirection.ltr,
            style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w800),
          ),
          actions: [
            TextButton.icon(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: res.recoveryCodes.join('\n')));
                if (ctx.mounted) Navigator.of(ctx).pop();
              },
              icon: const Icon(Icons.copy_rounded, size: 18),
              label: Text(s.isAr ? 'نسخ والمتابعة' : 'Copy & Continue'),
            ),
          ],
        ),
      );
    }
    await _navigateForRole(_resolvedRole);
  }

  Future<void> _quickDemoSignIn() async {
    final targetRole = _roleTab == 'platform_admin' ? 'platform_admin' : 'owner';
    await widget.api.logout();
    await widget.api.activateInstantDemoSession(targetRole);
    await _navigateForRole(targetRole);
  }

  Future<void> _openEndpointDialog() async {
    final s = widget.strings;
    final ctrl = TextEditingController(text: widget.api.baseUrl);
    String? urlErr;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(
            s.isAr ? 'عنوان خادم المنصة (API)' : 'Platform Server URL',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17),
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: ctrl,
                textDirection: TextDirection.ltr,
                decoration: const InputDecoration(
                  hintText: 'https://z-qr-menu.vercel.app',
                ),
              ),
              if (urlErr != null) ...[
                const SizedBox(height: 8),
                Text(
                  urlErr!,
                  style: const TextStyle(color: AppleTokens.lightDanger, fontSize: 12),
                ),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: Text(s.isAr ? 'إلغاء' : 'Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  await widget.api.setCustomBaseUrl(ctrl.text);
                  if (ctx.mounted) Navigator.of(ctx).pop();
                  if (_roleTab == 'platform_admin') {
                    await _probeAdminExists();
                  }
                  if (mounted) setState(() {});
                } catch (e) {
                  setDlg(() => urlErr = '$e');
                }
              },
              child: Text(s.isAr ? 'حفظ' : 'Save'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    final isPlatformTab = _roleTab == 'platform_admin';

    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: !widget.isStandaloneAdminApp,
        backgroundColor: Colors.transparent,
        title: widget.isStandaloneAdminApp
            ? Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 30,
                    height: 30,
                    decoration: BoxDecoration(
                      color: AppleTokens.lightAccent,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: const Icon(Icons.shield_rounded, color: Colors.white, size: 17),
                  ),
                  const SizedBox(width: 8),
                  const Text(
                    'Z QR Admin',
                    style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16),
                  ),
                ],
              )
            : null,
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
                s.isAr ? 'EN' : 'عربي',
                style: const TextStyle(fontWeight: FontWeight.w900),
              ),
            ),
          IconButton(
            tooltip: s.isAr ? 'إعداد رابط الخادم' : 'Server URL',
            onPressed: _openEndpointDialog,
            icon: const Icon(Icons.dns_rounded),
          ),
        ],
      ),
      body: AmbientGlassBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: LiquidGlassSurface(
                floating: true,
                borderRadius: BorderRadius.circular(28),
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_stage == _AuthStage.credentials && !widget.lockRole) ...[
                      LiquidSegmented<String>(
                        value: _roleTab,
                        onChanged: (next) {
                          setState(() {
                            _roleTab = next;
                            _error = null;
                          });
                          if (next == 'platform_admin' && _adminExistsOnServer == null) {
                            _probeAdminExists();
                          }
                        },
                        items: [
                          LiquidSegmentItem(
                            value: 'merchant',
                            icon: Icons.storefront_rounded,
                            label: s.roleMerchantTab,
                          ),
                          LiquidSegmentItem(
                            value: 'platform_admin',
                            icon: Icons.admin_panel_settings_rounded,
                            label: s.rolePlatformTab,
                          ),
                        ],
                      ),
                      const SizedBox(height: 18),
                    ],
                    Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        KineticIcon(
                          isPlatformTab
                              ? Icons.admin_panel_settings_rounded
                              : Icons.storefront_rounded,
                          color: AppleTokens.lightAccent,
                          size: 24,
                        ),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            isPlatformTab ? s.platformLoginTitle : s.loginTitle,
                            textAlign: TextAlign.center,
                            style: Theme.of(context)
                                .textTheme
                                .headlineMedium
                                ?.copyWith(fontSize: 21),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      isPlatformTab ? s.platformOwnerSubtitle : s.loginSubtitle,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 12),
                    ),
                    const SizedBox(height: 16),
                    if (_error != null)
                      Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AppleTokens.lightDanger.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          _error!,
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: AppleTokens.lightDanger,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    if (_stage == _AuthStage.credentials) ...[
                      if (isPlatformTab && _adminExistsOnServer == false)
                        Container(
                          margin: const EdgeInsets.only(bottom: 12),
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: AppleTokens.lightAccent.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Text(
                            s.isAr
                                ? 'هذا الخادم جديد بلا مالك منصة بعد — أنشئ حساب المالك الأول الآن (كلمة مرور 10+ أحرف).'
                                : 'No platform owner exists yet on this server — create the first super-admin (10+ chars password).',
                            textAlign: TextAlign.center,
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                          ),
                        ),
                      TextField(
                        controller: _emailCtrl,
                        keyboardType: TextInputType.text,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: isPlatformTab ? s.email : s.emailOrPhone,
                          hintText: isPlatformTab ? 'admin@platform.app' : 'owner@cafe.com / 01012345678',
                          prefixIcon: const Icon(Icons.alternate_email_rounded),
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _passCtrl,
                        obscureText: _obscurePass,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(
                          labelText: s.password,
                          prefixIcon: const Icon(Icons.lock_outline_rounded),
                          suffixIcon: IconButton(
                            tooltip: _obscurePass ? s.showPassword : s.hidePassword,
                            onPressed: () => setState(() => _obscurePass = !_obscurePass),
                            icon: Icon(
                              _obscurePass
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined,
                            ),
                          ),
                        ),
                      ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: _rememberSession,
                        onChanged: _loading ? null : (value) => setState(() => _rememberSession = value ?? false),
                        title: Text(s.isAr ? 'البقاء مسجلاً على هذا الجهاز' : 'Stay signed in on this device'),
                        subtitle: Text(s.isAr ? 'لا يتم حفظ كلمة المرور' : 'Your password is not saved'),
                        controlAffinity: ListTileControlAffinity.leading,
                      ),
                      const SizedBox(height: 8),
                      MorphActionPill(
                        leadingIcon: Icons.login_rounded,
                        label: _loading
                            ? '...'
                            : (isPlatformTab && _bootstrapMode
                                ? (s.isAr ? 'إنشاء حساب مالك المنصة' : 'Initialize Platform Owner')
                                : s.signIn),
                        enabled: !_loading,
                        onPressed: _submitCredentials,
                      ),
                      if (!(isPlatformTab && _bootstrapMode))
                        TextButton(
                          onPressed: _loading
                              ? null
                              : () => Navigator.of(context).push<bool>(
                                    MaterialPageRoute<bool>(
                                      builder: (_) => PasswordRecoveryScreen(
                                        api: widget.api,
                                        strings: widget.strings,
                                        initialIdentifier: _emailCtrl.text.trim(),
                                      ),
                                    ),
                                  ),
                          child: Text(
                            s.isAr ? 'نسيت كلمة السر؟' : 'Forgot password?',
                            style: const TextStyle(fontWeight: FontWeight.w800),
                          ),
                        ),
                      const SizedBox(height: 10),
                      TextButton.icon(
                        onPressed: _loading ? null : _quickDemoSignIn,
                        icon: const Icon(Icons.bolt_rounded),
                        label: Text(
                          isPlatformTab ? s.demoPlatformFill : s.demoFillOwner,
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ] else if (_stage == _AuthStage.challenge2Fa) ...[
                      Text(
                        s.isAr
                            ? 'أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادق أو أحد رموز الاسترداد الاحتياطية:'
                            : 'Enter the 6-digit authenticator code or a recovery code:',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _totpCtrl,
                        textDirection: TextDirection.ltr,
                        textAlign: TextAlign.center,
                        decoration: InputDecoration(labelText: s.twoFactorCode),
                      ),
                      const SizedBox(height: 18),
                      MorphActionPill(
                        leadingIcon: Icons.verified_user_rounded,
                        label: _loading ? '...' : s.verify,
                        enabled: !_loading,
                        onPressed: _submit2FaChallenge,
                      ),
                      TextButton(
                        onPressed: () => setState(() {
                          _stage = _AuthStage.credentials;
                          _error = null;
                        }),
                        child: Text(s.isAr ? 'رجوع لتغيير الحساب' : 'Back to Sign In'),
                      ),
                    ] else ...[
                      Text(
                        s.isAr
                            ? 'يتطلب الخادم تفعيل التحقق بخطوتين (2FA) لحساب الإدارة. انسخ المفتاح السري التالي إلى تطبيق المصادق (Google Authenticator / كلمات مرور آبل) ثم أدخل الرمز المكوّن من 6 أرقام:'
                            : '2FA is mandatory for admin accounts. Copy this setup key into your Authenticator app, then enter the 6-digit code:',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: AppleTokens.lightAccent.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: SelectableText(
                                _setupSecret ?? '',
                                textDirection: TextDirection.ltr,
                                style: const TextStyle(
                                  fontFamily: 'monospace',
                                  fontWeight: FontWeight.w900,
                                  fontSize: 14,
                                ),
                              ),
                            ),
                            IconButton(
                              tooltip: s.copy,
                              onPressed: () {
                                Clipboard.setData(ClipboardData(text: _setupSecret ?? ''));
                              },
                              icon: const Icon(Icons.copy_rounded, size: 18),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _totpCtrl,
                        keyboardType: TextInputType.number,
                        textDirection: TextDirection.ltr,
                        textAlign: TextAlign.center,
                        decoration: InputDecoration(
                          labelText: s.isAr ? 'رمز التأكيد (6 أرقام)' : '6-digit code',
                        ),
                      ),
                      const SizedBox(height: 18),
                      MorphActionPill(
                        leadingIcon: Icons.shield_rounded,
                        label: _loading
                            ? '...'
                            : (s.isAr ? 'تفعيل ومتابعة للوحة' : 'Activate & Open Portal'),
                        enabled: !_loading,
                        onPressed: _submit2FaSetupVerify,
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
