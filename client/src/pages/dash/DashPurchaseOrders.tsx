import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth, currentMembership } from '../../stores/auth';
import { Btn, Err, Input, Modal, Select, Spinner, Textarea } from '../../components/ui';
import { toast } from '../../lib/toast';

type POLine = {
  line_id: string;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  unit_label?: string;
  qty: number;
  unit_cost: number | null;
  line_total: number | null;
  qty_received: number;
  remaining: number;
  value_received: number | null;
  complete: boolean;
  stock?: number | null;
  low?: boolean;
};
type Receipt = {
  id: string;
  at: number;
  by_name: string | null;
  lines: { ingredient_id: string; ingredient_name: string; qty: number; unit: string; unit_cost: number; value: number }[];
};
type PO = {
  id: string;
  number: string;
  supplier_id: string;
  supplier_name: string | null;
  supplier_phone: string | null;
  status: 'draft' | 'sent' | 'partial' | 'received' | 'cancelled';
  status_label: string;
  lines: POLine[];
  total: number | null;
  received_value: number | null;
  note: string | null;
  receipts: Receipt[];
  created_at: number | null;
  sent_at: number | null;
  received_at: number | null;
  cancelled_at: number | null;
  stock_reversed: boolean;
};
type Supplier = { id: string; name: string; phone: string | null };
type Ingredient = {
  id: string;
  name: string;
  unit: string;
  unit_label: string;
  unit_cost?: number;
  last_unit_cost?: number | null;
  stock: number;
  supplier_id: string | null;
};
type Summary = { open: number; draft: number; partial: number; ordered_value?: number; received_value?: number };
type DraftLine = { ingredient_id: string; qty: string; unit_cost: string };

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-stone-100 text-stone-600',
  sent: 'bg-sky-100 text-sky-700',
  partial: 'bg-amber-100 text-amber-800',
  received: 'bg-emerald-100 text-emerald-700',
  cancelled: 'bg-red-50 text-red-600',
};

const fmtDay = (lang: string, ts: number | null) =>
  ts ? new Date(ts).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

export default function DashPurchaseOrders() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const mem = useAuth((st) => currentMembership(st.me, st.shopId));
  const currency = mem?.shop?.currency || 'EGP';
  const canEdit = mem?.role === 'owner' || mem?.perms?.menu === true;

  const [orders, setOrders] = useState<PO[] | null>(null);
  const [summary, setSummary] = useState<Summary>({ open: 0, draft: 0, partial: 0 });
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [tab, setTab] = useState<'all' | 'draft' | 'sent' | 'partial' | 'received'>('all');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [po, sup, inv] = await Promise.all([
        api<{ orders: PO[]; summary: Summary }>('/api/shop/purchase-orders'),
        api<{ suppliers: Supplier[] }>('/api/shop/suppliers'),
        api<{ items: Ingredient[] }>('/api/shop/inventory'),
      ]);
      setOrders(po.orders || []);
      setSummary(po.summary || { open: 0, draft: 0, partial: 0 });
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

  const current = useMemo(() => (orders || []).find((o) => o.id === openId) || null, [orders, openId]);
  const visible = useMemo(() => {
    const rows = orders || [];
    return tab === 'all' ? rows : rows.filter((o) => o.status === tab);
  }, [orders, tab]);

  // ---------- إنشاء مسودة ----------
  const [createOpen, setCreateOpen] = useState(false);
  const [draftSupplier, setDraftSupplier] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [draftNote, setDraftNote] = useState('');
  const [createError, setCreateError] = useState<unknown>(null);
  const [pickIngredient, setPickIngredient] = useState('');
  const [pickQty, setPickQty] = useState('1');
  const [pickCost, setPickCost] = useState('');

  const ingById = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);

  const openCreate = () => {
    setDraftSupplier(suppliers[0]?.id || '');
    setDraftLines([]);
    setDraftNote('');
    setCreateError(null);
    setPickIngredient('');
    setPickQty('1');
    setPickCost('');
    setCreateOpen(true);
  };

  const pickIngredientChanged = (id: string) => {
    setPickIngredient(id);
    const ing = ingById.get(id);
    if (ing) {
      const cost = ing.last_unit_cost ?? ing.unit_cost ?? 0;
      setPickCost(String(cost));
    }
  };

  const addDraftLine = () => {
    const ing = ingById.get(pickIngredient);
    const qty = Number(pickQty);
    const cost = Number(pickCost);
    if (!ing || !(qty > 0) || !(cost >= 0)) return;
    setDraftLines((d) => [...d.filter((l) => l.ingredient_id !== ing.id), { ingredient_id: ing.id, qty: String(qty), unit_cost: String(cost) }]);
    setPickIngredient('');
    setPickQty('1');
    setPickCost('');
  };

  const draftTotal = draftLines.reduce((s, l) => s + Math.round(Number(l.qty) * Math.round(Number(l.unit_cost) * 100)), 0) / 100;

  const saveDraft = async (sendNow: boolean) => {
    setBusy(true);
    setCreateError(null);
    try {
      const created = await api<PO>('/api/shop/purchase-orders', {
        method: 'POST',
        body: {
          supplier_id: draftSupplier,
          note: draftNote || null,
          lines: draftLines.map((l) => ({ ingredient_id: l.ingredient_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost) })),
        },
      });
      if (sendNow) await api(`/api/shop/purchase-orders/${created.id}/send`, { method: 'POST' });
      setCreateOpen(false);
      toast(sendNow ? (ar ? 'اتبعت للمورّد' : 'Sent to the supplier') : ar ? 'المسودة اتحفظت' : 'Draft saved');
      await load();
      setOpenId(created.id);
    } catch (e) {
      setCreateError(e);
    } finally {
      setBusy(false);
    }
  };

  // ---------- الاستلام ----------
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});
  const [receiveCost, setReceiveCost] = useState<Record<string, string>>({});
  const [receiveError, setReceiveError] = useState<unknown>(null);

  const openReceive = (po: PO) => {
    const qty: Record<string, string> = {};
    const cost: Record<string, string> = {};
    for (const l of po.lines) {
      if (l.complete) continue;
      qty[l.line_id] = String(l.remaining);
      cost[l.line_id] = String(l.unit_cost ?? 0);
    }
    setReceiveQty(qty);
    setReceiveCost(cost);
    setReceiveError(null);
    setOpenId(po.id);
  };

  const receiveTotal = current
    ? current.lines.reduce((s, l) => {
        const q = Number(receiveQty[l.line_id] || 0);
        const c = Number(receiveCost[l.line_id] ?? l.unit_cost ?? 0);
        return s + (q > 0 ? Math.round(q * Math.round(c * 100)) : 0);
      }, 0) / 100
    : 0;

  const doReceive = async () => {
    if (!current) return;
    const lines = current.lines
      .filter((l) => !l.complete)
      .map((l) => ({
        line_id: l.line_id,
        qty: Number(receiveQty[l.line_id] || 0),
        unit_cost: Number(receiveCost[l.line_id] ?? l.unit_cost ?? 0),
      }))
      .filter((l) => l.qty > 0);
    if (!lines.length) {
      setReceiveError(new Error(ar ? 'اكتب الكمية اللي وصلت في سطر واحد على الأقل' : 'Enter the quantity that arrived on at least one line'));
      return;
    }
    setBusy(true);
    setReceiveError(null);
    try {
      await api(`/api/shop/purchase-orders/${current.id}/receive`, { method: 'POST', body: { lines } });
      toast(ar ? 'تم الاستلام واتحدّث المخزون' : 'Received and stock updated');
      setReceiveQty({});
      await load();
    } catch (e) {
      setReceiveError(e);
    } finally {
      setBusy(false);
    }
  };

  const sendOrder = async (po: PO) => {
    setBusy(true);
    try {
      await api(`/api/shop/purchase-orders/${po.id}/send`, { method: 'POST' });
      toast(ar ? 'اتبعت للمورّد' : 'Sent to the supplier');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async (po: PO) => {
    const msg = po.lines.some((l) => l.qty_received > 0)
      ? ar
        ? 'فيه كميات اتستلمت فعلًا. الإلغاء هيرجّعها من المخزون. تكمل؟'
        : 'Some quantities were already received. Cancelling puts them back in stock. Continue?'
      : ar
        ? 'تلغي أمر الشراء؟'
        : 'Cancel this purchase order?';
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      await api(`/api/shop/purchase-orders/${po.id}/cancel`, { method: 'POST', body: {} });
      toast(ar ? 'اتلغى، والمخزون رجع زي ما كان' : 'Cancelled, stock restored');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteDraft = async (po: PO) => {
    if (!window.confirm(ar ? 'تحذف المسودة؟' : 'Delete this draft?')) return;
    setBusy(true);
    try {
      await api(`/api/shop/purchase-orders/${po.id}`, { method: 'DELETE' });
      setOpenId(null);
      toast(ar ? 'اتمسحت' : 'Deleted');
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (error != null && !orders) return <Err error={error} />;
  if (!orders) return <Spinner label={t('loading')} />;

  // ---------- تفاصيل أمر ----------
  if (current) {
    const canReceive = canEdit && (current.status === 'sent' || current.status === 'partial');
    const receivedPct = current.lines.length
      ? Math.round(
          (current.lines.reduce((s, l) => s + Math.min(1, l.qty ? l.qty_received / l.qty : 0), 0) / current.lines.length) * 100
        )
      : 0;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Btn type="button" variant="ghost" onClick={() => setOpenId(null)} className="min-h-[44px]">
              {ar ? 'رجوع' : 'Back'}
            </Btn>
            <div>
              <h1 className="text-xl font-black text-stone-900" dir="ltr">
                {current.number}
              </h1>
              <p className="text-sm font-semibold text-stone-400">{current.supplier_name}</p>
            </div>
          </div>
          <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${STATUS_STYLE[current.status] || 'bg-stone-100'}`}>
            {current.status_label}
          </span>
        </div>

        {error != null && <Err error={error} />}

        <div className="group-card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-stone-500">
            <span>
              {ar ? 'اتعمل' : 'Created'} {fmtDay(lang, current.created_at)}
              {current.sent_at ? ` · ${ar ? 'اتبعت' : 'sent'} ${fmtDay(lang, current.sent_at)}` : ''}
            </span>
            {current.total != null && (
              <span className="tabular-nums">
                {ar ? 'الإجمالي' : 'Total'} <strong className="text-stone-900">{money(lang, current.total, currency)}</strong>
              </span>
            )}
          </div>
          {current.lines.some((l) => l.qty_received > 0) && (
            <div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                <div className="h-full rounded-full bg-[var(--tint)]" style={{ width: `${receivedPct}%` }} />
              </div>
              <p className="mt-1 text-[11px] font-bold text-stone-400">
                {ar ? `اتستلم ${receivedPct}% من الكميات` : `${receivedPct}% of quantities received`}
              </p>
            </div>
          )}
          {current.note && (
            <p className="rounded-xl bg-stone-50 px-3 py-2 text-start text-xs font-bold text-stone-500">
              <span className="text-stone-400">{ar ? 'ملاحظة: ' : 'Note: '}</span>
              {current.note}
            </p>
          )}
        </div>

        <ul className="space-y-2">
          {current.lines.map((l) => (
            <li key={l.line_id} className={`group-card p-3 ${l.complete ? 'bg-emerald-50/40' : ''}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-base font-black text-stone-900">{l.ingredient_name}</span>
                  <span className="ms-1.5 text-[11px] font-bold text-stone-400">
                    {l.unit_label || l.unit}
                    {l.stock != null ? ` · ${ar ? 'الرصيد' : 'stock'} ${l.stock}` : ''}
                  </span>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                    l.complete ? 'bg-emerald-100 text-emerald-700' : l.qty_received > 0 ? 'bg-amber-100 text-amber-800' : 'bg-stone-100 text-stone-500'
                  }`}
                >
                  {l.complete
                    ? ar ? 'وصل كله' : 'complete'
                    : `${ar ? 'باقي' : 'left'} ${l.remaining}`}
                </span>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-stone-50 py-1.5">
                  <div className="text-[10px] font-extrabold text-stone-400">{ar ? 'مطلوب' : 'ordered'}</div>
                  <div className="text-sm font-black tabular-nums text-stone-800" dir="ltr">{l.qty}</div>
                </div>
                <div className="rounded-xl bg-stone-50 py-1.5">
                  <div className="text-[10px] font-extrabold text-stone-400">{ar ? 'وصل' : 'received'}</div>
                  <div className={`text-sm font-black tabular-nums ${l.qty_received > 0 ? 'text-emerald-700' : 'text-stone-400'}`} dir="ltr">
                    {l.qty_received}
                  </div>
                </div>
                <div className="rounded-xl bg-stone-50 py-1.5">
                  <div className="text-[10px] font-extrabold text-stone-400">{ar ? 'سعر الوحدة' : 'unit cost'}</div>
                  <div className="text-sm font-black tabular-nums text-stone-800" dir="ltr">
                    {l.unit_cost != null ? money(lang, l.unit_cost, currency) : '—'}
                  </div>
                </div>
              </div>

              {canReceive && !l.complete && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor={`qty-${l.line_id}`} className="mb-1 block text-[11px] font-extrabold text-stone-500">
                      {ar ? 'الكمية الواصلة' : 'Quantity arriving'}
                    </label>
                    <Input
                      id={`qty-${l.line_id}`}
                      type="number"
                      step="0.001"
                      min="0"
                      max={String(l.remaining)}
                      inputMode="decimal"
                      value={receiveQty[l.line_id] ?? ''}
                      onChange={(e) => setReceiveQty((q) => ({ ...q, [l.line_id]: e.target.value }))}
                      className="min-h-[52px] text-center text-lg font-black"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label htmlFor={`cost-${l.line_id}`} className="mb-1 block text-[11px] font-extrabold text-stone-500">
                      {ar ? 'السعر الفعلي' : 'Price actually paid'}
                    </label>
                    <Input
                      id={`cost-${l.line_id}`}
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={receiveCost[l.line_id] ?? ''}
                      onChange={(e) => setReceiveCost((c) => ({ ...c, [l.line_id]: e.target.value }))}
                      className="min-h-[52px] text-center text-lg font-black"
                      dir="ltr"
                    />
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>

        {canReceive && (
          <div className="group-card sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 p-3">
            <p className="text-sm font-bold text-stone-500">
              {ar ? 'قيمة اللي وصل' : 'Value arriving'}{' '}
              <strong className="tabular-nums text-stone-900">{money(lang, receiveTotal, currency)}</strong>
            </p>
            <div className="flex flex-1 justify-end gap-2">
              <Btn type="button" variant="danger" onClick={() => cancelOrder(current)} disabled={busy} className="min-h-[52px]">
                {ar ? 'إلغاء الأمر' : 'Cancel order'}
              </Btn>
              <Btn type="button" onClick={doReceive} disabled={busy} className="min-h-[52px] px-6 text-base">
                {ar ? 'استلم وارفع المخزون' : 'Receive and add stock'}
              </Btn>
            </div>
          </div>
        )}

        {receiveError != null && <Err error={receiveError} />}

        {canEdit && current.status === 'draft' && (
          <div className="flex flex-wrap gap-2">
            <Btn type="button" onClick={() => sendOrder(current)} disabled={busy} className="min-h-[52px] flex-1">
              {ar ? 'ابعت للمورّد' : 'Send to supplier'}
            </Btn>
            <Btn type="button" variant="danger" onClick={() => deleteDraft(current)} disabled={busy} className="min-h-[52px]">
              {ar ? 'حذف المسودة' : 'Delete draft'}
            </Btn>
          </div>
        )}

        {current.receipts.length > 0 && (
          <div className="group-card divide-y divide-black/5">
            <h2 className="px-3.5 py-2.5 text-sm font-black text-stone-700">{ar ? 'الاستلامات' : 'Receipts'}</h2>
            {current.receipts
              .slice()
              .reverse()
              .map((r) => (
                <div key={r.id} className="px-3.5 py-2.5">
                  <p className="text-[11px] font-extrabold text-stone-400">
                    {fmtDay(lang, r.at)}
                    {r.by_name ? ` · ${r.by_name}` : ''}
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {r.lines.map((l, idx) => (
                      <li key={`${r.id}-${idx}`} className="flex flex-wrap justify-between gap-2 text-sm font-bold text-stone-700">
                        <span>{l.ingredient_name}</span>
                        <span className="tabular-nums text-stone-500" dir="ltr">
                          {l.qty} × {money(lang, l.unit_cost, currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )}
      </div>
    );
  }

  // ---------- القائمة ----------
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-900">{ar ? 'أوامر الشراء' : 'Purchase orders'}</h1>
          <p className="text-sm font-semibold text-stone-400">
            {ar ? 'الاستلام هو اللي بيرفع المخزون، والكميات اللي وصلت بتتسجل واحدة واحدة' : 'Receiving is what raises stock, one delivery at a time'}
          </p>
        </div>
        {canEdit && (
          <Btn type="button" onClick={openCreate} disabled={suppliers.length === 0} className="min-h-[44px]">
            {ar ? 'أمر شراء جديد' : 'New purchase order'}
          </Btn>
        )}
      </div>

      {error != null && <Err error={error} />}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="group-card p-3 text-center">
          <div className="text-2xl font-black tabular-nums text-stone-900">{summary.open}</div>
          <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'أوامر مفتوحة' : 'open orders'}</div>
        </div>
        <div className="group-card p-3 text-center">
          <div className="text-2xl font-black tabular-nums text-stone-900">{summary.draft}</div>
          <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'مسودات' : 'drafts'}</div>
        </div>
        <div className="group-card p-3 text-center">
          <div className={`text-2xl font-black tabular-nums ${summary.partial ? 'text-amber-600' : 'text-stone-900'}`}>{summary.partial}</div>
          <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'مستلم جزئيًا' : 'partly received'}</div>
        </div>
        <div className="group-card p-3 text-center">
          <div className="text-2xl font-black tabular-nums text-stone-900">
            {summary.ordered_value != null ? money(lang, summary.ordered_value, currency) : '—'}
          </div>
          <div className="text-[11px] font-extrabold text-stone-400">{ar ? 'قيمة الأوامر المفتوحة' : 'open orders value'}</div>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label={ar ? 'تصفية بالأمر' : 'Filter orders'}>
        {(
          [
            ['all', ar ? 'الكل' : 'All'],
            ['draft', ar ? 'مسودة' : 'Draft'],
            ['sent', ar ? 'مُرسل' : 'Sent'],
            ['partial', ar ? 'جزئي' : 'Partial'],
            ['received', ar ? 'مستلم' : 'Received'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[40px] shrink-0 rounded-2xl px-3.5 py-2 text-sm font-extrabold transition ${
              tab === key ? 'bg-[var(--tint)] text-[var(--on-tint)] shadow-sm' : 'bg-stone-100 text-stone-500 hover:text-stone-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="group-card p-8 text-center">
          <p className="text-sm font-bold text-stone-500">
            {orders.length === 0
              ? ar
                ? 'لسه مفيش أوامر شراء — ابدأ بأمر لمورّدك ووصّل الكميات لما توصل'
                : 'No purchase orders yet — start one with your supplier and receive it when it arrives'
              : ar
                ? 'مفيش أوامر بالحالة دي'
                : 'No orders in this state'}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((o) => {
            const open = o.lines.filter((l) => !l.complete).length;
            return (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => openReceive(o)}
                  className="group-card flex min-h-[72px] w-full flex-wrap items-center gap-3 p-3.5 text-start transition hover:shadow-md"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-black tabular-nums text-stone-900" dir="ltr">
                        {o.number}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${STATUS_STYLE[o.status] || 'bg-stone-100'}`}>
                        {o.status_label}
                      </span>
                    </div>
                    <p className="truncate text-sm font-bold text-stone-500">
                      {o.supplier_name} · {o.lines.length} {ar ? 'سطر' : 'lines'}
                      {open ? ` · ${open} ${ar ? 'مستني' : 'pending'}` : ''}
                    </p>
                    <p className="text-[11px] font-bold text-stone-400">{fmtDay(lang, o.created_at)}</p>
                  </div>
                  <div className="text-end">
                    {o.total != null && (
                      <div className="font-black tabular-nums text-stone-900" dir="ltr">
                        {money(lang, o.total, currency)}
                      </div>
                    )}
                    <div className="text-[11px] font-extrabold text-stone-400">
                      {o.status === 'draft'
                        ? ar ? 'مستني الإرسال' : 'not sent yet'
                        : o.status === 'received'
                          ? ar ? 'دخل المخزون' : 'in stock'
                          : o.status === 'cancelled'
                            ? ar ? 'ملغي' : 'cancelled'
                            : ar ? 'افتح للاستلام' : 'open to receive'}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={ar ? 'أمر شراء جديد' : 'New purchase order'}>
        <div className="space-y-3">
          {createError != null && <Err error={createError} />}
          <div>
            <label htmlFor="po-supplier" className="mb-1 block text-xs font-extrabold text-stone-500">
              {ar ? 'المورّد' : 'Supplier'}
            </label>
            <Select id="po-supplier" value={draftSupplier} onChange={(e) => setDraftSupplier(e.target.value)} className="min-h-[48px]">
              <option value="">{ar ? 'اختار مورّد' : 'Choose a supplier'}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="rounded-xl bg-stone-50 p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_84px_96px_auto]">
              <div>
                <label htmlFor="po-ing" className="mb-1 block text-[11px] font-extrabold text-stone-500">
                  {ar ? 'مادة' : 'Ingredient'}
                </label>
                <Select id="po-ing" value={pickIngredient} onChange={(e) => pickIngredientChanged(e.target.value)} className="min-h-[48px]">
                  <option value="">{ar ? 'اختار مادة' : 'Choose'}</option>
                  {ingredients
                    .filter((i) => !draftLines.some((l) => l.ingredient_id === i.id))
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.unit_label})
                      </option>
                    ))}
                </Select>
              </div>
              <div>
                <label htmlFor="po-qty" className="mb-1 block text-[11px] font-extrabold text-stone-500">
                  {ar ? 'كمية' : 'Qty'}
                </label>
                <Input id="po-qty" type="number" step="0.001" min="0" value={pickQty} onChange={(e) => setPickQty(e.target.value)} className="min-h-[48px] text-center" dir="ltr" />
              </div>
              <div>
                <label htmlFor="po-cost" className="mb-1 block text-[11px] font-extrabold text-stone-500">
                  {ar ? 'سعر الوحدة' : 'Unit cost'}
                </label>
                <Input id="po-cost" type="number" step="0.01" min="0" value={pickCost} onChange={(e) => setPickCost(e.target.value)} className="min-h-[48px] text-center" dir="ltr" />
              </div>
              <div className="flex items-end">
                <Btn type="button" variant="soft" onClick={addDraftLine} disabled={!pickIngredient} className="min-h-[48px] w-full">
                  {ar ? 'ضيف' : 'Add'}
                </Btn>
              </div>
            </div>
          </div>

          {draftLines.length > 0 ? (
            <ul className="divide-y divide-black/5 rounded-xl border border-black/5">
              {draftLines.map((l) => {
                const ing = ingById.get(l.ingredient_id);
                return (
                  <li key={l.ingredient_id} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-extrabold text-stone-800">
                      {ing?.name}
                      <span className="ms-1 text-[11px] font-bold text-stone-400">({ing?.unit_label})</span>
                    </span>
                    <span className="text-sm font-bold tabular-nums text-stone-500" dir="ltr">
                      {l.qty} × {money(lang, Number(l.unit_cost), currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftLines((d) => d.filter((x) => x.ingredient_id !== l.ingredient_id))}
                      className="rounded-lg bg-red-50 px-2.5 py-2 text-[11px] font-extrabold text-red-600 hover:bg-red-100"
                      aria-label={ar ? `شيل ${ing?.name}` : `Remove ${ing?.name}`}
                    >
                      {ar ? 'شيل' : 'Remove'}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl bg-stone-50 px-3 py-6 text-center text-xs font-bold text-stone-400">
              {ar ? 'ضيف المواد والكميات اللي طلبتها من المورّد' : 'Add the ingredients and quantities you ordered'}
            </p>
          )}

          <div className="flex items-center justify-between text-sm font-bold text-stone-500">
            <span>{ar ? 'الإجمالي' : 'Total'}</span>
            <strong className="tabular-nums text-stone-900" dir="ltr">
              {money(lang, draftTotal, currency)}
            </strong>
          </div>

          <div>
            <label htmlFor="po-note" className="mb-1 block text-xs font-extrabold text-stone-500">
              {ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}
            </label>
            <Textarea id="po-note" value={draftNote} onChange={(e) => setDraftNote(e.target.value)} rows={2} />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Btn type="button" variant="ghost" onClick={() => setCreateOpen(false)} className="min-h-[44px]">
              {ar ? 'إلغاء' : 'Cancel'}
            </Btn>
            <Btn type="button" variant="soft" onClick={() => saveDraft(false)} disabled={busy || !draftSupplier || draftLines.length === 0} className="min-h-[44px]">
              {ar ? 'حفظ كمسودة' : 'Save draft'}
            </Btn>
            <Btn type="button" onClick={() => saveDraft(true)} disabled={busy || !draftSupplier || draftLines.length === 0} className="min-h-[44px]">
              {ar ? 'ابعت للمورّد' : 'Send to supplier'}
            </Btn>
          </div>
        </div>
      </Modal>
    </div>
  );
}
