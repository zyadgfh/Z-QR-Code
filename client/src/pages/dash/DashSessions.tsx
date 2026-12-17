import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../lib/api';
import { money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon } from '../../components/ui';
import SessionSplit from '../../components/SessionSplit';
import type { StaffRole } from '../../stores/auth';

/**
 * «جلسات الزباين» (طلب المالك 2026-12-07):
 * كل جلسة = كود ٦ أرقام على ترابيزة/جهاز، وكل طلباتها على فاتورة واحدة.
 * الكاشير يشوف الكود والإجمالي وعدد الطلبات، ويقفل الحساب لما الزبون يمشي — وبعدها الكود يموت.
 */
type SessionRow = {
  id: string;
  code: string;
  table_number: string | null;
  guest_name: string | null;
  created_at: number | null;
  last_seen_at: number | null;
  orders_count: number;
  open_orders: number;
  total: number;
  split?: { mode: 'items' | 'persons'; status: string; total: number; paid: number; outstanding: number } | null;
};

export default function DashSessions() {
  const { mem } = useOutletContext<{ mem: { role: StaffRole; shop?: { name?: string; currency?: string } } }>();
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const currency = mem.shop?.currency || 'EGP';

  const [rows, setRows] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // الفاتورة والتقسيم: صف واحد مفتوح في المرة — عشان الشاشة تفضل مقروءة
  const [billId, setBillId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api<SessionRow[]>('/api/shop/sessions');
      setRows(Array.isArray(list) ? list : []);
      setError('');
    } catch (e: unknown) {
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message?: string }).message || '') : '';
      setError(msg || (ar ? 'مش قادر أجيب الجلسات دلوقتي' : 'Could not load sessions'));
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      load();
      setTick((n) => n + 1);
    }, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const closeSession = async (row: SessionRow) => {
    setBusy(row.id);
    setConfirmId(null);
    try {
      await api(`/api/shop/sessions/${row.id}/close`, { method: 'POST', body: { reason: 'cashier' } });
      await load();
    } catch (e: unknown) {
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message?: string }).message || '') : '';
      setError(msg || (ar ? 'الإقفال ما تمش، جرب تاني' : 'Could not close the session'));
    } finally {
      setBusy(null);
    }
  };

  const minutesAgo = (ts: number | null) => {
    if (!ts) return ar ? 'الآن' : 'now';
    const mins = Math.max(0, Math.round((Date.now() - Number(ts)) / 60000));
    if (mins < 1) return ar ? 'الآن' : 'now';
    if (mins < 60) return ar ? `منذ ${mins} د` : `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    return ar ? `منذ ${hrs} س` : `${hrs}h ago`;
  };

  const totalOpen = rows.reduce((sum, r) => sum + Number(r.total || 0), 0);
  const openOrders = rows.reduce((sum, r) => sum + Number(r.open_orders || 0), 0);

  return (
    <div className="mx-auto max-w-5xl px-4 pb-28 pt-4 sm:px-6 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-[var(--label)] sm:text-2xl">
            {ar ? 'جلسات الزباين' : 'Guest sessions'}
          </h1>
          <p className="mt-1 text-xs font-bold text-[var(--label-3)]">
            {ar ? 'كل كود ٦ أرقام = فاتورة واحدة، وبتقفل لما الزبون يمشي' : 'One 6-digit code, one bill, closed when the guest leaves'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => load()}
          className="inline-flex items-center gap-2 rounded-full bg-[var(--surface-2)] px-3.5 py-2 text-xs font-extrabold text-[var(--label-2)] transition active:scale-95"
        >
          <AnimIcon name="refresh" size={14} />
          {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-[22px] border border-[var(--border)] bg-cell p-4 shadow-apple">
          <p className="text-[11px] font-bold text-[var(--label-3)]">{ar ? 'جلسات مفتوحة' : 'Open sessions'}</p>
          <p className="mt-1 text-2xl font-black text-[var(--label)]">{rows.length}</p>
        </div>
        <div className="rounded-[22px] border border-[var(--border)] bg-cell p-4 shadow-apple">
          <p className="text-[11px] font-bold text-[var(--label-3)]">{ar ? 'إجمالي المفتوح' : 'Open total'}</p>
          <p className="qm-price mt-1 text-2xl font-black text-[var(--label)]">{money(lang, totalOpen, currency)}</p>
        </div>
        <div className="col-span-2 rounded-[22px] border border-[var(--border)] bg-cell p-4 shadow-apple sm:col-span-1">
          <p className="text-[11px] font-bold text-[var(--label-3)]">{ar ? 'طلبات لسه بتتحضر' : 'Orders in progress'}</p>
          <p className="mt-1 text-2xl font-black text-[var(--label)]">{openOrders}</p>
        </div>
      </div>

      {error && (
        <p className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-bold text-red-700">{error}</p>
      )}

      {loading ? (
        <p className="mt-6 text-center text-xs font-bold text-[var(--label-3)]">{ar ? 'بجيب الجلسات…' : 'Loading…'}</p>
      ) : rows.length === 0 ? (
        <div className="mt-6 rounded-[22px] border border-[var(--border)] bg-cell p-8 text-center shadow-apple">
          <span className="tint-soft mx-auto flex h-12 w-12 items-center justify-center rounded-2xl">
            <AnimIcon name="qr" size={22} />
          </span>
          <p className="mt-3 text-sm font-extrabold text-[var(--label)]">
            {ar ? 'مفيش جلسات مفتوحة دلوقتي' : 'No open sessions right now'}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs font-medium text-[var(--label-3)]">
            {ar
              ? 'أول ما الزبون يمسح الـ QR ويطلب، هيظهرله كود ٦ أرقام، والجلسة هتظهر هنا بإجمالي حسابها.'
              : 'When a guest scans the QR and orders, their 6-digit code shows up here with the running total.'}
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-3" key={tick}>
          {rows.map((row) => (
            <div key={row.id} className="rounded-[22px] border border-[var(--border)] bg-cell p-4 shadow-apple">
              <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)]">
                  <AnimIcon name={row.table_number ? 'table' : 'takeaway'} size={18} />
                </span>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--label)]">
                    <span dir="ltr" className="tracking-[0.2em]">
                      {row.code}
                    </span>
                    <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-black text-[var(--label-2)]">
                      {row.table_number ? `${ar ? 'ترابيزة' : 'Table'} ${row.table_number}` : ar ? 'تيك أواي' : 'Takeaway'}
                    </span>
                    {row.guest_name && <span className="truncate text-[11px] font-bold text-[var(--label-3)]">{row.guest_name}</span>}
                  </p>
                  <p className="mt-0.5 text-[11px] font-bold text-[var(--label-3)]">
                    {minutesAgo(row.created_at)}
                    {' · '}
                    {ar ? `${row.orders_count} طلب` : `${row.orders_count} orders`}
                    {row.open_orders > 0 && (
                      <span className="ms-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-black text-amber-700">
                        {ar ? `${row.open_orders} شغال` : `${row.open_orders} live`}
                      </span>
                    )}
                    {row.split && (
                      <span
                        className={`ms-1 rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                          Number(row.split.outstanding) > 0 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {Number(row.split.outstanding) > 0
                          ? ar
                            ? `متبقي ${money(lang, row.split.outstanding, currency)}`
                            : `${money(lang, row.split.outstanding, currency)} due`
                          : ar
                            ? 'متسددة'
                            : 'settled'}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-end">
                  <p className="text-[10px] font-bold text-[var(--label-3)]">{ar ? 'الإجمالي' : 'Total'}</p>
                  <p className="qm-price text-base font-black text-[var(--label)]">{money(lang, row.total, currency)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setBillId(billId === row.id ? null : row.id)}
                  className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs font-extrabold text-[var(--label-2)] transition active:scale-95"
                >
                  {billId === row.id ? (ar ? 'قفل الفاتورة' : 'Hide bill') : ar ? 'الفاتورة والتقسيم' : 'Bill & split'}
                </button>
                {confirmId === row.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy === row.id}
                      onClick={() => closeSession(row)}
                      className="rounded-xl bg-red-600 px-3 py-2 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                    >
                      {busy === row.id ? '…' : ar ? 'تأكيد الإقفال' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmId(null)}
                      className="rounded-xl bg-[var(--surface-2)] px-2.5 py-2 text-xs font-extrabold text-[var(--label-2)] transition active:scale-95"
                    >
                      {ar ? 'رجوع' : 'Back'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy === row.id}
                    onClick={() => setConfirmId(row.id)}
                    className="rounded-xl bg-[var(--tint)] px-3.5 py-2 text-xs font-extrabold text-[var(--on-tint)] transition active:scale-95 disabled:opacity-50"
                  >
                    {busy === row.id ? '…' : ar ? 'إقفال الحساب' : 'Close bill'}
                  </button>
                )}
              </div>
              </div>
              {billId === row.id && (
                <SessionSplit
                  sessionId={row.id}
                  currency={currency}
                  lang={lang}
                  canRefund={mem.role === 'owner'}
                  onChanged={load}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
