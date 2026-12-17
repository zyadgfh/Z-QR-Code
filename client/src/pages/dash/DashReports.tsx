import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth, currentMembership } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { Btn, Err, Input, Skeleton } from '../../components/ui';
import { money } from '../../lib/i18n';

/**
 * تقرير الفترة: مبيعات + استهلاك مخزون + ربحية الأطباق، كله من لقطات الأيام
 * المقفولة (واليوم حيّ). الصنف اللي مالوش وصفة بيظهر صراحة إنه بلا هامش،
 * مش صفر يتحسب كأنه ربح كامل.
 */
type Series = { date: string; revenue: number; orders: number };
type Dish = { item_id: string | null; name: string; name_en: string | null; qty: number; revenue: number; has_recipe: boolean; unit_cost: number | null; cost: number | null; margin: number | null; margin_bp: number | null; note: string | null };
type Usage = { ingredient_id: string; name: string; unit: string; qty: number; unit_cost: number; value: number };
type Report = {
  from: string; to: string; days: number; currency: string; has_data: boolean; scope: string;
  sales: { orders: number; cancelled: number; revenue: number; avg_basket: number; tips: number; tax: number; discount: number; series: Series[] };
  inventory: { value_basis: string; usage: Usage[]; usage_total: number; waste: Usage[]; waste_total: number };
  dishes: Dish[];
  dishes_without_recipe: number;
};

function isoDay(offset: number) {
  return new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
}

export default function DashReports() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const mem = useAuth((s) => currentMembership(s.me, s.shopId));
  const canRead = mem?.role === 'owner' || mem?.perms?.finance_read === true || mem?.perms?.finance_manage === true;
  const [from, setFrom] = useState(isoDay(29));
  const [to, setTo] = useState(isoDay(0));
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cur = report?.currency || mem?.shop.currency || 'EGP';
  const fmt = (v: number | null | undefined) => money(lang, Number(v || 0), cur);
  const pct = (bp: number | null) => (bp === null ? '—' : `${Math.round(bp / 100) / 1}%`);

  const load = useCallback(async () => {
    setReport(await api<Report>(`/api/shop/reports?from=${from}&to=${to}`));
    setLoaded(true);
  }, [from, to]);

  useEffect(() => { load().catch((e) => { setError(e); setLoaded(true); }); }, [load]);

  const run = async () => {
    setBusy(true); setError(null);
    try { await load(); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  if (!canRead) {
    return (
      <div className="space-y-4 pb-20">
        <h1 className="text-2xl font-black">{ar ? 'التقارير' : 'Reports'}</h1>
        <p className="text-sm text-stone-500">{ar ? 'التقارير تحتاج صلاحية القراءة المالية.' : 'Reports need the finance read permission.'}</p>
      </div>
    );
  }

  const maxDay = Math.max(1, ...(report?.sales.series || []).map((d) => d.revenue));

  return (
    <div className="space-y-4 pb-20">
      <h1 className="text-2xl font-black">{ar ? 'التقارير' : 'Reports'}</h1>
      {error != null && <Err error={error} />}

      <section className="group-card space-y-3 p-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{ar ? 'من' : 'From'}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm">{ar ? 'إلى' : 'To'}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <Btn disabled={busy} onClick={run}>{ar ? 'اعرض التقرير' : 'Show report'}</Btn>
          <div className="flex gap-1">
            {[7, 30, 90].map((n) => (
              <Btn key={n} variant="soft" onClick={() => { setFrom(isoDay(n - 1)); setTo(isoDay(0)); }}>{n} {ar ? 'يوم' : 'days'}</Btn>
            ))}
          </div>
        </div>
        {report && (
          <p className="text-sm text-stone-500">
            {report.from} → {report.to} · {report.days} {ar ? 'يوم' : 'days'}
            {report.scope === 'branch' ? (ar ? ' · فرعك' : ' · your branch') : ''}
          </p>
        )}
      </section>

      {!loaded && <section className="group-card p-5"><Skeleton className="h-24 w-full" /></section>}

      {loaded && report && (
        <>
          <section className="group-card space-y-3 p-5">
            <h2 className="text-lg font-bold">{ar ? 'المبيعات' : 'Sales'}</h2>
            {!report.has_data && <p className="text-sm text-stone-500">{ar ? 'مفيش بيانات في الفترة دي.' : 'No data in this period.'}</p>}
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {[
                ['revenue', ar ? 'الإيراد' : 'Revenue', report.sales.revenue],
                ['orders', ar ? 'الطلبات' : 'Orders', report.sales.orders],
                ['basket', ar ? 'متوسط الفاتورة' : 'Average basket', report.sales.avg_basket],
                ['tips', ar ? 'الإكراميات' : 'Tips', report.sales.tips],
                ['tax', ar ? 'الضريبة' : 'Tax', report.sales.tax],
                ['discount', ar ? 'الخصومات' : 'Discounts', report.sales.discount],
                ['cancelled', ar ? 'ملغية' : 'Cancelled', report.sales.cancelled],
              ].map(([key, label, value]) => (
                <div className="rounded-xl bg-stone-50 p-3" key={String(key)}>
                  <p className="text-xs text-stone-500">{label as string}</p>
                  <p className="font-bold" dir="ltr">{String(key) === 'orders' || String(key) === 'cancelled' ? String(value) : fmt(value as number)}</p>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              {report.sales.series.map((d) => (
                <div key={d.date} className="flex items-center gap-2 text-xs">
                  <span className="w-24 shrink-0 text-stone-500" dir="ltr">{d.date}</span>
                  <span className="h-2 rounded-full bg-[var(--tint)]" style={{ width: `${Math.max(2, (d.revenue / maxDay) * 100)}%`, opacity: d.revenue ? 0.85 : 0.15 }} />
                  <span className="shrink-0 font-bold" dir="ltr">{fmt(d.revenue)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="group-card space-y-2 p-5">
            <h2 className="text-lg font-bold">{ar ? 'استهلاك المخزون' : 'Inventory usage'}</h2>
            <p className="text-sm text-stone-500">
              {ar ? 'الكميات اللي خرجت مع الطلبات (ناقص المرتجع)، والهالك منفصل. التقييم بمتوسط تكلفة المادة الحالي.' : 'Quantities consumed by orders (returns netted out), waste separate. Valued at each ingredient’s current average cost.'}
            </p>
            {report.inventory.usage.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش استهلاك مسجل في الفترة.' : 'No usage recorded in this period.'}</p>}
            {report.inventory.usage.map((row) => (
              <div key={row.ingredient_id} className="flex items-center justify-between border-t border-stone-100 py-2 text-sm">
                <span className="font-bold">{row.name}</span>
                <span dir="ltr">{row.qty} {row.unit} · {fmt(row.value)}</span>
              </div>
            ))}
            <p className="text-sm font-bold">{ar ? 'إجمالي الاستهلاك' : 'Total usage'}: <span dir="ltr">{fmt(report.inventory.usage_total)}</span></p>
            <p className="text-sm">{ar ? 'الهالك' : 'Waste'}: <span dir="ltr">{fmt(report.inventory.waste_total)}</span></p>
          </section>

          <section className="group-card space-y-2 p-5">
            <h2 className="text-lg font-bold">{ar ? 'ربحية الأطباق' : 'Dish profitability'}</h2>
            <p className="text-sm text-stone-500">
              {ar
                ? 'التكلفة من الوصفة × تكلفة المواد الحالية (تكلفة الوصفة الأساسية، من غير الإضافات). الصنف اللي مالوش وصفة بيظهر بلا هامش — مش صفر.'
                : 'Cost comes from the recipe × current ingredient cost (base recipe, add-ons not costed). A dish with no recipe shows no margin — not zero.'}
            </p>
            {report.dishes_without_recipe > 0 && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-800">
                {ar
                  ? `${report.dishes_without_recipe} صنف من غير وصفة — مفيش هامش محسوب لهم لحد ما تضيف وصفة.`
                  : `${report.dishes_without_recipe} dish(es) have no recipe, so no margin is calculated for them until a recipe exists.`}
              </p>
            )}
            {report.dishes.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش مبيعات أصناف في الفترة.' : 'No dish sales in this period.'}</p>}
            {report.dishes.map((d) => (
              <div key={`${d.item_id || d.name}`} className="border-t border-stone-100 py-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-bold">{ar ? d.name : d.name_en || d.name}</span>
                  <span dir="ltr">{d.qty} × · {fmt(d.revenue)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600" dir="ltr">
                  {d.has_recipe ? (
                    <>
                      <span>{ar ? 'تكلفة' : 'cost'} {fmt(d.cost)}</span>
                      <span>{ar ? 'هامش' : 'margin'} {fmt(d.margin)}</span>
                      <span className="font-bold">{pct(d.margin_bp)}</span>
                      {d.note === 'recipe_has_no_cost' && <span className="text-amber-700">{ar ? 'الوصفة موجودة لكن المواد من غير سعر' : 'recipe exists but ingredients have no price'}</span>}
                    </>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">{ar ? 'مفيش وصفة — مفيش هامش' : 'no recipe — no margin'}</span>
                  )}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
