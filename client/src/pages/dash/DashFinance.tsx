import { useCallback, useEffect, useState } from 'react';
import { api, API_BASE, authHeaders} from '../../lib/api';
import { useAuth, currentMembership} from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { Btn, Err, Input, Select, Skeleton } from '../../components/ui';
import { money } from '../../lib/i18n';

// طرق الدفع بقت بيانات من إعدادات المحل — مفيش قائمة ثابتة هنا
type Method = string;
type ShopMethod = { id: string; kind: string; label_ar: string; label_en?: string; enabled?: boolean };
type Shift = { id: string; status: string; opening_cash: number; totals: Record<string, number>; cash_expenses: number; expected_cash?: number; counted_cash?: number; difference?: number; user_name: string; opened_at: number; branch_id?: string | null };
type Event = { id: string; type: string; amount: number; method: string; description?: string; user_name: string; created_at: number; order_id?: string; shift_id?: string | null };
type Report = { currency: string; totals: Record<string, number>; events: Event[]; shifts: Shift[]; branch_id: string | null };
type Discount = { id: string; code: string; type: string; value: number; used_count: number };
type Order = { id: string; total: number; table_number?: number | null; payment_status?: string; payment_method?: string; branch_name?: string | null };

export default function DashFinance() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const mem = useAuth(s => currentMembership(s.me, s.shopId));
  const canOrder = mem?.role === 'owner' || mem?.perms?.orders === true;
  const canManage = mem?.role === 'owner' || mem?.perms?.finance_manage === true;
  const canRead = canManage || mem?.perms?.finance_read === true;
  const [shift, setShift] = useState<Shift | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [discounts, setDiscounts] = useState<Discount[]>([]);
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState('percent');
  const [discountValue, setDiscountValue] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [days, setDays] = useState(30);
  const [opening, setOpening] = useState('0');
  const [counted, setCounted] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [methods, setMethods] = useState<ShopMethod[]>([]);
  const [lastClosed, setLastClosed] = useState<Shift | null>(null);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branch, setBranch] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cur = report?.currency || mem?.shop.currency || 'EGP';
  const fmt = (v: number) => money(lang, v, cur);
  const load = useCallback(async () => {
    const jobs: Promise<void>[] = [];
    if (canOrder) {
      jobs.push(api<Shift | null>('/api/shop/finance/shift').then(setShift));
    }
    if (canOrder || canManage) jobs.push(api<Order[]>('/api/shop/orders').then(setOrders));
    if (canManage && !mem?.branch_id) jobs.push(api<Discount[]>('/api/shop/discounts').then(setDiscounts));
    if (canRead) jobs.push(api<Report>(`/api/shop/finance/report?days=${days}`).then(setReport));
    if (mem?.role === 'owner') jobs.push(api<{id: string; name: string}[]>('/api/shop/branches').then(setBranches));
    await Promise.all(jobs);
    setLoaded(true);
  }, [canOrder, canManage, canRead, days, mem?.role, mem?.branch_id]);
  useEffect(() => {
    let alive = true;
    api<{ methods: ShopMethod[] }>('/api/shop/payment-methods')
      .then((d) => {
        if (!alive) return;
        const list = (d.methods || []).filter((m) => m.enabled !== false);
        setMethods(d.methods || []);
        setMethod((cur) => (list.some((m) => m.id === cur) ? cur : list.find((m) => m.kind === 'cash')?.id || list[0]?.id || ''));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => { load().catch(setError); }, [load]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  // قائمة طرق الدفع الفعلية للمحل: الاختيار بيروح بالـ id، والتقارير بتتجمع بالنوع (kind)
  const label = (m: ShopMethod) => (ar ? m.label_ar : m.label_en || m.label_ar);
  const payOptions = methods.filter((m) => m.enabled !== false).map((m) => ({ value: m.id, label: label(m) }));
  const bucketOptions = Array.from(
    new Map(methods.filter((m) => m.enabled !== false).map((m) => [m.kind, { value: m.kind, label: label(m) }])).values()
  );
  const noMethods = payOptions.length === 0;
  return <div className="space-y-4 pb-20">
    <h1 className="text-2xl font-black">{ar ? 'المالية والصندوق' : 'Finance & cash drawer'}</h1>
    {error != null && <Err error={error} />}
    {canOrder && <section className="group-card space-y-3 p-5">
      <h2 className="text-lg font-bold">{ar ? 'ورديتي' : 'My shift'}</h2>
      <p className="text-sm text-stone-500">{ar ? 'تُربط العمليات بورديتك المفتوحة فقط. العمليات بدون وردية تُسجل خارج الصندوق.' : 'Transactions are linked only to your open shift. Transactions without one are recorded outside the drawer.'}</p>
      {!loaded ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-10 w-full max-w-xs" />
        </div>
      ) : !shift ? <div className="flex flex-wrap gap-2 items-end">
        <label className="text-sm">{ar ? 'العهدة الافتتاحية' : 'Opening cash'}<Input type="number" min="0" step="0.01" value={opening} onChange={e => setOpening(e.target.value)} /></label>
        {branches.length > 0 && !mem?.branch_id && <label className="text-sm">{ar ? 'الفرع' : 'Branch'}<Select value={branch} onChange={e => setBranch(e.target.value)}><option value="">{ar ? 'بدون فرع' : 'No branch'}</option>{branches.map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</Select></label>}
        <Btn disabled={busy} onClick={() => act(async () => { await api('/api/shop/finance/shift/open', { method: 'POST', body: { opening_cash: opening, branch_id: branch || null } }); setLastClosed(null); })}>{ar ? 'فتح وردية' : 'Open shift'}</Btn>
      </div> : <>
        <p className="text-sm font-bold">{ar ? 'الافتتاح' : 'Opening'}: {fmt(shift.opening_cash)} | {ar ? 'النقدي الصافي' : 'Net cash'}: {fmt(shift.totals.cash)} | {ar ? 'مصروفات نقدية' : 'Cash expenses'}: {fmt(shift.cash_expenses)}</p>
        <p className="text-sm">{bucketOptions.filter(x => x.value !== 'cash').map(x => `${x.label}: ${fmt(shift.totals[x.value] || 0)}`).join(' | ')}</p>
        <div className="flex flex-wrap gap-2 items-end"><label className="text-sm">{ar ? 'المبلغ الفعلي في الدرج' : 'Counted cash'}<Input type="number" min="0" step="0.01" value={counted} onChange={e => setCounted(e.target.value)} /></label><Btn disabled={busy || counted === ''} onClick={() => act(async () => { if (!confirm(ar ? 'إغلاق الوردية نهائيًا؟' : 'Close this shift?')) return; setLastClosed(await api<Shift>('/api/shop/finance/shift/close', { method: 'POST', body: { counted_cash: counted } })); setCounted(''); })}>{ar ? 'إغلاق الوردية' : 'Close shift'}</Btn></div>
      </>}
      {lastClosed && <div className="rounded-xl bg-teal-50 p-3 text-sm font-bold"><p>{ar ? 'تقرير الإغلاق' : 'Closing report'}: {ar ? 'المتوقع' : 'Expected'} {fmt(lastClosed.expected_cash || 0)}، {ar ? 'الفعلي' : 'Counted'} {fmt(lastClosed.counted_cash || 0)}، {ar ? 'الفرق' : 'Difference'} {fmt(lastClosed.difference || 0)}</p><p>{ar ? 'الافتتاح' : 'Opening'}: {fmt(lastClosed.opening_cash)} · {bucketOptions.map(x => `${x.label}: ${fmt(lastClosed.totals[x.value] || 0)}`).join(' | ')} · {ar ? 'مصروفات نقدية' : 'Cash expenses'}: {fmt(lastClosed.cash_expenses)}</p><button className="mt-2 underline" onClick={() => window.print()}>{ar ? 'طباعة الصفحة' : 'Print page'}</button></div>}
    </section>}
    {(canManage || (canOrder && shift)) && <section className="group-card space-y-3 p-5">
      <h2 className="text-lg font-bold">{canManage ? (ar ? 'تسجيل مصروف' : 'Record expense') : (ar ? 'مصروف نثري من الدرج' : 'Petty cash expense')}</h2>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-sm">{ar ? 'الوصف' : 'Description'}<Input value={description} maxLength={200} onChange={e => setDescription(e.target.value)} /></label>
        <label className="text-sm">{ar ? 'المبلغ' : 'Amount'}<Input type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        {canManage && <label className="text-sm">{ar ? 'طريقة الدفع' : 'Method'}<Select value={method} onChange={e => setMethod(e.target.value)}>{payOptions.length === 0 && <option value="">{ar ? 'مفيش طرق دفع' : 'No methods'}</option>}{payOptions.map(x => <option value={x.value} key={x.value}>{x.label}</option>)}</Select></label>}
        {canManage && !shift && branches.length > 0 && !mem?.branch_id && <label className="text-sm">{ar ? 'الفرع' : 'Branch'}<Select value={branch} onChange={e => setBranch(e.target.value)}><option value="">{ar ? 'بدون فرع' : 'No branch'}</option>{branches.map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</Select></label>}
        <Btn disabled={busy || !description || !amount || (canManage && noMethods)} onClick={() => act(async () => { await api(canManage ? '/api/shop/finance/expenses' : '/api/shop/finance/petty-expenses', { method: 'POST', body: { description, amount, method: canManage ? method : 'cash', branch_id: shift?.branch_id || branch || null } }); setAmount(''); setDescription(''); })}>{ar ? 'حفظ المصروف' : 'Save expense'}</Btn>
      </div>
    </section>}
    {(canOrder || canManage) && <section className="group-card space-y-3 p-5">
      <h2 className="text-lg font-bold">{ar ? 'تحصيل الطلبات' : 'Collect payments'}</h2>
      <p className="text-sm text-stone-500">{ar ? 'تسجيل يدوي للتحصيل بعد استلام المبلغ؛ لا ينفّذ النظام الدفع الإلكتروني.' : 'Manually record payment after collection; this does not process electronic payments.'}</p>
      {canOrder && <label className="text-sm">{ar ? 'طريقة الدفع' : 'Method'}<Select value={method} onChange={e => setMethod(e.target.value)}>{payOptions.length === 0 && <option value="">{ar ? 'مفيش طرق دفع' : 'No methods'}</option>}{payOptions.map(x => <option value={x.value} key={x.value}>{x.label}</option>)}</Select></label>}
      {canOrder && orders.filter(o => o.payment_status !== 'paid' && o.payment_status !== 'refunded').length === 0 && <p className="text-sm text-stone-500">{ar ? 'لا توجد طلبات غير مدفوعة في القائمة الحالية.' : 'No unpaid orders in the current list.'}</p>}
      {canOrder && orders.filter(o => o.payment_status !== 'paid' && o.payment_status !== 'refunded').map(o => <div key={o.id} className="flex flex-wrap items-center gap-2 border-t border-stone-100 py-2 text-sm"><span className="flex-1">{o.table_number ? `${ar ? 'طاولة' : 'Table'} ${o.table_number}` : (o.branch_name || (ar ? 'طلب خارجي' : 'Counter order'))} · {fmt(o.total)} <span dir="ltr" className="text-xs text-stone-400">{o.id.slice(0, 8)}</span></span><Btn disabled={busy || noMethods} onClick={() => act(async () => { if (!confirm(ar ? 'تأكيد استلام المبلغ؟' : 'Confirm payment received?')) return; await api(`/api/shop/finance/orders/${o.id}/pay`, { method: 'POST', body: { method } }); })}>{ar ? 'تسجيل التحصيل' : 'Record payment'}</Btn></div>)}
      {canManage && orders.filter(o => o.payment_status === 'paid').map(o => <div key={o.id} className="flex flex-wrap items-center gap-2 border-t border-stone-100 py-2 text-sm"><span className="flex-1">{fmt(o.total)} · {o.payment_method} · <span dir="ltr">{o.id.slice(0, 8)}</span></span><Btn variant="soft" disabled={busy} onClick={() => act(async () => { const reason = prompt(ar ? 'سبب استرداد المبلغ بالكامل:' : 'Reason for full refund:'); if (!reason) return; await api(`/api/shop/finance/orders/${o.id}/refund`, { method: 'POST', body: { description: reason } }); })}>{ar ? 'تسجيل استرداد كامل' : 'Record full refund'}</Btn></div>)}
    </section>}
    {canManage && !mem?.branch_id && <section className="group-card space-y-3 p-5">
      <h2 className="text-lg font-bold">{ar ? 'أكواد الخصم لكل الفروع' : 'Shop-wide discounts'}</h2>
      <div className="flex flex-wrap gap-2 items-end"><label className="text-sm">{ar ? 'الكود' : 'Code'}<Input dir="ltr" value={code} onChange={e => setCode(e.target.value)} /></label><label className="text-sm">{ar ? 'النوع' : 'Type'}<Select value={discountType} onChange={e => setDiscountType(e.target.value)}><option value="percent">{ar ? 'نسبة مئوية' : 'Percent'}</option><option value="fixed">{ar ? 'مبلغ ثابت' : 'Fixed amount'}</option></Select></label><label className="text-sm">{ar ? 'القيمة' : 'Value'}<Input type="number" min="0.01" step="0.01" value={discountValue} onChange={e => setDiscountValue(e.target.value)} /></label><Btn disabled={busy || !code || !discountValue} onClick={() => act(async () => { await api('/api/shop/discounts', { method: 'POST', body: { code, type: discountType, value: discountValue } }); setCode(''); setDiscountValue(''); })}>{ar ? 'إضافة' : 'Add'}</Btn></div>
      {discounts.map(d => <div className="flex items-center gap-2 text-sm" key={d.id}><span className="flex-1" dir="ltr">{d.code} · {d.value}{d.type === 'percent' ? '%' : ` ${cur}`} · {d.used_count}</span><Btn variant="soft" disabled={busy} onClick={() => act(async () => { if (confirm(ar ? 'حذف كود الخصم؟' : 'Delete discount?')) await api(`/api/shop/discounts/${d.id}`, { method: 'DELETE' }); })}>{ar ? 'حذف' : 'Delete'}</Btn></div>)}
    </section>}
    {canRead && <section className="group-card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">{ar ? 'التقرير المالي' : 'Financial report'}</h2><Select value={String(days)} onChange={e => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map(n => <option key={n} value={n}>{n} {ar ? 'يوم' : 'days'}</option>)}</Select></div>
      <Btn variant="soft" disabled={busy} onClick={() => act(async () => {
        const token = useAuth.getState().token;
        const from = Date.now() - days * 86400000;
        const res = await fetch(`${API_BASE}/api/shop/orders/export?from=${from}`, { headers: authHeaders() });
        if (!res.ok) {
          // السقف بيرجع 413 برسالة بتقول العدد — نعرضها زي ما هي بدل رسالة عامة
          let msg = ar ? 'تعذر تصدير الطلبات' : 'Could not export orders';
          try { const body = await res.json(); if (body?.error?.message) msg = body.error.message; } catch { /* بلا JSON */ }
          throw new Error(msg);
        }
        const url = URL.createObjectURL(await res.blob()); const a = document.createElement('a'); a.href = url; a.download = 'orders.csv'; a.click(); URL.revokeObjectURL(url);
      })}>{ar ? 'تصدير طلبات الفترة CSV' : 'Export period orders CSV'}</Btn>
      <p className="text-sm text-stone-500">{ar ? 'يشمل التحصيلات المسجلة بالنظام الجديد فقط، لا الطلبات غير المدفوعة أو البيانات التاريخية. النتيجة بعد المصروفات المسجلة فقط وليست ربحًا محاسبيًا معتمدًا.' : 'Includes only payments recorded in the new ledger, not unpaid orders or historical data. The result uses recorded expenses only and is not audited accounting profit.'}</p>
      {report && <><div className="grid grid-cols-2 gap-2 md:grid-cols-4">{[['payments', ar ? 'التحصيلات' : 'Payments'], ['refunds', ar ? 'المسترد' : 'Refunds'], ['net_sales', ar ? 'المبيعات دون الضريبة والإكرامية' : 'Net sales excluding tax and tips'], ['expenses', ar ? 'المصروفات' : 'Expenses'], ['operating_result', ar ? 'النتيجة بعد المصروفات المسجلة' : 'Result after recorded expenses'], ['tax', ar ? 'الضريبة' : 'Tax'], ['tips', ar ? 'الإكراميات' : 'Tips'], ['unassigned_payments', ar ? 'تحصيلات بلا وردية' : 'Payments without shift']].map(([key, label]) => <div className="rounded-xl bg-stone-50 p-3" key={key}><p className="text-xs text-stone-500">{label}</p><p className="font-bold">{fmt(report.totals[key] || 0)}</p></div>)}</div>
        <p className="text-sm">{bucketOptions.map(x => `${x.label}: ${fmt(report.totals[x.value] || 0)}`).join(' | ')}</p>
        <h3 className="font-bold">{ar ? 'الحركات الأخيرة' : 'Recent transactions'}</h3><div className="space-y-2">{report.events.map(e => <div key={e.id} className="rounded-xl bg-stone-50 p-2 text-sm">{e.type === 'payment' ? (ar ? 'تحصيل' : 'Payment') : e.type === 'refund' ? (ar ? 'استرداد' : 'Refund') : (ar ? 'مصروف' : 'Expense')} · {fmt(e.amount)} · {e.method} · {e.user_name} · {new Date(e.created_at).toLocaleString()} {e.description && `· ${e.description}`}</div>)}</div>
        <h3 className="font-bold">{ar ? 'الورديات' : 'Shifts'}</h3><div className="space-y-2">{report.shifts.map(s => <div key={s.id} className="rounded-xl bg-stone-50 p-2 text-sm">{s.user_name} · {new Date(s.opened_at).toLocaleString()} · {s.status === 'open' ? (ar ? 'مفتوحة' : 'Open') : `${ar ? 'فرق الإغلاق' : 'Closing difference'}: ${fmt(s.difference || 0)}`} · {ar ? 'الافتتاح' : 'Opening'} {fmt(s.opening_cash)} · {bucketOptions.map(x => `${x.label}: ${fmt(s.totals[x.value] || 0)}`).join(' | ')} · {ar ? 'مصروفات نقدية' : 'Cash expenses'} {fmt(s.cash_expenses)}</div>)}</div>
      </>}
    </section>}
  </div>;
}
