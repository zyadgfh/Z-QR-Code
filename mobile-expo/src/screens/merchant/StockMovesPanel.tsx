import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { InventoryUnitOption, StockMove } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard } from '../../components/GroupCard';
import { BtnPlain } from '../../components/buttons';
import { Chip } from '../../components/Chip';
import { EmptyState, SkeletonList } from '../../components/feedback';

/** Labels for every reason `stock_moves` can carry, including order flow. */
const REASON_LABEL: Record<string, { ar: string; en: string }> = {
  order: { ar: 'خصم طلب', en: 'Order deduction' },
  cancel: { ar: 'إرجاع طلب', en: 'Order return' },
  restock: { ar: 'توريد', en: 'Restock' },
  waste: { ar: 'هالك', en: 'Waste' },
  count: { ar: 'جرد', en: 'Count' },
  manual: { ar: 'تعديل', en: 'Manual' },
};

/** Quantities keep the server's three decimals (`asQty`). */
const qty = (value: number): string => String(Math.round(value * 1000) / 1000);

const signed = (value: number): string => {
  const n = qty(Math.abs(value));
  return value < 0 ? `-${n}` : `+${n}`;
};

/**
 * `GET /api/shop/inventory/moves?limit=N` — newest first, server order.
 * The list starts at the default 50 and grows by 50 per tap up to the
 * server's hard cap of 200.
 */
export function StockMovesPanel({ units }: { units: InventoryUnitOption[] }): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [moves, setMoves] = useState<StockMove[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(50);
  const [loadingMore, setLoadingMore] = useState(false);

  const labelFor = useCallback(
    (unit: string): string => units.find((option) => option.value === unit)?.label ?? unit,
    [units],
  );

  const load = useCallback(
    async (next: number): Promise<void> => {
      setError(null);
      try {
        setMoves(await api.fetchStockMoves(next));
      } catch (e) {
        setMoves(null);
        setError(e instanceof Error ? e.message : strings.checkConnection);
      }
    },
    [api, strings.checkConnection],
  );

  useEffect(() => {
    void load(limit);
  }, [load, limit]);

  const more = async (): Promise<void> => {
    const next = Math.min(200, limit + 50);
    if (next === limit || loadingMore) return;
    setLoadingMore(true);
    try {
      await load(next);
      setLimit(next);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
      {error ? (
        <EmptyState
          icon="cloud-offline-outline"
          title={ar ? 'تعذّر تحميل الحركة' : 'Could not load the moves'}
          description={error}
          actionLabel={strings.retry}
          onAction={() => void load(limit)}
        />
      ) : moves === null ? (
        <SkeletonList rows={5} />
      ) : moves.length === 0 ? (
        <EmptyState
          icon="swap-vertical-outline"
          title={ar ? 'لا حركات مخزون بعد' : 'No stock moves yet'}
          description={ar ? 'كل تغيير في الرصيد بيتسجل هنا' : 'Every stock change is recorded here'}
        />
      ) : (
        <>
          {moves.map((move) => {
            const label = REASON_LABEL[move.reason] ?? { ar: move.reason, en: move.reason };
            const negative = move.delta < 0;
            return (
              <GroupCard key={move.id} padded>
                <View style={styles.rowBetween}>
                  <AppText weight="semibold" size={14} numberOfLines={1} style={styles.flex}>
                    {move.ingredientName}
                  </AppText>
                  <AppText weight="bold" size={14} color={negative ? tokens.danger : tokens.success}>
                    {`${signed(move.delta)} ${labelFor(move.unit)}`}
                  </AppText>
                </View>
                <View style={[styles.rowBetween, styles.mt6]}>
                  <Chip label={ar ? label.ar : label.en} tone={negative ? 'red' : 'tint'} />
                  <Muted size={11.5}>
                    {`${ar ? 'الرصيد بعدها' : 'After'}: ${qty(move.stockAfter)} ${labelFor(move.unit)}`}
                  </Muted>
                </View>
                {move.note ? (
                  <Muted size={11.5} style={styles.mt6}>
                    {move.note}
                  </Muted>
                ) : null}
                <View style={[styles.rowBetween, styles.mt6]}>
                  <Muted size={11}>
                    {new Date(move.createdAtMs).toLocaleString(ar ? 'ar-EG' : 'en-GB', {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    {move.userName ? ` · ${move.userName}` : ''}
                  </Muted>
                  {move.orderId ? <Chip label={move.orderId} tone="neutral" /> : null}
                </View>
              </GroupCard>
            );
          })}
          {limit < 200 ? (
            <BtnPlain
              label={loadingMore ? (ar ? 'جارٍ التحميل…' : 'Loading…') : ar ? 'عرض المزيد' : 'Load more'}
              icon="chevron-down"
              tone="tint"
              onPress={() => void more()}
            />
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  mt6: { marginTop: 6 },
});
