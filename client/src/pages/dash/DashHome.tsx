import { useMemo } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, LivePulseDot } from '../../components/ui';
import { useOrdersLive, type Order } from '../../hooks/useOrdersLive';
import type { StaffRole } from '../../stores/auth';

/**
 * «الصفحة الرئيسية» — أول خانة في اللوحة فوق الطلبات (طلب المالك 2026-12-07):
 * ملخص اليوم، أعلى الأصناف، آخر الحركة، واختصارات سريعة. الشاشة لا تبقى فاضية أبدًا:
 * لو مفيش طلبات النهارده بتعرض خطوات البدء وحالة المحل بدل الفراغ.
 */
export default function DashHome() {
  const { mem } = useOutletContext<{ mem: { role: StaffRole; shop?: { name?: string; currency?: string } } }>();
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const currency = mem.shop?.currency || 'EGP';
  const { orders: rawOrders, live } = useOrdersLive();
  const orders: Order[] = rawOrders || [];

  const stats = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const today = orders.filter((o) => o.created_at >= startOfDay.getTime());
    const live0 = today.filter((o) => o.status !== 'cancelled');
    const revenue = live0.reduce((s, o) => s + Number(o.total || 0), 0);
    const open = today.filter((o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'ready');
    const avg = live0.length ? Math.round(revenue / live0.length) : 0;

    const counts = new Map<string, { name: string; nameEn: string | null; qty: number; total: number }>();
    live0.forEach((o) => {
      (o.items || []).forEach((it) => {
        const key = it.item_id || it.name;
        const cur = counts.get(key) || { name: it.name, nameEn: it.name_en || null, qty: 0, total: 0 };
        cur.qty += Number(it.qty || 0);
        cur.total += Number(it.line_total || Number(it.unit_price || 0) * Number(it.qty || 0));
        counts.set(key, cur);
      });
    });
    const top = [...counts.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);

    const recent = [...orders].sort((a, b) => b.created_at - a.created_at).slice(0, 6);
    return { today, live0, revenue, avg, open, top, recent };
  }, [orders]);

  const statusLabel = (o: Order) => {
    switch (o.status) {
      case 'pending':
        return ar ? 'جديد' : 'New';
      case 'preparing':
        return ar ? 'قيد التحضير' : 'Preparing';
      case 'ready':
        return ar ? 'جاهز' : 'Ready';
      case 'done':
        return ar ? 'تم التسليم' : 'Delivered';
      default:
        return ar ? 'ملغاة' : 'Cancelled';
    }
  };

  const ago = (ts: number) => {
    const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (m < 1) return ar ? 'الآن' : 'now';
    if (m < 60) return ar ? `منذ ${m} د` : `${m}m ago`;
    const h = Math.round(m / 60);
    return ar ? `منذ ${h} س` : `${h}h ago`;
  };

  const kpis = [
    { label: ar ? 'إيرادات اليوم' : "Today's revenue", value: money(lang, stats.revenue, currency), icon: 'coins' as const, tone: 'text-[var(--tint)]' },
    { label: ar ? 'عدد الطلبات' : 'Orders today', value: String(stats.live0.length), icon: 'receipt' as const, tone: 'text-stone-800' },
    { label: ar ? 'متوسط الفاتورة' : 'Average ticket', value: money(lang, stats.avg, currency), icon: 'chart' as const, tone: 'text-stone-800' },
    { label: ar ? 'طلبات مفتوحة' : 'Open orders', value: String(stats.open.length), icon: 'clock' as const, tone: 'text-amber-700' },
  ];

  const shortcuts = [
    { to: '/dash/pos', label: ar ? 'نقطة البيع' : 'POS', icon: 'cart' as const },
    { to: '/dash/kds', label: ar ? 'شاشة المطبخ' : 'Kitchen', icon: 'chef' as const },
    { to: '/dash/display', label: ar ? 'شاشة الكاونتر' : 'Counter', icon: 'monitor' as const },
    { to: '/dash/menu', label: ar ? 'المنيو' : 'Menu', icon: 'menu' as const },
    { to: '/dash/tables', label: ar ? 'الترابيزات والـ QR' : 'Tables & QR', icon: 'qr' as const },
    { to: '/dash/orders', label: ar ? 'الطلبات' : 'Orders', icon: 'receipt' as const },
  ];

  const maxQty = stats.top[0]?.qty || 1;

  return (
    <div className="mx-auto w-full max-w-[1680px] px-4 py-4 pb-24 sm:px-6 lg:px-8 lg:pb-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="qm-display text-xl font-extrabold text-stone-900 sm:text-2xl">
            {ar ? 'الصفحة الرئيسية' : 'Home'}
          </h1>
          <p className="mt-0.5 text-xs font-bold text-label-3">
            {mem.shop?.name ? `${mem.shop.name} · ` : ''}
            {new Date().toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>
        <span className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-stone-700 shadow-sm">
          <LivePulseDot tone={live === false ? 'amber' : 'emerald'} />
          {ar ? 'متصل لحظيًا' : 'Live'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-2xl bg-white p-3 shadow-sm sm:p-4">
            <div className="flex items-center gap-2 text-[11px] font-bold text-label-3">
              <span className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-[var(--tint)]/10 text-[var(--tint)]">
                <AnimIcon name={k.icon} size={14} />
              </span>
              {k.label}
            </div>
            <p className={`qm-price mt-2 text-lg font-extrabold sm:text-2xl ${k.tone}`}>{k.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <div className="rounded-2xl bg-white p-4 shadow-sm lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-stone-900">{ar ? 'أعلى الأصناف اليوم' : 'Top items today'}</h2>
            <Link to="/dash/analytics" className="text-[11px] font-bold text-[var(--tint)]">
              {ar ? 'التحليلات' : 'Analytics'}
            </Link>
          </div>
          {stats.top.length ? (
            <ul className="space-y-2.5">
              {stats.top.map((it, i) => (
                <li key={`${it.name}-${i}`}>
                  <div className="flex items-center justify-between text-xs font-bold text-stone-800">
                    <span className="truncate pe-2">{!ar && it.nameEn ? it.nameEn : it.name}</span>
                    <span className="shrink-0 text-label-3">
                      {it.qty} · {money(lang, it.total, currency)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100">
                    <div className="h-full rounded-full bg-[var(--tint)]" style={{ width: `${Math.max(6, (it.qty / maxQty) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl bg-stone-50 p-4 text-center">
              <p className="text-xs font-bold text-stone-700">
                {ar ? 'لسه مفيش مبيعات النهارده.' : 'No sales yet today.'}
              </p>
              <p className="mt-1 text-[11px] font-bold text-label-3">
                {ar ? 'أول ما أول طلب يدخل هتشوف هنا أعلى الأصناف والأرقام.' : 'Your first order fills this up.'}
              </p>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-sm font-extrabold text-stone-900">{ar ? 'اختصارات سريعة' : 'Shortcuts'}</h2>
          <div className="grid grid-cols-2 gap-2">
            {shortcuts.map((s) => (
              <Link
                key={s.to + s.label}
                to={s.to}
                className="flex items-center gap-2 rounded-xl bg-stone-50 px-2.5 py-2 text-[11px] font-bold text-stone-800 transition hover:bg-[var(--tint)]/10"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-[var(--tint)] text-[var(--on-tint)]">
                  <AnimIcon name={s.icon} size={12} />
                </span>
                <span className="truncate">{s.label}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-stone-900">{ar ? 'آخر الحركة على المحل' : 'Recent activity'}</h2>
          <Link to="/dash/orders" className="text-[11px] font-bold text-[var(--tint)]">
            {ar ? 'كل الطلبات' : 'All orders'}
          </Link>
        </div>
        {stats.recent.length ? (
          <ul className="divide-y divide-stone-100">
            {stats.recent.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2 text-xs font-bold">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-stone-100 text-stone-600">
                    <AnimIcon name="receipt" size={12} />
                  </span>
                  <span className="truncate text-stone-800">
                    #{o.order_no ?? String(o.id).slice(-4)} · {o.table_number ? `${ar ? 'طاولة' : 'Table'} ${o.table_number}` : o.service === 'takeaway' ? (ar ? 'تيك أواي' : 'Takeaway') : ar ? 'توصيل' : 'Delivery'}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3 whitespace-nowrap">
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] leading-5 text-stone-600">{statusLabel(o)}</span>
                  <span className="qm-price min-w-[68px] text-end text-stone-900">{money(lang, o.total, currency)}</span>
                  <span className="hidden w-[52px] text-end text-[10px] text-label-3 sm:inline">{ago(o.created_at)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-xl bg-stone-50 p-4">
            <p className="text-xs font-extrabold text-stone-800">{ar ? 'المحل مستعد لأول طلب' : 'Ready for the first order'}</p>
            <ol className="mt-2 space-y-1.5 text-[11px] font-bold text-stone-700">
              <li>{ar ? '1) اتأكد إن المنيو فيه أصناف وأسعارها صح من صفحة المنيو.' : '1) Check your menu items and prices.'}</li>
              <li>{ar ? '2) اطبع كود QR للترابيزات من صفحة الترابيزات.' : '2) Print the table QR codes.'}</li>
              <li>{ar ? '3) سجّل الدخول على شاشة الكاشير أو نقطة البيع وافتح الوردية.' : '3) Open the cashier screen and the drawer.'}</li>
            </ol>
            <Link to="/dash/menu" className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[var(--tint)] px-3 py-2 text-[11px] font-extrabold text-[var(--on-tint)]">
              <AnimIcon name="menu" size={12} />
              {ar ? 'افتح المنيو' : 'Open the menu'}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
