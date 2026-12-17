import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth, currentMembership} from '../../stores/auth';
import { Btn, Err, Input, Modal, Select, Spinner, Textarea } from '../../components/ui';
import { toast } from '../../lib/toast';

type Item = {
  id: string;
  name: string;
  name_en: string | null;
  unit: string;
  unit_label: string;
  stock: number;
  par_level: number;
  unit_cost?: number;
  last_unit_cost?: number | null;
  value?: number;
  supplier: string | null;
  supplier_id: string | null;
  supplier_name?: string | null;
  note: string | null;
  active: boolean;
  low: boolean;
  updated_at: number | null;
};
type UnitOpt = { value: string; label: string };
type InvData = {
  items: Item[];
  units: UnitOpt[];
  summary: { items: number; low: number; out: number; value?: number; low_names?: string[] };
};
type RecipeLine = {
  ingredient_id: string;
  qty: number;
  name: string | null;
  unit: string | null;
  unit_label: string | null;
  unit_cost: number;
  missing: boolean;
  line_cost: number;
};
type Recipe = {
  item_id: string;
  lines: RecipeLine[];
  cost: number;
  price?: number | null;
  margin_bp?: number | null;
  updated_at: number | null;
};
type Supplier = { id: string; name: string; phone: string | null; ingredients: { id: string; name: string; is_default: boolean }[] };
type MenuItem = { id: string; name: string; name_en: string | null; price: number };
type Move = {
  id: string;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  delta: number;
  stock_after: number;
  reason: string;
  order_id: string | null;
  user_name: string | null;
  created_at: number;
};

const emptyForm = { name: '', name_en: '', unit: 'kg', stock: '0', par_level: '0', unit_cost: '0', supplier: '', supplier_id: '', note: '' };
type Form = typeof emptyForm;

const reasonLabel = (ar: boolean, r: string) =>
  ({
    restock: ar ? 'توريد' : 'Restock',
    waste: ar ? 'هالك' : 'Waste',
    count: ar ? 'جرد' : 'Count',
    manual: ar ? 'تعديل' : 'Adjust',
    order: ar ? 'طلب' : 'Order',
    cancel: ar ? 'إلغاء طلب' : 'Order cancelled',
  }[r] || r);

export default function DashInventory() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const mem = useAuth((st) => currentMembership(st.me, st.shopId));
  const currency = mem?.shop?.currency || 'EGP';
  const canEdit = mem?.role === 'owner' || mem?.perms?.menu === true;

  const [tab, setTab] = useState<'stock' | 'recipes' | 'moves'>('stock');
  const [data, setData] = useState<InvData | null>(null);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [inv, rec, pos, mv, sup] = await Promise.all([
        api<InvData>('/api/shop/inventory'),
        api<{ recipes: Recipe[] }>('/api/shop/recipes'),
        api<{ items: MenuItem[] }>('/api/shop/pos/menu'),
        api<{ moves: Move[] }>('/api/shop/inventory/moves?limit=40'),
        api<{ suppliers: Supplier[] }>('/api/shop/suppliers'),
      ]);
      setData(inv);
      setRecipes(rec.recipes || []);
      setMenu(pos.items || []);
      setMoves(mv.moves || []);
      setSuppliers(sup.suppliers || []);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [formError, setFormError] = useState<unknown>(null);

  const [stockFor, setStockFor] = useState<Item | null>(null);
  const [stockValue, setStockValue] = useState('0');
  const [stockReason, setStockReason] = useState('count');
  const [stockNote, setStockNote] = useState('');

  const [pickItem, setPickItem] = useState<string>('');
  const [draft, setDraft] = useState<RecipeLine[]>([]);
  const [newIng, setNewIng] = useState('');
  const [newQty, setNewQty] = useState('1');
  const [itemQuery, setItemQuery] = useState('');

  const units = data?.units || [];
  const items = data?.items || [];
  const ingById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const recipeByItem = useMemo(() => new Map(recipes.map((r) => [r.item_id, r])), [recipes]);

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (it: Item) => {
    setEditId(it.id);
    setForm({
      name: it.name,
      name_en: it.name_en || '',
      unit: it.unit,
      stock: String(it.stock),
      par_level: String(it.par_level),
      unit_cost: String(it.unit_cost ?? 0),
      supplier: it.supplier || '',
      supplier_id: it.supplier_id || '',
      note: it.note || '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const saveItem = async () => {
    setBusy(true);
    setFormError(null);
    const body = {
      name: form.name,
      name_en: form.name_en || null,
      unit: form.unit,
      stock: Number(form.stock) || 0,
      par_level: Number(form.par_level) || 0,
      unit_cost: Number(form.unit_cost) || 0,
      supplier: form.supplier || null,
      supplier_id: form.supplier_id || null,
      note: form.note || null,
    };
    try {
      if (editId) await api(`/api/shop/inventory/${editId}`, { method: 'PUT', body });
      else await api('/api/shop/inventory', { method: 'POST', body });
      setFormOpen(false);
      toast(ar ? 'تم الحفظ' : 'Saved');
      await load();
    } catch (e) {
      setFormError(e);
    } finally {
      setBusy(false);
    }
  };

  const openStock = (it: Item) => {
    setStockFor(it);
    setStockValue(String(it.stock));
    setStockReason('count');
    setStockNote('');
  };

  const saveStock = async () => {
    if (!stockFor) return;
    setBusy(true);
    try {
      await api(`/api/shop/inventory/${stockFor.id}/stock`, {
        method: 'POST',
        body: { stock: Number(stockValue) || 0, reason: stockReason, note: stockNote || null },
      });
      setStockFor(null);
      toast(ar ? 'تم تحديث الرصيد' : 'Stock updated');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const removeItem = async (it: Item) => {
    if (!window.confirm(ar ? `تحذف «${it.name}» من المخزون؟` : `Remove "${it.name}" from inventory?`)) return;
    setBusy(true);
    try {
      await api(`/api/shop/inventory/${it.id}`, { method: 'DELETE' });
      toast(ar ? 'تم الحذف' : 'Deleted');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const selectRecipe = (itemId: string) => {
    setPickItem(itemId);
    const rec = recipeByItem.get(itemId);
    setDraft(rec ? rec.lines.map((l) => ({ ...l })) : []);
    setNewIng('');
    setNewQty('1');
  };

  const addLine = () => {
    const ing = ingById.get(newIng);
    const qty = Number(newQty);
    if (!ing || !(qty > 0)) return;
    setDraft((d) => [
      ...d.filter((l) => l.ingredient_id !== ing.id),
      { ingredient_id: ing.id, qty, name: ing.name, unit: ing.unit, unit_label: ing.unit_label, unit_cost: ing.unit_cost || 0, missing: false, line_cost: 0 },
    ]);
    setNewIng('');
    setNewQty('1');
  };

  const saveRecipe = async () => {
    if (!pickItem) return;
    setBusy(true);
    try {
      await api(`/api/shop/recipes/${pickItem}`, {
        method: 'PUT',
        body: { lines: draft.map((l) => ({ ingredient_id: l.ingredient_id, qty: l.qty })) },
      });
      toast(ar ? 'تم حفظ الوصفة' : 'Recipe saved');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteRecipe = async () => {
    if (!pickItem) return;
    setBusy(true);
    try {
      await api(`/api/shop/recipes/${pickItem}`, { method: 'DELETE' });
      setDraft([]);
      toast(ar ? 'تم حذف الوصفة' : 'Recipe removed');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (error != null && !data) return <Err error={error} />;
  if (!data) return <Spinner label={t('loading')} />;

  const lowItems = items.filter((i) => i.low);
  const filteredMenu = menu.filter((m) => {
    const q = itemQuery.trim().toLowerCase();
    if (!q) return true;
    return `${m.name} ${m.name_en || ''}`.toLowerCase().includes(q);
  });
  const draftCost = draft.reduce((s, l) => s + (Number(l.qty) || 0) * (ingById.get(l.ingredient_id)?.unit_cost || 0), 0);
  const pickMenuItem = menu.find((m) => m.id === pickItem) || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-900">{ar ? 'المخزون والوصفات' : 'Inventory & recipes'}</h1>
          <p className="text-sm font-semibold text-stone-400">
            {ar ? 'كل مادة خام برصيدها، والوصفة بتخصم من الرصيد مع كل طلب' : 'Every ingredient with its stock; recipes take it down with each order'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/dash/purchase-orders"
            className="inline-flex min-h-[44px] items-center rounded-full bg-stone-100 px-4 text-sm font-extrabold text-stone-600 transition hover:bg-stone-200"
          >
            {ar ? 'أوامر الشراء' : 'Purchase orders'}
          </Link>
          <Link
            to="/dash/suppliers"
            className="inline-flex min-h-[44px] items-center rounded-full bg-stone-100 px-4 text-sm font-extrabold text-stone-600 transition hover:bg-stone-200"
          >
            {ar ? 'المورّدون' : 'Suppliers'}
          </Link>
          {canEdit && tab === 'stock' && (
            <Btn type="button" onClick={openNew} className="min-h-[44px]">
              {ar ? 'مادة جديدة' : 'New ingredient'}
            </Btn>
          )}
        </div>
      </div>

      {error != null && <Err error={error} />}

      <div className="grid grid-cols-3 gap-2" role="tablist" aria-label={ar ? 'أقسام المخزون' : 'Inventory sections'}>
        {([
          ['stock', ar ? 'المخزون' : 'Stock'],
          ['recipes', ar ? 'الوصفات' : 'Recipes'],
          ['moves', ar ? 'الحركة' : 'History'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`rounded-2xl px-3 py-2.5 text-sm font-extrabold transition ${tab === key ? 'bg-[var(--tint)] text-[var(--on-tint)] shadow-sm' : 'bg-stone-100 text-stone-500 hover:text-stone-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'stock' && (
        <div className="space-y-3" role="tabpanel" aria-label={ar ? 'المخزون' : 'Stock'}>
          <div className="grid grid-cols-3 gap-2">
            <div className="group-card p-3 text-center">
              <div className="text-2xl font-black tabular-nums text-stone-900">{data.summary.items}</div>
              <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'مادة' : 'ingredients'}</div>
            </div>
            <div className="group-card p-3 text-center">
              <div className={`text-2xl font-black tabular-nums ${lowItems.length ? 'text-amber-600' : 'text-stone-900'}`}>{lowItems.length}</div>
              <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'تحت الحد الأدنى' : 'below par'}</div>
            </div>
            <div className="group-card p-3 text-center">
              <div className="text-2xl font-black tabular-nums text-stone-900">{data.summary.value != null ? money(lang, data.summary.value, currency) : data.summary.out}</div>
              <div className="text-[11px] font-extrabold text-stone-400">{data.summary.value != null ? (ar ? 'قيمة المخزون' : 'stock value') : (ar ? 'خلصان' : 'out')}</div>
            </div>
          </div>

          {items.length === 0 ? (
            <div className="group-card p-8 text-center">
              <p className="text-sm font-bold text-stone-500">{ar ? 'لسه مفيش مواد خام — ابدأ بإضافة اللي بتشتريه كل أسبوع' : 'No ingredients yet — start with what you buy every week'}</p>
            </div>
          ) : (
            <div className="group-card overflow-hidden">
              <table className="w-full text-start text-sm">
                <thead>
                  <tr className="bg-stone-50 text-[11px] font-extrabold uppercase tracking-wide text-stone-400">
                    <th scope="col" className="px-3 py-2 text-start">{ar ? 'المادة' : 'Ingredient'}</th>
                    <th scope="col" className="px-3 py-2 text-start">{ar ? 'الرصيد' : 'Stock'}</th>
                    <th scope="col" className="hidden px-3 py-2 text-start sm:table-cell">{ar ? 'الحد الأدنى' : 'Par'}</th>
                    <th scope="col" className="px-3 py-2 text-end">{ar ? '' : ''}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {items.map((it) => (
                    <tr key={it.id} className={it.low ? 'bg-amber-50/40' : ''}>
                      <td className="px-3 py-2.5">
                        <div className="font-extrabold text-stone-800">{it.name}</div>
                        <div className="text-[11px] font-bold text-stone-400">
                          {[it.name_en, it.supplier_name].filter(Boolean).join(' · ')}
                          {it.unit_cost != null ? ` · ${money(lang, it.unit_cost, currency)}/${it.unit_label}` : ''}
                          {it.last_unit_cost != null && it.last_unit_cost !== it.unit_cost
                            ? ` · ${ar ? 'آخر شراء' : 'last paid'} ${money(lang, it.last_unit_cost, currency)}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`font-black tabular-nums ${it.stock <= 0 ? 'text-red-600' : it.low ? 'text-amber-700' : 'text-stone-800'}`} dir="ltr">
                          {it.stock}
                        </span>
                        <span className="ms-1 text-[11px] font-bold text-stone-400">{it.unit_label}</span>
                        {it.low && (
                          <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                            {it.stock <= 0 ? (ar ? 'خلص' : 'out') : (ar ? 'تحت الحد' : 'low')}
                          </span>
                        )}
                      </td>
                      <td className="hidden px-3 py-2.5 tabular-nums text-stone-500 sm:table-cell" dir="ltr">
                        {it.par_level}
                      </td>
                      <td className="px-3 py-2.5 text-end">
                        {canEdit && (
                          <span className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => openStock(it)}
                              className="rounded-lg bg-stone-100 px-2.5 py-1.5 text-[11px] font-extrabold text-stone-600 hover:bg-stone-200"
                              aria-label={ar ? `تعديل رصيد ${it.name}` : `Adjust stock of ${it.name}`}
                            >
                              {ar ? 'رصيد' : 'Stock'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(it)}
                              className="rounded-lg bg-stone-100 px-2.5 py-1.5 text-[11px] font-extrabold text-stone-600 hover:bg-stone-200"
                              aria-label={ar ? `تعديل ${it.name}` : `Edit ${it.name}`}
                            >
                              {ar ? 'تعديل' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeItem(it)}
                              className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-extrabold text-red-600 hover:bg-red-100"
                              aria-label={ar ? `حذف ${it.name}` : `Delete ${it.name}`}
                            >
                              {ar ? 'حذف' : 'Delete'}
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'recipes' && (
        <div className="grid gap-3 md:grid-cols-[260px_1fr]" role="tabpanel" aria-label={ar ? 'الوصفات' : 'Recipes'}>
          <div className="group-card overflow-hidden">
            <div className="border-b border-black/5 p-2">
              <Input
                value={itemQuery}
                onChange={(e) => setItemQuery(e.target.value)}
                placeholder={ar ? 'دوّر على صنف' : 'Find a dish'}
                aria-label={ar ? 'بحث في أصناف المنيو' : 'Search menu items'}
              />
            </div>
            <ul className="max-h-[420px] divide-y divide-black/5 overflow-auto">
              {filteredMenu.map((m) => {
                const rec = recipeByItem.get(m.id);
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => selectRecipe(m.id)}
                      aria-pressed={pickItem === m.id}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-sm font-bold transition ${pickItem === m.id ? 'bg-[var(--accent-soft)] text-tint' : 'text-stone-700 hover:bg-stone-50'}`}
                    >
                      <span className="min-w-0 truncate">{m.name}</span>
                      <span className={`shrink-0 text-[10px] font-extrabold ${rec ? 'text-emerald-600' : 'text-stone-300'}`}>
                        {rec ? `${rec.lines.length}` : (ar ? 'بدون' : 'none')}
                      </span>
                    </button>
                  </li>
                );
              })}
              {filteredMenu.length === 0 && <li className="p-4 text-center text-xs font-bold text-stone-400">{ar ? 'مفيش صنف بالاسم ده' : 'No dish with that name'}</li>}
            </ul>
          </div>

          <div className="group-card p-4">
            {!pickMenuItem ? (
              <p className="py-10 text-center text-sm font-bold text-stone-400">
                {ar ? 'اختار صنف من الشمال وحدّد مكوناته' : 'Pick a dish on the left and set its ingredients'}
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-black text-stone-900">{pickMenuItem.name}</h2>
                    <p className="text-xs font-bold text-stone-400">
                      {ar ? 'سعر البيع' : 'Price'} {money(lang, pickMenuItem.price, currency)}
                      {draft.length > 0 && ` · ${ar ? 'تكلفة المكونات' : 'cost'} ${money(lang, draftCost, currency)}`}
                      {draft.length > 0 && pickMenuItem.price > 0 && ` · ${ar ? 'هامش' : 'margin'} ${Math.round(((pickMenuItem.price - draftCost) / pickMenuItem.price) * 100)}%`}
                      {recipeByItem.get(pickMenuItem.id)?.margin_bp != null &&
                        ` · ${ar ? 'الهامش المسجّل' : 'saved margin'} ${(Number(recipeByItem.get(pickMenuItem.id)?.margin_bp) / 100).toFixed(1)}%`}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex gap-2">
                      <Btn type="button" onClick={saveRecipe} disabled={busy}>{ar ? 'حفظ' : 'Save'}</Btn>
                      {recipeByItem.has(pickMenuItem.id) && (
                        <Btn type="button" variant="danger" onClick={deleteRecipe} disabled={busy}>{ar ? 'حذف' : 'Remove'}</Btn>
                      )}
                    </div>
                  )}
                </div>

                {draft.length === 0 ? (
                  <p className="rounded-xl bg-stone-50 px-3 py-6 text-center text-xs font-bold text-stone-400">
                    {ar ? 'مفيش مكونات — الطلبات مش هتخصم من المخزون لحد ما تضيفها' : 'No ingredients — orders will not touch stock until you add some'}
                  </p>
                ) : (
                  <ul className="divide-y divide-black/5 rounded-xl border border-black/5">
                    {draft.map((l) => (
                      <li key={l.ingredient_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-extrabold text-stone-800">{l.name}</span>
                        <label className="sr-only" htmlFor={`qty-${l.ingredient_id}`}>{ar ? `كمية ${l.name}` : `Quantity of ${l.name}`}</label>
                        <Input
                          id={`qty-${l.ingredient_id}`}
                          type="number"
                          step="0.001"
                          min="0"
                          value={String(l.qty)}
                          onChange={(e) => {
                            const v = Number(e.target.value) || 0;
                            setDraft((d) => d.map((x) => (x.ingredient_id === l.ingredient_id ? { ...x, qty: v } : x)));
                          }}
                          className="w-24"
                          dir="ltr"
                        />
                        <span className="text-[11px] font-bold text-stone-400">{l.unit_label}</span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setDraft((d) => d.filter((x) => x.ingredient_id !== l.ingredient_id))}
                            className="rounded-lg bg-red-50 px-2 py-1 text-[11px] font-extrabold text-red-600 hover:bg-red-100"
                            aria-label={ar ? `شيل ${l.name} من الوصفة` : `Remove ${l.name} from the recipe`}
                          >
                            {ar ? 'شيل' : 'Remove'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {canEdit && (
                  <div className="flex flex-wrap items-end gap-2 rounded-xl bg-stone-50 p-3">
                    <div className="min-w-[180px] flex-1">
                      <label htmlFor="recipe-ing" className="mb-1 block text-[11px] font-extrabold text-stone-500">{ar ? 'مادة خام' : 'Ingredient'}</label>
                      <Select id="recipe-ing" value={newIng} onChange={(e) => setNewIng(e.target.value)}>
                        <option value="">{ar ? 'اختار مادة' : 'Choose one'}</option>
                        {items.map((i) => (
                          <option key={i.id} value={i.id}>{i.name} ({i.unit_label})</option>
                        ))}
                      </Select>
                    </div>
                    <div className="w-24">
                      <label htmlFor="recipe-qty" className="mb-1 block text-[11px] font-extrabold text-stone-500">{ar ? 'الكمية' : 'Qty'}</label>
                      <Input id="recipe-qty" type="number" step="0.001" min="0" value={newQty} onChange={(e) => setNewQty(e.target.value)} dir="ltr" />
                    </div>
                    <Btn type="button" variant="soft" onClick={addLine} disabled={!newIng || !(Number(newQty) > 0)}>
                      {ar ? 'ضيف' : 'Add'}
                    </Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'moves' && (
        <div className="group-card divide-y divide-black/5" role="tabpanel" aria-label={ar ? 'حركة المخزون' : 'Stock history'}>
          {moves.length === 0 && <p className="p-8 text-center text-sm font-bold text-stone-400">{ar ? 'مفيش حركة مخزون لسه' : 'No stock movements yet'}</p>}
          {moves.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-sm">
              <span className="min-w-0 flex-1 font-extrabold text-stone-800">
                {m.ingredient_name}
                <span className="ms-2 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-extrabold text-stone-500">{reasonLabel(ar, m.reason)}</span>
                {m.order_id && <span className="ms-2 text-[10px] font-bold text-stone-400" dir="ltr">#{m.order_id.slice(-4)}</span>}
              </span>
              <span className={`tabular-nums font-black ${m.delta < 0 ? 'text-red-600' : 'text-emerald-600'}`} dir="ltr">
                {m.delta > 0 ? '+' : ''}{m.delta}
              </span>
              <span className="w-24 text-end text-[11px] font-bold tabular-nums text-stone-400" dir="ltr">{m.stock_after} {m.unit}</span>
              <span className="w-28 text-end text-[11px] font-bold text-stone-400">
                {new Date(m.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      )}

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editId ? (ar ? 'تعديل مادة' : 'Edit ingredient') : (ar ? 'مادة جديدة' : 'New ingredient')}>
        <div className="space-y-3">
          {formError != null && <Err error={formError} />}
          <div>
            <label htmlFor="inv-name" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الاسم' : 'Name'}</label>
            <Input id="inv-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </div>
          <div>
            <label htmlFor="inv-name-en" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الاسم بالإنجليزي (اختياري)' : 'English name (optional)'}</label>
            <Input id="inv-name-en" value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} dir="ltr" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="inv-unit" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الوحدة' : 'Unit'}</label>
              <Select id="inv-unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {units.map((u) => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="inv-cost" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'سعر الوحدة' : 'Unit cost'}</label>
              <Input id="inv-cost" type="number" step="0.01" min="0" value={form.unit_cost} onChange={(e) => setForm({ ...form, unit_cost: e.target.value })} dir="ltr" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="inv-stock" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الرصيد الحالي' : 'Current stock'}</label>
              <Input id="inv-stock" type="number" step="0.001" min="0" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} dir="ltr" />
            </div>
            <div>
              <label htmlFor="inv-par" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الحد الأدنى' : 'Par level'}</label>
              <Input id="inv-par" type="number" step="0.001" min="0" value={form.par_level} onChange={(e) => setForm({ ...form, par_level: e.target.value })} dir="ltr" />
            </div>
          </div>
          <div>
            <label htmlFor="inv-supplier" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'المورّد الافتراضي (اختياري)' : 'Default supplier (optional)'}</label>
            <Select id="inv-supplier" value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
              <option value="">{ar ? 'بدون مورّد' : 'No supplier'}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] font-bold text-stone-400">
              {ar ? 'الأسعار بتيجي من أوامر الشراء المستلمة.' : 'Costs come from received purchase orders.'}
            </p>
          </div>
          <div>
            <label htmlFor="inv-note" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}</label>
            <Textarea id="inv-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Btn type="button" variant="ghost" onClick={() => setFormOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</Btn>
            <Btn type="button" onClick={saveItem} disabled={busy || form.name.trim().length < 2}>{ar ? 'حفظ' : 'Save'}</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!stockFor} onClose={() => setStockFor(null)} title={ar ? `رصيد ${stockFor?.name || ''}` : `Stock of ${stockFor?.name || ''}`}>
        <div className="space-y-3">
          <div>
            <label htmlFor="stock-now" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'الرصيد الفعلي' : 'Actual stock'}</label>
            <Input id="stock-now" type="number" step="0.001" min="0" value={stockValue} onChange={(e) => setStockValue(e.target.value)} autoFocus dir="ltr" />
            <p className="mt-1 text-[11px] font-bold text-stone-400">{ar ? `الرصيد المسجل حاليًا ${stockFor?.stock ?? 0} ${stockFor?.unit_label || ''}` : `Currently recorded: ${stockFor?.stock ?? 0} ${stockFor?.unit_label || ''}`}</p>
          </div>
          <div>
            <label htmlFor="stock-reason" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'السبب' : 'Reason'}</label>
            <Select id="stock-reason" value={stockReason} onChange={(e) => setStockReason(e.target.value)}>
              <option value="count">{ar ? 'جرد' : 'Count'}</option>
              <option value="restock">{ar ? 'توريد' : 'Restock'}</option>
              <option value="waste">{ar ? 'هالك' : 'Waste'}</option>
              <option value="manual">{ar ? 'تعديل' : 'Adjust'}</option>
            </Select>
          </div>
          <div>
            <label htmlFor="stock-note" className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}</label>
            <Input id="stock-note" value={stockNote} onChange={(e) => setStockNote(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Btn type="button" variant="ghost" onClick={() => setStockFor(null)}>{ar ? 'إلغاء' : 'Cancel'}</Btn>
            <Btn type="button" onClick={saveStock} disabled={busy}>{ar ? 'تحديث' : 'Update'}</Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
