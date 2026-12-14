import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';

import { GroupCard } from '../components/GroupCard';
import { AmbientGlassBackground } from '../components/AmbientGlassBackground';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import { IS_ADMIN_EDITION } from '../api/config';
import type { RootScreen } from '../navigation/types';
import { AppText, Muted, Title } from '../components/typography';
import { Segmented } from '../components/Segmented';
import { Field, ErrorBanner, InfoBanner } from '../components/Field';
import { BtnTint, IconButton } from '../components/buttons';
import { Sheet } from '../components/Sheet';
import { AppHeader } from '../components/AppHeader';

type Props = RootScreen<'MerchantLogin'>;

type Stage = 'credentials' | 'challenge2Fa' | 'setup2Fa';

const WARN = '#b45309';

export default function MerchantLoginScreen({ navigation, route }: Props): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();

  const initialRole = route.params?.initialRole ?? 'merchant';
  const lockRole = route.params?.lockRole ?? false;

  const [roleTab, setRoleTab] = useState<'merchant' | 'platform_admin'>(
    initialRole === 'platform_admin' ? 'platform_admin' : 'merchant',
  );
  const [stage, setStage] = useState<Stage>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hidden, setHidden] = useState(true);
  const [code, setCode] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [resolvedRole, setResolvedRole] = useState('owner');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adminExists, setAdminExists] = useState<boolean | null>(null);
  const [endpointOpen, setEndpointOpen] = useState(false);
  const [endpoint, setEndpoint] = useState(api.getBaseUrl());
  const [endpointError, setEndpointError] = useState<string | null>(null);

  const isAdminEdition = IS_ADMIN_EDITION;
  const isPlatformTab = roleTab === 'platform_admin';

  useEffect(() => {
    if (!isPlatformTab) return;
    void api.checkAdminExists().then(setAdminExists);
  }, [api, isPlatformTab]);

  const navigateForRole = async (role: string): Promise<void> => {
    if (lockRole) {
      if (initialRole === 'platform_admin' && role !== 'platform_admin') {
        await api.logout();
        setStage('credentials');
        setError(
          lang === 'ar'
            ? 'هذا التطبيق مخصص حصريًا للسوبر أدمن (إدارة المنصة)'
            : 'This app is exclusively for the Platform Super Admin',
        );
        return;
      }
      if (initialRole !== 'platform_admin' && role === 'platform_admin') {
        await api.logout();
        setStage('credentials');
        setError(
          lang === 'ar'
            ? 'حساب السوبر أدمن يعمل عبر تطبيق Z QR Admin المخصص فقط'
            : 'Please sign in using the dedicated Z QR Admin app',
        );
        return;
      }
    }

    if (await api.fetchMustChangePassword()) {
      navigation.replace('ForceChangePassword');
      return;
    }

    if (role === 'platform_admin') {
      navigation.replace('PlatformAdminShell');
      return;
    }
    navigation.replace('MerchantShell', { role });
  };

  const begin2FaSetup = async (role: string): Promise<void> => {
    setLoading(true);
    setResolvedRole(role);
    const setup = await api.start2FaSetup();
    setLoading(false);
    if (setup.secret) {
      setSecret(setup.secret);
      setCode('');
      setStage('setup2Fa');
      return;
    }
    if (setup.error) {
      setError(setup.error);
      return;
    }
    // demo session: nothing to enrol
    await navigateForRole(role);
  };

  const submitCredentials = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const bootstrapMode = isPlatformTab && adminExists === false;
    const result = bootstrapMode
      ? await api.bootstrapFirstAdmin(email, password)
      : await api.loginPortal(email, password);
    setLoading(false);

    if (result.requires2Fa && result.mfaToken) {
      setMfaToken(result.mfaToken);
      setResolvedRole(result.role);
      setCode('');
      setStage('challenge2Fa');
      return;
    }
    if (!result.ok) {
      setError(result.error ?? (lang === 'ar' ? 'فشل تسجيل الدخول' : 'Sign-in failed'));
      return;
    }
    if (result.needsMfaSetup) {
      await begin2FaSetup(result.role);
      return;
    }
    await navigateForRole(result.role);
  };

  const submitChallenge = async (): Promise<void> => {
    if (!mfaToken) return;
    setLoading(true);
    setError(null);
    const result = await api.verify2FaChallenge(mfaToken, code, email.trim());
    setLoading(false);
    if (!result.ok) {
      setError(result.error ?? (lang === 'ar' ? 'رمز التحقق غير صحيح' : 'Invalid verification code'));
      return;
    }
    await navigateForRole(result.role);
  };

  const submitSetupVerify = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const result = await api.confirm2FaSetup(code);
    setLoading(false);
    if (!result.ok) {
      setError(result.error ?? (lang === 'ar' ? 'رمز التأكيد غير صحيح' : 'Invalid confirmation code'));
      return;
    }
    if (result.recoveryCodes.length > 0) {
      // recovery codes are shown once
      setRecoveryCodes(result.recoveryCodes);
      return;
    }
    await navigateForRole(resolvedRole);
  };

  const quickDemo = async (): Promise<void> => {
    const target = isPlatformTab ? 'platform_admin' : 'owner';
    await api.logout();
    await api.activateInstantDemoSession(target);
    await navigateForRole(target);
  };

  const saveEndpoint = async (): Promise<void> => {
    setEndpointError(null);
    try {
      await api.setCustomBaseUrl(endpoint);
      setEndpointOpen(false);
      if (isPlatformTab) setAdminExists(await api.checkAdminExists());
    } catch (err) {
      setEndpointError(err instanceof Error ? err.message : String(err));
    }
  };

  const bootstrapMode = isPlatformTab && adminExists === false;

  return (
    <AmbientGlassBackground>
      <View style={styles.flex}>
      <AppHeader
        title={isAdminEdition ? 'Z QR Admin' : strings.loginTitle}
        showBack={!isAdminEdition}
        right={
          <IconButton
            icon="server-outline"
            label={lang === 'ar' ? 'إعداد رابط الخادم' : 'Server URL'}
            onPress={() => setEndpointOpen(true)}
            color={tokens.text2}
          />
        }
      />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
        >
          <GroupCard padded style={styles.card}>
            {stage === 'credentials' && !lockRole ? (
              <Segmented
                value={roleTab}
                onChanged={(next) => {
                  setRoleTab(next);
                  setError(null);
                }}
                stretch
                items={[
                  { value: 'merchant', label: strings.roleMerchantTab, icon: 'storefront-outline' },
                  { value: 'platform_admin', label: strings.rolePlatformTab, icon: 'shield-outline' },
                ]}
              />
            ) : null}

            <View style={styles.titleBlock}>
              <Ionicons
                name={isPlatformTab ? 'shield-checkmark' : 'storefront'}
                size={24}
                color={tokens.tint}
              />
              <Title size={21} style={styles.centerText}>
                {isPlatformTab ? strings.platformLoginTitle : strings.loginTitle}
              </Title>
            </View>
            <Muted style={styles.centerText}>
              {isPlatformTab ? strings.platformOwnerSubtitle : strings.loginSubtitle}
            </Muted>

            <ErrorBanner message={error} />

            {stage === 'credentials' ? (
              <View style={styles.form}>
                {bootstrapMode ? (
                  <InfoBanner
                    message={
                      lang === 'ar'
                        ? 'هذا الخادم جديد بلا مالك منصة بعد — أنشئ حساب المالك الأول الآن (كلمة مرور 10+ أحرف).'
                        : 'No platform owner exists yet on this server — create the first super admin (10+ characters).'
                    }
                  />
                ) : null}
                <Field
                  label={isPlatformTab ? strings.email : strings.emailOrPhone}
                  hint={isPlatformTab ? 'admin@platform.app' : 'owner@cafe.com / 01012345678'}
                  value={email}
                  onChangeText={setEmail}
                  ltr
                  icon="at-outline"
                  keyboardType="email-address"
                />
                <Field
                  label={strings.password}
                  value={password}
                  onChangeText={setPassword}
                  ltr
                  secure
                  secureHidden={hidden}
                  onToggleSecure={() => setHidden((v) => !v)}
                  icon="lock-closed-outline"
                  onSubmitEditing={() => void submitCredentials()}
                />
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: remember }}
                  accessibilityLabel={lang === 'ar' ? 'البقاء مسجلاً' : 'Stay signed in'}
                  onPress={() => setRemember((v) => !v)}
                  style={styles.rememberRow}
                >
                  <Ionicons
                    name={remember ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={remember ? tokens.tint : tokens.textMuted}
                  />
                  <View style={styles.flex}>
                    <AppText weight="semibold" size={13}>
                      {lang === 'ar' ? 'البقاء مسجلاً على هذا الجهاز' : 'Stay signed in on this device'}
                    </AppText>
                    <Muted size={11.5}>
                      {lang === 'ar' ? 'لا يتم حفظ كلمة المرور' : 'Your password is not saved'}
                    </Muted>
                  </View>
                </Pressable>
                <BtnTint
                  label={
                    bootstrapMode
                      ? lang === 'ar'
                        ? 'إنشاء حساب مالك المنصة'
                        : 'Initialize Platform Owner'
                      : strings.signIn
                  }
                  icon="log-in-outline"
                  loading={loading}
                  onPress={() => void submitCredentials()}
                />
                {!bootstrapMode ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('PasswordRecovery', { identifier: email.trim() })}
                    style={styles.linkRow}
                  >
                    <AppText weight="semibold" size={13.5} color={tokens.accentText}>
                      {lang === 'ar' ? 'نسيت كلمة السر؟' : 'Forgot password?'}
                    </AppText>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void quickDemo()}
                  style={styles.linkRow}
                >
                  <Ionicons name="flash-outline" size={15} color={tokens.accentText} />
                  <AppText weight="semibold" size={13.5} color={tokens.accentText}>
                    {isPlatformTab ? strings.demoPlatformFill : strings.demoFillOwner}
                  </AppText>
                </Pressable>
              </View>
            ) : stage === 'challenge2Fa' ? (
              <View style={styles.form}>
                <Muted style={styles.centerText}>
                  {lang === 'ar'
                    ? 'أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادق أو أحد رموز الاسترداد الاحتياطية:'
                    : 'Enter the 6-digit authenticator code or a recovery code:'}
                </Muted>
                <Field
                  label={strings.twoFactorCode}
                  value={code}
                  onChangeText={setCode}
                  ltr
                  keyboardType="number-pad"
                  onSubmitEditing={() => void submitChallenge()}
                />
                <BtnTint
                  label={strings.verify}
                  icon="shield-checkmark-outline"
                  loading={loading}
                  onPress={() => void submitChallenge()}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setStage('credentials');
                    setError(null);
                  }}
                  style={styles.linkRow}
                >
                  <AppText weight="semibold" size={13.5} color={tokens.accentText}>
                    {lang === 'ar' ? 'رجوع لتغيير الحساب' : 'Back to Sign In'}
                  </AppText>
                </Pressable>
              </View>
            ) : (
              <View style={styles.form}>
                <Muted style={styles.centerText}>
                  {lang === 'ar'
                    ? 'يتطلب الخادم تفعيل التحقق بخطوتين (2FA) لحساب الإدارة. انسخ المفتاح السري التالي إلى تطبيق المصادق ثم أدخل الرمز المكوّن من 6 أرقام:'
                    : '2FA is mandatory for admin accounts. Copy this setup key into your Authenticator app, then enter the 6-digit code:'}
                </Muted>
                <View style={[styles.secretBox, { backgroundColor: tokens.accentSoft }]}>
                  <AppText weight="bold" size={14} style={styles.mono}>
                    {secret ?? ''}
                  </AppText>
                  <IconButton
                    icon="copy-outline"
                    label={strings.copy}
                    color={tokens.accentText}
                    onPress={() => void Clipboard.setStringAsync(secret ?? '')}
                  />
                </View>
                <Field
                  label={lang === 'ar' ? 'رمز التأكيد (6 أرقام)' : '6-digit code'}
                  value={code}
                  onChangeText={setCode}
                  ltr
                  keyboardType="number-pad"
                  onSubmitEditing={() => void submitSetupVerify()}
                />
                <BtnTint
                  label={lang === 'ar' ? 'تفعيل ومتابعة للوحة' : 'Activate & Open Portal'}
                  icon="shield-checkmark-outline"
                  loading={loading}
                  onPress={() => void submitSetupVerify()}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void api.logout().then(() => navigation.replace('MerchantLogin', { initialRole, lockRole }))}
                  style={styles.linkRow}
                >
                  <AppText weight="semibold" size={13} color={tokens.textMuted}>
                    {lang === 'ar' ? 'تسجيل الخروج' : 'Sign out'}
                  </AppText>
                </Pressable>
              </View>
            )}
          </GroupCard>

          <Muted style={styles.endpointHint}>{api.getBaseUrl()}</Muted>
        </ScrollView>
      </KeyboardAvoidingView>

      <Sheet
        visible={recoveryCodes !== null}
        onClose={() => {
          setRecoveryCodes(null);
          void navigateForRole(resolvedRole);
        }}
        title={lang === 'ar' ? 'احتفظ برموز الاسترداد الاحتياطية' : 'Save Your Recovery Codes'}
        closeLabel={strings.close}
      >
        <View style={styles.form}>
          <Muted>
            {lang === 'ar'
              ? 'تُعرض هذه الرموز مرة واحدة فقط. احفظها في مكان آمن.'
              : 'These codes are shown once. Keep them somewhere safe.'}
          </Muted>
          <View style={[styles.secretBox, { backgroundColor: tokens.accentSoft, flexDirection: 'column', alignItems: 'stretch' }]}>
            {(recoveryCodes ?? []).map((entry) => (
              <AppText key={entry} weight="bold" size={14} style={styles.mono}>
                {entry}
              </AppText>
            ))}
          </View>
          <BtnTint
            label={lang === 'ar' ? 'نسخ والمتابعة' : 'Copy & Continue'}
            icon="copy-outline"
            onPress={() => {
              void Clipboard.setStringAsync((recoveryCodes ?? []).join('\n'));
              setRecoveryCodes(null);
              void navigateForRole(resolvedRole);
            }}
          />
        </View>
      </Sheet>

      <Sheet visible={endpointOpen} onClose={() => setEndpointOpen(false)} title={lang === 'ar' ? 'عنوان خادم المنصة (API)' : 'Platform Server URL'}>
        <View style={styles.form}>
          <Field label="API" value={endpoint} onChangeText={setEndpoint} ltr hint="https://z-qr-menu.vercel.app" />
          {endpointError ? (
            <Muted size={12} style={{ color: WARN }}>
              {endpointError}
            </Muted>
          ) : null}
          <Muted size={12}>
            {lang === 'ar'
              ? 'تغيير الخادم يمحو الجلسة الحالية، لأن الرمز مرتبط بالخادم الذي أصدره.'
              : 'Changing the server clears the current session: a token belongs to the server that issued it.'}
          </Muted>
          <BtnTint label={lang === 'ar' ? 'حفظ' : 'Save'} onPress={() => void saveEndpoint()} />
        </View>
      </Sheet>
      </View>
    </AmbientGlassBackground>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 12 },
  card: { gap: 12 },
  titleBlock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  centerText: { textAlign: 'center' },
  form: { gap: 12 },
  rememberRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 },
  secretBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
  },
  mono: { fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  endpointHint: { textAlign: 'center', paddingTop: 8 },
});
