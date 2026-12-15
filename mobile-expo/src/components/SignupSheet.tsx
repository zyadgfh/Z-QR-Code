import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import { useTheme } from '../theme/ThemeProvider';
import { Sheet } from './Sheet';
import { Field, ErrorBanner } from './Field';
import { BtnTint } from './buttons';
import { AppText, Muted } from './typography';
import { KineticCheck } from './feedback';

/**
 * New cafe account request. The server returns the same message whether an
 * account exists or not, and the app adds no enumeration hints.
 */
export function SignupSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();

  const [shopName, setShopName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [hidden, setHidden] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setError(null);
    if (shopName.trim().length < 2) {
      setError(lang === 'ar' ? 'اكتب اسم الكافيه (حرفين على الأقل)' : 'Enter the cafe name (min 2 characters)');
      return;
    }
    if (username.trim().length < 3) {
      setError(lang === 'ar' ? 'اكتب بريدك الإلكتروني أو رقم هاتفك' : 'Enter your email or phone number');
      return;
    }
    if (password.length < 8) {
      setError(lang === 'ar' ? 'كلمة المرور 8 أحرف على الأقل' : 'Password must be at least 8 characters');
      return;
    }
    setSending(true);
    const result = await api.submitSignupRequest({ shopName, username, password });
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSentTo(result.normalizedUsername ?? username.trim());
  };

  const close = (): void => {
    onClose();
    setTimeout(() => {
      setSentTo(null);
      setError(null);
      setSending(false);
    }, 260);
  };

  return (
    <Sheet visible={visible} onClose={close} title={strings.createNewAccount} closeLabel={strings.close}>
      {sentTo ? (
        <View style={styles.success}>
          <KineticCheck size={52} />
          <AppText weight="bold" size={17} style={styles.center}>
            {lang === 'ar' ? 'تم إرسال طلب فتح الحساب بنجاح' : 'Account Request Sent'}
          </AppText>
          <Muted style={styles.center}>
            {lang === 'ar'
              ? 'وصل طلبك لإدارة المنصة للتفعيل. بعد الموافقة ادخل من بوابة الكافيه بنفس اسم المستخدم:'
              : 'Sent to the platform admin. Once approved, sign in with:'}
          </Muted>
          <AppText weight="bold" size={15} color={tokens.accentText}>
            {sentTo}
          </AppText>
          <BtnTint label={lang === 'ar' ? 'حسناً' : 'Done'} onPress={close} />
        </View>
      ) : (
        <View style={styles.form}>
          <Muted>
            {lang === 'ar'
              ? 'أنشئ اسم المستخدم (ببريدك الإلكتروني أو رقم هاتفك) وكلمة المرور لإرسال طلبك لإدارة المنصة.'
              : 'Choose an email or phone number and a password to send an account request.'}
          </Muted>
          <Field
            label={lang === 'ar' ? 'اسم الكافيه أو المطعم' : 'Cafe / Restaurant Name'}
            value={shopName}
            onChangeText={setShopName}
            icon="storefront-outline"
          />
          <Field
            label={strings.emailOrPhone}
            hint="owner@cafe.com / 01012345678"
            value={username}
            onChangeText={setUsername}
            ltr
            icon="at-outline"
          />
          <Field
            label={lang === 'ar' ? 'كلمة المرور (8 أحرف على الأقل)' : 'Password (min 8 chars)'}
            value={password}
            onChangeText={setPassword}
            ltr
            secure
            secureHidden={hidden}
            onToggleSecure={() => setHidden((v) => !v)}
            icon="lock-closed-outline"
          />
          <ErrorBanner message={error} />
          <BtnTint
            label={lang === 'ar' ? 'إرسال الطلب' : 'Send Request'}
            icon="paper-plane-outline"
            loading={sending}
            onPress={submit}
          />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: 12 },
  success: { gap: 12, alignItems: 'center', paddingVertical: 8 },
  center: { textAlign: 'center' },
});
