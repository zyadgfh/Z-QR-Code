import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { CartLine, MenuItem, OrderTicket, ShiftCloseResult, ShiftState } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard, SectionLabel } from '../../components/GroupCard';
import { Segmented } from '../../components/Segmented';
import { BtnPlain, BtnTint } from '../../components/buttons';
import { Stepper } from '../../components/Stepper';
import { Chip } from '../../components/Chip';
import { EmptyState, SkeletonList, Toast } from '../../components/feedback';
import { Sheet } from '../../components/Sheet';
import { Field } from '../../components/Field';
import { ItemSheet } from '../../components/ItemSheet';

type Mode = 'sale' | 'collect' | 'shift';
type Method = 'cash' | 'card' | 'instapay' | 'wallet' | 'unpaid';

/**
 * Counter cashier: real `/api/shop/pos/menu` + `/api/shop/orders/pos` + finance
 * shift/collection endpoints, with the demo fallback the rest of the shell uses.
 */
export function CashierTab({
  orders,
  onOrdersChanged,
}: {
  orders: OrderTicket[];
  onOrdersChanged: (next: OrderTicket[]) => void;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [mode, setMode] = useState<Mode>('sale');
  const [menu, setMenu] = useState<{ currency: string; categories: { id: string; name: string; nameEn?: string }[]; items: MenuItem[] } | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [category, setCategory] = useState<string>('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [service, setService] = useState<'pos' | 'takeaway'>('pos');
  const [method, setMethod] = useState<Method>('cash');
  const [sheetItem, setSheetItem] = useState<MenuItem | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [shift, setShift] = useState<ShiftState | null>(null);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [openSheet, setOpenSheet] = useState(false);
  const [openingCash, setOpeningCash] = useState('');
  const [closeSheet, setCloseSheet] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeResult, setCloseResult] = useState<ShiftCloseResult | null>(null);
  const [payTarget, setPayTarget] = useState<OrderTicket | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const currency = menu?.currency ?? 'EGP';

  const showError = useCallback(
    (error: unknown) => setToast(error instanceof Error ? error.message : strings.checkConnection),
    [strings.checkConnection],
  );

  const loadMenu = useCallback(async (): Promise<void> => {
    setMenuError(null);
    try {
      const loaded = await api.fetchPosMenu();
      setMenu(loaded);
      setCategory((current) => current || loaded.categories[0]?.id || '');
    } catch (error) {
      setMenuError(error instanceof Error ? error.message : strings.checkConnection);
    }
  }, [api, strings.checkConnection]);

  const loadShift = useCallback(async (): Promise<void> => {
    setShiftLoading(true);
    setShiftError(null);
    try {
      setShift(await api.fetchShift());
    } catch (error) {
      setShiftError(error instanceof Error ? error.message : strings.checkConnection);
    } finally {
      setShiftLoading(false);
    }
  }, [api, strings.checkConnection]);

  useEffect(() => {
    void loadMenu();
    void loadShift();
  }, [loadMenu, loadShift]);

  const visibleItems = useMemo(() => {
    if (!menu) return [];
    return category ? menu.items.filter((item) => item.categoryId === category) : menu.items;
  }, [menu, category]);

  const cartTotal = cart.reduce(
    (sum, line) => sum + (line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0)) * line.qty,
    0,
  );

  const addToCart = (item: MenuItem, options: CartLine['options'], qty: number): void => {
    const key = `${item.id}|${options.map((o) => o.id).sort().join(',')}`;
    setCart((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        return current.map((line) =>
          line.key === key ? { ...line, qty: Math.min(10, line.qty + qty) } : line,
        );
      }
      if (current.length >= 30) return current;
      return [...current, { key, item, options, qty }];
    });
  };

  const setLineQty = (key: string, qty: number): void => {
    setCart((current) =>
      qty <= 0 ? current.filter((line) => line.key !== key) : current.map((line) => (line.key === key ? { ...line, qty } : line)),
    );
  };

  const sendOrder = async (): Promise<void> => {
    if (cart.length === 0 || sending) return;
    setSending(true);
    try {
      const ticket = await api.submitPosOrder({
        lines: cart.map((line) => ({
          itemId: line.item.id,
          qty: line.qty,
          optionIds: line.options.map((o) => o.id),
          name: line.item.name,
          unitPrice: line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0),
        })),
        service,
        paymentMethod: method,
      });
      onOrdersChanged([ticket, ...orders]);
      setCart([]);
      setSent(true);
      setTimeout(() => setSent(false), 900);
      setToast(`${ar ? 'تم إنشاء الطلب' : 'Order created'} #${ticket.id}`);
      if (method !== 'unpaid') void loadShift();
    } catch (error) {
      showError(error);
    } finally {
      setSending(false);
    }
  };

  const collect = async (): Promise<void> => {
    if (!payTarget) return;
    const chosen = method === 'unpaid' ? 'cash' : method;
    try {
      await api.payOrder(payTarget.id, chosen);
      onOrdersChanged(
        orders.map((order) =>
          order.id === payTarget.id ? { ...order, paymentStatus: 'paid', paymentMethod: chosen } : order,
        ),
      );
      setPayTarget(null);
      setToast(ar ? 'تم تحصيل الطلب' : 'Payment collected');
      void loadShift();
    } catch (error) {
      showError(error);
    }
  };

  const doOpenShift = async (): Promise<void> => {
    const amount = Number(openingCash || 0);
    if (!Number.isFinite(amount) || amount < 0) return;
    try {
      setShift(await api.openShift(amount));
      setOpenSheet(false);
      setOpeningCash('');
      setToast(ar ? 'تم فتح الوردية' : 'Shift opened');
    } catch (error) {
      showError(error);
    }
  };

  const doCloseShift = async (): Promise<void> => {
    const amount = Number(countedCash || 0);
    if (!Number.isFinite(amount) || amount < 0) return;
    try {
      const result = await api.closeShift(amount);
      setCloseResult(result);
      setShift(null);
    } catch (error) {
      showError(error);
    }
  };

  const unpaid = useMemo(
    () => orders.filter((o) => o.paymentStatus !== 'paid' && o.paymentStatus !== 'refunded' && o.status !== 'cancelled'),
    [orders],
  );

  const methodChip = (value: Method, label: string): React.ReactElement => (
    <Chip key={value} label={label} selected={method === value} onPress={() => setMethod(value)} tone="tint" />
  );

  const money = (amount: number): string => strings.money(amount, currency);

  return (
    <View style={styles.flex}>
      <View style={styles.modeWrap}>
        <Segmented
          value={mode}
          onChanged={setMode}
          stretch
          items={[
            { value: 'sale', label: ar ? 'طلب جديد' : 'New sale' },
            { value: 'collect', label: ar ? `تحصيل${unpaid.length > 0 ? ` (${unpaid.length})` : ''}` : `Collect${unpaid.length > 0 ? ` (${unpaid.length})` : ''}` },
            { value: 'shift', label: ar ? 'الوردية' : 'Shift' },
          ]}
        />
      </View>

      {mode === 'sale' ? (
        <>
          <ScrollView contentContainerStyle={[styles.list, { paddingBottom: 120 }]}>
            <View style={styles.rowGap8}>
              <Segmented
                value={service}
                onChanged={setService}
                stretch
                items={[
                  { value: 'pos', label: ar ? 'داخل المحل' : 'Dine in' },
                  { value: 'takeaway', label: ar ? 'تيك أواي' : 'Takeaway' },
                ]}
              />
            </View>
            <View style={styles.rowGap8}>
              {methodChip('cash', ar ? 'كاش' : 'Cash')}
              {methodChip('card', ar ? 'بطاقة' : 'Card')}
              {methodChip('instapay', ar ? 'انستاباي' : 'InstaPay')}
              {methodChip('wallet', ar ? 'محفظة' : 'Wallet')}
              {methodChip('unpaid', ar ? 'لاحقًا' : 'Later')}
            </View>
            <Muted size={11.5}>
              {method === 'unpaid'
                ? ar
                  ? 'الطلب يُنشأ غير مدفوع ويُحصّل من تبويب «تحصيل»'
                  : 'The order is created unpaid and collected from the Collect tab'
                : ar
                  ? `الدفع عند الإنشاء: ${method === 'cash' ? 'كاش' : method === 'card' ? 'بطاقة' : method === 'instapay' ? 'انستاباي' : 'محفظة'}`
                  : `Charged on creation: ${method}`}
            </Muted>

            {menuError ? (
              <EmptyState
                icon="cloud-offline-outline"
                title={ar ? 'تعذّر تحميل المنيو' : 'Menu failed to load'}
                description={menuError}
                actionLabel={strings.retry}
                onAction={() => void loadMenu()}
              />
            ) : !menu ? (
              <SkeletonList rows={5} />
            ) : (
              <>
                {menu.categories.length > 1 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
                    {menu.categories.map((cat) => (
                      <Chip
                        key={cat.id}
                        label={lang === 'en' && cat.nameEn ? cat.nameEn : cat.name}
                        selected={category === cat.id}
                        onPress={() => setCategory(cat.id)}
                        tone="tint"
                      />
                    ))}
                  </ScrollView>
                ) : null}
                {visibleItems.map((item) => {
                  const inCart = cart.filter((line) => line.item.id === item.id);
                  const qty = inCart.reduce((sum, line) => sum + line.qty, 0);
                  return (
                    <GroupCard key={item.id} padded>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex}>
                          <AppText weight="semibold" size={14} numberOfLines={1}>
                            {lang === 'en' && item.nameEn ? item.nameEn : item.name}
                          </AppText>
                          <AppText weight="bold" size={13} color={tokens.price}>
                            {money(item.price)}
                          </AppText>
                          {item.groups.length > 0 ? (
                            <Muted size={11}>
                              {ar ? 'اضغط الاسم لاختيار الإضافات' : 'Tap the name for options'}
                            </Muted>
                          ) : null}
                        </View>
                        {item.groups.length > 0 ? (
                          <BtnPlain
                            label={qty > 0 ? `${ar ? 'إضافة' : 'Add'} · ${qty}` : ar ? 'اختيار' : 'Choose'}
                            icon="add-circle-outline"
                            tone="tint"
                            onPress={() => setSheetItem(item)}
                          />
                        ) : (
                          <Stepper
                            value={qty}
                            min={0}
                            max={10}
                            size="sm"
                            onChanged={(next) => {
                              // no-group items have at most one cart line
                              const line = cart.find((l) => l.item.id === item.id && l.options.length === 0);
                              if (!line) {
                                if (next > 0) addToCart(item, [], Math.min(10, next));
                                return;
                              }
                              setLineQty(line.key, next);
                            }}
                          />
                        )}
                      </View>
                    </GroupCard>
                  );
                })}
              </>
            )}

            {cart.length > 0 ? (
              <>
                <SectionLabel>{ar ? 'سلة الكاشير' : 'Cashier cart'}</SectionLabel>
                {cart.map((line) => (
                  <GroupCard key={line.key} padded>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex}>
                        <AppText weight="semibold" size={13.5} numberOfLines={1}>
                          {lang === 'en' && line.item.nameEn ? line.item.nameEn : line.item.name}
                        </AppText>
                        {line.options.length > 0 ? (
                          <Muted size={11.5}>{line.options.map((o) => (lang === 'en' && o.nameEn ? o.nameEn : o.name)).join(' · ')}</Muted>
                        ) : null}
                        <AppText weight="bold" size={13} color={tokens.price}>
                          {money((line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0)) * line.qty)}
                        </AppText>
                      </View>
                      <Stepper
                        value={line.qty}
                        min={0}
                        max={10}
                        size="sm"
                        onChanged={(next) => setLineQty(line.key, next)}
                      />
                    </View>
                  </GroupCard>
                ))}
              </>
            ) : null}
          </ScrollView>

          {cart.length > 0 ? (
            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 12 }]}>
              <BtnTint
                label={`${ar ? 'إرسال الطلب' : 'Send order'} · ${money(cartTotal)}`}
                loading={sending}
                done={sent}
                doneLabel={ar ? 'تم الإرسال' : 'Sent'}
                onPress={() => void sendOrder()}
              />
            </View>
          ) : null}
        </>
      ) : mode === 'collect' ? (
        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
          {unpaid.length === 0 ? (
            <EmptyState
              icon="checkmark-done-outline"
              title={ar ? 'لا توجد طلبات غير مدفوعة' : 'No unpaid orders'}
              description={
                ar
                  ? 'كل الطلبات محصّلة أو ملغاة — الطلبات غير مدفوعة تظهر هنا لتحصيلها'
                  : 'Everything is collected or cancelled — unpaid orders appear here for collection'
              }
            />
          ) : (
            unpaid.map((order) => (
              <GroupCard key={order.id} padded>
                <View style={styles.rowBetween}>
                  <AppText weight="bold" size={14} style={styles.flex} numberOfLines={1}>
                    {`#${order.id} · ${order.tableNumber > 0 ? `${strings.tableLabel} ${order.tableNumber}` : strings.takeaway}`}
                  </AppText>
                  <AppText weight="bold" size={14} color={tokens.price}>
                    {money(order.total)}
                  </AppText>
                </View>
                <Muted size={11.5} style={styles.mt6}>
                  {order.linesSummary.join(' · ')}
                </Muted>
                <View style={[styles.rowBetween, styles.mt10]}>
                  <Chip label={ar ? 'غير مدفوع' : 'Unpaid'} tone="amber" />
                  <BtnPlain
                    label={ar ? 'تحصيل' : 'Collect'}
                    icon="cash-outline"
                    tone="tint"
                    onPress={() => setPayTarget(order)}
                  />
                </View>
              </GroupCard>
            ))
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
          {shiftLoading ? (
            <SkeletonList rows={3} />
          ) : shiftError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title={ar ? 'تعذّر تحميل الوردية' : 'Shift failed to load'}
              description={shiftError}
              actionLabel={strings.retry}
              onAction={() => void loadShift()}
            />
          ) : !shift ? (
            <EmptyState
              icon="time-outline"
              title={ar ? 'لا توجد وردية مفتوحة' : 'No open shift'}
              description={
                ar
                  ? 'افتح وردية قبل التحصيل حتى تُسجَّل المدفوعات في دفتر الوردية'
                  : 'Open a shift so payments are recorded in the shift ledger'
              }
              actionLabel={ar ? 'افتح وردية' : 'Open shift'}
              onAction={() => setOpenSheet(true)}
            />
          ) : (
            <>
              <GroupCard padded>
                <View style={styles.rowBetween}>
                  <Muted size={12}>{ar ? 'وردية مفتوحة' : 'Open shift'}</Muted>
                  <Chip label={shift.userName || (ar ? 'أنت' : 'You')} tone="green" />
                </View>
                <AppText weight="bold" size={15} style={styles.mt6}>
                  {`${ar ? 'نقود الافتتاح' : 'Opening cash'}: ${money(shift.openingCash)}`}
                </AppText>
                <Muted size={11.5}>
                  {`${ar ? 'منذ' : 'Since'} ${new Date(shift.openedAtMs).toLocaleTimeString(ar ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}`}
                </Muted>
              </GroupCard>
              <SectionLabel>{ar ? 'إجماليات التحصيل' : 'Collected totals'}</SectionLabel>
              <GroupCard padded>
                {(
                  [
                    ['cash', ar ? 'كاش' : 'Cash'],
                    ['card', ar ? 'بطاقة' : 'Card'],
                    ['instapay', ar ? 'انستاباي' : 'InstaPay'],
                    ['wallet', ar ? 'محفظة' : 'Wallet'],
                  ] as const
                ).map(([key, label], index) => (
                  <View
                    key={key}
                    style={[
                      styles.rowBetween,
                      styles.totalRow,
                      index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.separator },
                    ]}
                  >
                    <AppText weight="semibold" size={13.5}>
                      {label}
                    </AppText>
                    <AppText weight="bold" size={13.5} color={tokens.price}>
                      {money(shift.totals[key] ?? 0)}
                    </AppText>
                  </View>
                ))}
                {shift.cashExpenses > 0 ? (
                  <View style={[styles.rowBetween, styles.totalRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.separator }]}>
                    <AppText weight="semibold" size={13.5}>
                      {ar ? 'مصروفات نثرية' : 'Petty expenses'}
                    </AppText>
                    <AppText weight="bold" size={13.5} color={tokens.danger}>
                      −{money(shift.cashExpenses)}
                    </AppText>
                  </View>
                ) : null}
              </GroupCard>
              <BtnPlain
                label={ar ? 'إغلاق الوردية وجرد النقدية' : 'Close shift & count cash'}
                icon="lock-closed-outline"
                tone="danger"
                onPress={() => {
                  setCountedCash('');
                  setCloseResult(null);
                  setCloseSheet(true);
                }}
              />
            </>
          )}
        </ScrollView>
      )}

      <ItemSheet
        item={sheetItem}
        currency={currency}
        onClose={() => setSheetItem(null)}
        onAdd={(options, qty) => {
          if (sheetItem) addToCart(sheetItem, options, qty);
          setSheetItem(null);
        }}
      />

      <Sheet visible={openSheet} onClose={() => setOpenSheet(false)} title={ar ? 'فتح وردية' : 'Open shift'}>
        <View style={styles.gap12}>
          <Field
            label={ar ? 'نقود الافتتاح (كاش في الدرج)' : 'Opening cash (drawer)'}
            value={openingCash}
            onChangeText={setOpeningCash}
            keyboardType="decimal-pad"
            hint={ar ? '0 يعني بدون نقود افتتاحية' : '0 means no opening cash'}
          />
          <BtnTint label={ar ? 'فتح الوردية' : 'Open shift'} onPress={() => void doOpenShift()} />
        </View>
      </Sheet>

      <Sheet
        visible={closeSheet}
        onClose={() => {
          setCloseSheet(false);
          setCloseResult(null);
        }}
        title={ar ? 'إغلاق الوردية' : 'Close shift'}
      >
        {closeResult ? (
          <View style={styles.gap12}>
            <GroupCard padded>
              <View style={styles.rowBetween}>
                <Muted size={12}>{ar ? 'النقود المتوقعة' : 'Expected cash'}</Muted>
                <AppText weight="bold" size={14}>
                  {money(closeResult.expectedCash)}
                </AppText>
              </View>
              <View style={[styles.rowBetween, styles.mt6]}>
                <Muted size={12}>{ar ? 'النقود المعدودة' : 'Counted cash'}</Muted>
                <AppText weight="bold" size={14}>
                  {money(closeResult.countedCash)}
                </AppText>
              </View>
              <View style={[styles.rowBetween, styles.mt6]}>
                <Muted size={12}>{ar ? 'الفرق' : 'Difference'}</Muted>
                <AppText weight="bold" size={15} color={closeResult.difference === 0 ? tokens.tint : tokens.danger}>
                  {`${closeResult.difference > 0 ? '+' : ''}${money(closeResult.difference)}`}
                </AppText>
              </View>
            </GroupCard>
            <BtnTint
              label={ar ? 'تم' : 'Done'}
              onPress={() => {
                setCloseSheet(false);
                setCloseResult(null);
                setToast(ar ? 'تم إغلاق الوردية' : 'Shift closed');
              }}
            />
          </View>
        ) : (
          <View style={styles.gap12}>
            <Field
              label={ar ? 'النقود المعدودة فعليًا' : 'Actually counted cash'}
              value={countedCash}
              onChangeText={setCountedCash}
              keyboardType="decimal-pad"
            />
            <BtnTint label={ar ? 'إغلاق وحساب الفرق' : 'Close & calculate'} onPress={() => void doCloseShift()} />
          </View>
        )}
      </Sheet>

      <Sheet visible={payTarget !== null} onClose={() => setPayTarget(null)} title={ar ? 'تحصيل الطلب' : 'Collect payment'}>
        <View style={styles.gap12}>
          {payTarget ? (
            <GroupCard padded>
              <View style={styles.rowBetween}>
                <AppText weight="bold" size={14}>
                  {`#${payTarget.id}`}
                </AppText>
                <AppText weight="bold" size={15} color={tokens.price}>
                  {money(payTarget.total)}
                </AppText>
              </View>
            </GroupCard>
          ) : null}
          <View style={styles.rowGap8}>
            {methodChip('cash', ar ? 'كاش' : 'Cash')}
            {methodChip('card', ar ? 'بطاقة' : 'Card')}
            {methodChip('instapay', ar ? 'انستاباي' : 'InstaPay')}
            {methodChip('wallet', ar ? 'محفظة' : 'Wallet')}
          </View>
          <BtnTint label={ar ? 'تأكيد التحصيل' : 'Confirm payment'} onPress={() => void collect()} />
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  modeWrap: { paddingHorizontal: 16, paddingBottom: 8 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowGap8: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pills: { gap: 8, paddingVertical: 2 },
  bottomBar: { position: 'absolute', start: 0, end: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10 },
  mt6: { marginTop: 6 },
  mt10: { marginTop: 10 },
  gap12: { gap: 12 },
  totalRow: { paddingVertical: 9 },
});
