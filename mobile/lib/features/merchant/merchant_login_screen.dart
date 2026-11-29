import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/apple_tokens.dart';
import '../../core/theme/liquid_glass.dart';
import '../../widgets/ui_moments/ui_moments_widgets.dart';
import 'merchant_shell_screen.dart';

class MerchantLoginScreen extends StatefulWidget {
  const MerchantLoginScreen({
    super.key,
    required this.api,
    required this.strings,
  });

  final ZQrApiClient api;
  final AppStrings strings;

  @override
  State<MerchantLoginScreen> createState() => _MerchantLoginScreenState();
}

class _MerchantLoginScreenState extends State<MerchantLoginScreen> {
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _passCtrl = TextEditingController();
  final TextEditingController _totpCtrl = TextEditingController();
  bool _needs2Fa = false;
  bool _loading = false;
  String? _error;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    _totpCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.loginMerchant(
      email: _emailCtrl.text.trim(),
      password: _passCtrl.text,
      totpCode: _needs2Fa ? _totpCtrl.text.trim() : null,
    );
    if (!mounted) return;
    setState(() => _loading = false);
    if (res.requires2Fa) {
      setState(() => _needs2Fa = true);
      return;
    }
    if (!res.ok) {
      setState(() => _error = res.error ?? 'فشل تسجيل الدخول');
      return;
    }
    await Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => MerchantShellScreen(
          api: widget.api,
          strings: widget.strings,
        ),
      ),
    );
  }

  void _openDemoWorkspace() {
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => MerchantShellScreen(
          api: widget.api,
          strings: widget.strings,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.strings;
    return Scaffold(
      appBar: AppBar(backgroundColor: Colors.transparent),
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
                    Text(
                      s.loginTitle,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontSize: 22),
                    ),
                    const SizedBox(height: 18),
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
                    if (!_needs2Fa) ...[
                      TextField(
                        controller: _emailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(labelText: s.email),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _passCtrl,
                        obscureText: true,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(labelText: s.password),
                      ),
                    ] else ...[
                      TextField(
                        controller: _totpCtrl,
                        keyboardType: TextInputType.number,
                        maxLength: 6,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(labelText: s.twoFactorCode),
                      ),
                    ],
                    const SizedBox(height: 18),
                    MorphActionPill(
                      label: _loading ? '...' : s.signIn,
                      enabled: !_loading,
                      onPressed: _submit,
                    ),
                    const SizedBox(height: 10),
                    TextButton.icon(
                      onPressed: _openDemoWorkspace,
                      icon: const Icon(Icons.bolt_rounded),
                      label: Text(
                        s.demoFillOwner,
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                    ),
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
