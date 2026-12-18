import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { money, fmtDate } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, Btn, Card, CardHead, Chip, Spinner, StatusChip, type AnimIconName } from '../../components/ui';

/**
 * صفحة الاشتراك: الخطة، حدودها، استهلاك المحل، الوحدات المفتوحة/المقفولة،
 * وخطة الترقية بسعرها، والإيصالات اللي سجّلها أدمن المنصة.
 *
 * كل الأرقام جاية من الخادم (`/api/shop/subscription`) — الصفحة بترسم بس،
 * ومفيش حد هنا بيتحسب في المتصفح.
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

type Subscription = {
  status: 'trial' | 'active' | 'grace' | 'suspended';
  days_left: number;
  read_only: boolean;
  trial_ends_at: number | null;
  paid_until: number | null;
  grace_days: number;
  grace_until: number | null;
  grace_days_left: number;
  locked_by_admin: boolean;
  plan: string;
  plan_name: { ar: string; en: string };
  limits: {
    branches: number;
    staff: number | null;
    items: number | null;
    orders_per_month: number | null;
    unlimited: { branches: boolean; staff: boolean; items: boolean; orders_per_month: boolean };
  };
  modules: Record<string, boolean>;
  usage: { items: number; branches: number; staff: number; orders_this_month: number };
  plans: PlanSummary[];
  monthly_price: number | null;
  payments: Payment[];
};

const MODULE_LABELS: Record<string, { ar: string; en: string; icon: AnimIconName }> = {
  reports: { ar: 'تقارير الفترات', en: 'Period reports', icon: 'chart' },
  split_bill: { ar: 'تقسيم الفاتورة', en: 'Split bill', icon: 'coins' },
  floor_map: { ar: 'خريطة الصالة', en: 'Floor plan', icon: 'table' },
  purchasing: { ar: 'أوامر الشراء', en: 'Purchase orders', icon: 'basket' },
};

export default function DashSubscription() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [data, setData] = useState<Subscription | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Subscription>('/api/shop/subscription')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div className="mx-auto max-w-3xl p-4"><p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error}</p></div>;
  if (!data) return <Spinner label={ar ? 'بنحمّل اشتراكك' : 'Loading your subscription'} />;

  const currency = 'EGP';
  const planName = ar ? data.plan_name.ar : data.plan_name.en;
  const noLimit = ar ? 'بلا حد' : 'No limit';
  const rows: Array<{ key: keyof Subscription['limits']; label: string; used: number; max: number | null; icon: AnimIconName }> = [
    { key: 'branches', label: ar ? 'الفروع' : 'Branches', used: data.usage.branches, max: data.limits.branches, icon: 'table' },
    { key: 'staff', label: ar ? 'حسابات الموظفين' : 'Staff accounts', used: data.usage.staff, max: data.limits.staff, icon: 'users' },
    { key: 'items', label: ar ? 'الأصناف' : 'Menu items', used: data.usage.items, max: data.limits.items, icon: 'menu' },
    { key: 'orders_per_month', label: ar ? 'طلبات الشهر' : 'Orders this month', used: data.usage.orders_this_month, max: data.limits.orders_per_month, icon: 'receipt' },
  ];

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-4 pb-24 sm:px-6 lg:px-8 lg:pb-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="qm-display text-xl font-extrabold text-stone-900 sm:text-2xl">{ar ? 'الاشتراك والخطة' : 'Plan & subscription'}</h1>
          <p className="mt-0.5 text-xs font-bold text-label-3">
            {ar ? 'خطتك الحالية: ' : 'Current plan: '}
            <strong className="text-stone-700">{planName}</strong>
            {data.status === 'trial' ? (ar ? ` · فاضل ${data.days_left} يوم تجربة` : ` · ${data.days_left} trial days left`) : null}
            {data.status === 'active' ? (ar ? ` · مدفوع لحد ${fmtDate(lang, data.paid_until)}` : ` · paid until ${fmtDate(lang, data.paid_until)}`) : null}
            {data.status === 'grace' ? (ar ? ` · فترة سماح لحد ${fmtDate(lang, data.grace_until)}` : ` · grace until ${fmtDate(lang, data.grace_until)}`) : null}
          </p>
        </div>
        <StatusChip status={data.status} t={(k: string) => (ar ? { statusTrial: 'تجربة', statusActive: 'مفعّل', statusGrace: 'فترة سماح', statusLocked: 'منتهي' }[k] ?? k : { statusTrial: 'Trial', statusActive: 'Active', statusGrace: 'Grace period', statusLocked: 'Suspended' }[k] ?? k)} />
      </div>

      {data.status === 'grace' && (
        <div role="status" className="mb-3 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm font-bold text-orange-900">
          <p className="flex items-start gap-2">
            <AnimIcon name="hourglass" size={16} live />
            <span>
              {ar
                ? `انتهت الفترة المدفوعة. عندك ${data.grace_days_left} ${data.grace_days_left === 1 ? 'يوم' : 'أيام'} سماح لحد ${fmtDate(lang, data.grace_until)} — المحل شغال بالكامل، وبعد التاريخ ده اللوحة تتحول للقراءة فقط.`
                : `Your paid period ended. You have ${data.grace_days_left} grace ${data.grace_days_left === 1 ? 'day' : 'days'} until ${fmtDate(lang, data.grace_until)} — the shop keeps working; after that the dashboard goes read-only.`}
            </span>
          </p>
        </div>
      )}

      {data.read_only && (
        <div role="alert" className="mb-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
          <p className="flex items-center gap-2">
            <AnimIcon name="lock" size={16} />
            {ar
              ? 'الاشتراك خلص — اللوحة للقراءة فقط. بياناتك كلها موجودة زي ما هي، والكتابة ترجع تفتح أول ما الدفعة تتسجل.'
              : 'Your subscription ended — the dashboard is read-only. All your data is intact; writing reopens as soon as a payment is recorded.'}
          </p>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHead icon="chart" title={ar ? 'استهلاكك مقابل حدود الخطة' : 'Usage against plan limits'} desc={ar ? 'الحدود بتتفرض على الخادم، والعدّ من بياناتك الفعلية.' : 'Limits are enforced on the server, counted from your real data.'} />
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
            {rows.map((r) => {
              const unlimited = r.max === null;
              const pct = unlimited || !r.max ? 100 : Math.min(100, Math.round((r.used / r.max) * 100));
              const full = !unlimited && r.used >= (r.max || 0);
              return (
                <div key={String(r.key)} className="rounded-2xl bg-stone-50 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-label-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-[8px] bg-[var(--tint)]/10 text-[var(--tint)]">
                      <AnimIcon name={r.icon} size={12} />
                    </span>
                    {r.label}
                  </div>
                  <p className={`qm-price mt-2 text-lg font-extrabold ${full ? 'text-red-600' : 'text-stone-900'}`}>
                    {r.used}
                    <span className="text-xs font-bold text-label-3"> / {unlimited ? noLimit : r.max}</span>
                  </p>
                  {!unlimited && (
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-stone-200">
                      <div className={`h-full rounded-full ${full ? 'bg-red-500' : 'bg-[var(--tint)]'}`} style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="border-t border-stone-100 p-4">
            <p className="mb-2 text-xs font-extrabold text-stone-700">{ar ? 'وحدات خطتك' : 'Modules in your plan'}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {Object.entries(MODULE_LABELS).map(([key, meta]) => {
                const on = data.modules[key] === true;
                return (
                  <li key={key} className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold ${on ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-500'}`}>
                    <span className="flex items-center gap-2">
                      <AnimIcon name={on ? 'rocket' : 'lock'} size={13} />
                      {ar ? meta.ar : meta.en}
                    </span>
                    <span>{on ? (ar ? 'مفتوحة' : 'Included') : (ar ? 'مقفولة' : 'Locked')}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </Card>

        <Card>
          <CardHead icon="credit-card" title={ar ? 'التجديد والدفع' : 'Renew & pay'} desc={ar ? 'التحصيل يدوي: تحويل ثم إثبات، والتفعيل من فريق المنصة.' : 'Manual collection: transfer, upload the proof, the team activates it.'} />
          <div className="space-y-2 p-4 text-sm">
            <p className="flex items-center justify-between">
              <span className="font-bold text-stone-500">{ar ? 'قيمة باقتك شهريًا' : 'Your plan, monthly'}</span>
              <strong className="text-teal-700">{data.monthly_price === null ? (ar ? 'تواصل مع الدعم' : 'Contact support') : money(lang, data.monthly_price, currency)}</strong>
            </p>
            <p className="flex items-center justify-between">
              <span className="font-bold text-stone-500">{ar ? 'نهاية الفترة الحالية' : 'Current period ends'}</span>
              <strong className="text-stone-800">{fmtDate(lang, data.paid_until || data.trial_ends_at)}</strong>
            </p>
            {data.status === 'grace' && (
              <p className="flex items-center justify-between">
                <span className="font-bold text-stone-500">{ar ? 'نهاية فترة السماح' : 'Grace ends'}</span>
                <strong className="text-orange-700">{fmtDate(lang, data.grace_until)}</strong>
              </p>
            )}
            <Link to="/dash/settings" className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--tint)] px-3 py-2.5 text-xs font-extrabold text-[var(--on-tint)]">
              <AnimIcon name="rocket" size={13} />
              {ar ? 'حوّل وارفع الإثبات' : 'Transfer & upload proof'}
            </Link>
            <p className="pt-1 text-[11px] font-bold text-label-3">
              {ar ? 'طرق الدفع المتاحة وأرقام التحويل بتظهر في صفحة الإعدادات.' : 'Payment methods and transfer numbers are in Settings.'}
            </p>
          </div>
        </Card>
      </div>

      <Card className="mt-3">
        <CardHead icon="tag" title={ar ? 'الباقات' : 'Plans'} desc={ar ? 'الترقية بتفتح حدود ووحدات أكتر. السعر من إعدادات المنصة.' : 'Higher plans open more limits and modules. Prices come from the platform settings.'} />
        <div className="overflow-x-auto p-4">
          <table className="w-full min-w-[620px] text-start text-xs">
            <thead className="text-[11px] font-black text-label-3">
              <tr>
                <th className="p-2 text-start">{ar ? 'الباقة' : 'Plan'}</th>
                <th className="p-2 text-start">{ar ? 'فروع' : 'Branches'}</th>
                <th className="p-2 text-start">{ar ? 'موظفون' : 'Staff'}</th>
                <th className="p-2 text-start">{ar ? 'أصناف' : 'Items'}</th>
                <th className="p-2 text-start">{ar ? 'طلبات/شهر' : 'Orders/mo'}</th>
                <th className="p-2 text-start">{ar ? 'الوحدات' : 'Modules'}</th>
                <th className="p-2 text-start">{ar ? 'السعر' : 'Price'}</th>
              </tr>
            </thead>
            <tbody>
              {data.plans.map((p) => {
                const current = p.id === data.plan;
                return (
                  <tr key={p.id} className={current ? 'bg-[var(--tint)]/10 font-extrabold' : ''}>
                    <td className="p-2">
                      {ar ? p.name_ar : p.name_en}
                      {current && <Chip color="teal">{ar ? 'خطتك' : 'Current'}</Chip>}
                    </td>
                    <td className="p-2">{p.branches}</td>
                    <td className="p-2">{p.staff === null ? noLimit : p.staff}</td>
                    <td className="p-2">{p.items === null ? noLimit : p.items}</td>
                    <td className="p-2">{p.orders_per_month === null ? noLimit : p.orders_per_month}</td>
                    <td className="p-2">{p.modules.map((m) => (ar ? MODULE_LABELS[m]?.ar : MODULE_LABELS[m]?.en) || m).join(' · ')}</td>
                    <td className="p-2 whitespace-nowrap">{p.price === null ? (ar ? 'تواصل مع الدعم' : 'Contact support') : money(lang, p.price, currency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-3">
        <CardHead icon="receipt" title={ar ? 'إيصالات الدفع' : 'Payment receipts'} desc={ar ? 'كل دفعة سجّلها فريق المنصة على حسابك، والفترة اللي غطّتها.' : 'Every payment the platform team recorded on your account, and the period it covered.'} />
        {data.payments.length === 0 ? (
          <p className="p-6 text-center text-xs font-bold text-label-3">{ar ? 'لسه مفيش دفعات مسجلة.' : 'No payments recorded yet.'}</p>
        ) : (
          <div className="overflow-x-auto p-4">
            <table className="w-full min-w-[680px] text-start text-xs">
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
                    <td className="p-2 font-extrabold text-stone-800">{money(lang, p.amount, p.currency || currency)}</td>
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

      <div className="mt-3 flex justify-end">
        <Btn variant="soft" onClick={load}>
          <AnimIcon name="clock" size={14} />
          <span>{ar ? 'تحديث' : 'Refresh'}</span>
        </Btn>
      </div>
    </div>
  );
}
