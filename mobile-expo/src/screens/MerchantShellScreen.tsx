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
import { demoMenu } from '../api/demo';
import { AppText, Muted } from '../components/typography';
import { GroupCard, SectionLabel } from '../components/GroupCard';
import { Segmented } from '../components/Segmented';
import { SwipeConfirm } from '../components/SwipeConfirm';
import { BtnPlain, BtnTint, IconButton } from '../components/buttons';
import { Stepper } from '../components/Stepper';
import { Chip } from '../components/Chip';
import { Meter, Toast, KineticCheck } from '../components/feedback';
import { RollingNumber } from '../components/RollingNumber';
import { Sheet } from '../components/Sheet';
import { Field } from '../components/Field';
import { AppHeader } from '../components/AppHeader';
import { registerMerchantPush, listenForForegroundPush } from '../notifications/push';

type Props = RootScreen<'MerchantShell'>;

type Tab = 'orders' | 'kds' | 'pos' | 'analytics' | 'settings';

export default function MerchantShellScreen({ navigation, route }: Props): React.ReactElement {
  const role = route.params?.role ?? 'owner';
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [tab, setTab] = useState<Tab>('orders');
  const [orders, setOrders] = useState<OrderTicket[]>([]);
  const [eta, setEta] = useState(15);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [onlineOrdering, setOnlineOrdering] = useState(true);
  const [autoPrint, setAutoPrint] = useState(true);
  const [posCart, setPosCart] = useState<Record<string, number>>({});
  const [calledIds, setCalledIds] = useState<string[]>([]);
  const [posSent, setPosSent] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertTarget, setAlertTarget] = useState<'both' | 'owner' | 'cashier'>('both');
  const [alertMessage, setAlertMessage] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const isOwner = role === 'owner';
  const isCashier = role === 'cashier' || role === 'staff';
  const isBarista = role === 'barista';
  const isWaiter = role === 'waiter';

  const loadOrders = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setRefreshing(true);
      try {
        const loaded = await api.fetchMerchantOrders();
        setOrders(loaded);
      } catch (error) {
        setToast(error instanceof Error ? error.message : strings.checkConnection);
      } finally {
        setRefreshing(false);
      }
    },
    [api, strings.checkConnection],
  );

  useEffect(() => {
    void loadOrders(true);
  }, [loadOrders]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void loadOrders(true);
    });
    return () => sub.remove();
  }, [loadOrders]);

  // تنبيهات الطلبات على الموبايل (المالك والكاشير فقط): تسجيل التوكن عند الدخول،
  // وإلغاؤه عند الخروج حتى لا يستمر الجهاز في استقبال تنبيهات المحل.
  const pushTokenRef = React.useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    void (async () => {
      const token = await registerMerchantPush(api, role);
      if (active) pushTokenRef.current = token;
    })();
    const sub = listenForForegroundPush((title, body) => {
      setToast(`${title} — ${body}`);
      void loadOrders(true);
    });
    return () => {
      active = false;
      sub?.remove();
    };
  }, [api, role, loadOrders]);

  const triggerAlert = useCallback((): void => {
    if (soundAlerts) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, [soundAlerts]);

  const visible = useMemo(() => visibleOrdersForRole(orders, role), [orders, role]);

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

  const tabs: { value: Tab; label: string; icon: 'receipt-outline' | 'flame-outline' | 'calculator-outline' | 'bar-chart-outline' | 'settings-outline' }[] = [
    { value: 'orders', label: strings.liveOrders, icon: 'receipt-outline' },
    ...(isOwner || isBarista ? [{ value: 'kds' as Tab, label: strings.kitchenKds, icon: 'flame-outline' as const }] : []),
    ...(isOwner || isCashier ? [{ value: 'pos' as Tab, label: strings.posCounter, icon: 'calculator-outline' as const }] : []),
    ...(isOwner ? [{ value: 'analytics' as Tab, label: strings.analytics, icon: 'bar-chart-outline' as const }] : []),
    ...(isOwner ? [{ value: 'settings' as Tab, label: strings.settings, icon: 'settings-outline' as const }] : []),
  ];

  const menu = useMemo(() => demoMenu('nile-cafe'), []);
  const posTotal = menu.items.reduce((sum, item) => sum + (posCart[item.id] ?? 0) * item.price, 0);
  const realRevenue = useMemo(
    () => orders.filter((o) => o.status !== 'pending' && o.status !== 'cancelled').reduce((s, o) => s + o.total, 0),
    [orders],
  );

  const logout = async (): Promise<void> => {
    const pushToken = pushTokenRef.current;
    if (pushToken) {
      await api.unregisterMerchantFcmToken(pushToken).catch(() => false);
      pushTokenRef.current = null;
    }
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
              : 'transparent',
            borderWidth: dark ? 1.5 : 0,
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
      </View>

      {tab === 'orders' ? (
        <ScrollView
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadOrders()} tintColor={tokens.tint} />}
        >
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
        <View style={styles.flex}>
          <ScrollView contentContainerStyle={[styles.list, { paddingBottom: 120 }]}>
            <View style={[styles.demoBadge, { backgroundColor: tokens.warningSoft }]}>
              <Ionicons name="flask-outline" size={14} color={tokens.warning} />
              <AppText weight="semibold" size={11.5} color={tokens.warning}>
                {ar ? 'قائمة تجريبية للمعاينة — ليست منيو المحل الحقيقي' : 'Demo menu for preview — not the live shop menu'}
              </AppText>
            </View>
            {menu.items.map((item) => (
              <GroupCard key={item.id} padded>
                <View style={styles.rowBetween}>
                  <View style={styles.flex}>
                    <AppText weight="semibold" size={14}>
                      {lang === 'en' && item.nameEn ? item.nameEn : item.name}
                    </AppText>
                    <AppText weight="bold" size={13} color={tokens.price}>
                      {strings.money(item.price, menu.currency)}
                    </AppText>
                  </View>
                  <Stepper
                    value={posCart[item.id] ?? 0}
                    min={0}
                    max={20}
                    size="sm"
                    onChanged={(qty) => setPosCart((current) => ({ ...current, [item.id]: qty }))}
                  />
                </View>
              </GroupCard>
            ))}
          </ScrollView>
          {posTotal > 0 ? (
            <View style={[styles.posBar, { paddingBottom: insets.bottom + 12 }]}>
              <BtnTint
                label={`${ar ? 'تحصيل وإرسال للمطبخ' : 'Charge & Send'} · ${strings.money(posTotal, menu.currency)}`}
                done={posSent}
                doneLabel={ar ? 'تم الإرسال' : 'Sent'}
                onPress={() => {
                  const summary = menu.items
                    .filter((item) => (posCart[item.id] ?? 0) > 0)
                    .map((item) => `${posCart[item.id]} × ${lang === 'en' && item.nameEn ? item.nameEn : item.name}`);
                  setOrders((current) => [
                    {
                      id: `POS-${Math.floor(Math.random() * 900) + 100}`,
                      status: 'accepted',
                      tableNumber: 0,
                      etaMinutes: 10,
                      total: posTotal,
                      createdAtMs: Date.now(),
                      note: '',
                      linesSummary: summary,
                    },
                    ...current,
                  ]);
                  setPosCart({});
                  setPosSent(true);
                  setTimeout(() => setPosSent(false), 900);
                }}
              />
            </View>
          ) : null}
        </View>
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
      ) : (
        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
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
});
