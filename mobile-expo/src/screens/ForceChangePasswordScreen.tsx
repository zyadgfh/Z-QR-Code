import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import { IS_ADMIN_EDITION } from '../api/config';
import type { RootScreen } from '../navigation/types';
import { AppText, Muted, Title } from '../components/typography';
import { GroupCard } from '../components/GroupCard';
import { Field, ErrorBanner } from '../components/Field';
import { BtnTint } from '../components/buttons';

type Props = RootScreen<'ForceChangePassword'>;

/**
 * Blocking password rotation. There is no way past it into a shell: either the
 * password changes or the user signs out. Shown when `/api/auth/me` reports
 * `must_change_password` on the user or on any membership.
 */
export default function ForceChangePasswordScreen({ navigation }: Props): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [hidden, setHidden] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validate = (): string | null => {
    if (!current) return ar ? 'اكتب كلمة المرور المؤقتة الحالية' : 'Enter your current temporary password';
    if (next.length < 8) return ar ? 'كلمة المرور الجديدة 8 أحرف على الأقل' : 'New password must be at least 8 characters';
    if (next === current) return ar ? 'كلمة المرور الجديدة يجب أن تختلف عن المؤقتة' : 'New password must differ from the temporary one';
    if (next !== confirm) return ar ? 'تأكيد كلمة المرور غير مطابق' : 'Passwords do not match';
    return null;
  };

  const submit = async (): Promise<void> => {
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      return;
    }
    setLoading(true);
    setError(null);
    const result = await api.changePassword(current, next);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const role = await api.readRole();
    if (role === 'platform_admin') navigation.replace('PlatformAdminShell');
    else navigation.replace('MerchantShell', { role });
  };

  const signOut = async (): Promise<void> => {
    await api.logout();
    navigation.reset({
      index: 0,
      routes: [
        IS_ADMIN_EDITION
          ? { name: 'MerchantLogin', params: { initialRole: 'platform_admin', lockRole: true } }
          : { name: 'Home' },
      ],
    });
  };

  const box = (label: string, value: string, onChange: (v: string) => void) => (
    <Field
      label={label}
      value={value}
      onChangeText={onChange}
      ltr
      secure
      secureHidden={hidden}
      onToggleSecure={() => setHidden((v) => !v)}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32 }]}>
        <View style={styles.header}>
          <Ionicons name="lock-closed" size={44} color={tokens.tint} />
          <Title size={21} style={styles.centerText}>
            {ar ? 'تغيير كلمة المرور مطلوب' : 'Password change required'}
          </Title>
          <Muted style={styles.centerText}>
            {ar
              ? 'تم تعيين كلمة مرور مؤقتة لحسابك. لحماية حسابك اختر كلمة مرور جديدة لا يعرفها غيرك قبل المتابعة.'
              : 'Your account has a temporary password. Choose a new password only you know before continuing.'}
          </Muted>
        </View>

        <GroupCard padded style={styles.card}>
          {box(ar ? 'كلمة المرور المؤقتة' : 'Temporary password', current, setCurrent)}
          {box(ar ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'New password (min 8 characters)', next, setNext)}
          {box(ar ? 'تأكيد كلمة المرور الجديدة' : 'Confirm new password', confirm, setConfirm)}
          <ErrorBanner message={error} />
          <BtnTint
            label={ar ? 'حفظ كلمة المرور والمتابعة' : 'Save password & continue'}
            loading={loading}
            onPress={() => void submit()}
          />
          <Pressable accessibilityRole="button" onPress={() => void signOut()} style={styles.linkRow}>
            <AppText weight="semibold" size={13} color={tokens.textMuted}>
              {ar ? 'تسجيل الخروج' : 'Sign out'}
            </AppText>
          </Pressable>
        </GroupCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  header: { alignItems: 'center', gap: 8 },
  centerText: { textAlign: 'center' },
  card: { gap: 12 },
  linkRow: { alignItems: 'center', paddingVertical: 6 },
});
