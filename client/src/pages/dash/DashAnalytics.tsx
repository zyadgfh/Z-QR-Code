import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../lib/api';
import { dashT, money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, AnimatedStar, EmptyState, Err, LiquidSegmented, Spinner, type AnimIconName } from '../../components/ui';
import { staggerCards } from '../../lib/anim';
import { AreaLineChart, BarChart, DonutChart, HBarList, KpiCard } from '../../components/charts';

type Analytics = {
  currency?: string;
  days: number;
  orders_count: number;
  revenue: number;
  avg_basket: number;
  tips_total: number;
  discount_total: number;
  tax_total: number;
  loyalty_discount_total: number;
  points_earned_total: number;
  status_counts: Record<string, number>;
  top_items: { name: string; name_en?: string | null; qty: number; revenue: number }[];
  hourly: number[];
  branches: { name: string | null; orders: number; revenue: number }[];
  ratings: { count: number; avg: number | null; dist: number[] };
  series: { date: string; ts: number; revenue: number; orders: number }[];
  prev: { days: number; orders_count: number; revenue: number; avg_basket: number };
};

type Counts = { views: number; scans: number };
type MenuViews = { today: Counts; last_30_days: Counts; window: Counts; series: (Counts & { date: string })[] };

/** نسبة التغير بين النافذتين — صفر عند غياب المرجع (لا دلتا زائفة) */
function deltaPct(cur: number, prev: number): number | null {
  if (!prev || prev <= 0) return null;
  return ((cur - prev) / prev) * 100;
}

/** تسمية يوم قصيرة محايدة الاتجاه (شهر/يوم بأرقام لاتينية كالبقية) */
function dayLabel(iso: string) {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

/** التحليلات (D6 + جولة لوحات القيادة) — مالك فقط؛ كل الأرقام محسوبة خادميًا */
export default function DashAnalytics() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuViews, setMenuViews] = useState<MenuViews | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const animTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMM = useRef<{ revert: () => void } | null>(null);
  useEffect(() => () => { if (animTimer.current) clearTimeout(animTimer.current); lastMM.current?.revert(); }, []);

  useEffect(() => {
    setData(null);
    setError(null);
    api<Analytics>(`/api/shop/analytics?days=${days}`)
      .then((d) => {
        setData(d);
        if (animTimer.current) clearTimeout(animTimer.current);
        animTimer.current = setTimeout(() => {
          lastMM.current?.revert();
          lastMM.current = staggerCards(rootRef.current);
        }, 30);
      })
      .catch((e) => setError(e.message));
  }, [days]);

  // فتحات المنيو بمسار مستقل: لو فشل، باقي التحليلات بتفضل ظاهرة
  useEffect(() => {
    let alive = true;
    setMenuViews(null);
    api<{ views: MenuViews | null }>(`/api/shop/analytics/views?days=${days}`)
      .then((r) => { if (alive) setMenuViews(r.views); })
      .catch(() => {});
    return () => { alive = false; };
  }, [days]);

  const cur = data?.currency || 'EGP';
  const fmtMoney = (n: number) => money(lang, Math.round(n), cur);
  const fmtQty = (n: number) => String(Math.round(n));

  const statusData = data
    ? [
        { label: t('newOrders'), value: data.status_counts.pending || 0 },
        { label: t('preparing'), value: data.status_counts.preparing || 0 },
        { label: t('ready'), value: data.status_counts.ready || 0 },
        { label: t('done'), value: data.status_counts.done || 0 },
        { label: t('cancelled'), value: data.status_counts.cancelled || 0 },
      ].filter((s) => s.value > 0)
    : [];
  const statusTotal = statusData.reduce((a, s) => a + s.value, 0);

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex items-center gap-2 text-lg font-black text-stone-900">
          <AnimIcon name="chart" size={19} className="text-teal-700" />
          <span>{t('analytics')}</span>
        </h2>
        <div className="ms-auto">
          <LiquidSegmented<'7' | '30' | '90'>
            value={String(days) as '7' | '30' | '90'}
            onChange={(v) => setDays(Number(v))}
            size="md"
            options={[7, 30, 90].map((d) => ({ value: String(d) as '7' | '30' | '90', label: `${d} ${t('days')}` }))}
          />
        </div>
      </div>

      {error && <Err error={error} />}
      {!data && !error && <Spinner label={t('loading')} />}

      {data && (
        <>
          {/* صف مؤشرات KPI — عدّادات تصاعدية ودلتا الفترة السابقة من الخادم */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              icon="receipt"
              label={t('metricOrders')}
              value={data.orders_count}
              format={fmtQty}
              delta={deltaPct(data.orders_count, data.prev.orders_count)}
              deltaLabel={t('vsPrev')}
              spark={data.series.map((s) => s.orders)}
              ariaLabel={t('metricOrders')}
            />
            <KpiCard
              icon="coins"
              label={t('metricRevenue')}
              value={data.revenue}
              format={fmtMoney}
              delta={deltaPct(data.revenue, data.prev.revenue)}
              deltaLabel={t('vsPrev')}
              spark={data.series.map((s) => s.revenue)}
              ariaLabel={t('metricRevenue')}
            />
            <KpiCard
              icon="basket"
              label={t('metricBasket')}
              value={data.avg_basket}
              format={fmtMoney}
              delta={deltaPct(data.avg_basket, data.prev.avg_basket)}
              deltaLabel={t('vsPrev')}
              ariaLabel={t('metricBasket')}
            />
            <KpiCard
              icon={<AnimatedStar size={15} className="text-amber-500" />}
              label={t('metricRating')}
              value={data.ratings.avg ?? 0}
              format={(n) => (n > 0 ? n.toFixed(1) : '\u2014')}
              deltaLabel={`${data.ratings.count} ${t('ratingsCount')}`}
              ariaLabel={t('metricRating')}
            />
          </div>

          {/* فتحات المنيو ومسحات الـQR جنب الطلبات */}
          {menuViews && (
            <div className="grid gap-3 lg:grid-cols-2">
              <Panel icon="qr" title={t('viewsChart')} sub={`${t('viewsWindow')}: ${fmtQty(menuViews.window.views)}`}>
                <BarChart
                  data={menuViews.series.map((d) => ({ label: dayLabel(d.date), value: d.views }))}
                  formatValue={fmtQty}
                  ariaLabel={t('viewsChart')}
                />
              </Panel>
              <Panel icon="users" title={t('viewsTitle')}>
                <div className="grid grid-cols-2 gap-3">
                  <MiniStat label={t('viewsToday')} value={fmtQty(menuViews.today.views)} />
                  <MiniStat label={t('scansToday')} value={fmtQty(menuViews.today.scans)} />
                  <MiniStat label={t('views30')} value={fmtQty(menuViews.last_30_days.views)} />
                  <MiniStat label={t('scans30')} value={fmtQty(menuViews.last_30_days.scans)} />
                </div>
                <p className="mt-3 text-xs leading-relaxed text-stone-500">{t('viewsHint')}</p>
              </Panel>
            </div>
          )}

          {/* منحنى الإيراد — رسم تدريجي مع تلميح زجاجي */}
          <Panel icon="coins" title={t('revenueChart')} sub={`${t('dashSubtotal')}: ${fmtMoney(data.revenue)}`}>
            <AreaLineChart
              data={data.series.map((s) => ({ label: dayLabel(s.date), value: s.revenue }))}
              formatValue={fmtMoney}
              ariaLabel={t('revenueChart')}
            />
          </Panel>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* الطلبات يوميًا */}
            <Panel icon="receipt" title={t('ordersChart')}>
              <BarChart
                data={data.series.map((s) => ({ label: dayLabel(s.date), value: s.orders }))}
                formatValue={fmtQty}
                ariaLabel={t('ordersChart')}
              />
            </Panel>

            {/* حلقة حالات الطلبات */}
            <Panel icon="layers" title={t('statusDonut')}>
              {statusTotal === 0 ? (
                <EmptyState icon="layers" title={t('noData')} />
              ) : (
                <DonutChart
                  data={statusData}
                  centerValue={fmtQty(statusTotal)}
                  centerTitle={t('metricOrders')}
                  formatValue={fmtQty}
                  ariaLabel={t('statusDonut')}
                />
              )}
            </Panel>

            {/* الأكثر مبيعًا */}
            <Panel icon="trophy" title={t('topItems')}>
              {data.top_items.length === 0 ? (
                <EmptyState icon="trophy" title={t('noData')} />
              ) : (
                <HBarList items={data.top_items.map((it) => ({ label: lang === 'en' && it.name_en ? it.name_en : it.name, value: it.qty }))} formatValue={fmtQty} emptyText={t('noData')} />
              )}
            </Panel>

            {/* توزيع التقييمات */}
            <Panel
              icon={<AnimatedStar size={15} className="text-amber-500" />}
              title={t('ratingsDist')}
            >
              {data.ratings.count === 0 ? (
                <EmptyState icon={<AnimatedStar size={22} className="text-stone-400" />} title={t('noRatings')} />
              ) : (
                <HBarList
                  items={[5, 4, 3, 2, 1].map((s) => ({ label: `${s} / 5`, value: data.ratings.dist[s - 1] }))}
                  formatValue={fmtQty}
                  barBackground="linear-gradient(90deg, #f59e0b, #fbbf24)"
                  emptyText={t('noRatings')}
                />
              )}
            </Panel>
          </div>

          {/* ساعات الذروة — 24 عمودًا تفاعليًا */}
          <Panel icon="clock" title={t('hourlyTitle')}>
            <BarChart
              data={data.hourly.map((v, h) => ({ label: `${h}:00`, value: v }))}
              formatValue={fmtQty}
              height={170}
              ariaLabel={t('hourlyTitle')}
            />
          </Panel>

          {/* أداء الفروع */}
          {data.branches.length > 0 && (
            <Panel icon="building" title={t('branchesPerf')}>
              <HBarList items={data.branches.map((b) => ({ label: b.name || t('branchMain'), value: b.revenue }))} formatValue={fmtMoney} emptyText={t('noData')} />
            </Panel>
          )}

          {/* أرقام الفترة الإضافية */}
          <Panel icon="wallet" title={t('dashSubtotal')}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <MiniStat label={t('tipsTotal')} value={fmtMoney(data.tips_total)} />
              <MiniStat label={t('discountTotal')} value={fmtMoney(data.discount_total)} />
              <MiniStat label={t('taxTotal')} value={fmtMoney(data.tax_total)} />
              <MiniStat label={t('loyaltyDiscountTotal')} value={fmtMoney(data.loyalty_discount_total)} />
              <MiniStat label={t('pointsTotal')} value={String(data.points_earned_total)} />
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

function Panel({ icon, title, sub, children }: { icon: ReactNode; title: string; sub?: string; children: ReactNode }) {
  return (
    <section data-card className="dash-card p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {typeof icon === 'string' ? <AnimIcon name={icon as AnimIconName} size={15} /> : icon}
        </span>
        <h3 className="text-sm font-black text-stone-900">{title}</h3>
        {sub ? <span className="ms-auto text-xs font-bold text-stone-400">{sub}</span> : null}
      </div>
      {children}
    </section>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl px-3 py-2.5" style={{ background: 'var(--surface-2)' }}>
      <p className="text-[11px] font-bold text-stone-400">{label}</p>
      <p className="mt-0.5 text-sm font-black text-stone-800" dir="auto">{value}</p>
    </div>
  );
}
