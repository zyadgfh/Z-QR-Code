import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth, currentMembership } from '../../stores/auth';
import { Btn, Err, Input, Modal, Select, Spinner, Textarea } from '../../components/ui';
import { toast } from '../../lib/toast';

type SupplierIngredient = {
  id: string;
  name: string;
  unit: string;
  is_default: boolean;
  stock: number;
  par_level: number;
};
type Supplier = {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  active: boolean;
  ingredient_ids: string[];
  ingredients: SupplierIngredient[];
  updated_at: number | null;
};
type Ingredient = {
  id: string;
  name: string;
  unit: string;
  unit_label: string;
  unit_cost?: number;
  last_unit_cost?: number | null;
  stock: number;
  supplier_id: string | null;
  low: boolean;
};

const emptyForm = { name: '', phone: '', note: '' };

export default function DashSuppliers() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const mem = useAuth((st) => currentMembership(st.me, st.shopId));
  const currency = mem?.shop?.currency || 'EGP';
  const canEdit = mem?.role === 'owner' || mem?.perms?.menu === true;

  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [sup, inv] = await Promise.all([
        api<{ suppliers: Supplier[] }>('/api/shop/suppliers'),
        api<{ items: Ingredient[] }>('/api/shop/inventory'),
      ]);
      setSuppliers(sup.suppliers || []);
      setIngredients(inv.items || []);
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
  const [form, setForm] = useState(emptyForm);
  const [picked, setPicked] = useState<string[]>([]);
  const [formError, setFormError] = useState<unknown>(null);

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setPicked([]);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditId(s.id);
    setForm({ name: s.name, phone: s.phone || '', note: s.note || '' });
    setPicked(s.ingredient_ids || []);
    setFormError(null);
    setFormOpen(true);
  };

  const save = async () => {
    setBusy(true);
    setFormError(null);
    const body = { name: form.name, phone: form.phone || null, note: form.note || null, ingredient_ids: picked };
    try {
      if (editId) await api(`/api/shop/suppliers/${editId}`, { method: 'PUT', body });
      else await api('/api/shop/suppliers', { method: 'POST', body });
      setFormOpen(false);
      toast(ar ? 'تم حفظ المورّد' : 'Supplier saved');
      await load();
    } catch (e) {
      setFormError(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: Supplier) => {
    if (!window.confirm(ar ? `تحذف المورّد «${s.name}»؟` : `Delete supplier "${s.name}"?`)) return;
    setBusy(true);
    try {
      await api(`/api/shop/suppliers/${s.id}`, { method: 'DELETE' });
      toast(ar ? 'تم الحذف' : 'Deleted');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = suppliers || [];
    if (!q) return rows;
    return rows.filter((s) => `${s.name} ${s.phone || ''} ${s.ingredients.map((i) => i.name).join(' ')}`.toLowerCase().includes(q));
  }, [suppliers, query]);

  if (error != null && !suppliers) return <Err error={error} />;
  if (!suppliers) return <Spinner label={t('loading')} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-900">{ar ? 'المورّدون' : 'Suppliers'}</h1>
          <p className="text-sm font-semibold text-stone-400">
            {ar ? 'مين بيورّد إيه، وبكام، وتليفونه لو احتجت تكلمه' : 'Who supplies what, at what price, and how to reach them'}
          </p>
        </div>
        {canEdit && (
          <Btn type="button" onClick={openNew} className="min-h-[44px]">
            {ar ? 'مورّد جديد' : 'New supplier'}
          </Btn>
        )}
      </div>

      {error != null && <Err error={error} />}

      <div className="group-card p-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={ar ? 'دوّر باسم المورّد أو المادة' : 'Search by supplier or ingredient'}
          aria-label={ar ? 'بحث في المورّدين' : 'Search suppliers'}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="group-card p-8 text-center">
          <p className="text-sm font-bold text-stone-500">
            {suppliers.length === 0
              ? ar
                ? 'لسه مفيش مورّدين — ضيف اللي بتشتري منه اللحمة والخضار والعيش'
                : 'No suppliers yet — add the people you buy meat, vegetables and bread from'
              : ar
                ? 'مفيش مورّد بالاسم ده'
                : 'No supplier matches that search'}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((s) => (
            <div key={s.id} className="group-card flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-black text-stone-900">{s.name}</h2>
                  {s.phone ? (
                    <a
                      href={`tel:${s.phone.replace(/\s/g, '')}`}
                      dir="ltr"
                      className="mt-0.5 inline-flex min-h-[32px] items-center gap-1 text-sm font-extrabold text-[var(--tint)] tabular-nums"
                    >
                      {s.phone}
                    </a>
                  ) : (
                    <p className="text-xs font-bold text-stone-300">{ar ? 'مفيش رقم' : 'No phone'}</p>
                  )}
                </div>
                <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-extrabold text-stone-500">
                  {s.ingredients.length} {ar ? 'مادة' : 'items'}
                </span>
              </div>

              {s.note && <p className="rounded-xl bg-stone-50 px-2.5 py-2 text-xs font-bold text-stone-500">{s.note}</p>}

              <ul className="flex flex-wrap gap-1.5">
                {s.ingredients.map((i) => (
                  <li
                    key={i.id}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                      i.is_default ? 'bg-[var(--accent-soft)] text-tint' : 'bg-stone-100 text-stone-600'
                    }`}
                  >
                    {i.name}
                    {i.is_default ? ` · ${ar ? 'افتراضي' : 'default'}` : ''}
                  </li>
                ))}
                {s.ingredients.length === 0 && (
                  <li className="text-[11px] font-bold text-stone-300">{ar ? 'مفيش مواد مرتبطة' : 'No ingredients linked'}</li>
                )}
              </ul>

              {canEdit && (
                <div className="mt-auto flex gap-2 pt-1">
                  <Btn type="button" variant="soft" onClick={() => openEdit(s)} className="min-h-[44px] flex-1">
                    {ar ? 'تعديل' : 'Edit'}
                  </Btn>
                  <Btn type="button" variant="danger" onClick={() => remove(s)} disabled={busy} className="min-h-[44px]">
                    {ar ? 'حذف' : 'Delete'}
                  </Btn>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editId ? (ar ? 'تعديل مورّد' : 'Edit supplier') : ar ? 'مورّد جديد' : 'New supplier'}
      >
        <div className="space-y-3">
          {formError != null && <Err error={formError} />}
          <div>
            <label htmlFor="sup-name" className="mb-1 block text-xs font-extrabold text-stone-500">
              {ar ? 'الاسم' : 'Name'}
            </label>
            <Input id="sup-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </div>
          <div>
            <label htmlFor="sup-phone" className="mb-1 block text-xs font-extrabold text-stone-500">
              {ar ? 'التليفون' : 'Phone'}
            </label>
            <Input
              id="sup-phone"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              inputMode="tel"
              dir="ltr"
              placeholder="01001234567"
            />
          </div>
          <div>
            <label htmlFor="sup-note" className="mb-1 block text-xs font-extrabold text-stone-500">
              {ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}
            </label>
            <Textarea
              id="sup-note"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              rows={2}
              placeholder={ar ? 'بيوصل الصبح، الدفع كاش، …' : 'Delivers in the morning, cash only, …'}
            />
          </div>
          <div>
            <p className="mb-1 block text-xs font-extrabold text-stone-500">{ar ? 'المواد اللي بيورّدها' : 'Ingredients they supply'}</p>
            {ingredients.length === 0 ? (
              <p className="rounded-xl bg-stone-50 px-3 py-3 text-xs font-bold text-stone-400">
                {ar ? 'ضيف مواد خام في صفحة المخزون الأول' : 'Add ingredients in the inventory page first'}
              </p>
            ) : (
              <ul className="max-h-64 divide-y divide-black/5 overflow-auto rounded-xl border border-black/5">
                {ingredients.map((i) => {
                  const on = picked.includes(i.id);
                  return (
                    <li key={i.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => setPicked((p) => (on ? p.filter((x) => x !== i.id) : [...p, i.id]))}
                        className={`flex min-h-[48px] w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm font-bold transition ${
                          on ? 'bg-[var(--accent-soft)] text-tint' : 'text-stone-700 hover:bg-stone-50'
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {i.name}
                          <span className="ms-1 text-[11px] font-bold text-stone-400">({i.unit_label})</span>
                        </span>
                        <span className="shrink-0 text-[11px] font-extrabold">{on ? (ar ? 'مضاف' : 'added') : ''}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-1 text-[11px] font-bold text-stone-400">
              {ar
                ? 'المورّد الافتراضي للمادة بيتحدد من صفحة المخزون.'
                : 'An ingredient’s default supplier is set from the inventory page.'}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Btn type="button" variant="ghost" onClick={() => setFormOpen(false)} className="min-h-[44px]">
              {ar ? 'إلغاء' : 'Cancel'}
            </Btn>
            <Btn type="button" onClick={save} disabled={busy || form.name.trim().length < 2} className="min-h-[44px]">
              {ar ? 'حفظ' : 'Save'}
            </Btn>
          </div>
        </div>
      </Modal>

      {ingredients.length > 0 && suppliers.length > 0 && (
        <p className="text-center text-[11px] font-bold text-stone-400">
          {ar
            ? `${suppliers.length} مورّد · ${suppliers.reduce((s, x) => s + x.ingredients.length, 0)} مادة مرتبطة`
            : `${suppliers.length} suppliers · ${suppliers.reduce((s, x) => s + x.ingredients.length, 0)} linked ingredients`}
        </p>
      )}
    </div>
  );
}
