import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import { INVENTORY_UNITS } from '../../api/types';
import type { InventoryItem, InventorySnapshot, InventoryUnit, StockReason } from '../../api/types';
import { STOCK_REASONS } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard } from '../../components/GroupCard';
import { BtnPlain, BtnTint } from '../../components/buttons';
import { Chip } from '../../components/Chip';
import { Segmented } from '../../components/Segmented';
import { EmptyState, SkeletonList, Toast } from '../../components/feedback';
import { Sheet } from '../../components/Sheet';
import { Field } from '../../components/Field';
import { StockMovesPanel } from './StockMovesPanel';
import { RecipesPanel } from './RecipesPanel';

type Mode = 'stock' | 'moves' | 'recipes';

const REASON_LABEL: Record<StockReason, { ar: string; en: string }> = {
  count: { ar: 'جرد', en: 'Count' },
  restock: { ar: 'توريد', en: 'Restock' },
  waste: { ar: 'هالك', en: 'Waste' },
  manual: { ar: 'تعديل', en: 'Adjust' },
};

/** Quantities are kept to three decimals on the server (`asQty`). */
const qty = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * Inventory — `GET/POST/PUT/DELETE /api/shop/inventory`, the stock counter,
 * `/moves` and `/recipes`. `stock` is the absolute on-hand quantity
 * (`par_level` is the reorder floor) and it can go negative: order deductions
 * are not clamped. `low` and every cost come from the server, never recomputed.
 *
 * Writes need the `menu` permission (owner); other roles read only.
 */
export function InventoryTab({ role = 'owner' }: { role?: string }): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';
  const canWrite = role === 'owner';

  const [mode, setMode] = useState<Mode>('stock');
  const [snapshot, setSnapshot] = useState<InventorySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<InventoryItem | null>(null);
  const [newStock, setNewStock] = useState('');
  const [reason, setReason] = useState<StockReason>('count');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'neutral' | 'danger' | 'success'>('success');

  // add / edit item form
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formNameEn, setFormNameEn] = useState('');
  const [formUnit, setFormUnit] = useState<InventoryUnit>('piece');
  const [formStock, setFormStock] = useState('');
  const [formPar, setFormPar] = useState('');
  const [formCost, setFormCost] = useState('');
  const [formSupplier, setFormSupplier] = useState('');
  const [formNote, setFormNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isDemo = api.isDemoSession;

  const show = (message: string, tone: 'neutral' | 'danger' | 'success' = 'success'): void => {
    setToastTone(tone);
    setToast(message);
  };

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
      show(ar ? 'الرصيد لازم يكون رقمًا موجبًا' : 'Stock must be zero or more', 'danger');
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
      show(ar ? 'تم تحديث المخزون' : 'Stock updated');
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : strings.checkConnection, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const openCreate = (): void => {
    setEditId(null);
    setFormName('');
    setFormNameEn('');
    setFormUnit('piece');
    setFormStock('');
    setFormPar('0');
    setFormCost('0');
    setFormSupplier('');
    setFormNote('');
    setConfirmDelete(false);
    setFormOpen(true);
  };

  const openEdit = (row: InventoryItem): void => {
    setEditId(row.id);
    setFormName(row.name);
    setFormNameEn(row.nameEn ?? '');
    setFormUnit(row.unit);
    setFormStock(qty(row.stock));
    setFormPar(qty(row.parLevel));
    setFormCost(String(row.unitCost ?? 0));
    setFormSupplier(row.supplier ?? '');
    setFormNote(row.note ?? '');
    setConfirmDelete(false);
    setFormOpen(true);
  };

  /** Client-side mirror of the server's `fields()` checks, same error codes. */
  const submitForm = async (): Promise<void> => {
    if (busy) return;
    const name = formName.trim();
    if (name.length < 2 || name.length > 60) {
      show(ar ? 'اسم المادة مطلوب (2-60 حرف)' : 'Name must be 2-60 characters', 'danger');
      return;
    }
    if (!INVENTORY_UNITS.includes(formUnit)) {
      show(ar ? 'وحدة القياس غير صحيحة' : 'Invalid unit', 'danger');
      return;
    }
    const par = Number(formPar);
    if (!Number.isFinite(par) || par < 0) {
      show(ar ? 'الحد الأدنى لازم يكون رقمًا موجبًا' : 'Par level must be zero or more', 'danger');
      return;
    }
    const cost = Number(formCost);
    if (!Number.isFinite(cost) || cost < 0 || cost > 100000) {
      show(ar ? 'سعر الوحدة غير صحيح' : 'Invalid unit cost', 'danger');
      return;
    }
    setBusy(true);
    try {
      if (editId) {
        // PUT merges server-side; stock is never touched here (moves stay logged).
        await api.updateInventoryItem(editId, {
          name,
          nameEn: formNameEn.trim(),
          unit: formUnit,
          parLevel: par,
          unitCost: cost,
          supplier: formSupplier.trim(),
          note: formNote.trim(),
        });
        show(ar ? 'تم حفظ التعديلات' : 'Changes saved');
      } else {
        const stock = Number(formStock);
        if (!Number.isFinite(stock) || stock < 0) {
          show(ar ? 'الرصيد لازم يكون رقمًا موجبًا' : 'Stock must be zero or more', 'danger');
          return;
        }
        await api.createInventoryItem({
          name,
          nameEn: formNameEn.trim(),
          unit: formUnit,
          stock,
          parLevel: par,
          unitCost: cost,
          supplier: formSupplier.trim(),
          note: formNote.trim(),
        });
        show(ar ? 'تمت إضافة المادة' : 'Item added');
      }
      setFormOpen(false);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : strings.checkConnection, 'danger');
    } finally {
      setBusy(false);
    }
  };

  /** Second tap confirms; a server 409 INGREDIENT_IN_USE shows its own message. */
  const deleteItem = async (): Promise<void> => {
    if (!editId || busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    try {
      await api.deleteInventoryItem(editId);
      setFormOpen(false);
      setConfirmDelete(false);
      show(ar ? 'تم حذف المادة' : 'Item deleted');
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : strings.checkConnection, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const stockContent = (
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
          actionLabel={canWrite ? (ar ? 'إضافة مادة' : 'Add item') : undefined}
          onAction={canWrite ? openCreate : undefined}
        />
      ) : (
        <>
          {canWrite ? (
            <BtnTint label={ar ? 'إضافة مادة' : 'Add item'} icon="add" onPress={openCreate} />
          ) : null}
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
                    <View style={styles.rowGap8}>
                      {canWrite ? (
                        <BtnPlain
                          label={ar ? 'تعديل' : 'Edit'}
                          icon="create-outline"
                          tone="neutral"
                          onPress={() => openEdit(row)}
                        />
                      ) : null}
                      <BtnPlain
                        label={ar ? 'تعديل الرصيد' : 'Set stock'}
                        icon="swap-vertical-outline"
                        tone="tint"
                        onPress={() => openStock(row)}
                      />
                    </View>
                  </View>
                </GroupCard>
              );
            })
          )}
        </>
      )}
    </ScrollView>
  );

  return (
    <View style={styles.flex}>
      <View style={styles.tabs}>
        <Segmented
          value={mode}
          onChanged={setMode}
          items={[
            { value: 'stock', label: ar ? 'الأصناف' : 'Items', icon: 'cube-outline' },
            { value: 'moves', label: ar ? 'الحركة' : 'Moves', icon: 'swap-vertical-outline' },
            { value: 'recipes', label: ar ? 'الوصفات' : 'Recipes', icon: 'restaurant-outline' },
          ]}
          stretch
        />
      </View>

      {mode === 'stock' ? (
        stockContent
      ) : mode === 'moves' ? (
        <StockMovesPanel units={snapshot?.units ?? []} />
      ) : (
        <RecipesPanel items={items} canWrite={canWrite} />
      )}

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

      {/* add / edit item — `stock` changes stay in the adjust sheet so every
          change is logged as a stock move, exactly like the server does */}
      <Sheet
        visible={formOpen}
        onClose={() => setFormOpen(false)}
        title={editId ? (ar ? 'تعديل المادة' : 'Edit item') : (ar ? 'إضافة مادة' : 'Add item')}
      >
        <View style={styles.gap10}>
          <Field
            label={ar ? 'اسم المادة (2-60 حرف)' : 'Name (2-60 chars)'}
            value={formName}
            onChangeText={setFormName}
            maxLength={60}
          />
          <Field
            label={ar ? 'الاسم بالإنجليزية (اختياري)' : 'English name (optional)'}
            value={formNameEn}
            onChangeText={setFormNameEn}
            maxLength={60}
            ltr
          />
          <View>
            <Muted size={12}>{ar ? 'وحدة القياس' : 'Unit'}</Muted>
            <View style={[styles.rowGap8, styles.mt6]}>
              {(snapshot?.units ?? INVENTORY_UNITS.map((value) => ({ value, label: value }))).map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  tone="tint"
                  selected={formUnit === option.value}
                  onPress={() => setFormUnit(option.value)}
                />
              ))}
            </View>
          </View>
          {editId ? (
            <Muted size={12}>
              {ar
                ? `الرصيد الحالي: ${formStock} — عدّله من زر «تعديل الرصيد» عشان يتسجل في الحركة`
                : `Current stock: ${formStock} — use “Set stock” so the change is logged`}
            </Muted>
          ) : (
            <Field
              label={ar ? 'الرصيد الابتدائي' : 'Opening stock'}
              value={formStock}
              onChangeText={setFormStock}
              keyboardType="decimal-pad"
            />
          )}
          <Field
            label={ar ? 'الحد الأدنى (par)' : 'Par level'}
            value={formPar}
            onChangeText={setFormPar}
            keyboardType="decimal-pad"
          />
          <Field
            label={ar ? 'سعر الوحدة (ج.م)' : 'Unit cost (EGP)'}
            value={formCost}
            onChangeText={setFormCost}
            keyboardType="decimal-pad"
          />
          <Field
            label={ar ? 'المورّد (اختياري)' : 'Supplier (optional)'}
            value={formSupplier}
            onChangeText={setFormSupplier}
            maxLength={80}
          />
          <Field
            label={ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}
            value={formNote}
            onChangeText={setFormNote}
            maxLength={200}
            multiline
          />
          <BtnTint label={ar ? 'حفظ' : 'Save'} loading={busy} onPress={() => void submitForm()} />
          {editId ? (
            <BtnPlain
              label={confirmDelete ? (ar ? 'اضغط للتأكيد — حذف' : 'Tap to confirm — delete') : ar ? 'حذف المادة' : 'Delete item'}
              icon="trash-outline"
              tone="danger"
              disabled={busy}
              onPress={() => void deleteItem()}
            />
          ) : null}
        </View>
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone={toastTone} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabs: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 4 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowGap8: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  qtyBox: { alignItems: 'flex-end', gap: 4 },
  mt6: { marginTop: 6 },
  mt10: { marginTop: 10 },
  gap10: { gap: 10 },
  banner: { padding: 10, borderRadius: 12 },
});
