import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/i18n/strings.dart';
import '../../core/theme/apple_tokens.dart';

/// شاشة تغيير كلمة المرور الإجباري (BUG-02):
/// تظهر بعد الدخول بكلمة مؤقتة أعاد المالك/الأدمن تعيينها، ولا يمكن تخطيها
/// (لا زر رجوع) — إما تغيير الكلمة أو تسجيل الخروج.
/// ترجع true عبر Navigator.pop عند النجاح، و false عند تسجيل الخروج.
class ForceChangePasswordScreen extends StatefulWidget {
  const ForceChangePasswordScreen({
    super.key,
    required this.api,
    required this.strings,
  });

  final ZQrApiClient api;
  final AppStrings strings;

  /// يفتح الشاشة إن كان الحساب يحتاج تغييرًا إجباريًا.
  /// يرجع true إن كان يمكن المتابعة للوحة (لا حاجة للتغيير أو تم بنجاح)، و false إن سجّل المستخدم خروجه.
  static Future<bool> guard(BuildContext context, ZQrApiClient api, AppStrings strings) async {
    final must = await api.fetchMustChangePassword();
    if (!must) return true;
    if (!context.mounted) return false;
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(
        fullscreenDialog: true,
        builder: (_) => ForceChangePasswordScreen(api: api, strings: strings),
      ),
    );
    return ok == true;
  }

  @override
  State<ForceChangePasswordScreen> createState() => _ForceChangePasswordScreenState();
}

class _ForceChangePasswordScreenState extends State<ForceChangePasswordScreen> {
  final _currentCtrl = TextEditingController();
  final _newCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();
  bool _loading = false;
  bool _obscure = true;
  String? _error;

  @override
  void dispose() {
    _currentCtrl.dispose();
    _newCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  String? _validate() {
    final ar = widget.strings.isAr;
    final current = _currentCtrl.text;
    final next = _newCtrl.text;
    if (current.isEmpty) return ar ? 'اكتب كلمة المرور المؤقتة الحالية' : 'Enter your current temporary password';
    if (next.length < 8) return ar ? 'كلمة المرور الجديدة 8 أحرف على الأقل' : 'New password must be at least 8 characters';
    if (next == current) return ar ? 'كلمة المرور الجديدة يجب أن تختلف عن المؤقتة' : 'New password must differ from the temporary one';
    if (next != _confirmCtrl.text) return ar ? 'تأكيد كلمة المرور غير مطابق' : 'Passwords do not match';
    return null;
  }

  Future<void> _submit() async {
    final invalid = _validate();
    if (invalid != null) {
      setState(() => _error = invalid);
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    final res = await widget.api.changePassword(
      currentPassword: _currentCtrl.text,
      newPassword: _newCtrl.text,
    );
    if (!mounted) return;
    setState(() => _loading = false);
    if (!res.ok) {
      setState(() => _error = res.error);
      return;
    }
    Navigator.of(context).pop(true);
  }

  Future<void> _logout() async {
    await widget.api.logout();
    if (!mounted) return;
    Navigator.of(context).pop(false);
  }

  InputDecoration _decoration(String label) => InputDecoration(
        labelText: label,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
        suffixIcon: IconButton(
          tooltip: _obscure ? widget.strings.showPassword : widget.strings.hidePassword,
          icon: Icon(_obscure ? Icons.visibility_off_rounded : Icons.visibility_rounded),
          onPressed: () => setState(() => _obscure = !_obscure),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final ar = widget.strings.isAr;
    return PopScope(
      canPop: false,
      child: Directionality(
        textDirection: ar ? TextDirection.rtl : TextDirection.ltr,
        child: Scaffold(
          appBar: AppBar(
            automaticallyImplyLeading: false,
            title: Text(
              ar ? 'تغيير كلمة المرور مطلوب' : 'Password change required',
              style: const TextStyle(fontWeight: FontWeight.w900),
            ),
          ),
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                const Icon(Icons.lock_reset_rounded, size: 56, color: AppleTokens.lightAccent),
                const SizedBox(height: 12),
                Text(
                  ar
                      ? 'تم تعيين كلمة مرور مؤقتة لحسابك. لحماية حسابك اختر كلمة مرور جديدة لا يعرفها غيرك قبل المتابعة.'
                      : 'Your account has a temporary password. Choose a new password only you know before continuing.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontWeight: FontWeight.w700, height: 1.5),
                ),
                const SizedBox(height: 20),
                TextField(
                  controller: _currentCtrl,
                  obscureText: _obscure,
                  textDirection: TextDirection.ltr,
                  autofillHints: const [AutofillHints.password],
                  decoration: _decoration(ar ? 'كلمة المرور المؤقتة' : 'Temporary password'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _newCtrl,
                  obscureText: _obscure,
                  textDirection: TextDirection.ltr,
                  autofillHints: const [AutofillHints.newPassword],
                  decoration: _decoration(ar ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'New password (min 8 characters)'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _confirmCtrl,
                  obscureText: _obscure,
                  textDirection: TextDirection.ltr,
                  decoration: _decoration(ar ? 'تأكيد كلمة المرور الجديدة' : 'Confirm new password'),
                  onSubmitted: (_) => _submit(),
                ),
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
                  onPressed: _loading ? null : _submit,
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                  ),
                  child: _loading
                      ? const SizedBox(height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
                      : Text(
                          ar ? 'حفظ كلمة المرور والمتابعة' : 'Save password & continue',
                          style: const TextStyle(fontWeight: FontWeight.w900),
                        ),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _loading ? null : _logout,
                  child: Text(ar ? 'تسجيل الخروج' : 'Sign out'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
