import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { GroupCard, SectionLabel } from '../components/GroupCard';
import { AmbientGlassBackground } from '../components/AmbientGlassBackground';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import { IS_ADMIN_EDITION } from '../api/config';
import type { RootScreen } from '../navigation/types';
import type {
  PaymentRequest,
  PlatformNotification,
  PlatformOverview,
  PlatformSettings,
  PlatformShop,
  SignupRequest,
} from '../api/types';
import { unread } from '../api/types';
import { AppText, Muted, Title } from '../components/typography';
import { Segmented } from '../components/Segmented';
import { BtnPlain, BtnTint, IconButton } from '../components/buttons';
import { Chip } from '../components/Chip';
import { Field } from '../components/Field';
import { Sheet } from '../components/Sheet';
import { SkeletonList, Toast, EmptyState } from '../components/feedback';
import { RollingNumber } from '../components/RollingNumber';
import { AppHeader } from '../components/AppHeader';
import { registerForPush, listenForForegroundPush } from '../notifications/push';

type Props = RootScreen<'PlatformAdminShell'>;
type Tab = 'overview' | 'signups' | 'shops' | 'payments' | 'settings';

const POLL_MS = 20000;

export default function PlatformAdminShellScreen({ navigation, route }: Props): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [shops, setShops] = useState<PlatformShop[]>([]);
  const [payments, setPayments] = useState<PaymentRequest[]>([]);
  const [signups, setSignups] = useState<SignupRequest[]>([]);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [resetInfo, setResetInfo] = useState<{ email: string; password: string } | null>(null);

  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newOwner, setNewOwner] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  const [form, setForm] = useState<PlatformSettings | null>(null);

  const reload = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setRefreshing(true);
      try {
        const [nextOverview, nextShops, nextPayments, nextSignups, nextNotifications, nextSettings] =
          await Promise.all([
            api.fetchPlatformOverview(),
            api.fetchPlatformShops(query, showArchived),
            api.fetchPaymentRequests(),
            api.fetchSignupRequests(),
            api.fetchPlatformNotifications(),
            api.fetchPlatformSettings(),
          ]);
        setOverview(nextOverview);
        setShops(nextShops);
        setPayments(nextPayments);
        setSignups(nextSignups);
        setNotifications(nextNotifications);
        setSettings(nextSettings);
        setForm((current) => current ?? nextSettings);
      } catch (error) {
        setToast(error instanceof Error ? error.message : strings.checkConnection);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [api, query, showArchived, strings.checkConnection],
  );

  useEffect(() => {
    void reload(true);
  }, [reload]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void reload(true);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  // A tapped notification picks the tab; `pushId` makes a repeated tap count.
  const pushTab = route.params?.tab;
  const pushId = route.params?.pushId;
  useEffect(() => {
    if (pushTab) setTab(pushTab);
  }, [pushTab, pushId]);

  // FCM registration is platform admin only and never in a demo session.
  useEffect(() => {
    void registerForPush(api);
    const sub = listenForForegroundPush((title, body) => {
      setToast(`${title} — ${body}`);
      void reload(true);
    });
    return () => sub?.remove();
  }, [api, reload]);

  const pendingSignups = signups.filter((s) => s.status === 'pending').length;
  const pendingPayments = payments.filter((p) => p.status === 'pending').length;
  const unreadNotifs = notifications.filter(unread);

  const logout = async (): Promise<void> => {
    await api.logout();
    if (IS_ADMIN_EDITION) {
      navigation.reset({ index: 0, routes: [{ name: 'MerchantLogin', params: { initialRole: 'platform_admin', lockRole: true } }] });
    } else {
      navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    }
  };

  const createShop = async (): Promise<void> => {
    setCreating(true);
    const result = await api.createPlatformShop({
      name: newName,
      slug: newSlug,
      phone: newPhone,
      ownerEmail: newOwner,
      ownerPassword: newPassword,
    });
    setCreating(false);
    if (!result.ok) {
      setToast(result.error ?? strings.checkConnection);
      return;
    }
    setCreateOpen(false);
    setNewName('');
    setNewSlug('');
    setNewPhone('');
    setNewOwner('');
    setNewPassword('');
    setToast(ar ? 'تم إنشاء المتجر' : 'Shop created');
    await reload(true);
  };

  const stats = useMemo(
    () =>
      overview
        ? [
            { label: ar ? 'المتاجر' : 'Shops', value: overview.shopsTotal },
            { label: ar ? 'باقة برو' : 'Pro plan', value: overview.shopsPro },
            { label: ar ? 'نشطة' : 'Active', value: overview.shopsActive },
            { label: ar ? 'تجريبية' : 'Trial', value: overview.shopsTrial },
            { label: ar ? 'طلبات اليوم' : 'Orders today', value: overview.ordersToday },
            { label: ar ? 'طلبات الشهر' : 'Orders month', value: overview.ordersMonth },
            { label: ar ? 'الأصناف' : 'Items', value: overview.itemsTotal },
            { label: ar ? 'مقفولة' : 'Locked', value: overview.shopsLocked },
          ]
        : [],
    [ar, overview],
  );

  const tabs: { value: Tab; label: string; icon: 'grid-outline' | 'person-add-outline' | 'storefront-outline' | 'card-outline' | 'settings-outline' }[] = [
    { value: 'overview', label: strings.overviewTab, icon: 'grid-outline' },
    {
      value: 'signups',
      label: pendingSignups > 0 ? `${strings.signupsTab} (${pendingSignups})` : strings.signupsTab,
      icon: 'person-add-outline',
    },
    { value: 'shops', label: strings.shopsTab, icon: 'storefront-outline' },
    {
      value: 'payments',
      label: pendingPayments > 0 ? `${ar ? 'الدفع' : 'Payments'} (${pendingPayments})` : ar ? 'الدفع' : 'Payments',
      icon: 'card-outline',
    },
    { value: 'settings', label: strings.settingsTab, icon: 'settings-outline' },
  ];

  return (
    <AmbientGlassBackground>
      <View style={styles.flex}>
      <AppHeader
        title={IS_ADMIN_EDITION ? 'Z QR Admin' : strings.platformOwnerPortal}
        subtitle={`${ar ? 'إدارة المنصة' : 'Platform console'} · ${api.getBaseUrl().replace(/^https?:\/\//, '')}`}
        showBack={!IS_ADMIN_EDITION}
        right={
          <>
            <IconButton icon="refresh-outline" label="refresh" onPress={() => void reload(true)} color={tokens.text2} />
            <IconButton icon="log-out-outline" label="logout" onPress={() => void logout()} color={tokens.text2} />
          </>
        }
      />

      <View style={styles.tabsWrap}>
        <Segmented value={tab} onChanged={setTab} items={tabs} scroll />
      </View>

      {unreadNotifs.length > 0 || pendingSignups > 0 || pendingPayments > 0 ? (
        <View style={[styles.alertBar, { backgroundColor: tokens.accentSoft, borderColor: tokens.tint }]}>
          <Ionicons name="notifications" size={18} color={tokens.accentText} />
          <View style={styles.flex}>
            <AppText weight="bold" size={12} color={tokens.accentText} numberOfLines={1}>
              {unreadNotifs[0]?.title ?? (ar ? 'شريط إشعارات المنصة' : 'Platform alerts')}
            </AppText>
            <Muted size={11} numberOfLines={1}>
              {unreadNotifs[0]?.body ??
                (ar
                  ? `حسابات بانتظار التفعيل: ${pendingSignups} · دفعات معلقة: ${pendingPayments}`
                  : `Pending signups: ${pendingSignups} · Pending payments: ${pendingPayments}`)}
            </Muted>
          </View>
          {unreadNotifs.length > 0 ? (
            <IconButton
              icon="checkmark-done-outline"
              label="mark read"
              color={tokens.accentText}
              onPress={() => {
                void api.markAllPlatformNotificationsRead().then(() => reload(true));
              }}
            />
          ) : null}
        </View>
      ) : null}

      {loading && !overview ? (
        <SkeletonList rows={5} />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void reload()} tintColor={tokens.tint} />}
        >
          {tab === 'overview' && overview ? (
            <>
              <Title size={20}>{ar ? 'نظرة عامة على المنصة' : 'Platform Overview'}</Title>
              <View style={styles.grid}>
                {stats.map((stat) => (
                  <GroupCard key={stat.label} padded style={styles.gridCell}>
                    <Muted size={11}>{stat.label}</Muted>
                    <RollingNumber value={stat.value} size={20} color={tokens.tint} />
                  </GroupCard>
                ))}
              </View>
              <GroupCard padded>
                <Muted size={11.5}>{ar ? 'الإيراد الشهري التقديري (MRR)' : 'Estimated MRR'}</Muted>
                <RollingNumber
                  value={overview.mrrEstimate}
                  suffix={ar ? ' ج.م' : ' EGP'}
                  size={22}
                  color={tokens.price}
                />
                <Muted size={11.5}>{`${ar ? 'سعر الاشتراك الشهري' : 'Monthly price'}: ${strings.money(overview.monthlyPrice, 'EGP')}`}</Muted>
              </GroupCard>
              <Muted size={11.5}>
                {ar
                  ? 'البيانات أعلاه من /api/admin/overview. إجراءات الكتابة (إنشاء متجر، قفل، أرشفة، إعادة تعيين) متاحة لكنها لم تُستخدم على المنصة الحقيقية.'
                  : 'The figures above come from /api/admin/overview. Write actions exist but were not exercised against the live platform.'}
              </Muted>
            </>
          ) : null}

          {tab === 'signups' ? (
            <>
              <Title size={19}>{ar ? 'طلبات تسجيل الحسابات' : 'New cafe account requests'}</Title>
              {signups.length === 0 ? (
                <EmptyState icon="person-add-outline" title={ar ? 'لا توجد طلبات' : 'No requests'} />
              ) : (
                signups.map((request) => (
                  <GroupCard key={request.id} padded>
                    <View style={styles.rowBetween}>
                      <AppText weight="bold" size={15}>
                        {request.shopName}
                      </AppText>
                      <Chip
                        label={request.status}
                        tone={request.status === 'pending' ? 'amber' : request.status === 'approved' ? 'green' : 'red'}
                      />
                    </View>
                    <Muted size={12}>{`${request.usernameNormalized} · ${request.suggestedSlug}`}</Muted>
                    {request.status === 'pending' ? (
                      <View style={styles.actionsRow}>
                        <BtnTint
                          label={ar ? 'موافقة' : 'Approve'}
                          style={styles.flex}
                          onPress={() => {
                            void api.reviewSignupRequest(request.id, 'approve').then((r) => {
                              setToast(r.ok ? (ar ? 'تمت الموافقة' : 'Approved') : (r.error ?? ''));
                              void reload(true);
                            });
                          }}
                        />
                        <BtnPlain
                          label={ar ? 'رفض' : 'Reject'}
                          tone="danger"
                          style={styles.flex}
                          onPress={() => {
                            void api.reviewSignupRequest(request.id, 'reject').then((r) => {
                              setToast(r.ok ? (ar ? 'تم الرفض' : 'Rejected') : (r.error ?? ''));
                              void reload(true);
                            });
                          }}
                        />
                      </View>
                    ) : null}
                  </GroupCard>
                ))
              )}
            </>
          ) : null}

          {tab === 'shops' ? (
            <>
              <Field label={ar ? 'ابحث بالاسم أو المعرّف أو البريد' : 'Search by name, slug or email'} value={query} onChangeText={setQuery} icon="search-outline" />
              <View style={styles.rowBetween}>
                <Chip
                  label={ar ? 'المؤرشفة' : 'Archived'}
                  tone={showArchived ? 'tint' : 'neutral'}
                  selected={showArchived}
                  onPress={() => setShowArchived((v) => !v)}
                />
                <BtnTint label={ar ? 'متجر جديد' : 'New shop'} icon="add-outline" onPress={() => setCreateOpen(true)} />
              </View>
              {shops.length === 0 ? (
                <EmptyState icon="storefront-outline" title={ar ? 'لا توجد متاجر' : 'No shops'} />
              ) : (
                shops.map((shop) => (
                  <GroupCard key={shop.id} padded>
                    <View style={styles.rowBetween}>
                      <AppText weight="bold" size={15} numberOfLines={1} style={styles.flex}>
                        {shop.name}
                      </AppText>
                      <Chip label={shop.plan} tone={shop.plan === 'pro' ? 'tint' : 'neutral'} />
                    </View>
                    <Muted size={12}>{`${shop.slug} · ${shop.ownerEmail ?? '-'} · ${shop.status}`}</Muted>
                    <View style={styles.actionsRow}>
                      <BtnPlain
                        label={ar ? 'دفع' : 'Paid'}
                        style={styles.flex}
                        onPress={() => {
                          void api.markShopPaid(shop.id, 1).then((r) => {
                            setToast(r.ok ? (r.invoiceNumber ?? '') : (r.error ?? ''));
                            void reload(true);
                          });
                        }}
                      />
                      <BtnPlain
                        label={ar ? (shop.locked ? 'فتح' : 'قفل') : shop.locked ? 'Unlock' : 'Lock'}
                        style={styles.flex}
                        onPress={() => {
                          void api.setShopLocked(shop.id, !shop.locked).then(() => reload(true));
                        }}
                      />
                      <BtnPlain
                        label={ar ? (shop.archived ? 'استرجاع' : 'أرشفة') : shop.archived ? 'Restore' : 'Archive'}
                        tone="danger"
                        style={styles.flex}
                        onPress={() => {
                          void api.setShopArchived(shop.id, !shop.archived).then(() => reload(true));
                        }}
                      />
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void api.resetShopOwnerPassword(shop.id).then((r) => {
                          if (r.ok && r.generatedPassword) {
                            setResetInfo({ email: r.ownerEmail ?? '', password: r.generatedPassword });
                          } else {
                            setToast(r.error ?? '');
                          }
                        });
                      }}
                      style={styles.resetLink}
                    >
                      <Ionicons name="key-outline" size={14} color={tokens.accentText} />
                      <AppText weight="semibold" size={12.5} color={tokens.accentText}>
                        {ar ? 'إعادة تعيين كلمة مرور المالك' : 'Reset owner password'}
                      </AppText>
                    </Pressable>
                  </GroupCard>
                ))
              )}
            </>
          ) : null}

          {tab === 'payments' ? (
            <>
              <Title size={19}>{ar ? 'طلبات الدفع' : 'Payment requests'}</Title>
              {payments.length === 0 ? (
                <EmptyState icon="card-outline" title={ar ? 'لا توجد طلبات دفع' : 'No payment requests'} />
              ) : (
                payments.map((payment) => (
                  <GroupCard key={payment.id} padded>
                    <View style={styles.rowBetween}>
                      <AppText weight="bold" size={14}>
                        {strings.money(payment.amount, payment.currency)}
                      </AppText>
                      <Chip label={payment.status} tone={payment.status === 'pending' ? 'amber' : 'green'} />
                    </View>
                    <Muted size={12}>{`${payment.proofFilename} · ${payment.shopId}`}</Muted>
                    {payment.status === 'pending' ? (
                      <View style={styles.actionsRow}>
                        <BtnTint
                          label={ar ? 'قبول' : 'Approve'}
                          style={styles.flex}
                          onPress={() => {
                            void api.reviewPaymentRequest(payment.id, 'approve').then((r) => {
                              setToast(r.ok ? (ar ? 'تم القبول' : 'Approved') : (r.error ?? ''));
                              void reload(true);
                            });
                          }}
                        />
                        <BtnPlain
                          label={ar ? 'رفض' : 'Reject'}
                          tone="danger"
                          style={styles.flex}
                          onPress={() => {
                            void api.reviewPaymentRequest(payment.id, 'reject').then((r) => {
                              setToast(r.ok ? (ar ? 'تم الرفض' : 'Rejected') : (r.error ?? ''));
                              void reload(true);
                            });
                          }}
                        />
                      </View>
                    ) : null}
                  </GroupCard>
                ))
              )}
            </>
          ) : null}

          {tab === 'settings' && form ? (
            <>
              <Title size={19}>{ar ? 'إعدادات المنصة' : 'Platform settings'}</Title>
              <GroupCard padded style={styles.gap12}>
                <Field label={ar ? 'اسم المنصة' : 'Platform name'} value={form.platformName} onChangeText={(v) => setForm({ ...form, platformName: v })} />
                <Field label={ar ? 'بريد الدعم' : 'Support email'} value={form.supportEmail} onChangeText={(v) => setForm({ ...form, supportEmail: v })} ltr />
                <Field
                  label={ar ? 'السعر الشهري' : 'Monthly price'}
                  value={String(form.monthlyPrice)}
                  onChangeText={(v) => setForm({ ...form, monthlyPrice: Number.parseFloat(v) || 0 })}
                  ltr
                  keyboardType="decimal-pad"
                />
                <Field
                  label={ar ? 'تعليمات الدفع' : 'Payment instructions'}
                  value={form.paymentInstructions}
                  onChangeText={(v) => setForm({ ...form, paymentInstructions: v })}
                  multiline
                />
                <View style={styles.rowBetween}>
                  <AppText weight="semibold" size={13.5} style={styles.flex}>
                    {ar ? 'السماح بإنشاء متاجر جديدة' : 'Allow new shop creation'}
                  </AppText>
                  <Chip
                    label={form.shopCreationEnabled ? (ar ? 'مفعّل' : 'On') : ar ? 'متوقف' : 'Off'}
                    tone={form.shopCreationEnabled ? 'tint' : 'neutral'}
                    onPress={() => setForm({ ...form, shopCreationEnabled: !form.shopCreationEnabled })}
                  />
                </View>
                <BtnTint
                  label={ar ? 'حفظ الإعدادات' : 'Save settings'}
                  onPress={() => {
                    void api
                      .updatePlatformSettings({
                        platform_name: form.platformName,
                        support_email: form.supportEmail,
                        monthly_price: form.monthlyPrice,
                        payment_instructions: form.paymentInstructions,
                        shop_creation_enabled: form.shopCreationEnabled,
                      })
                      .then((r) => {
                        setToast(r.ok ? (ar ? 'تم الحفظ' : 'Saved') : (r.error ?? ''));
                        if (r.ok && r.settings) {
                          setSettings(r.settings);
                          setForm(r.settings);
                        }
                      });
                  }}
                />
              </GroupCard>
              <SectionLabel>{ar ? 'الإشعارات' : 'Notifications'}</SectionLabel>
              <GroupCard>
                {notifications.length === 0 ? (
                  <Muted style={styles.pad14}>{ar ? 'لا توجد إشعارات' : 'No notifications'}</Muted>
                ) : (
                  notifications.map((entry, index) => (
                    <View
                      key={entry.id}
                      style={[
                        styles.notifRow,
                        index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.separator },
                      ]}
                    >
                      <Ionicons
                        name={unread(entry) ? 'notifications' : 'notifications-outline'}
                        size={18}
                        color={unread(entry) ? tokens.tint : tokens.textMuted}
                      />
                      <View style={styles.flex}>
                        <AppText weight={unread(entry) ? 'bold' : 'medium'} size={13}>
                          {entry.title}
                        </AppText>
                        <Muted size={11.5}>{entry.body}</Muted>
                      </View>
                    </View>
                  ))
                )}
              </GroupCard>
              {settings ? <Muted size={11.5}>{`${ar ? 'الاسم الحالي' : 'Current name'}: ${settings.platformName}`}</Muted> : null}
            </>
          ) : null}
        </ScrollView>
      )}

      <Sheet visible={createOpen} onClose={() => setCreateOpen(false)} title={ar ? 'متجر جديد' : 'New shop'}>
        <View style={styles.gap12}>
          <Field label={ar ? 'اسم المتجر' : 'Shop name'} value={newName} onChangeText={setNewName} />
          <Field label={ar ? 'المعرّف' : 'Slug'} value={newSlug} onChangeText={setNewSlug} ltr />
          <Field label={ar ? 'الهاتف' : 'Phone'} value={newPhone} onChangeText={setNewPhone} ltr keyboardType="phone-pad" />
          <Field label={ar ? 'بريد المالك' : 'Owner email'} value={newOwner} onChangeText={setNewOwner} ltr />
          <Field label={ar ? 'كلمة مرور المالك' : 'Owner password'} value={newPassword} onChangeText={setNewPassword} ltr secure secureHidden />
          <BtnTint label={ar ? 'إنشاء' : 'Create'} loading={creating} onPress={() => void createShop()} />
        </View>
      </Sheet>

      <Sheet
        visible={resetInfo !== null}
        onClose={() => setResetInfo(null)}
        title={ar ? 'كلمة مرور مؤقتة جديدة' : 'New temporary password'}
      >
        <View style={styles.gap12}>
          <Muted>{ar ? 'أرسلها للمالك وسيُطلب منه تغييرها عند أول دخول.' : 'Send it to the owner; they must change it on first sign-in.'}</Muted>
          <AppText weight="bold" size={16} color={tokens.accentText}>{resetInfo?.email}</AppText>
          <AppText weight="bold" size={16}>{resetInfo?.password}</AppText>
          <BtnTint label={strings.close} onPress={() => setResetInfo(null)} />
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
      </View>
    </AmbientGlassBackground>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap12: { gap: 12 },
  tabsWrap: { paddingHorizontal: 12, paddingVertical: 10 },
  alertBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 8,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  content: { paddingHorizontal: 16, gap: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridCell: { width: '48.5%', gap: 2 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  resetLink: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 10 },
  pad14: { padding: 14 },
  notifRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 14 },
});
