import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/apple_tokens.dart';

/// استعادة كلمة المرور: المستخدم يختار بوت تيليجرام أو Google Authenticator فقط.
/// ترجع true عبر Navigator.pop عند النجاح (الدخول بعدها بالكلمة الجديدة، و2FA إن كان مفعّلًا).
class PasswordRecoveryScreen extends StatefulWidget {
  const PasswordRecoveryScreen({
    super.key,
    required this.api,
    required this.strings,
    this.initialIdentifier = '',
  });

  final ZQrApiClient api;
  final AppStrings strings;
  final String initialIdentifier;

  @override
  State<PasswordRecoveryScreen> createState() => _PasswordRecoveryScreenState();
}

class _PasswordRecoveryScreenState extends State<PasswordRecoveryScreen> {
  late final TextEditingController _idCtrl = TextEditingController(text: widget.initialIdentifier);
  final _codeCtrl = TextEditingController();
  final _newCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();
  String? _method; // 'telegram' | 'totp'
  bool _codeStep = false;
  bool _loading = false;
  bool _obscure = true;
  String? _error;
  String? _notice;

  @override
  void dispose() {
    _idCtrl.dispose();
    _codeCtrl.dispose();
    _newCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  bool get _ar => widget.strings.isAr;

  Future<void> _continue() async {
    if (_idCtrl.text.trim().isEmpty) {
      setState(() => _error = _ar ? 'اكتب البريد أو رقم الهاتف' : 'Enter your email or phone number');
      return;
    }
    if (_method == null) {
      setState(() => _error = _ar ? 'اختار طريقة الاستعادة' : 'Choose a recovery method');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    if (_method == 'telegram') {
      final res = await widget.api.sendRecoveryTelegramCode(_idCtrl.text);
      if (!mounted) return;
      setState(() {
        _loading = false;
        if (res.ok) {
          _codeStep = true;
          _notice = res.message;
        } else {
          _error = res.message;
        }
      });
      return;
    }
    setState(() {
      _loading = false;
      _codeStep = true;
      _notice = _ar
          ? 'افتح تطبيق Google Authenticator واكتب الرمز الحالي (6 أرقام).'
          : 'Open Google Authenticator and enter the current 6-digit code.';
    });
  }

  Future<void> _reset() async {
    final code = _codeCtrl.text.trim();
    if (!RegExp(r'^\d{6}$').hasMatch(code)) {
      setState(() => _error = _ar ? 'الرمز 6 أرقام' : 'The code is 6 digits');
      return;
    }
    if (_newCtrl.text.length < 8) {
      setState(() => _error = _ar ? 'كلمة السر الجديدة 8 حروف على الأقل' : 'New password must be at least 8 characters');
      return;
    }
    if (_newCtrl.text != _confirmCtrl.text) {
      setState(() => _error = _ar ? 'كلمتا السر غير متطابقتين' : 'Passwords do not match');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.resetPasswordWithRecovery(
      identifier: _idCtrl.text,
      method: _method!,
      code: code,
      newPassword: _newCtrl.text,
    );
    if (!mounted) return;
    setState(() => _loading = false);
    if (!res.ok) {
      setState(() => _error = res.error);
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          res.mfaRequired
              ? (_ar
                  ? 'تم تغيير كلمة السر. سجّل الدخول بالكلمة الجديدة ثم رمز المصادق.'
                  : 'Password changed. Sign in with the new password, then your authenticator code.')
              : (_ar ? 'تم تغيير كلمة السر. سجّل الدخول بالكلمة الجديدة.' : 'Password changed. Sign in with the new password.'),
        ),
      ),
    );
    Navigator.of(context).pop(true);
  }

  Widget _methodChip(String value, IconData icon, String title, String desc) {
    final selected = _method == value;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: _loading ? null : () => setState(() => _method = value),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: selected ? AppleTokens.lightAccent : Colors.black12,
              width: selected ? 2 : 1,
            ),
            color: selected ? AppleTokens.lightAccent.withValues(alpha: 0.08) : null,
          ),
          child: Row(
            children: [
              Icon(icon, color: AppleTokens.lightAccent),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: const TextStyle(fontWeight: FontWeight.w900)),
                    const SizedBox(height: 2),
                    Text(desc, style: const TextStyle(fontSize: 12, height: 1.4)),
                  ],
                ),
              ),
              if (selected) const Icon(Icons.check_circle_rounded, color: AppleTokens.lightAccent),
            ],
          ),
        ),
      ),
    );
  }

  InputDecoration _decoration(String label, {bool toggle = false}) => InputDecoration(
        labelText: label,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
        suffixIcon: toggle
            ? IconButton(
                tooltip: _obscure ? widget.strings.showPassword : widget.strings.hidePassword,
                icon: Icon(_obscure ? Icons.visibility_off_rounded : Icons.visibility_rounded),
                onPressed: () => setState(() => _obscure = !_obscure),
              )
            : null,
      );

  @override
  Widget build(BuildContext context) {
    final ar = _ar;
    return Directionality(
      textDirection: ar ? TextDirection.rtl : TextDirection.ltr,
      child: Scaffold(
        appBar: AppBar(
          title: Text(ar ? 'استعادة كلمة السر' : 'Password recovery', style: const TextStyle(fontWeight: FontWeight.w900)),
        ),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              const Icon(Icons.lock_reset_rounded, size: 56, color: AppleTokens.lightAccent),
              const SizedBox(height: 12),
              if (!_codeStep) ...[
                Text(
                  ar ? 'اختار الطريقة اللي فعّلتها قبل كده في حسابك:' : 'Choose the method you enabled on your account:',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontWeight: FontWeight.w700, height: 1.5),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: _idCtrl,
                  textDirection: TextDirection.ltr,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.username],
                  decoration: _decoration(ar ? 'البريد الإلكتروني أو رقم الهاتف' : 'Email or phone number'),
                ),
                const SizedBox(height: 16),
                _methodChip(
                  'telegram',
                  Icons.send_rounded,
                  ar ? 'بوت تيليجرام' : 'Telegram bot',
                  ar ? 'هيوصلك رمز من 6 أرقام على تيليجرام المربوط بحسابك.' : 'A 6-digit code is sent to the Telegram chat linked to your account.',
                ),
                _methodChip(
                  'totp',
                  Icons.verified_user_rounded,
                  'Google Authenticator',
                  ar ? 'اكتب الرمز الحالي من تطبيق المصادق (لو التحقق بخطوتين مفعّل).' : 'Enter the current code from your authenticator app (if 2FA is on).',
                ),
              ] else ...[
                if (_notice != null)
                  Text(_notice!, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700, height: 1.5)),
                const SizedBox(height: 16),
                TextField(
                  controller: _codeCtrl,
                  textDirection: TextDirection.ltr,
                  textAlign: TextAlign.center,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  autofillHints: const [AutofillHints.oneTimeCode],
                  decoration: _decoration(_method == 'telegram'
                      ? (ar ? 'الرمز من تيليجرام' : 'Code from Telegram')
                      : (ar ? 'رمز Google Authenticator' : 'Google Authenticator code')),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _newCtrl,
                  obscureText: _obscure,
                  textDirection: TextDirection.ltr,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration: _decoration(ar ? 'كلمة السر الجديدة (8 أحرف على الأقل)' : 'New password (min 8 characters)', toggle: true),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _confirmCtrl,
                  obscureText: _obscure,
                  textDirection: TextDirection.ltr,
                  decoration: _decoration(ar ? 'تأكيد كلمة السر' : 'Confirm password', toggle: true),
                  onSubmitted: (_) => _reset(),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: AppleTokens.lightDanger, fontWeight: FontWeight.w800),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _loading ? null : (_codeStep ? _reset : _continue),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                ),
                child: _loading
                    ? const SizedBox(height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
                    : Text(
                        _codeStep
                            ? (ar ? 'تغيير كلمة السر' : 'Change password')
                            : (_method == 'telegram'
                                ? (ar ? 'ابعت الرمز على تيليجرام' : 'Send code on Telegram')
                                : (ar ? 'متابعة' : 'Continue')),
                        style: const TextStyle(fontWeight: FontWeight.w900),
                      ),
              ),
              if (_codeStep)
                TextButton(
                  onPressed: _loading
                      ? null
                      : () => setState(() {
                            _codeStep = false;
                            _error = null;
                            _notice = null;
                          }),
                  child: Text(ar ? 'اختار طريقة تانية أو أعد الإرسال' : 'Pick another method or resend'),
                ),
              const SizedBox(height: 8),
              Text(
                ar
                    ? 'لربط تيليجرام بحسابك: من لوحة التحكم على الويب ← الإعدادات (أو «حسابي») ← استعادة كلمة السر.'
                    : 'To link Telegram: on the web dashboard open Settings (or My account) then Password recovery.',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 11.5, height: 1.5, color: Colors.black54),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
