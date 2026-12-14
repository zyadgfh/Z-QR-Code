import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { useApi } from '../api/ApiProvider';
import type { RootScreen } from '../navigation/types';
import type { OrderTicket } from '../api/types';
import { hasTable, isTerminal, threeStepStatus } from '../api/types';
import { AppText, Muted } from '../components/typography';
import { GroupCard } from '../components/GroupCard';
import { StepTrack } from '../components/StepTrack';
import { Rating } from '../components/Rating';
import { BtnPlain, BtnTint } from '../components/buttons';
import { KineticCheck, Skeleton } from '../components/feedback';

type Props = RootScreen<'OrderStatus'>;

const POLL_MS = 5000;

export default function OrderStatusScreen({ navigation, route }: Props): React.ReactElement {
  const { strings, lang } = useLang();
  const { tokens } = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const { ticket: initialTicket, orderId, currency } = route.params;

  const [ticket, setTicket] = useState<OrderTicket | null>(initialTicket ?? null);
  const ticketRef = useRef<OrderTicket | null>(initialTicket ?? null);
  const [offline, setOffline] = useState(false);
  const [stars, setStars] = useState(0);
  const [ratingSent, setRatingSent] = useState(false);
  const refreshing = useRef(false);
  const stopped = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    if (refreshing.current) return;
    const current = ticketRef.current;
    if (!current || isTerminal(current.status)) return;
    refreshing.current = true;
    try {
      const next = await api.fetchOrderStatus(current.id, current);
      if (stopped.current) return;
      ticketRef.current = next;
      setTicket(next);
      setOffline(false);
    } catch {
      if (!stopped.current) setOffline(true);
    } finally {
      refreshing.current = false;
    }
  }, [api]);

  // Poll every 5 s while mounted and the order is not terminal; stop on
  // unmount and while the app is in the background.
  useEffect(() => {
    stopped.current = false;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, POLL_MS);
    return () => {
      stopped.current = true;
      clearInterval(timer);
    };
  }, [refresh]);

  const submitRating = async (): Promise<void> => {
    if (!ticket) return;
    await api.submitRating(ticket.id, stars, '');
    setRatingSent(true);
  };

  if (!ticket) {
    return (
      <View style={[styles.flex, styles.centerBox, { backgroundColor: tokens.bg }]}>
        <Muted>{strings.loading}</Muted>
        {orderId ? <Muted>{orderId}</Muted> : null}
      </View>
    );
  }

  const accepted = ticket.status !== 'pending';
  const terminal = isTerminal(ticket.status);

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bg }}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <BtnPlain label={lang === 'ar' ? 'رجوع' : 'Back'} icon="chevron-back" onPress={() => navigation.popToTop()} />
          <AppText weight="bold" size={16} numberOfLines={1}>
            {`#${ticket.id}`}
          </AppText>
        </View>

        {offline ? (
          <View style={[styles.banner, { backgroundColor: tokens.warningSoft }]}>
            <Ionicons name="cloud-offline-outline" size={16} color={tokens.warning} />
            <AppText weight="semibold" size={12.5} color={tokens.warning} style={styles.flex}>
              {strings.offlineTracking}
            </AppText>
          </View>
        ) : null}

        <GroupCard
          style={[styles.hero, { backgroundColor: accepted ? tokens.tint : tokens.surface }]}
          padded
        >
          <View style={styles.heroInner}>
            {accepted ? (
              <KineticCheck size={52} color="rgba(255,255,255,0.22)" strokeColor="#ffffff" />
            ) : (
              <Skeleton width={44} height={44} radius={22} />
            )}
            <AppText
              weight="bold"
              size={16}
              color={accepted ? tokens.onTint : tokens.text}
              style={styles.center}
            >
              {terminal
                ? lang === 'ar'
                  ? 'تم إنهاء الطلب — استمتع بوقتك'
                  : 'Order finished — enjoy'
                : accepted
                  ? strings.acceptedEta(ticket.etaMinutes ?? 15)
                  : strings.waitingApproval}
            </AppText>
          </View>
        </GroupCard>

        <GroupCard padded>
          <StepTrack activeStep={threeStepStatus(ticket.status)} />
        </GroupCard>

        <GroupCard padded>
          {ticket.linesSummary.map((line) => (
            <AppText key={line} weight="semibold" size={14} style={styles.line}>
              {line}
            </AppText>
          ))}
          {ticket.note ? <Muted style={styles.note}>{ticket.note}</Muted> : null}
          <View style={[styles.divider, { backgroundColor: tokens.separator }]} />
          <View style={styles.rowBetween}>
            <Muted>{strings.total}</Muted>
            <AppText weight="bold" size={16} color={tokens.price}>
              {strings.money(ticket.total, currency)}
            </AppText>
          </View>
          {hasTable(ticket.tableNumber) ? (
            <View style={styles.rowBetween}>
              <Muted>{strings.tableLabel}</Muted>
              <AppText weight="semibold" size={14}>
                {String(ticket.tableNumber)}
              </AppText>
            </View>
          ) : (
            <View style={styles.rowBetween}>
              <Muted>{lang === 'ar' ? 'الخدمة' : 'Service'}</Muted>
              <AppText weight="semibold" size={14}>
                {strings.takeaway}
              </AppText>
            </View>
          )}
        </GroupCard>

        {accepted ? (
          <GroupCard padded>
            {ratingSent ? (
              <View style={styles.rowCenter}>
                <Ionicons name="sparkles-outline" size={20} color={tokens.accentText} />
                <AppText weight="bold" size={14} color={tokens.accentText}>
                  {strings.thanksRating}
                </AppText>
              </View>
            ) : (
              <View style={styles.gap12}>
                <AppText weight="bold" size={15} style={styles.center}>
                  {strings.rateOrder}
                </AppText>
                <Rating value={stars} onChanged={setStars} />
                <BtnTint
                  label={strings.submitRating}
                  disabled={stars === 0}
                  done={ratingSent}
                  doneLabel={strings.thanksRating}
                  onPress={() => void submitRating()}
                />
              </View>
            )}
          </GroupCard>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  centerBox: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  content: { padding: 16, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 14 },
  hero: { overflow: 'hidden' },
  heroInner: { alignItems: 'center', gap: 12 },
  line: { paddingBottom: 4 },
  note: { paddingTop: 6 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 2 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  gap12: { gap: 12 },
});
