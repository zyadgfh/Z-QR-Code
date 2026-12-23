import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';

import { AmbientGlassBackground } from '../components/AmbientGlassBackground';
import { GroupCard, SectionLabel } from '../components/GroupCard';
import { Field, ErrorBanner, InfoBanner } from '../components/Field';
import { BtnPlain, BtnTint } from '../components/buttons';
import { AppText, Muted, Title } from '../components/typography';
import { Chip } from '../components/Chip';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { MenuImportResult, OnboardingStatus } from '../api/types';

/**
 * البند 3 — مرآة Expo لتدفق الإعداد الأربعي:
 * الهوية والعملة ← المواعيد والطاولات ← منيو CSV ← النشر.
 * نفس endpoints ونفس ترتيب شاشة الويب (/dash/onboarding).
 */

type Props = { onFinish: () => void };

const CURRENCIES = ['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'USD', 'EUR'];
const TEMPLATE = 'name,price,category\nشاي بالنعناع,12,مشروبات\nكرواسون جبن,30,ساندويتشات';
const DAY_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HHMM = /^\d{2}:\d{2}$/;

const defaultHours = (): Array<{ open: string; close: string }> =>
  Array.from({ length: 7 }, () => ({ open: '09:00', close: '23:00' }));

export default function OnboardingScreen({ onFinish }: Props): React.ReactElement {
  const { lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('EGP');
  const [tax, setTax] = useState('');
  const [hoursOn, setHoursOn] = useState(false);
  const [hours, setHours] = useState<Array<{ open: string; close: string } | null>>(defaultHours);
  const [tables, setTables] = useState('10');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<MenuImportResult | null>(null);

  const refresh = useCallback(async () => {
    const s = await api.fetchOnboarding();
    if (s) {
      setStatus(s);
      setName((v) => v || s.shop.name);
      setCurrency(s.shop.currency || 'EGP');
      setTax((v) => v || (s.shop.taxPercent !== null ? String(s.shop.taxPercent) : ''));
      setTables((v) => (v === '10' && s.shop.tableCount ? String(s.shop.tableCount) : v));
      if (Array.isArray(s.shop.hours)) {
        setHours(s.shop.hours.map((d) => d ?? { open: '09:00', close: '23:00' }));
        setHoursOn(true);
      }
    }
    return s;
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // منشور بالفعل (من شاشة تانية مثلًا) → ارجع للوحة
  useEffect(() => {
    if (status?.published && !liveUrl) onFinish();
  }, [status, liveUrl, onFinish]);

  const go = (n: number) => {
    setError(null);
    setNotice(null);
    setStep(n);
  };

  const saveIdentity = async () => {
    setBusy(true);
    setError(null);
    try {
      if (name.trim().length < 2) throw new Error(ar ? 'اسم الكافيه حرفين على الأقل' : 'Café name needs at least 2 characters');
      const taxNum = Number(tax || '0');
      if (!Number.isFinite(taxNum) || taxNum < 0 || taxNum > 30) throw new Error(ar ? 'الضريبة من 0 إلى 30' : 'Tax must be 0–30');
      if (!CURRENCIES.includes(currency)) throw new Error(ar ? 'عملة غير مدعومة' : 'Unsupported currency');
      await api.saveShopSetup({ name: name.trim(), currency, tax_percent: taxNum });
      await refresh();
      go(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const saveSchedule = async () => {
    setBusy(true);
    setError(null);
    try {
      const tableNum = Number(tables);
      if (!Number.isFinite(tableNum) || tableNum < 1 || tableNum > 100) {
        throw new Error(ar ? 'الطاولات بين 1 و100' : 'Tables must be 1–100');
      }
      if (hoursOn) {
        const bad = hours.some((d) => (d ? !HHMM.test(d.open) || !HHMM.test(d.close) : false));
        if (bad) throw new Error(ar ? 'صيغة الوقت HH:MM' : 'Time format must be HH:MM');
      }
      await api.saveShopSetup({ hours: hoursOn ? hours : null, table_count: tableNum });
      await refresh();
      go(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const runImport = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!csv.trim()) throw new Error(ar ? 'الصق محتوى CSV أولًا' : 'Paste the CSV contents first');
      const res = await api.importMenuCsv(csv, dryRun);
      setPreview(res);
      if (!dryRun) {
        setNotice(ar ? `تم استيراد ${res.createdItems} صنف` : `Imported ${res.createdItems} items`);
        await refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.publishOnboarding();
      setLiveUrl(res.url);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const stepLabels = [
    ar ? 'الهوية والعملة' : 'Identity & currency',
    ar ? 'المواعيد والطاولات' : 'Hours & tables',
    'CSV',
    ar ? 'النشر' : 'Publish',
  ];
  const ready = status ? status.steps.identity && status.steps.hours && status.steps.menu : false;

  return (
    <AmbientGlassBackground>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32, gap: 12 }}
      >
        <Title>{ar ? 'إعداد كافيك — 4 خطوات' : 'Set up your café — 4 steps'}</Title>
        <Muted>{ar ? 'من التسجيل لمنيو منشور في أقل من 10 دقائق.' : 'From signup to a published menu in under 10 minutes.'}</Muted>

        {/* شريط الخطوات */}
        <View style={styles.stepsRow}>
          {stepLabels.map((label, i) => {
            const done = liveUrl != null || i < step;
            const active = !liveUrl && i === step;
            return (
              <View key={label} style={styles.stepCol}>
                <View
                  style={[
                    styles.stepDot,
                    {
                      backgroundColor: done ? tokens.tint : active ? tokens.tint : tokens.surface3,
                      opacity: active && !done ? 0.55 : 1,
                    },
                  ]}
                >
                  {done ? (
                    <Ionicons name="checkmark" size={13} color={tokens.onTint} />
                  ) : (
                    <AppText size={12} weight="bold" color={active ? tokens.onTint : tokens.textMuted}>
                      {i + 1}
                    </AppText>
                  )}
                </View>
                <AppText size={10} weight="semibold" color={active ? tokens.tint : tokens.textMuted} style={styles.stepLabel}>
                  {label}
                </AppText>
              </View>
            );
          })}
        </View>

        <ErrorBanner message={error} />
        <InfoBanner message={notice} />

        {liveUrl ? (
          <GroupCard padded>
            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 12 }}>
              <AppText size={18} weight="bold">
                {ar ? 'منيوك منشور! الزبائن يشوفوه دلوقتي' : 'Your menu is live! Guests can see it now'}
              </AppText>
              <Muted style={{ textAlign: 'center' }}>{liveUrl}</Muted>
              <BtnTint label={ar ? 'دخول اللوحة' : 'Open dashboard'} onPress={onFinish} />
            </View>
          </GroupCard>
        ) : step === 0 ? (
          <GroupCard padded>
            <SectionLabel>{stepLabels[0]}</SectionLabel>
            <View style={{ gap: 10 }}>
              <Field
                label={ar ? 'اسم الكافيه' : 'Café name'}
                value={name}
                onChangeText={setName}
                maxLength={60}
                accessibilityLabel={ar ? 'اسم الكافيه' : 'Café name'}
              />
              <Field
                label={ar ? 'الرابط المختصر' : 'Short link'}
                hint={ar ? 'ثابت من لحظة إنشاء الحساب' : 'Fixed from account creation'}
                value={status?.shop.slug ?? ''}
                onChangeText={() => {}}
                editable={false}
                ltr
                accessibilityLabel={ar ? 'الرابط المختصر' : 'Short link'}
              />
              <SectionLabel>{ar ? 'العملة' : 'Currency'}</SectionLabel>
              <View style={styles.chipsRow}>
                {CURRENCIES.map((c) => (
                  <Chip key={c} label={c} selected={currency === c} onPress={() => setCurrency(c)} />
                ))}
              </View>
              <Field
                label={ar ? 'نسبة الضريبة % (0–30)' : 'Tax rate % (0–30)'}
                hint={ar ? 'الخادم بيحسابها على الطلبات' : 'Applied server-side on orders'}
                value={tax}
                onChangeText={setTax}
                keyboardType="decimal-pad"
                ltr
                accessibilityLabel={ar ? 'نسبة الضريبة' : 'Tax rate'}
              />
            </View>
            <View style={{ marginTop: 14 }}>
              <BtnTint label={ar ? 'حفظ ومتابعة' : 'Save & continue'} onPress={() => void saveIdentity()} loading={busy} />
            </View>
          </GroupCard>
        ) : step === 1 ? (
          <GroupCard padded>
            <SectionLabel>{stepLabels[1]}</SectionLabel>
            <View style={{ gap: 10 }}>
              <Chip
                label={ar ? 'تفعيل مواعيد العمل' : 'Use opening hours'}
                selected={hoursOn}
                onPress={() => setHoursOn((v) => !v)}
              />
              {!hoursOn && <Muted>{ar ? 'بدون مواعيد: المنيو مفتوح دائمًا' : 'Without a schedule: always open'}</Muted>}
              {hoursOn &&
                hours.map((d, i) => (
                  <View key={i} style={styles.dayRow}>
                    <AppText size={13} weight="semibold" color={tokens.textMuted} style={{ width: 76 }}>
                      {ar ? DAY_AR[i] : DAY_EN[i]}
                    </AppText>
                    <Chip
                      label={ar ? 'مفتوح' : 'Open'}
                      selected={!!d}
                      onPress={() =>
                        setHours((hs) => hs.map((x, xi) => (xi === i ? (x ? null : { open: '09:00', close: '23:00' }) : x)))
                      }
                    />
                    {d && (
                      <>
                        <Field
                          label=""
                          value={d.open}
                          onChangeText={(v) =>
                            setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, open: v } : x)))
                          }
                          ltr
                          maxLength={5}
                          style={styles.timeField}
                          accessibilityLabel={`${ar ? DAY_AR[i] : DAY_EN[i]} ${ar ? 'من' : 'from'}`}
                        />
                        <AppText color={tokens.textMuted}>→</AppText>
                        <Field
                          label=""
                          value={d.close}
                          onChangeText={(v) =>
                            setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, close: v } : x)))
                          }
                          ltr
                          maxLength={5}
                          style={styles.timeField}
                          accessibilityLabel={`${ar ? DAY_AR[i] : DAY_EN[i]} ${ar ? 'إلى' : 'to'}`}
                        />
                      </>
                    )}
                  </View>
                ))}
              <Field
                label={ar ? 'عدد الطاولات' : 'Tables'}
                value={tables}
                onChangeText={(v) => setTables(v.replace(/\D/g, ''))}
                keyboardType="number-pad"
                ltr
                maxLength={3}
                accessibilityLabel={ar ? 'عدد الطاولات' : 'Tables'}
              />
            </View>
            <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
              <BtnPlain label={ar ? 'رجوع' : 'Back'} onPress={() => go(0)} style={{ flex: 1 }} />
              <BtnTint
                label={ar ? 'حفظ ومتابعة' : 'Save & continue'}
                onPress={() => void saveSchedule()}
                loading={busy}
                style={{ flex: 2 }}
              />
            </View>
          </GroupCard>
        ) : step === 2 ? (
          <GroupCard padded>
            <SectionLabel>{stepLabels[2]}</SectionLabel>
            <Muted style={{ marginBottom: 8 }}>
              {ar
                ? 'الصق محتوى ملف CSV (الرأس: name,price,category) — معاينة قبل الاعتماد.'
                : 'Paste the CSV contents (header: name,price,category) — preview before importing.'}
            </Muted>
            <View style={styles.templateBox}>
              <AppText size={11} color={tokens.textMuted} style={styles.mono}>
                {TEMPLATE}
              </AppText>
              <BtnPlain
                label={ar ? 'نسخ القالب' : 'Copy template'}
                onPress={() => void Clipboard.setStringAsync(TEMPLATE)}
              />
            </View>
            <Field
              label="CSV"
              value={csv}
              onChangeText={setCsv}
              multiline
              ltr
              accessibilityLabel="CSV menu data"
            />
            {preview && (
              <View style={styles.previewBox}>
                <AppText size={13} weight="bold" color={tokens.textMuted}>
                  {preview.dryRun
                    ? ar
                      ? `معاينة: ${preview.errors.length} ملاحظة — لم يُكتب شيء`
                      : `Preview: ${preview.errors.length} notes — nothing written`
                    : ar
                      ? `تم استيراد ${preview.createdItems} صنف`
                      : `Imported ${preview.createdItems} items`}
                </AppText>
                {preview.errors.slice(0, 8).map((e) => (
                  <Muted key={`${e.row}-${e.error}`} size={12}>
                    #{e.row} {e.error}
                  </Muted>
                ))}
              </View>
            )}
            <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
              <BtnPlain label={ar ? 'رجوع' : 'Back'} onPress={() => go(1)} style={{ flex: 1 }} />
              <BtnPlain
                label={ar ? 'معاينة' : 'Preview'}
                onPress={() => void runImport(true)}
                disabled={busy}
                style={{ flex: 1 }}
              />
              <BtnTint
                label={ar ? 'استيراد' : 'Import'}
                onPress={() => void runImport(false)}
                loading={busy}
                style={{ flex: 1 }}
              />
            </View>
            <View style={{ marginTop: 8 }}>
              <BtnTint
                label={ar ? 'التالي ←' : 'Next →'}
                onPress={() => go(3)}
                disabled={!status?.steps.menu}
              />
            </View>
          </GroupCard>
        ) : (
          <GroupCard padded>
            <SectionLabel>{stepLabels[3]}</SectionLabel>
            <View style={{ gap: 8 }}>
              {(
                [
                  { ok: status?.steps.identity, label: ar ? 'الضريبة والعملة' : 'Tax and currency' },
                  { ok: status?.steps.hours, label: ar ? 'مواعيد العمل' : 'Opening hours' },
                  {
                    ok: status?.steps.menu,
                    label: status?.steps.menu
                      ? ar
                        ? `المنيو: ${status?.menuItems ?? 0} صنف`
                        : `Menu: ${status?.menuItems ?? 0} items`
                      : ar
                        ? 'ناقص: صنف واحد على الأقل'
                        : 'Missing: at least one item',
                  },
                ] as Array<{ ok?: boolean; label: string }>
              ).map((row) => (
                <View key={row.label} style={styles.checkRow}>
                  {row.ok ? (
                    <Ionicons name="checkmark" size={14} color={tokens.tint} />
                  ) : (
                    <AppText size={14} color={tokens.textMuted}>—</AppText>
                  )}
                  <AppText size={14} weight="semibold" color={row.ok ? tokens.text : tokens.textMuted}>
                    {row.label}
                  </AppText>
                </View>
              ))}
            </View>
            <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
              <BtnPlain label={ar ? 'رجوع' : 'Back'} onPress={() => go(2)} style={{ flex: 1 }} />
              <BtnTint
                label={ar ? 'نشر المنيو للزبائن' : 'Publish menu to guests'}
                onPress={() => void publish()}
                loading={busy}
                disabled={!ready}
                style={{ flex: 2 }}
              />
            </View>
          </GroupCard>
        )}
      </ScrollView>
    </AmbientGlassBackground>
  );
}

const styles = StyleSheet.create({
  stepsRow: { flexDirection: 'row', gap: 6 },
  stepCol: { flex: 1, alignItems: 'center', gap: 4 },
  stepDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  stepLabel: { textAlign: 'center' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  timeField: { width: 78 },
  mono: { fontFamily: 'monospace' },
  templateBox: {
    borderWidth: 1,
    borderColor: '#e7e5e4',
    borderRadius: 12,
    padding: 10,
    gap: 6,
    marginBottom: 10,
    backgroundColor: '#fafaf9',
  },
  previewBox: { marginTop: 10, gap: 4, padding: 10, borderRadius: 12, backgroundColor: '#f5f5f4' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
