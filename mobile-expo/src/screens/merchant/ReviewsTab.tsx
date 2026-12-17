import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { OrderTicket, ShopAnalytics } from '../../api/types';
import { demoReviews } from '../../api/demo';
import { AppText, Muted } from '../../components/typography';
import { GroupCard, SectionLabel } from '../../components/GroupCard';
import { EmptyState, Meter, SkeletonList, Toast } from '../../components/feedback';
import { Rating } from '../../components/Rating';

/**
 * Guest reviews: real aggregates from `/api/shop/analytics` plus the rated
 * orders already in the shell's poll. A demo session shows a labelled preview.
 */
export function ReviewsTab({ orders }: { orders: OrderTicket[] }): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [analytics, setAnalytics] = useState<ShopAnalytics | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const isDemo = api.isDemoSession;

  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setAnalytics(await api.fetchShopAnalytics());
    } catch (e) {
      setAnalytics(undefined);
      setError(e instanceof Error ? e.message : strings.checkConnection);
    }
  }, [api, strings.checkConnection]);

  useEffect(() => {
    void load();
  }, [load]);

  const preview = useMemo(() => (isDemo ? demoReviews() : []), [isDemo]);
  const reviews = useMemo(() => {
    const source = isDemo ? preview : orders;
    return source
      .filter((o) => o.rating && o.rating.stars >= 1)
      .sort((a, b) => (b.rating?.createdAtMs ?? b.createdAtMs) - (a.rating?.createdAtMs ?? a.createdAtMs))
      .slice(0, 20);
  }, [isDemo, preview, orders]);

  const stats = useMemo(() => {
    if (!isDemo && analytics) return analytics.ratings;
    const stars = reviews.map((o) => o.rating?.stars ?? 0).filter((s) => s >= 1);
    const dist = [0, 0, 0, 0, 0];
    for (const s of stars) dist[s - 1] = (dist[s - 1] ?? 0) + 1;
    return {
      count: stars.length,
      avg: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null,
      dist,
    };
  }, [isDemo, analytics, reviews]);

  const maxDist = Math.max(1, ...stats.dist);

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
        {isDemo ? (
          <View style={[styles.demoBadge, { backgroundColor: tokens.warningSoft }]}>
            <AppText weight="semibold" size={11.5} color={tokens.warning}>
              {ar ? 'تقييمات تجريبية للمعاينة — ليست أرقامًا حقيقية من الخادم' : 'Preview ratings — not real server figures'}
            </AppText>
          </View>
        ) : null}

        {error ? (
          <EmptyState
            icon="cloud-offline-outline"
            title={ar ? 'تعذّر تحميل التقييمات' : 'Could not load ratings'}
            description={error}
            actionLabel={strings.retry}
            onAction={() => void load()}
          />
        ) : !isDemo && analytics === undefined ? (
          <SkeletonList rows={4} />
        ) : (
          <>
            <GroupCard padded>
              <Muted size={12}>{ar ? 'متوسط التقييم' : 'Average rating'}</Muted>
              <View style={styles.avgRow}>
                <AppText weight="bold" size={30} color={tokens.tint}>
                  {stats.avg === null ? '—' : stats.avg.toFixed(1)}
                </AppText>
                <View style={styles.avgMeta}>
                  <Rating value={Math.round(stats.avg ?? 0)} size={16} readOnly />
                  <Muted size={12}>
                    {`${stats.count} ${ar ? 'تقييم' : 'rating'}`}
                    {!isDemo && analytics ? ` · ${analytics.ordersCount} ${ar ? 'طلب' : 'orders'}` : ''}
                  </Muted>
                </View>
              </View>
            </GroupCard>

            <SectionLabel>{ar ? 'توزيع النجوم' : 'Star distribution'}</SectionLabel>
            <GroupCard padded style={styles.gap12}>
              {[5, 4, 3, 2, 1].map((star) => {
                const count = stats.dist[star - 1] ?? 0;
                return (
                  <View key={star} style={styles.distRow}>
                    <AppText weight="semibold" size={12.5} style={styles.distLabel}>
                      {`${star} ${ar ? 'نجوم' : 'stars'}`}
                    </AppText>
                    <View style={styles.flex}>
                      <Meter ratio={count / maxDist} tint={star >= 4 ? tokens.tint : tokens.warning} />
                    </View>
                    <AppText weight="bold" size={12.5} style={styles.distCount}>
                      {count}
                    </AppText>
                  </View>
                );
              })}
            </GroupCard>

            <SectionLabel>{ar ? 'آخر التقييمات' : 'Latest reviews'}</SectionLabel>
            {reviews.length === 0 ? (
              <EmptyState
                icon="star-outline"
                title={ar ? 'لا تقييمات بعد' : 'No reviews yet'}
                description={
                  ar
                    ? 'تقييمات الزبونين بعد استلام الطلبات تظهر هنا فورًا'
                    : 'Customer ratings after order delivery show up here'
                }
              />
            ) : (
              reviews.map((order) => (
                <GroupCard key={order.id} padded>
                  <View style={styles.rowBetween}>
                    <AppText weight="bold" size={13.5} style={styles.flex} numberOfLines={1}>
                      {`#${order.id}${order.tableNumber > 0 ? ` · ${strings.tableLabel} ${order.tableNumber}` : ''}`}
                    </AppText>
                    <Rating value={order.rating?.stars ?? 0} size={15} readOnly />
                  </View>
                  {order.rating?.comment ? (
                    <AppText size={13.5} style={styles.comment}>
                      {order.rating.comment}
                    </AppText>
                  ) : (
                    <Muted size={12} style={styles.comment}>
                      {ar ? 'بدون تعليق' : 'No comment'}
                    </Muted>
                  )}
                  <Muted size={11}>
                    {new Date(order.rating?.createdAtMs || order.createdAtMs).toLocaleString(ar ? 'ar-EG' : 'en-GB', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Muted>
                </GroupCard>
              ))
            )}
          </>
        )}
      </ScrollView>
      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  avgRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 6 },
  avgMeta: { gap: 4, flex: 1 },
  gap12: { gap: 12 },
  distRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  distLabel: { width: 64 },
  distCount: { width: 28, textAlign: 'end' },
  comment: { marginTop: 6, marginBottom: 4 },
  demoBadge: { padding: 10, borderRadius: 12 },
});
