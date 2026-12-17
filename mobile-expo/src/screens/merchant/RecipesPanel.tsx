import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../../theme/ThemeProvider';
import { useLang } from '../../i18n/LangProvider';
import { useApi } from '../../api/ApiProvider';
import type { InventoryItem, PosMenu, Recipe } from '../../api/types';
import { AppText, Muted } from '../../components/typography';
import { GroupCard } from '../../components/GroupCard';
import { BtnPlain, BtnTint } from '../../components/buttons';
import { Chip } from '../../components/Chip';
import { EmptyState, SkeletonList, Toast } from '../../components/feedback';
import { Sheet } from '../../components/Sheet';
import { Field } from '../../components/Field';

/** A line while it is being edited: qty stays a string for the Field. */
interface DraftLine {
  ingredientId: string;
  qty: string;
  name?: string;
  unitLabel?: string;
  missing?: boolean;
}

const qtyText = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * Recipes — `GET/PUT/DELETE /api/shop/recipes/:itemId`.
 *
 * Cost and every line cost come from the server as-is; the only thing computed
 * here is the display margin (menu price minus the server cost), and it is
 * shown only when the dish still has a price in the menu.
 */
export function RecipesPanel({
  items,
  canWrite,
}: {
  items: InventoryItem[];
  canWrite: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const api = useApi();
  const insets = useSafeAreaInsets();
  const ar = lang === 'ar';

  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [menu, setMenu] = useState<PosMenu | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editor, setEditor] = useState<{ itemId: string; lines: DraftLine[]; existed: boolean } | null>(null);
  const [dishPicker, setDishPicker] = useState(false);
  const [ingredientPicker, setIngredientPicker] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'neutral' | 'danger' | 'success'>('success');

  const show = (message: string, tone: 'neutral' | 'danger' | 'success' = 'success'): void => {
    setToastTone(tone);
    setToast(message);
  };

  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      const rows = await api.fetchRecipes();
      setRecipes(rows);
    } catch (e) {
      setRecipes(null);
      setError(e instanceof Error ? e.message : strings.checkConnection);
      return;
    }
    // Dish names and prices are best effort: cost still renders without them.
    try {
      setMenu(await api.fetchPosMenu());
    } catch {
      setMenu(null);
    }
  }, [api, strings.checkConnection]);

  useEffect(() => {
    void load();
  }, [load]);

  const dishOf = useCallback(
    (itemId: string) => menu?.items.find((item) => item.id === itemId) ?? null,
    [menu],
  );

  const openEdit = (recipe: Recipe): void => {
    setConfirmDeleteId(null);
    setEditor({
      itemId: recipe.itemId,
      existed: true,
      lines: recipe.lines.map((line) => ({
        ingredientId: line.ingredientId,
        qty: qtyText(line.qty),
        name: line.name ?? undefined,
        unitLabel: line.unitLabel ?? undefined,
        missing: line.missing,
      })),
    });
  };

  const openNew = (itemId: string): void => {
    setConfirmDeleteId(null);
    setEditor({ itemId, existed: false, lines: [] });
  };

  const addLine = (ingredient: InventoryItem): void => {
    if (!editor) return;
    if (editor.lines.some((line) => line.ingredientId === ingredient.id)) {
      setIngredientPicker(false);
      return;
    }
    setEditor({
      ...editor,
      lines: [
        ...editor.lines,
        {
          ingredientId: ingredient.id,
          qty: '1',
          name: ingredient.name,
          unitLabel: ingredient.unitLabel,
          missing: false,
        },
      ],
    });
    setIngredientPicker(false);
  };

  const save = async (): Promise<void> => {
    if (!editor || busy) return;
    const parsed: { ingredientId: string; qty: number }[] = [];
    for (const line of editor.lines) {
      const value = Number(line.qty);
      if (!Number.isFinite(value) || value < 0.001 || value > 100000) {
        show(ar ? 'كمية المادة لازم تكون أكبر من صفر' : 'Quantity must be greater than zero', 'danger');
        return;
      }
      parsed.push({ ingredientId: line.ingredientId, qty: value });
    }
    if (!parsed.length && !editor.existed) return;
    setBusy(true);
    try {
      const saved = await api.saveRecipe(editor.itemId, parsed);
      setRecipes((current) => {
        if (!current) return current;
        if (!saved.lines.length) return current.filter((row) => row.itemId !== saved.itemId);
        return current.some((row) => row.itemId === saved.itemId)
          ? current.map((row) => (row.itemId === saved.itemId ? saved : row))
          : [...current, saved];
      });
      setEditor(null);
      show(
        saved.lines.length
          ? ar ? 'تم حفظ الوصفة' : 'Recipe saved'
          : ar ? 'تم حذف الوصفة' : 'Recipe deleted',
      );
    } catch (e) {
      show(e instanceof Error ? e.message : strings.checkConnection, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const removeRecipe = async (itemId: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await api.deleteRecipe(itemId);
      setRecipes((current) => current?.filter((row) => row.itemId !== itemId) ?? current);
      setConfirmDeleteId(null);
      show(ar ? 'تم حذف الوصفة' : 'Recipe deleted');
    } catch (e) {
      show(e instanceof Error ? e.message : strings.checkConnection, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const menuItems = useMemo(() => menu?.items ?? [], [menu]);
  const editorDish = editor ? dishOf(editor.itemId) : null;
  const editableItems = useMemo(
    () => items.filter((item) => item.active !== false),
    [items],
  );

  return (
    <ScrollView contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}>
      {canWrite ? (
        <BtnTint
          label={ar ? 'وصفة جديدة' : 'New recipe'}
          icon="restaurant-outline"
          onPress={() => setDishPicker(true)}
        />
      ) : null}

      {error ? (
        <EmptyState
          icon="cloud-offline-outline"
          title={ar ? 'تعذّر تحميل الوصفات' : 'Could not load the recipes'}
          description={error}
          actionLabel={strings.retry}
          onAction={() => void load()}
        />
      ) : recipes === null ? (
        <SkeletonList rows={4} />
      ) : recipes.length === 0 ? (
        <EmptyState
          icon="restaurant-outline"
          title={ar ? 'لا وصفات بعد' : 'No recipes yet'}
          description={
            ar
              ? 'اربط مواد الخام بأطباق المنيو عشان المخزون يخصم مع كل طلب'
              : 'Link ingredients to menu dishes so orders deduct stock'
          }
          actionLabel={canWrite ? (ar ? 'وصفة جديدة' : 'New recipe') : undefined}
          onAction={canWrite ? () => setDishPicker(true) : undefined}
        />
      ) : (
        recipes.map((recipe) => {
          const dish = dishOf(recipe.itemId);
          const price = dish && Number.isFinite(dish.price) ? dish.price : null;
          const margin = price !== null ? price - recipe.cost : null;
          return (
            <GroupCard key={recipe.itemId} padded>
              <View style={styles.rowBetween}>
                <AppText weight="bold" size={14.5} numberOfLines={1} style={styles.flex}>
                  {dish ? (ar ? dish.name : dish.nameEn || dish.name) : recipe.itemId}
                </AppText>
                {price !== null ? <Chip label={strings.money(price)} tone="neutral" /> : null}
              </View>

              <View style={[styles.costRow, styles.mt6]}>
                <View>
                  <Muted size={11}>{ar ? 'التكلفة' : 'Cost'}</Muted>
                  <AppText weight="semibold" size={14}>{strings.money(recipe.cost)}</AppText>
                </View>
                {margin !== null ? (
                  <View style={styles.costBox}>
                    <Muted size={11}>{ar ? 'الهامش' : 'Margin'}</Muted>
                    <AppText weight="bold" size={14} color={margin >= 0 ? tokens.success : tokens.danger}>
                      {strings.money(margin)}
                    </AppText>
                  </View>
                ) : null}
              </View>

              <View style={styles.lines}>
                {recipe.lines.map((line) => (
                  <View key={line.ingredientId} style={[styles.rowBetween, styles.mt6]}>
                    <Muted size={12} style={styles.flex}>
                      {line.missing || !line.name
                        ? ar ? 'مادة محذوفة من المخزون' : 'Ingredient removed from stock'
                        : line.name}
                    </Muted>
                    <AppText size={12} weight="medium">
                      {`${qtyText(line.qty)} ${line.unitLabel ?? ''} · ${strings.money(line.lineCost)}`}
                    </AppText>
                  </View>
                ))}
              </View>

              {canWrite ? (
                <View style={[styles.rowBetween, styles.mt10]}>
                  <BtnPlain
                    label={ar ? 'تعديل' : 'Edit'}
                    icon="create-outline"
                    tone="tint"
                    onPress={() => openEdit(recipe)}
                  />
                  <BtnPlain
                    label={
                      confirmDeleteId === recipe.itemId
                        ? ar ? 'اضغط للتأكيد' : 'Tap to confirm'
                        : ar ? 'حذف الوصفة' : 'Delete recipe'
                    }
                    icon="trash-outline"
                    tone="danger"
                    onPress={() => {
                      if (confirmDeleteId === recipe.itemId) void removeRecipe(recipe.itemId);
                      else setConfirmDeleteId(recipe.itemId);
                    }}
                  />
                </View>
              ) : null}
            </GroupCard>
          );
        })
      )}

      {/* --- pick a dish for a new recipe --- */}
      <Sheet
        visible={dishPicker}
        onClose={() => setDishPicker(false)}
        title={ar ? 'اختر الطبق' : 'Pick a dish'}
      >
        <ScrollView style={styles.pickerScroll} contentContainerStyle={styles.pickerList}>
          {menuItems.length === 0 ? (
            <Muted size={12}>{ar ? 'تعذّر تحميل المنيو' : 'Could not load the menu'}</Muted>
          ) : (
            menuItems.map((item) => {
              const existing = recipes?.find((row) => row.itemId === item.id) ?? null;
              return (
                <BtnPlain
                  key={item.id}
                  label={`${ar ? item.name : item.nameEn || item.name} · ${strings.money(item.price)}`}
                  icon={existing ? 'checkmark-circle-outline' : 'add-circle-outline'}
                  tone={existing ? 'neutral' : 'tint'}
                  onPress={() => {
                    setDishPicker(false);
                    if (existing) openEdit(existing);
                    else openNew(item.id);
                  }}
                />
              );
            })
          )}
        </ScrollView>
      </Sheet>

      {/* --- pick an ingredient for the open recipe --- */}
      <Sheet
        visible={ingredientPicker}
        onClose={() => setIngredientPicker(false)}
        title={ar ? 'اختر مادة خام' : 'Pick an ingredient'}
      >
        <ScrollView style={styles.pickerScroll} contentContainerStyle={styles.pickerList}>
          {editableItems.length === 0 ? (
            <Muted size={12}>{ar ? 'أضف مواد خام للمخزون الأول' : 'Add stock items first'}</Muted>
          ) : (
            editableItems.map((item) => {
              const inRecipe = editor?.lines.some((line) => line.ingredientId === item.id) ?? false;
              return (
                <BtnPlain
                  key={item.id}
                  label={`${item.name} · ${qtyText(item.stock)} ${item.unitLabel}`}
                  icon={inRecipe ? 'checkmark-circle-outline' : 'add-circle-outline'}
                  tone={inRecipe ? 'neutral' : 'tint'}
                  onPress={() => addLine(item)}
                />
              );
            })
          )}
        </ScrollView>
      </Sheet>

      {/* --- recipe editor --- */}
      <Sheet
        visible={editor !== null}
        onClose={() => setEditor(null)}
        title={
          editor
            ? editorDish
              ? ar ? editorDish.name : editorDish.nameEn || editorDish.name
              : editor.itemId
            : ''
        }
      >
        {editor ? (
          <View style={styles.gap10}>
            <Muted size={12}>
              {ar
                ? 'الكميات بالوحدة الظاهرة، والتكلفة بتجي من الخادم'
                : 'Quantities use the shown unit; cost comes from the server'}
            </Muted>
            {editor.lines.length === 0 ? (
              <Muted size={12}>
                {editor.existed
                  ? ar ? 'القائمة فاضية — الحذف بيحذف الوصفة' : 'Empty list — saving deletes the recipe'
                  : ar ? 'أضف مادة واحدة على الأقل' : 'Add at least one ingredient'}
              </Muted>
            ) : null}
            {editor.lines.map((line, index) => (
              <View key={line.ingredientId} style={styles.lineRow}>
                <View style={styles.lineInfo}>
                  <AppText size={13} weight="medium" numberOfLines={1}>
                    {line.missing || !line.name
                      ? ar ? 'مادة محذوفة' : 'Removed ingredient'
                      : line.name}
                  </AppText>
                  <Muted size={11}>{line.unitLabel ?? ''}</Muted>
                </View>
                <Field
                  label={ar ? 'الكمية' : 'Qty'}
                  value={line.qty}
                  onChangeText={(text) =>
                    setEditor((current) => {
                      if (!current) return current;
                      const lines = current.lines.map((row, i) =>
                        i === index ? { ...row, qty: text } : row,
                      );
                      return { ...current, lines };
                    })
                  }
                  keyboardType="decimal-pad"
                  style={styles.qtyField}
                />
                <BtnPlain
                  label=""
                  icon="close-circle-outline"
                  tone="danger"
                  accessibilityLabel={ar ? 'حذف السطر' : 'Remove line'}
                  onPress={() =>
                    setEditor((current) =>
                      current
                        ? { ...current, lines: current.lines.filter((_, i) => i !== index) }
                        : current,
                    )
                  }
                />
              </View>
            ))}
            <BtnPlain
              label={ar ? 'إضافة مادة' : 'Add ingredient'}
              icon="add"
              tone="tint"
              onPress={() => setIngredientPicker(true)}
            />
            <BtnTint
              label={
                editor.lines.length === 0 && editor.existed
                  ? ar ? 'حفظ (حذف الوصفة)' : 'Save (deletes recipe)'
                  : ar ? 'حفظ' : 'Save'
              }
              loading={busy}
              disabled={!editor.lines.length && !editor.existed}
              onPress={() => void save()}
            />
          </View>
        ) : null}
      </Sheet>

      <Toast message={toast} onHidden={() => setToast(null)} tone={toastTone} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  list: { paddingHorizontal: 16, gap: 12, paddingTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  costRow: { flexDirection: 'row', gap: 24 },
  costBox: { alignItems: 'flex-start' },
  lines: { marginTop: 4 },
  mt6: { marginTop: 6 },
  mt10: { marginTop: 10 },
  gap10: { gap: 10 },
  pickerScroll: { maxHeight: 380 },
  pickerList: { gap: 8 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineInfo: { flex: 1, minWidth: 0 },
  qtyField: { width: 96 },
});
