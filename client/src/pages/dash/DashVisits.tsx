import { useCallback, useEffect, useRef, useState } from 'react';
import { api, API_BASE, authHeaders } from '../../lib/api';
import { useAuth, currentMembership } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, Btn, EmptyState, Err, Input, Skeleton } from '../../components/ui';

/**
 * سجل زيارات الزباين: صف لكل جلسة ترابيزة. الفلترة والترقيم من الخادم،
 * والتصدير بياخد الفترة المعروضة كلها مش الصفحة المفتوحة بس.
 */
type Visit = { id: string; table_number: string; first_seen: number; last_seen: number; order_count: number; open: boolean };
type VisitPage = { from: string; to: string; timezone: string; total: number; items: Visit[]; next_cursor: string | null };

/** يوم بتوقيت المحل (مش الجهاز) بصيغة YYYY-MM-DD، زي ما الخادم بيحسب الفترة */
function isoDay(offset: number, timeZone?: string) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

export default function DashVisits() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const membership = useAuth((s) => currentMembership(s.me, s.shopId));
  const owner = membership?.role === 'owner';
  const shopTimezone = (membership?.shop as { timezone?: string } | undefined)?.timezone;
  const [from, setFrom] = useState(isoDay(6, shopTimezone));
  const [to, setTo] = useState(isoDay(0, shopTimezone));
  const [page, setPage] = useState<VisitPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<'more' | 'export' | null>(null);
  const request = useRef(0);

  const query = `from=${from}&to=${to}`;

  const load = useCallback(async () => {
    const id = ++request.current;
    setPage(null);
    setError(null);
    try {
      const next = await api<VisitPage>(`/api/shop/visits?${query}`);
      if (id === request.current) setPage(next);
    } catch (e) {
      if (id === request.current) setError(e);
    }
  }, [query]);

  useEffect(() => { if (owner && from && to) void load(); }, [load, owner, from, to]);

  const more = async () => {
    if (!page?.next_cursor) return;
    const id = request.current;
    setBusy('more');
    try {
      const next = await api<VisitPage>(`/api/shop/visits?${query}&cursor=${encodeURIComponent(page.next_cursor)}`);
      if (id === request.current) setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (e) {
      setError(e);
    }
    setBusy(null);
  };

  const exportCsv = async () => {
    setBusy('export');
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/shop/visits/export?${query}`, { credentials: 'include', headers: authHeaders() });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || (ar ? 'تعذر تصدير الزيارات' : 'Could not export visits'));
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `visits-${from}-${to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e);
    }
    setBusy(null);
  };

  const title = ar ? 'سجل الزيارات' : 'Visit log';
  if (!owner) {
    return (
      <div className="space-y-4 pb-20">
        <h1 className="text-2xl font-black">{title}</h1>
        <p className="text-sm text-stone-500">{ar ? 'الصفحة دي لصاحب المحل بس.' : 'Only the shop owner can open this page.'}</p>
      </div>
    );
  }

  const when = (ms: number) =>
    new Date(ms).toLocaleString(ar ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: page?.timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    });

  return (
    <div className="space-y-4 pb-20">
      <div>
        <h1 className="text-2xl font-black">{title}</h1>
        <p className="mt-1 text-sm text-stone-500">
          {ar ? 'كل جلسة على ترابيزة بتظهر في صف واحد، حتى لو الكود اتمسح كذا مرة.' : 'Each table session is one row, even if the code is scanned several times.'}
        </p>
      </div>
      {error != null && <Err error={error} />}

      <section className="group-card p-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{ar ? 'من' : 'From'}<Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-sm">{ar ? 'إلى' : 'To'}<Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="flex gap-1">
            {[1, 7, 30].map((n) => (
              <Btn key={n} variant="soft" onClick={() => { setFrom(isoDay(n - 1, shopTimezone)); setTo(isoDay(0, shopTimezone)); }}>
                {n === 1 ? (ar ? 'النهارده' : 'Today') : `${n} ${ar ? 'يوم' : 'days'}`}
              </Btn>
            ))}
          </div>
          <Btn className="ms-auto" onClick={exportCsv} disabled={busy !== null || !page?.total}>
            <AnimIcon name="download" size={15} />
            <span>{busy === 'export' ? (ar ? 'جارٍ التصدير…' : 'Exporting…') : (ar ? 'تصدير CSV' : 'Export CSV')}</span>
          </Btn>
        </div>
      </section>

      <section className="group-card p-5">
        {!page && error == null && <Skeleton className="h-40 w-full" />}
        {page && page.items.length === 0 && (
          <EmptyState icon="users" title={ar ? 'مفيش زيارات في الفترة دي' : 'No visits in this period'} desc={ar ? 'الزيارة بتتسجل لما زبون يفتح المنيو من كود ترابيزة.' : 'A visit is recorded when a customer opens the menu from a table code.'} />
        )}
        {page && page.items.length > 0 && (
          <>
            <p className="mb-3 text-sm font-bold text-stone-500">{ar ? `عدد الزيارات: ${page.total}` : `Visits: ${page.total}`}</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead>
                  <tr className="border-b border-stone-200 text-xs text-stone-500">
                    {(ar ? ['الترابيزة', 'أول ظهور', 'آخر ظهور', 'الطلبات', 'الحالة'] : ['Table', 'First seen', 'Last seen', 'Orders', 'Status']).map((h) => (
                      <th key={h} scope="col" className="px-2 py-2 text-start font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((v) => (
                    <tr key={v.id} className="border-b border-stone-100 last:border-0">
                      <td className="px-2 py-2.5 font-black">{v.table_number}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">{when(v.first_seen)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">{when(v.last_seen)}</td>
                      <td className="px-2 py-2.5 font-bold">{v.order_count}</td>
                      <td className="px-2 py-2.5">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${v.open ? 'bg-[var(--accent-soft)] text-tint' : 'bg-stone-100 text-stone-500'}`}>
                          {v.open ? (ar ? 'مفتوحة' : 'Open') : (ar ? 'اتقفلت' : 'Closed')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {page.next_cursor && (
              <div className="mt-4 text-center">
                <Btn variant="soft" onClick={more} disabled={busy !== null}>{busy === 'more' ? (ar ? 'جارٍ التحميل…' : 'Loading…') : (ar ? 'اعرض أكتر' : 'Show more')}</Btn>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
