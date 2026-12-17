import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { fmtDate, money } from '../../lib/i18n';
import { AnimIcon, Btn, Card, CardHead, Chip, Err, Field, Input, Ok, Select, Spinner, StatusChip, Textarea } from '../../components/ui';

/**
 * اشتراك محل من لوحة المنصة: الخطة والحدود، تسجيل دفعة يدوية (مبلغ + طريقة +
 * مرجع + الفترة)، تمديد بسبب، وسجل الدفعات. كل المبالغ بتتبعت بالجنيه وبتتخزن
 * على الخادم بالقروش.
 */

type PlanSummary = {
  id: string;
  name_ar: string;
  name_en: string;
  branches: number;
  staff: number | null;
  items: number | null;
  orders_per_month: number | null;
  modules: string[];
  price: number | null;
};

type Payment = {
  id: string;
  kind: 'payment' | 'extension';
  amount: number;
  currency: string;
  method: string;
  method_label_ar: string | null;
  method_label_en: string | null;
  reference: string | null;
  note: string | null;
  months: number;
  period_start: number;
  period_end: number;
  invoice_no: string | null;
  recorded_by_email: string | null;
  recorded_at: number;
};

export type ShopSubscription = {
  status: 'trial' | 'active' | 'locked';
  days_left: number;
  read_only: boolean;
  trial_ends_at: number | null;
  paid_until: number | null;
  plan: string;
  plan_name: { ar: string; en: string };
  limits: { branches: number; staff: number | null; items: number | null; orders_per_month: number | null };
  modules: Record<string, boolean>;
  usage: { items: number; branches: number; staff: number; orders_this_month: number };
  plans: PlanSummary[];
  monthly_price: number | null;
  payments: Payment[];
};

const METHODS = [
  { id: 'instapay', ar: 'إنستاباي', en: 'InstaPay' },
  { id: 'vodafone_cash', ar: 'فودافون كاش', en: 'Vodafone Cash' },
  { id: 'cash', ar: 'كاش', en: 'Cash' },
  { id: 'bank_transfer', ar: 'تحويل بنكي', en: 'Bank transfer' },
];

export default function ShopSubscriptionPanel({ shopId, lang, onChanged }: { shopId: string; lang: 'ar' | 'en'; onChanged?: () => void }) {
  const ar = lang === 'ar';
  const [data, setData] = useState<ShopSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ amount: '', method: 'instapay', reference: '', months: '1', note: '' });
  const [extend, setExtend] = useState({ months: '1', note: '' });

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api<ShopSubscription>(`/api/admin/shops/${shopId}/subscription`)
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [shopId]);

  useEffect(() => {
    load();
  }, [load]);

  const changePlan = async (plan: string) => {
    setBusy(true);
    setError(null);
    setOkMsg(null);
    try {
      await api(`/api/admin/shops/${shopId}/plan`, { method: 'POST', body: { plan } });
      setOkMsg(ar ? 'الخطة اتغيرت' : 'Plan changed');
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const record = async () => {
    setBusy(true);
    setError(null);
    setOkMsg(null);
    try {
      const out = await api<Payment>(`/api/admin/shops/${shopId}/payments`, {
        method: 'POST',
        body: {
          amount: form.amount,
          method: form.method,
          reference: form.reference,
          months: Number(form.months) || 1,
          note: form.note,
        },
      });
      setOkMsg(ar ? `اتسجلت دفعة ${out.amount} وفترة الاشتراك امتدت` : `Payment ${out.amount} recorded and the period extended`);
      setForm({ amount: '', method: form.method, reference: '', months: '1', note: '' });
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const extendPeriod = async () => {
    setBusy(true);
    setError(null);
    setOkMsg(null);
    try {
      await api(`/api/admin/shops/${shopId}/extend`, {
        method: 'POST',
        body: { months: Number(extend.months) || 1, note: extend.note },
      });
      setOkMsg(ar ? 'الفترة امتدت' : 'Period extended');
      setExtend({ months: '1', note: '' });
      load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  if (loading && !data) return <Spinner label={ar ? 'بنحمّل الاشتراك' : 'Loading subscription'} />;
  if (!data) return <Err error={error || '—'} />;

  const currency = 'EGP';
  const noLimit = ar ? 'بلا حد' : 'No limit';
  const limits = [
    { label: ar ? 'الفروع' : 'Branches', used: data.usage.branches, max: data.limits.branches },
    { label: ar ? 'الموظفون' : 'Staff', used: data.usage.staff, max: data.limits.staff },
    { label: ar ? 'الأصناف' : 'Items', used: data.usage.items, max: data.limits.items },
    { label: ar ? 'طلبات الشهر' : 'Orders/mo', used: data.usage.orders_this_month, max: data.limits.orders_per_month },
  ];

  return (
    <div className="space-y-3">
      {error && <Err error={error} />}
      {okMsg && <Ok>{okMsg}</Ok>}

      <Card>
        <CardHead
          icon="credit-card"
          title={ar ? 'الخطة والفترة' : 'Plan & period'}
          desc={ar ? 'الخطة بتتقرأ من الخادم وبتفرض حدودها على كل مسار كتابة.' : 'The plan is read on the server and its limits gate every write.'}
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-stone-50 p-3">
            <p className="text-[11px] font-bold text-label-3">{ar ? 'الخطة الحالية' : 'Current plan'}</p>
            <p className="mt-1 text-sm font-extrabold text-stone-800">{ar ? data.plan_name.ar : data.plan_name.en}</p>
            <p className="text-[11px] font-bold text-label-3" dir="ltr">{data.plan}</p>
          </div>
          <div className="rounded-2xl bg-stone-50 p-3">
            <p className="text-[11px] font-bold text-label-3">{ar ? 'الحالة' : 'Status'}</p>
            <div className="mt-1"><StatusChip status={data.status} t={(k: string) => (ar ? { statusTrial: 'تجربة', statusActive: 'مفعّل', statusLocked: 'منتهي' }[k] ?? k : { statusTrial: 'Trial', statusActive: 'Active', statusLocked: 'Ended' }[k] ?? k)} /></div>
            <p className="mt-1 text-[11px] font-bold text-label-3">{data.read_only ? (ar ? 'قراءة فقط' : 'Read-only') : (ar ? 'الكتابة مفتوحة' : 'Writable')}</p>
          </div>
          <div className="rounded-2xl bg-stone-50 p-3">
            <p className="text-[11px] font-bold text-label-3">{ar ? 'فاضل من التجربة' : 'Trial days left'}</p>
            <p className="mt-1 text-sm font-extrabold text-stone-800">{data.trial_ends_at ? `${data.days_left} ${ar ? 'يوم' : 'days'}` : '—'}</p>
            <p className="text-[11px] font-bold text-label-3">{data.trial_ends_at ? fmtDate(lang, data.trial_ends_at) : '—'}</p>
          </div>
          <div className="rounded-2xl bg-stone-50 p-3">
            <p className="text-[11px] font-bold text-label-3">{ar ? 'مدفوع لحد' : 'Paid until'}</p>
            <p className="mt-1 text-sm font-extrabold text-stone-800">{data.paid_until ? fmtDate(lang, data.paid_until) : '—'}</p>
            <p className="text-[11px] font-bold text-label-3">{data.monthly_price === null ? (ar ? 'السعر غير محدد' : 'No price set') : money(lang, data.monthly_price, currency)}</p>
          </div>
        </div>

        <div className="border-t border-stone-100 p-4">
          <p className="mb-2 text-xs font-extrabold text-stone-700">{ar ? 'الاستهلاك مقابل الحدود' : 'Usage against limits'}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {limits.map((l) => {
              const full = l.max !== null && l.used >= l.max;
              return (
                <div key={l.label} className="rounded-xl bg-stone-50 px-3 py-2">
                  <p className="text-[11px] font-bold text-label-3">{l.label}</p>
                  <p className={`text-sm font-extrabold ${full ? 'text-red-600' : 'text-stone-800'}`}>
                    {l.used} <span className="text-[11px] font-bold text-label-3">/ {l.max === null ? noLimit : l.max}</span>
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="border-t border-stone-100 p-4">
          <p className="mb-2 text-xs font-extrabold text-stone-700">{ar ? 'تغيير الخطة' : 'Change plan'}</p>
          <div className="flex flex-wrap gap-2">
            {data.plans.map((p) => (
              <Btn
                key={p.id}
                variant={p.id === data.plan ? 'primary' : 'soft'}
                disabled={busy || p.id === data.plan}
                onClick={() => changePlan(p.id)}
              >
                <AnimIcon name={p.id === data.plan ? 'rocket' : 'tag'} size={13} />
                <span>{ar ? p.name_ar : p.name_en}</span>
                {p.price !== null && <span className="text-[10px] opacity-70">{money(lang, p.price, currency)}</span>}
              </Btn>
            ))}
          </div>
          <p className="mt-2 text-[11px] font-bold text-label-3">
            {ar ? 'الباقات: ' : 'Plans: '}
            {data.plans.map((p) => `${ar ? p.name_ar : p.name_en} (${p.branches} ${ar ? 'فرع' : 'br'} · ${p.staff === null ? noLimit : p.staff} ${ar ? 'موظف' : 'staff'} · ${p.orders_per_month === null ? noLimit : p.orders_per_month} ${ar ? 'طلب/شهر' : 'orders/mo'})`).join(' | ')}
          </p>
        </div>
      </Card>

      <Card>
        <CardHead
          icon="coins"
          title={ar ? 'تسجيل دفعة' : 'Record a payment'}
          desc={ar ? 'مبلغ + طريقة + مرجع + عدد الأشهر. الفترة بتتمدد من تاريخ الانتهاء الحالي، وتتسجل فاتورة وإيصال للكافيه.' : 'Amount, method, reference, months. The period extends from the current end date and the café gets an invoice and a receipt.'}
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={ar ? 'المبلغ (جنيه)' : 'Amount (EGP)'}>
            <Input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="399" dir="ltr" />
          </Field>
          <Field label={ar ? 'طريقة الدفع' : 'Method'}>
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {METHODS.map((m) => <option key={m.id} value={m.id}>{ar ? m.ar : m.en}</option>)}
            </Select>
          </Field>
          <Field label={ar ? 'المرجع / رقم التحويل' : 'Reference'}>
            <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="IP-2026-88121" dir="ltr" />
          </Field>
          <Field label={ar ? 'عدد الأشهر' : 'Months'}>
            <Input inputMode="numeric" value={form.months} onChange={(e) => setForm({ ...form, months: e.target.value })} dir="ltr" />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field label={ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}>
              <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </Field>
          </div>
          <div className="flex items-end">
            <Btn className="w-full" disabled={busy || !form.amount} onClick={record}>
              <AnimIcon name="coins" size={14} />
              <span>{ar ? 'سجّل الدفعة' : 'Record payment'}</span>
            </Btn>
          </div>
        </div>

        <div className="border-t border-stone-100 p-4">
          <p className="mb-2 text-xs font-extrabold text-stone-700">{ar ? 'تمديد بلا فلوس (تسوية)' : 'Extend without money (goodwill)'}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={ar ? 'عدد الأشهر' : 'Months'}>
              <Input inputMode="numeric" value={extend.months} onChange={(e) => setExtend({ ...extend, months: e.target.value })} dir="ltr" />
            </Field>
            <div className="sm:col-span-2">
              <Field label={ar ? 'السبب (إجباري)' : 'Reason (required)'}>
                <Textarea rows={1} value={extend.note} onChange={(e) => setExtend({ ...extend, note: e.target.value })} />
              </Field>
            </div>
          </div>
          <Btn className="mt-2" variant="soft" disabled={busy || !extend.note} onClick={extendPeriod}>
            <AnimIcon name="clock" size={14} />
            <span>{ar ? 'مدّد الفترة' : 'Extend period'}</span>
          </Btn>
        </div>
      </Card>

      <Card>
        <CardHead icon="receipt" title={ar ? 'سجل الدفعات' : 'Payment history'} desc={ar ? 'الدفعات والتمديدات المسجلة على المحل.' : 'Payments and extensions recorded on this shop.'} />
        {data.payments.length === 0 ? (
          <p className="p-6 text-center text-xs font-bold text-label-3">{ar ? 'مفيش دفعات مسجلة.' : 'No payments recorded.'}</p>
        ) : (
          <div className="overflow-x-auto p-4">
            <table className="w-full min-w-[720px] text-start text-xs">
              <thead className="text-[11px] font-black text-label-3">
                <tr>
                  <th className="p-2 text-start">{ar ? 'التاريخ' : 'Date'}</th>
                  <th className="p-2 text-start">{ar ? 'المبلغ' : 'Amount'}</th>
                  <th className="p-2 text-start">{ar ? 'الطريقة' : 'Method'}</th>
                  <th className="p-2 text-start">{ar ? 'المرجع' : 'Reference'}</th>
                  <th className="p-2 text-start">{ar ? 'الفترة' : 'Period'}</th>
                  <th className="p-2 text-start">{ar ? 'فاتورة' : 'Invoice'}</th>
                  <th className="p-2 text-start">{ar ? 'سجّلها' : 'Recorded by'}</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id} className="border-t border-stone-100">
                    <td className="p-2 whitespace-nowrap">{fmtDate(lang, p.recorded_at)}</td>
                    <td className="p-2 font-extrabold text-stone-800">
                      {money(lang, p.amount, p.currency || currency)}
                      {p.kind === 'extension' && <Chip color="amber">{ar ? 'تمديد' : 'Extension'}</Chip>}
                    </td>
                    <td className="p-2">{ar ? p.method_label_ar : p.method_label_en || p.method}</td>
                    <td className="p-2 font-mono" dir="ltr">{p.reference || '—'}</td>
                    <td className="p-2 whitespace-nowrap">{fmtDate(lang, p.period_start)} → {fmtDate(lang, p.period_end)}</td>
                    <td className="p-2 font-mono" dir="ltr">{p.invoice_no || '—'}</td>
                    <td className="p-2 text-label-3" dir="ltr">{p.recorded_by_email || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
