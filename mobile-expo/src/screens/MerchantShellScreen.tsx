import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import type { OrderTicket } from '../api/types';
import { hasTable, nextTransition, visibleOrdersForRole } from '../api/types';
import { AppText, Muted } from '../components/typography';
import { GroupCard, SectionLabel } from '../components/GroupCard';
import { Segmented } from '../components/Segmented';
import { SwipeConfirm } from '../components/SwipeConfirm';
import { BtnPlain, BtnTint, IconButton } from '../components/buttons';
import { Chip } from '../components/Chip';
import { Meter, Toast } from '../components/feedback';
import { RollingNumber } from '../components/RollingNumber';
import { Sheet } from '../components/Sheet';
import { Field } from '../components/Field';
import { AppHeader } from '../components/AppHeader';
import { listenForForegroundPush } from '../notifications/push';
import { useMerchantPush } from '../notifications/useMerchantPush';
import { PushStatus } from '../components/PushStatus';
import { useShops } from '../state/ShopContext';
import { CashierTab } from './merchant/CashierTab';
import { ReservationsTab } from './merchant/ReservationsTab';
import { ReviewsTab } from './merchant/ReviewsTab';
import { InventoryTab } from './merchant/InventoryTab';
import OnboardingScreen from './OnboardingScreen';
import type { OnboardingStatus } from '../api/types';

type Props = RootScreen<'MerchantShell'>;

type Tab = 'orders' | 'kds' | 'pos' | 'reservations' | 'reviews' | 'analytics' | 'inventory' | 'settings';

export default function MerchantShellScreen({ navigation, route }: Props): React.ReactElement {
  const role = route.params?.role ?? 'owner';
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const shops = useShops();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [tab, setTab] = useState<Tab>('orders');
  const [orders, setOrders] = useState<OrderTicket[]>([]);
  const [eta, setEta] = useState(15);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [onlineOrdering, setOnlineOrdering] = useState(true);
  const [autoPrint, setAutoPrint] = useState(true);
  const [calledIds, setCalledIds] = useState<string[]>([]);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertTarget, setAlertTarget] = useState<'both' | 'owner' | 'cashier'>('both');
  const [alertMessage, setAlertMessage] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // البند 3: مالك محل مسودة → شاشة الإعداد الأربع بدل اللوحة التشغيلية.
  // null = بلا معلومة (تجريب/خطأ) فلا حجب — نفس منطق الويب.
  const [onboarding, setOnboarding] = useState<OnboardingStatus | null>(null);
  const reloadOnboarding = useCallback(() => {
    void api.fetchOnboarding().then(setOnboarding);
  }, [api]);
  useEffect(() => {
    reloadOnboarding();
  }, [reloadOnboarding]);
  const [shopsReady, setShopsReady] = useState(false);
  const [focusOrderId, setFocusOrderId] = useState<string | null>(null);

  const isOwner = role === 'owner';
  const isCashier = role === 'cashier' || role === 'staff';
  const isBarista = role === 'barista';
  const isWaiter = role === 'waiter';

  const loadOrders = useCallback(
    async (silent = false): Promise<OrderTicket[] | null> => {
      if (!silent) setRefreshing(true);
      try {
        const loaded = await api.fetchMerchantOrders();
        setOrders(loaded);
        return loaded;
      } catch (error) {
        setToast(error instanceof Error ? error.message : strings.checkConnection);
        return null;
      } finally {
        setRefreshing(false);
      }
    },
    [api, strings.checkConnection],
  );

  useEffect(() => {
    void loadOrders(true);
  }, [loadOrders]);

  // العضويات بعد الدخول: هي اللي تحدد المحل اللي كل طلب بيتحسب عليه
  const refreshShops = shops.refresh;
  useEffect(() => {
    let active = true;
    void refreshShops().finally(() => {
      if (active) setShopsReady(true);
    });
    return () => {
      active = false;
    };
  }, [refreshShops]);

  const shopKnown = Boolean(shops.shopId) || shops.needsPicker;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void loadOrders(true);
      // opened offline: the shop is still unknown, and alerts cannot register without it
      if (shopsReady && !shopKnown) void refreshShops();
    });
    return () => sub.remove();
  }, [loadOrders, refreshShops, shopKnown, shopsReady]);

  // تنبيهات الطلبات على الموبايل (المالك والكاشير فقط): التوكن بيتسجل بعد ما المحل يتحدد
  // ومع كل تغيير محل، وبيتلغى عند الخروج حتى لا يستمر الجهاز في استقبال تنبيهات المحل.
  const push = useMerchantPush(api, shops.current?.role ?? role, shopsReady ? shops.shopId : null);
  useEffect(() => {
    const sub = listenForForegroundPush((title, body) => {
      setToast(`${title} — ${body}`);
      void loadOrders(true);
    });
    return () => sub?.remove();
  }, [loadOrders]);

  // فتح التطبيق من إشعار: محل الإشعار، ثم تبويب الطلبات، والطلب نفسه في أول القائمة
  const tapped = route.params?.push;
  const handledTap = React.useRef<string | null>(null);
  const { shopId, memberships, choose } = shops;
  useEffect(() => {
    if (!tapped || !shopsReady || handledTap.current === tapped.id) return;
    handledTap.current = tapped.id;
    void (async () => {
      // no memberships means they could not be read (offline), not that the shop is foreign
      if (memberships.length > 0 && tapped.shopId && tapped.shopId !== shopId) {
        if (!memberships.some((m) => m.shop_id === tapped.shopId)) {
          setToast(ar ? 'هذا الإشعار يخص محلًا لا يفتحه هذا الحساب' : 'This alert belongs to a shop this account cannot open');
          return;
        }
        await choose(tapped.shopId);
      }
      if (tapped.orderId) {
        setTab('orders');
        setFocusOrderId(tapped.orderId);
      }
      const loaded = await loadOrders(true);
      if (tapped.orderId && loaded && !visibleOrdersForRole(loaded, role).some((o) => o.id === tapped.orderId)) {
        setToast(ar ? 'الطلب لم يعد في قائمتك' : 'That order is no longer in your list');
      }
    })();
  }, [ar, choose, loadOrders, memberships, role, shopId, shopsReady, tapped]);

  const triggerAlert = useCallback((): void => {
    if (soundAlerts) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, [soundAlerts]);

  const visible = useMemo(() => {
    const list = visibleOrdersForRole(orders, role);
    const focused = list.find((o) => o.id === focusOrderId);
    return focused ? [focused, ...list.filter((o) => o !== focused)] : list;
  }, [orders, role, focusOrderId]);

  const advance = async (order: OrderTicket): Promise<void> => {
    const transition = nextTransition(order, role);
    if (!transition) return;
    const nextStatus =
      transition.kind === 'accept' ? 'preparing' : transition.kind === 'ready' ? 'ready' : 'done';
    const updated = await api.updateOrderStage(order, nextStatus, eta);
    setOrders((current) => current.map((o) => (o.id === order.id ? updated : o)));
    if (transition.kind !== 'accept') triggerAlert();
  };

  const callPickup = async (order: OrderTicket): Promise<void> => {
    setCalledIds((current) => (current.includes(order.id) ? current : [...current, order.id]));
    triggerAlert();
    await api.callOrderPickup(order);
    setToast(ar ? 'تم نداء الويتر والكاشير' : 'Waiter and cashier called');
  };

  const sendAlert = async (): Promise<void> => {
    if (alertMessage.trim().length < 2) return;
    const result = await api.sendStaffAlert(alertTarget, alertMessage.trim());
    setAlertOpen(false);
    setAlertMessage('');
    triggerAlert();
    setToast(
      result.ok
        ? ar
          ? 'تم إرسال التنبيه فورًا'
          : 'Alert sent immediately'
        : (result.error ?? strings.checkConnection),
    );
  };

  const roleLabel =
    role === 'cashier' || role === 'staff'
      ? ar
        ? 'كاشير'
        : 'Cashier'
      : role === 'barista'
        ? ar
          ? 'باريستا'
          : 'Barista'
        : role === 'waiter'
          ? ar
            ? 'ويتر'
            : 'Waiter'
          : ar
            ? 'مالك المحل'
            : 'Owner';

  const tabs: {
    value: Tab;
    label: string;
    icon:
      | 'receipt-outline'
      | 'flame-outline'
      | 'calculator-outline'
      | 'calendar-outline'
      | 'star-outline'
      | 'bar-chart-outline'
      | 'cube-outline'
      | 'settings-outline';
  }[] = [
    { value: 'orders', label: strings.liveOrders, icon: 'receipt-outline' },
    ...(isOwner || isBarista ? [{ value: 'kds' as Tab, label: strings.kitchenKds, icon: 'flame-outline' as const }] : []),
    ...(isOwner || isCashier ? [{ value: 'pos' as Tab, label: strings.posCounter, icon: 'calculator-outline' as const }] : []),
    ...(isOwner || isCashier
      ? [{ value: 'reservations' as Tab, label: ar ? 'الحجوزات' : 'Bookings', icon: 'calendar-outline' as const }]
      : []),
    ...(isOwner ? [{ value: 'reviews' as Tab, label: ar ? 'التقييمات' : 'Reviews', icon: 'star-outline' as const }] : []),
    ...(isOwner ? [{ value: 'analytics' as Tab, label: strings.analytics, icon: 'bar-chart-outline' as const }] : []),
    ...(isOwner || isCashier
      ? [{ value: 'inventory' as Tab, label: ar ? 'المخزون' : 'Stock', icon: 'cube-outline' as const }]
      : []),
    ...(isOwner ? [{ value: 'settings' as Tab, label: strings.settings, icon: 'settings-outline' as const }] : []),
  ];

  const realRevenue = useMemo(
    () => orders.filter((o) => o.status !== 'pending' && o.status !== 'cancelled').reduce((s, o) => s + o.total, 0),
    [orders],
  );

  const logout = async (): Promise<void> => {
    await push.unregister();
    await api.logout();
    navigation.reset({
      index: 0,
      routes: [{ name: 'Home' }],
    });
  };

  const orderCard = (order: OrderTicket, dark = false): React.ReactElement => {
    const transition = nextTransition(order, role);
    const textColor = dark ? '#f3ede2' : tokens.text;
    return (
      <View
        key={order.id}
        style={[
          styles.orderCard,
          {
            backgroundColor: dark ? '#1f1c19' : tokens.surface,
            borderColor: dark
              ? order.status === 'pending'
                ? tokens.warning
                : tokens.tint
              : order.id === focusOrderId
                ? tokens.tint
                : 'transparent',
            borderWidth: dark || order.id === focusOrderId ? 1.5 : 0,
            shadowColor: tokens.shadow.color,
            shadowOpacity: dark ? 0 : tokens.shadow.opacity,
            shadowRadius: tokens.shadow.radius,
            shadowOffset: { width: 0, height: tokens.shadow.offsetY },
            elevation: dark ? 0 : tokens.shadow.elevation,
          },
        ]}
      >
        <View style={styles.rowBetween}>
          <AppText weight="bold" size={15} color={textColor} numberOfLines={1} style={styles.flex}>
            {`#${order.id} · ${hasTable(order.tableNumber) ? `${strings.tableLabel} ${order.tableNumber}` : strings.takeaway}`}
          </AppText>
          <AppText weight="bold" size={14} color={dark ? tokens.tint : tokens.price}>
            {strings.money(order.total, 'EGP')}
          </AppText>
        </View>
        <View style={styles.mt8}>
          {order.linesSummary.map((line) => (
            <AppText key={line} weight="semibold" size={dark ? 15 : 13.5} color={textColor} style={styles.lineItem}>
              {line}
            </AppText>
          ))}
        </View>
        <View style={styles.mt10}>
          <Chip
            label={
              order.status === 'pending'
                ? ar
                  ? 'بانتظار القبول'
                  : 'Awaiting accept'
                : order.status === 'preparing'
                  ? ar
                    ? 'يُحضّر'
                    : 'Preparing'
                  : order.status === 'ready'
                    ? ar
                      ? 'جاهز'
                      : 'Ready'
                    : order.status === 'done'
                      ? strings.completedOrder
                      : order.status
            }
            tone={order.status === 'pending' ? 'amber' : order.status === 'preparing' ? 'tint' : 'green'}
          />
        </View>
        <View style={styles.mt10}>
          {transition?.kind === 'accept' ? (
            <SwipeConfirm
              label={`${strings.acceptOrder} (${eta} ${ar ? 'د' : 'min'})`}
              onConfirm={() => void advance(order)}
            />
          ) : order.status === 'preparing' && isBarista ? (
            <BtnPlain
              label={
                calledIds.includes(order.id)
                  ? ar
                    ? 'إعادة نداء الويتر والكاشير'
                    : 'Ring Waiter & Cashier Again'
                  : ar
                    ? 'نداء الويتر والكاشير للاستلام'
                    : 'Call Waiter & Cashier'
              }
              icon="notifications-outline"
              onPress={() => void callPickup(order)}
            />
          ) : transition ? (
            <BtnPlain
              label={transition.kind === 'ready' ? (ar ? 'تم الاستلام للتقديم' : 'Picked Up (Ready)') : strings.completedOrder}
              onPress={() => void advance(order)}
            />
          ) : null}
        </View>
      </View>
    );
  };

  // البند 3: مالك بمسودة غير منشورة → تدفق الإعداد الأربع فقط (نفس شاشة الويب)
  if (isOwner && onboarding && onboarding.published === false) {
    return (
      <View style={{ flex: 1, backgroundColor: tokens.bg }}>
        <OnboardingScreen onFinish={reloadOnboarding} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <AppHeader
        title={strings.merchantPortal}
        subtitle={`${roleLabel} · ${ar ? 'تشغيل المطعم' : 'Restaurant operations'}`}
        showBack
        onBack={() => navigation.goBack()}
        right={
          <>
            {isBarista || isOwner ? (
              <IconButton
                icon="megaphone-outline"
                label={ar ? 'تنبيه للمدير / الكاشير' : 'Notify Manager / Cashier'}
                onPress={() => setAlertOpen(true)}
                color={tokens.text2}
              />
            ) : null}
            <IconButton icon="log-out-outline" label="logout" onPress={() => void logout()} color={tokens.text2} />
          </>
        }
      />
      <View style={styles.tabsWrap}>
        <Segmented value={tab} onChanged={setTab} items={tabs} scroll />
        {shops.memberships.length > 1 ? (
          <View style={styles.shopRow}>
            <Chip
              label={`${shops.current?.shop?.name ?? shops.shopId ?? ''} · ${strings.switchShop}`}
              tone="tint"
              onPress={() => setSwitcherOpen(true)}
            />
          </View>
        ) : null}
      </View>

      {tab === 'orders' ? (
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadOrders()} tintColor={tokens.tint} />}
        >
          <PushStatus state={push.state} onRetry={push.retry} />
          <View style={styles.stretchSegment}>
            <Segmented
              value={eta}
              onChanged={setEta}
              stretch
              items={[
                { value: 10, label: '10m' },
                { value: 15, label: '15m' },
                { value: 20, label: '20m' },
                { value: 30, label: '30m' },
              ]}
            />
          </View>
          {visible.length === 0 ? (
            <Muted style={styles.centerText}>{ar ? 'لا توجد طلبات لهذا الدور الآن' : 'No orders for this role right now'}</Muted>
          ) : (
            visible.map((order) => orderCard(order))
          )}
        </ScrollView>
      ) : tab === 'kds' ? (
        <ScrollView contentContainerStyle={[styles.list, { backgroundColor: '#121110', paddingBottom: insets.bottom + 32 }]}>
          {(isOwner ? orders.filter((o) => o.status !== 'done' && o.status !== 'cancelled') : orders.filter((o) => o.status === 'preparing')).map(
            (order) => orderCard(order, true),
          )}
        </ScrollView>
      ) : tab === 'pos' ? (
        <CashierTab orders={orders} onOrdersChanged={setOrders} />
      ) : tab === 'reservations' ? (
        <ReservationsTab />
      ) : tab === 'reviews' ? (
        <ReviewsTab orders={orders} />
      ) : tab === 'analytics' ? (
        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
          <View style={styles.row}>
            <GroupCard padded style={styles.flex}>
              <Muted size={11.5}>{ar ? 'مبيعات الطلبات المحمّلة' : 'Revenue of loaded orders'}</Muted>
              <RollingNumber value={realRevenue} suffix={ar ? ' ج.م' : ' EGP'} color={tokens.tint} />
            </GroupCard>
            <GroupCard padded style={styles.flex}>
              <Muted size={11.5}>{ar ? 'عدد الطلبات' : 'Order count'}</Muted>
              <RollingNumber value={orders.length} color={tokens.text} />
            </GroupCard>
          </View>
          <View style={[styles.demoBadge, { backgroundColor: tokens.warningSoft }]}>
            <Ionicons name="flask-outline" size={14} color={tokens.warning} />
            <AppText weight="semibold" size={11.5} color={tokens.warning} style={styles.flex}>
              {ar
                ? 'التقييم والأصناف الأعلى أدناه بيانات معاينة ثابتة، وليست أرقامًا حقيقية من الخادم'
                : 'The rating and top dishes below are fixed preview data, not server figures'}
            </AppText>
          </View>
          <GroupCard padded>
            <Muted size={11.5}>{ar ? 'متوسط التقييم (معاينة)' : 'Guest rating (preview)'}</Muted>
            <View style={styles.row}>
              <Ionicons name="star" size={18} color={tokens.warning} />
              <AppText weight="bold" size={18}>
                4.9 / 5.0
              </AppText>
            </View>
          </GroupCard>
          <SectionLabel>{ar ? 'الأصناف الأعلى طلبًا (معاينة)' : 'Top performing dishes (preview)'}</SectionLabel>
          <GroupCard padded style={styles.gap14}>
            {[
              { label: ar ? 'برجر واجيو مشوي' : 'Grilled Wagyu Burger', ratio: 0.92, pct: '92%' },
              { label: ar ? 'لاتيه مثلج كراميل' : 'Iced Caramel Latte', ratio: 0.78, pct: '78%' },
              { label: ar ? 'بيتزا مارغريتا نابولي' : 'Neapolitan Margherita', ratio: 0.64, pct: '64%' },
              { label: ar ? 'تشيز كيك التوت' : 'Berry Basque Cheesecake', ratio: 0.49, pct: '49%' },
            ].map((row) => (
              <View key={row.label} style={styles.gap6}>
                <View style={styles.rowBetween}>
                  <AppText weight="semibold" size={13}>
                    {row.label}
                  </AppText>
                  <AppText weight="bold" size={12}>
                    {row.pct}
                  </AppText>
                </View>
                <Meter ratio={row.ratio} />
              </View>
            ))}
          </GroupCard>
        </ScrollView>
      ) : tab === 'inventory' ? (
        <InventoryTab role={role} />
      ) : (
        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
          <PushStatus state={push.state} onRetry={push.retry} verbose />
          <GroupCard>
            {[
              {
                key: 'online',
                label: ar ? 'استقبال طلبات الطاولات أونلاين' : 'Accept Table QR Orders',
                value: onlineOrdering,
                set: setOnlineOrdering,
              },
              {
                key: 'sound',
                label: ar ? 'التنبيه الصوتي للطلبات الجديدة' : 'New Order Sound Chime',
                value: soundAlerts,
                set: setSoundAlerts,
              },
              {
                key: 'auto',
                label: ar ? 'إرسال تلقائي لشاشة المطبخ KDS' : 'Auto-route to Kitchen KDS',
                value: autoPrint,
                set: setAutoPrint,
              },
            ].map((row, index) => (
              <Pressable
                key={row.key}
                accessibilityRole="switch"
                accessibilityState={{ checked: row.value }}
                accessibilityLabel={row.label}
                onPress={() => row.set(!row.value)}
                style={[
                  styles.settingRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.separator },
                ]}
              >
                <AppText weight="semibold" size={13.5} style={styles.flex}>
                  {row.label}
                </AppText>
                <Chip label={row.value ? (ar ? 'مفعّل' : 'On') : ar ? 'متوقف' : 'Off'} tone={row.value ? 'tint' : 'neutral'} />
              </Pressable>
            ))}
          </GroupCard>
          <Muted size={11.5} style={styles.centerText}>
            {ar
              ? 'مفاتيح الإعدادات محفوظة على الجهاز فقط في هذا الإصدار، وليست على الخادم.'
              : 'These toggles are kept on the device in this version; they are not stored on the server.'}
          </Muted>
        </ScrollView>
      )}

      <Sheet visible={alertOpen} onClose={() => setAlertOpen(false)} title={ar ? 'تنبيه للمدير أو الكاشير' : 'Notify Manager or Cashier'}>
        <View style={styles.gap12}>
          <Segmented
            value={alertTarget}
            onChanged={setAlertTarget}
            stretch
            items={[
              { value: 'both', label: ar ? 'المدير والكاشير' : 'Both' },
              { value: 'owner', label: ar ? 'المدير فقط' : 'Manager' },
              { value: 'cashier', label: ar ? 'الكاشير فقط' : 'Cashier' },
            ]}
          />
          <Field
            label={ar ? 'اكتب ما يحتاج تعديلًا أو تجهيزًا…' : 'Write what needs attention…'}
            value={alertMessage}
            onChangeText={setAlertMessage}
            multiline
            maxLength={400}
          />
          <BtnTint label={ar ? 'إرسال' : 'Send'} onPress={() => void sendAlert()} />
        </View>
      </Sheet>
      {/* اختيار المحل إجباري لصاحب أكتر من محل: مفيش إغلاق غير بالاختيار */}
      <Sheet
        visible={shops.needsPicker}
        onClose={() => {}}
        title={strings.shopPickerTitle}
        closeLabel={strings.shopPickerTitle}
      >
        <View style={styles.gap12}>
          <Muted>{strings.shopPickerHint}</Muted>
          {shops.memberships.map((membership) => (
            <Pressable
              key={membership.shop_id}
              onPress={() => {
                void (async () => {
                  await shops.choose(membership.shop_id);
                  setSwitcherOpen(false);
                  await loadOrders(true);
                })();
              }}
              style={[styles.shopRowCard, { backgroundColor: tokens.surface2, borderColor: tokens.border }]}
            >
              <View style={styles.flex}>
                <AppText weight="semibold" size={14}>
                  {membership.shop?.name ?? membership.shop_id}
                </AppText>
                <Muted>{membership.shop?.slug ?? ''}</Muted>
              </View>
              <AppText weight="bold" size={12} color={tokens.accentText}>
                {membership.role}
              </AppText>
            </Pressable>
          ))}
        </View>
      </Sheet>

      <Sheet
        visible={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        title={strings.switchShop}
        closeLabel={strings.switchShop}
      >
        <View style={styles.gap12}>
          {shops.memberships.map((membership) => (
            <Pressable
              key={membership.shop_id}
              onPress={() => {
                void (async () => {
                  await shops.choose(membership.shop_id);
                  setSwitcherOpen(false);
                  await loadOrders(true);
                })();
              }}
              style={[
                styles.shopRowCard,
                {
                  backgroundColor: membership.shop_id === shops.shopId ? tokens.accentSoft : tokens.surface2,
                  borderColor: tokens.border,
                },
              ]}
            >
              <View style={styles.flex}>
                <AppText weight="semibold" size={14}>
                  {membership.shop?.name ?? membership.shop_id}
                </AppText>
                <Muted>{membership.shop?.slug ?? ''}</Muted>
              </View>
              {membership.shop_id === shops.shopId ? (
                <Ionicons name="checkmark-circle" size={18} color={tokens.accentText} />
              ) : null}
            </Pressable>
          ))}
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  stretchSegment: { alignSelf: 'stretch' },
  tabsWrap: { paddingHorizontal: 12, paddingVertical: 10 },
  list: { paddingHorizontal: 16, gap: 12 },
  orderCard: { borderRadius: 20, padding: 16 },
  lineItem: { paddingBottom: 4 },
  mt8: { marginTop: 8 },
  mt10: { marginTop: 10 },
  centerText: { textAlign: 'center', paddingVertical: 12 },
  demoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
  },
  gap14: { gap: 14 },
  gap6: { gap: 6 },
  gap12: { gap: 12 },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  posBar: { position: 'absolute', start: 0, end: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10 },
  shopRow: { marginTop: 8, flexDirection: 'row' },
  shopRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
