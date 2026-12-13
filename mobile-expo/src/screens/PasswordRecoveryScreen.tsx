import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import { AppText, Muted, Title } from '../components/typography';
import { GroupCard } from '../components/GroupCard';
import { Field, ErrorBanner, InfoBanner } from '../components/Field';
import { BtnTint } from '../components/buttons';
import { AppHeader } from '../components/AppHeader';

type Props = RootScreen<'PasswordRecovery'>;
type Method = 'telegram' | 'totp';

/**
 * Password recovery through the Telegram bot or an authenticator code.
 * The server returns the same message whether or not the account exists; this
 * screen adds no enumeration hints.
 */
export default function PasswordRecoveryScreen({ navigation, route }: Props): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();

  const [identifier, setIdentifier] = useState(route.params?.identifier ?? '');
  const [method, setMethod] = useState<Method | null>(null);
  const [codeStep, setCodeStep] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [hidden, setHidden] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const ar = lang === 'ar';

  const continueStep = async (): Promise<void> => {
    setError(null);
    if (!identifier.trim()) {
      setError(ar ? 'اكتب البريد أو رقم الهاتف' : 'Enter your email or phone number');
      return;
    }
    if (!method) {
      setError(ar ? 'اختار طريقة الاستعادة' : 'Choose a recovery method');
      return;
    }
    setLoading(true);
    if (method === 'telegram') {
      const result = await api.sendRecoveryTelegramCode(identifier);
      setLoading(false);
      if (result.ok) {
        setCodeStep(true);
        setNotice(result.message);
      } else {
        setError(result.message);
      }
      return;
    }
    setLoading(false);
    setCodeStep(true);
    setNotice(
      ar
        ? 'افتح تطبيق Google Authenticator واكتب الرمز الحالي (6 أرقام).'
        : 'Open Google Authenticator and enter the current 6-digit code.',
    );
  };

  const reset = async (): Promise<void> => {
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError(ar ? 'الرمز 6 أرقام' : 'The code is 6 digits');
      return;
    }
    if (password.length < 8) {
      setError(ar ? 'كلمة السر الجديدة 8 حروف على الأقل' : 'New password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      setError(ar ? 'كلمتا السر غير متطابقتين' : 'Passwords do not match');
      return;
    }
    if (!method) return;
    setLoading(true);
    const result = await api.resetPasswordWithRecovery({
      identifier,
      method,
      code,
      newPassword: password,
    });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    navigation.goBack();
  };

  const methodCard = (value: Method, icon: 'paper-plane-outline' | 'shield-checkmark-outline', title: string, body: string) => {
    const active = method === value;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ selected: active }}
        accessibilityLabel={title}
        onPress={() => setMethod(value)}
        style={[
          styles.method,
          {
            borderColor: active ? tokens.tint : tokens.border,
            backgroundColor: active ? tokens.accentSoft : tokens.surface,
          },
        ]}
      >
        <Ionicons name={icon} size={20} color={active ? tokens.accentText : tokens.textMuted} />
        <View style={styles.flex}>
          <AppText weight="semibold" size={14}>
            {title}
          </AppText>
          <Muted size={12}>{body}</Muted>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <AppHeader
        title={ar ? 'استعادة كلمة المرور' : 'Password Recovery'}
        showBack
        onBack={() => navigation.goBack()}
      />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
          <GroupCard padded style={styles.card}>
            <Title size={20} style={styles.centerText}>
              {ar ? 'استعادة كلمة المرور' : 'Password Recovery'}
            </Title>
            <ErrorBanner message={error} />
            {!codeStep ? (
              <View style={styles.form}>
                <Field
                  label={ar ? 'البريد الإلكتروني أو رقم الهاتف' : 'Email or phone number'}
                  value={identifier}
                  onChangeText={setIdentifier}
                  ltr
                  icon="at-outline"
                />
                {methodCard(
                  'telegram',
                  'paper-plane-outline',
                  ar ? 'بوت تيليجرام' : 'Telegram bot',
                  ar
                    ? 'هيوصلك رمز من 6 أرقام على تيليجرام المربوط بحسابك.'
                    : 'A 6-digit code is sent to the Telegram chat linked to your account.',
                )}
                {methodCard(
                  'totp',
                  'shield-checkmark-outline',
                  'Google Authenticator',
                  ar
                    ? 'اكتب الرمز الحالي من تطبيق المصادق (لو التحقق بخطوتين مفعّل).'
                    : 'Enter the current code from your authenticator app (if 2FA is on).',
                )}
              </View>
            ) : (
              <View style={styles.form}>
                <InfoBanner message={notice} />
                <Field
                  label={
                    method === 'telegram'
                      ? ar
                        ? 'الرمز من تيليجرام'
                        : 'Code from Telegram'
                      : ar
                        ? 'رمز Google Authenticator'
                        : 'Google Authenticator code'
                  }
                  value={code}
                  onChangeText={setCode}
                  ltr
                  keyboardType="number-pad"
                  maxLength={6}
                />
                <Field
                  label={ar ? 'كلمة السر الجديدة (8 أحرف على الأقل)' : 'New password (min 8 characters)'}
                  value={password}
                  onChangeText={setPassword}
                  ltr
                  secure
                  secureHidden={hidden}
                  onToggleSecure={() => setHidden((v) => !v)}
                />
                <Field
                  label={ar ? 'تأكيد كلمة السر' : 'Confirm password'}
                  value={confirm}
                  onChangeText={setConfirm}
                  ltr
                  secure
                  secureHidden={hidden}
                  onToggleSecure={() => setHidden((v) => !v)}
                />
              </View>
            )}
            <BtnTint
              label={
                codeStep
                  ? ar
                    ? 'تغيير كلمة السر'
                    : 'Change password'
                  : method === 'telegram'
                    ? ar
                      ? 'ابعت الرمز على تيليجرام'
                      : 'Send code on Telegram'
                    : ar
                      ? 'متابعة'
                      : 'Continue'
              }
              loading={loading}
              onPress={() => void (codeStep ? reset() : continueStep())}
            />
            {codeStep ? (
              <Pressable
                accessibilityRole="button"
                style={styles.linkRow}
                onPress={() => {
                  setCodeStep(false);
                  setError(null);
                  setNotice(null);
                }}
              >
                <AppText weight="semibold" size={13} color={tokens.accentText}>
                  {ar ? 'اختار طريقة تانية أو أعد الإرسال' : 'Pick another method or resend'}
                </AppText>
              </Pressable>
            ) : null}
            <Muted size={11.5} style={styles.centerText}>
              {ar
                ? 'لربط تيليجرام بحسابك: من لوحة التحكم على الويب ← الإعدادات (أو «حسابي») ← استعادة كلمة السر.'
                : 'To link Telegram: on the web dashboard open Settings (or My account) then Password recovery.'}
            </Muted>
          </GroupCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 12 },
  card: { gap: 12 },
  form: { gap: 12 },
  centerText: { textAlign: 'center' },
  method: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  linkRow: { alignItems: 'center', paddingVertical: 4 },
});
