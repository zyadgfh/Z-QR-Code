import React, { useState } from 'react';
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
import * as Haptics from 'expo-haptics';

import { GroupCard, SectionLabel } from '../components/GroupCard';
import { AmbientGlassBackground } from '../components/AmbientGlassBackground';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import { AppText, Muted } from '../components/typography';
import { BtnPlain, BtnTint, RowIcon } from '../components/buttons';
import { Field } from '../components/Field';
import { Chip } from '../components/Chip';
import { Segmented } from '../components/Segmented';
import { Rating } from '../components/Rating';
import { Stepper } from '../components/Stepper';
import { RollingNumber } from '../components/RollingNumber';
import { StretchSwitch } from '../components/StretchSwitch';
import type { ThemeMode } from '../theme/ThemeProvider';
import { SignupSheet } from '../components/SignupSheet';
import { QrScannerSheet } from '../components/QrScannerSheet';

type Props = RootScreen<'Home'>;

export default function HomeScreen({ navigation }: Props): React.ReactElement {
  const { tokens, mode, setMode } = useTheme();
  const { strings, lang, toggleLang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();

  const [slug, setSlug] = useState('nile-cafe');
  const [table, setTable] = useState('3');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);

  // The UI moments lab on the landing hub, mirroring the Flutter preview card.
  const [demoSound, setDemoSound] = useState(true);
  const [demoQty, setDemoQty] = useState(2);
  const [demoStars, setDemoStars] = useState(5);

  const openShop = (rawSlug: string, rawTable: string | number | null): void => {
    // an empty slug falls back to nile-cafe, exactly like the Flutter hub
    const cleanSlug = rawSlug.trim().length === 0 ? 'nile-cafe' : rawSlug.trim();
    const parsedTable =
      typeof rawTable === 'number' ? rawTable : Number.parseInt(String(rawTable ?? '').trim(), 10);
    void Haptics.selectionAsync().catch(() => {});
    navigation.navigate('Menu', {
      slug: cleanSlug,
      table: Number.isFinite(parsedTable) && parsedTable > 0 ? parsedTable : null,
    });
  };

  const openMerchantPortal = async (): Promise<void> => {
    const token = await api.readToken();
    const role = await api.readRole();
    const hasSession = !!token && role !== 'platform_admin';
    if (hasSession) {
      const mustChange = await api.fetchMustChangePassword();
      if (mustChange) {
        navigation.navigate('ForceChangePassword');
        return;
      }
      navigation.navigate('MerchantShell', { role });
      return;
    }
    navigation.navigate('MerchantLogin', { initialRole: 'merchant', lockRole: false });
  };

  return (
    <AmbientGlassBackground>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.topRow}>
            <View style={[styles.brandMark, { backgroundColor: tokens.tint }]}>
              <Ionicons name="qr-code" size={20} color={tokens.onTint} />
            </View>
            <View style={styles.flex}>
              <AppText weight="bold" display size={26} numberOfLines={1}>
                Z QR Code
              </AppText>
              {lang === 'ar' ? (
                <AppText weight="semibold" size={13} color={tokens.brass}>
                  ميزان
                </AppText>
              ) : null}
            </View>
            <AppText
              weight="bold"
              size={13}
              color={tokens.accentText}
              onPress={toggleLang}
              accessibilityRole="button"
              accessibilityLabel="language"
              style={styles.langToggle}
            >
              {lang === 'ar' ? 'EN' : 'عربي'}
            </AppText>
          </View>

          {/* Light / Dark / Auto, matching the Flutter hub's theme segment. */}
          <View style={styles.themeRow}>
            <Segmented<ThemeMode>
              value={mode}
              onChanged={setMode}
              items={[
                {
                  value: 'light',
                  icon: 'sunny-outline',
                  label: lang === 'ar' ? 'فاتح' : 'Light',
                },
                {
                  value: 'dark',
                  icon: 'moon-outline',
                  label: lang === 'ar' ? 'داكن' : 'Dark',
                },
                {
                  value: 'system',
                  icon: 'contrast-outline',
                  label: lang === 'ar' ? 'النظام' : 'Auto',
                },
              ]}
            />
          </View>

          <View style={[styles.trusted, { backgroundColor: tokens.accentSoft }]}>
            <Ionicons name="shield-checkmark" size={15} color={tokens.accentText} />
            <AppText weight="semibold" size={12} color={tokens.accentText} numberOfLines={1}>
              {strings.trustedBadge}
            </AppText>
          </View>

          <AppText weight="bold" display size={23} style={styles.hero}>
            {lang === 'ar'
              ? 'منيو QR ذكي وطلبات لحظية بلمسة آبل الزجاجية'
              : 'Fluid QR Menus & Live Orders with Apple Liquid Glass'}
          </AppText>
          <Muted style={styles.heroSub}>{strings.welcomeTagline}</Muted>

          <GroupCard padded style={styles.card}>
            <BtnTint
              label={strings.scanQr}
              icon="qr-code-outline"
              onPress={() => setScannerOpen(true)}
            />
            <View style={styles.slugRow}>
              <Field
                label={strings.enterSlugHint}
                value={slug}
                onChangeText={setSlug}
                ltr
                style={styles.slugField}
              />
              <Field
                label={strings.tableNumberHint}
                value={table}
                onChangeText={setTable}
                keyboardType="number-pad"
                ltr
                style={styles.tableField}
              />
            </View>
            <BtnPlain
              label={strings.openDemoMenu}
              icon="restaurant-outline"
              onPress={() => openShop(slug, table)}
            />
          </GroupCard>

          <SectionLabel>{lang === 'ar' ? 'معمل UI Moments التفاعلي' : 'Interactive UI Moments Lab'}</SectionLabel>
          <GroupCard padded>
            <View style={styles.rowBetween}>
              <AppText weight="semibold" size={14}>
                {lang === 'ar' ? 'التنبيه الصوتي' : 'Sound alerts'}
              </AppText>
              <StretchSwitch value={demoSound} onChanged={setDemoSound} label="sound alerts" />
            </View>
            <View style={[styles.rowBetween, styles.mt14]}>
              <View style={styles.flex}>
                <AppText weight="semibold" size={14}>
                  {lang === 'ar' ? 'لاتيه مثلج كراميل' : 'Iced Caramel Latte'}
                </AppText>
                <RollingNumber
                  value={demoQty * 65}
                  suffix={lang === 'ar' ? ' ج.م' : ' EGP'}
                  color={tokens.accentText}
                  size={17}
                />
              </View>
              <Stepper value={demoQty} min={1} max={10} onChanged={setDemoQty} />
            </View>
            <View style={styles.mt14}>
              <Rating value={demoStars} onChanged={setDemoStars} />
            </View>
          </GroupCard>

          <SectionLabel>{lang === 'ar' ? 'الدخول' : 'Sign in'}</SectionLabel>
          <GroupCard>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.merchantPortal}
              onPress={openMerchantPortal}
              style={styles.listRow}
            >
              <RowIcon icon="storefront-outline" />
              <View style={styles.rowText}>
                <AppText weight="bold" size={15}>
                  {strings.merchantPortal}
                </AppText>
                <Muted numberOfLines={2}>
                  {lang === 'ar'
                    ? 'دخول الكافيهات المشتركة · الطلبات اللحظية · المطبخ KDS · الكاشير POS'
                    : 'Subscribed Cafes Sign In · Live Orders · Kitchen KDS · POS'}
                </Muted>
              </View>
              <Ionicons name="chevron-forward" size={18} color={tokens.textMuted} />
            </Pressable>
            <View style={[styles.hairline, { backgroundColor: tokens.separator }]} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.createNewAccount}
              onPress={() => setSignupOpen(true)}
              style={styles.listRow}
            >
              <RowIcon icon="person-add-outline" tint={tokens.sky} />
              <View style={styles.rowText}>
                <AppText weight="bold" size={15}>
                  {strings.createNewAccount}
                </AppText>
                <Muted numberOfLines={2}>
                  {lang === 'ar'
                    ? 'أنشئ اسم المستخدم ببريدك أو رقم هاتفك وكلمة المرور للتفعيل الفوري'
                    : 'Sign up with email or phone number & password for quick activation'}
                </Muted>
              </View>
              <Ionicons name="chevron-forward" size={18} color={tokens.textMuted} />
            </Pressable>
          </GroupCard>

          <View style={styles.demoChips}>
            <Chip label={strings.openNow} tone="green" />
            <Chip label={strings.takeawayDelivery} tone="neutral" />
            <Chip label={strings.loyaltyPoints} tone="tint" />
          </View>
        </ScrollView>

        <QrScannerSheet
          visible={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onScanned={(result) => {
            setScannerOpen(false);
            navigation.navigate('Menu', { slug: result.slug, table: result.table });
          }}
        />
        <SignupSheet visible={signupOpen} onClose={() => setSignupOpen(false)} />
      </KeyboardAvoidingView>
    </AmbientGlassBackground>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, gap: 4 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  langToggle: { paddingHorizontal: 8, paddingVertical: 6 },
  themeRow: { marginBottom: 14 },
  trusted: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 12,
  },
  hero: { marginTop: 14 },
  heroSub: { marginTop: 6, lineHeight: 20 },
  card: { gap: 12, marginTop: 14 },
  slugRow: { flexDirection: 'row', gap: 10 },
  slugField: { flex: 2 },
  tableField: { flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mt14: { marginTop: 14 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  rowText: { flex: 1, gap: 2 },
  hairline: { height: StyleSheet.hairlineWidth, marginHorizontal: 14 },
  demoChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
});
