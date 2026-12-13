import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import type { CartLine } from '../api/types';
import { AppText, Muted } from '../components/typography';
import { GroupCard, SectionLabel } from '../components/GroupCard';
import { Segmented } from '../components/Segmented';
import { SwipeConfirm } from '../components/SwipeConfirm';
import { Stepper } from '../components/Stepper';
import { Field } from '../components/Field';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/feedback';
import { useCart } from '../state/CartContext';

type Props = RootScreen<'Checkout'>;

const TIPS = [0, 5, 10, 15];

export default function CheckoutScreen({ navigation, route }: Props): React.ReactElement {
  const { slug, table, currency } = route.params;
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const cart = useCart();

  const [note, setNote] = useState('');
  const [discount, setDiscount] = useState('');
  const [service, setService] = useState<'takeaway' | 'delivery'>('takeaway');
  const [tip, setTip] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lines: CartLine[] = cart.lines;
  const subtotal = lines.reduce(
    (sum, line) => sum + (line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0)) * line.qty,
    0,
  );
  const grandTotal = subtotal + tip;

  const submit = async (): Promise<void> => {
    if (lines.length === 0 || sending) return;
    setSending(true);
    setError(null);
    try {
      const ticket = await api.submitPublicOrder({
        slug,
        tableNumber: table,
        service: table === null ? service : null,
        lines,
        note: note.trim(),
        tip,
        discountCode: discount.trim(),
      });
      cart.clear();
      navigation.replace('OrderStatus', { ticket, currency });
    } catch (err) {
      // a failed send keeps the cart and never looks sent
      setError(err instanceof Error ? err.message : strings.orderNotSent);
    } finally {
      setSending(false);
    }
  };

  if (lines.length === 0) {
    return (
      <View style={[styles.flex, { backgroundColor: tokens.bg, paddingTop: insets.top }]}>
        <EmptyState
          icon="bag-handle-outline"
          title={strings.emptyCart}
          description={strings.emptyCartDesc}
          actionLabel={strings.browseMenu}
          onAction={() => navigation.goBack()}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 150 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.titleRow}>
            <Ionicons name="bag-handle" size={20} color={tokens.tint} />
            <AppText weight="bold" display size={22}>
              {strings.cart}
            </AppText>
          </View>

          {lines.map((line) => (
            <GroupCard key={line.key} padded>
              <View style={styles.lineRow}>
                <View style={styles.flex}>
                  <AppText weight="bold" size={15}>
                    {lang === 'en' && line.item.nameEn ? line.item.nameEn : line.item.name}
                  </AppText>
                  {line.options.length > 0 ? (
                    <Muted size={12}>
                      {line.options
                        .map((o) => (lang === 'en' && o.nameEn ? o.nameEn : o.name))
                        .join(' · ')}
                    </Muted>
                  ) : null}
                  <AppText weight="bold" size={14} color={tokens.price} style={styles.mt4}>
                    {strings.money(
                      (line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0)) * line.qty,
                      currency,
                    )}
                  </AppText>
                </View>
                <View style={styles.lineActions}>
                  <Stepper
                    value={line.qty}
                    min={1}
                    max={10}
                    size="sm"
                    onChanged={(qty) => cart.setQty(line.key, qty)}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${lang === 'ar' ? 'إزالة' : 'Remove'} ${line.item.name}`}
                    onPress={() => cart.remove(line.key)}
                    hitSlop={8}
                  >
                    <Ionicons name="trash-outline" size={18} color={tokens.danger} />
                  </Pressable>
                </View>
              </View>
            </GroupCard>
          ))}

          {table === null ? (
            <>
              <SectionLabel>{lang === 'ar' ? 'طريقة الخدمة' : 'Service mode'}</SectionLabel>
              <Segmented
                value={service}
                onChanged={setService}
                stretch
                items={[
                  { value: 'takeaway', label: strings.takeaway, icon: 'bag-outline' },
                  { value: 'delivery', label: strings.delivery, icon: 'bicycle-outline' },
                ]}
              />
            </>
          ) : (
            <View style={[styles.tableNote, { backgroundColor: tokens.accentSoft }]}>
              <Ionicons name="restaurant-outline" size={16} color={tokens.accentText} />
              <AppText weight="semibold" size={12.5} color={tokens.accentText}>
                {`${strings.tableLabel} ${table}`}
              </AppText>
            </View>
          )}

          <SectionLabel>{lang === 'ar' ? 'ملاحظات' : 'Notes'}</SectionLabel>
          <GroupCard padded style={styles.gap12}>
            <Field
              label={strings.orderNoteHint}
              value={note}
              onChangeText={setNote}
              multiline
            />
            <Field
              label={strings.discountCodeHint}
              value={discount}
              onChangeText={setDiscount}
              ltr
              icon="pricetag-outline"
            />
          </GroupCard>

          <SectionLabel>{strings.tipTitle}</SectionLabel>
          <View style={styles.tipRow}>
            {TIPS.map((amount) => (
              <Chip
                key={amount}
                label={amount === 0 ? strings.noTip : `+${amount}`}
                tone={tip === amount ? 'tint' : 'neutral'}
                selected={tip === amount}
                onPress={() => setTip(amount)}
              />
            ))}
          </View>

          <GroupCard padded style={styles.gap8}>
            <View style={styles.rowBetween}>
              <Muted>{lang === 'ar' ? 'المجموع الفرعي' : 'Subtotal'}</Muted>
              <AppText weight="semibold" size={14}>
                {strings.money(subtotal, currency)}
              </AppText>
            </View>
            {tip > 0 ? (
              <View style={styles.rowBetween}>
                <Muted>{strings.tipTitle}</Muted>
                <AppText weight="semibold" size={14}>
                  {strings.money(tip, currency)}
                </AppText>
              </View>
            ) : null}
            <View style={[styles.divider, { backgroundColor: tokens.separator }]} />
            <View style={styles.rowBetween}>
              <AppText weight="bold" size={16}>
                {strings.total}
              </AppText>
              <AppText weight="bold" size={17} color={tokens.price}>
                {strings.money(grandTotal, currency)}
              </AppText>
            </View>
          </GroupCard>

          {error ? (
            <View style={[styles.error, { backgroundColor: tokens.dangerSoft }]}>
              <AppText weight="semibold" size={12.5} color={tokens.danger} style={styles.center}>
                {error}
              </AppText>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 12, backgroundColor: tokens.bg }]}>
        <SwipeConfirm
          label={sending ? strings.sendingOrder : strings.swipeToSend}
          disabled={sending}
          onConfirm={() => void submit()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lineActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mt4: { marginTop: 4 },
  gap12: { gap: 12 },
  gap8: { gap: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  tipRow: { flexDirection: 'row', gap: 8 },
  tableNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  center: { textAlign: 'center' },
  error: { padding: 12, borderRadius: 14 },
  bottom: { position: 'absolute', start: 0, end: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10 },
});
