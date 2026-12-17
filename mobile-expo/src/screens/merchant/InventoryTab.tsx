import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { InventoryItem, InventorySnapshot, StockReason } from '../../api/types';
import { STOCK_REASONS } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard } from '../../components/GroupCard';
import { BtnPlain, BtnTint } from '../../components/buttons';
import { Chip } from '../../components/Chip';
import { EmptyState, SkeletonList, Toast } from '../../components/feedback';
import { Sheet } from '../../components/Sheet';
import { Field } from '../../components/Field';

const REASON_LABEL: Record<StockReason, { ar: string; en: string }> = {
  count: { ar: 'جرد', en: 'Count' },
  restock: { ar: 'توريد', en: 'Restock' },
  waste: { ar: 'هالك', en: 'Waste' },
  manual: { ar: 'تعديل', en: 'Adjust' },
};

/** Quantities are kept to three decimals on the server (`asQty`). */
const qty = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * Stock list — wired to `GET /api/shop/inventory` and
 * `POST /api/shop/inventory/:id/stock` as server/routes/shop.js implements
 * them. `stock` is the absolute on-hand quantity (`par_level` is the reorder
 * floor) and it can be negative: order deductions are not clamped.
 */
export function InventoryTab(): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [snapshot, setSnapshot] = useState<InventorySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<InventoryItem | null>(null);
  const [newStock, setNewStock] = useState('');
  const [reason, setReason] = useState<StockReason>('count');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const isDemo = api.isDemoSession;

  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setSnapshot(await api.fetchInventory());
    } catch (e) {
      setSnapshot(null);
      setError(e instanceof Error ? e.message : strings.checkConnection);
    }
  }, [api, strings.checkConnection]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = useMemo(() => snapshot?.items ?? [], [snapshot]);
  const summary = snapshot?.summary;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (row) => row.name.toLowerCase().includes(q) || (row.nameEn ?? '').toLowerCase().includes(q),
    );
  }, [items, query]);

  const openStock = (row: InventoryItem): void => {
    setTarget(row);
    setNewStock(qty(row.stock));
    setReason('count');
    setNote('');
  };

  const save = async (): Promise<void> => {
    if (!target || busy) return;
    const next = Number(newStock);
    if (!Number.isFinite(next) || next < 0) {
      setToast(ar ? 'الرصيد لازم يكون رقمًا موجبًا' : 'Stock must be zero or more');
      return;
    }
    setBusy(true);
    try {
      const updated = await api.setInventoryStock(target.id, {
        stock: next,
        reason,
        note: note.trim() || undefined,
      });
      setSnapshot((current) =>
        current ? { ...current, items: current.items.map((row) => (row.id === updated.id ? updated : row)) } : current,
      );
      setTarget(null);
      setToast(ar ? 'تم تحديث المخزون' : 'Stock updated');
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : strings.checkConnection);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
        {isDemo ? (
          <View style={[styles.banner, { backgroundColor: tokens.warningSoft }]}>
            <AppText weight="semibold" size={11.5} color={tokens.warning}>
              {ar ? 'مخزون تجريبي للمعاينة — ليس أرقامًا حقيقية' : 'Preview stock — not real figures'}
            </AppText>
          </View>
        ) : null}

        {error ? (
          <EmptyState
            icon="cloud-offline-outline"
            title={ar ? 'تعذّر تحميل المخزون' : 'Could not load inventory'}
            description={error}
            actionLabel={strings.retry}
            onAction={() => void load()}
          />
        ) : snapshot === null ? (
          <SkeletonList rows={5} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="cube-outline"
            title={ar ? 'لا أصناف مخزون' : 'No stock items'}
            description={ar ? 'أصناف المخزون تظهر هنا بعد إضافتها' : 'Stock items appear here once added'}
          />
        ) : (
          <>
            <Field
              label={ar ? 'بحث في المخزون' : 'Search stock'}
              value={query}
              onChangeText={setQuery}
              icon="search"
              maxLength={60}
            />
            {summary && summary.low > 0 ? (
              <View style={[styles.banner, { backgroundColor: tokens.warningSoft }]}>
                <AppText weight="semibold" size={11.5} color={tokens.warning}>
                  {ar
                    ? `${summary.low} أصناف وصلت الحد الأدنى${summary.out > 0 ? ` · ${summary.out} ناقصة` : ''}`
                    : `${summary.low} items at or below par level${summary.out > 0 ? ` · ${summary.out} out of stock` : ''}`}
                </AppText>
              </View>
            ) : null}
            {filtered.length === 0 ? (
              <EmptyState
                icon="search-outline"
                title={ar ? 'لا نتائج' : 'No results'}
                description={strings.noResultsDesc}
              />
            ) : (
              filtered.map((row) => {
                const out = row.stock <= 0;
                const alert = row.low || out;
                return (
                  <GroupCard key={row.id} padded>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex}>
                        <AppText weight="semibold" size={14} numberOfLines={1}>
                          {lang === 'en' && row.nameEn ? row.nameEn : row.name}
                        </AppText>
                        <Muted size={11.5}>
                          {`${ar ? 'آخر تحديث' : 'Updated'} ${new Date(row.updatedAtMs).toLocaleString(ar ? 'ar-EG' : 'en-GB', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`}
                        </Muted>
                      </View>
                      <View style={styles.qtyBox}>
                        <AppText weight="bold" size={17} color={alert ? tokens.danger : tokens.text}>
                          {`${qty(row.stock)} ${row.unitLabel}`}
                        </AppText>
                        {out ? (
                          <Chip label={ar ? 'ناقص' : 'Out'} tone="red" />
                        ) : row.low ? (
                          <Chip label={ar ? 'منخفض' : 'Low'} tone="red" />
                        ) : null}
                      </View>
                    </View>
                    <View style={[styles.rowBetween, styles.mt10]}>
                      <Muted size={11.5}>
                        {`${ar ? 'الحد الأدنى' : 'Par level'}: ${qty(row.parLevel)} ${row.unitLabel}`}
                      </Muted>
                      <BtnPlain
                        label={ar ? 'تعديل الرصيد' : 'Set stock'}
                        icon="create-outline"
                        tone="tint"
                        onPress={() => openStock(row)}
                      />
                    </View>
                  </GroupCard>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      <Sheet
        visible={target !== null}
        onClose={() => setTarget(null)}
        title={target ? (lang === 'en' && target.nameEn ? target.nameEn : target.name) : ''}
      >
        <View style={styles.gap10}>
          {target ? (
            <Muted size={12}>
              {`${ar ? 'الرصيد المسجل حاليًا' : 'Currently recorded'}: ${qty(target.stock)} ${target.unitLabel}`}
            </Muted>
          ) : null}
          <Field
            label={ar ? `الرصيد الفعلي (${target?.unitLabel ?? ''})` : `Actual stock (${target?.unitLabel ?? ''})`}
            value={newStock}
            onChangeText={setNewStock}
            keyboardType="decimal-pad"
          />
          <View>
            <Muted size={12}>{ar ? 'السبب' : 'Reason'}</Muted>
            <View style={[styles.rowGap8, styles.mt6]}>
              {STOCK_REASONS.map((value) => (
                <Chip
                  key={value}
                  label={ar ? REASON_LABEL[value].ar : REASON_LABEL[value].en}
                  tone="tint"
                  selected={reason === value}
                  onPress={() => setReason(value)}
                />
              ))}
            </View>
          </View>
          <Field
            label={ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}
            value={note}
            onChangeText={setNote}
            maxLength={200}
          />
          <BtnTint label={ar ? 'حفظ' : 'Save'} loading={busy} onPress={() => void save()} />
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone="success" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowGap8: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  qtyBox: { alignItems: 'flex-end', gap: 4 },
  mt6: { marginTop: 6 },
  mt10: { marginTop: 10 },
  gap10: { gap: 10 },
  banner: { padding: 10, borderRadius: 12 },
});
