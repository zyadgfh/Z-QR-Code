import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth, currentMembership } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { Btn, Err, Input, Select, Skeleton } from '../../components/ui';
import { money } from '../../lib/i18n';

/**
 * شاشة الدرج: الكاشير يفتح وردية بعدّ العهدة، والوردية بتجمّع التحصيلات
 * والمصروفات، والإغلاق بيسجل العدّ الفعلي والفرق. الأرقام كلها من الخادم
 * (بالجنيه على الحدود)، والحساب هنا عرض فقط.
 */
type Shift = {
  id: string; status: string; user_name: string; opened_at: number; closed_at?: number | null;
  opening_cash: number; totals: Record<string, number>; cash_expenses: number;
  expected_cash?: number | null; counted_cash?: number | null; difference?: number | null;
  close_note?: string | null; closed_by_name?: string | null; branch_id?: string | null;
  expected_breakdown?: { opening_cash?: number; cash_payments?: number; cash_expenses?: number } | null;
};
type Event = { id: string; type: string; amount: number; method: string; user_name: string; created_at: number; description?: string | null };
type Detail = { shift: Shift; expected_cash: number; difference_preview: number; events: Event[]; attendance: { name: string; kind: string; at: number; minutes: number | null }[] };

const METHODS = ['cash', 'card', 'instapay', 'wallet', 'other'];

export default function DashShifts() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const mem = useAuth((s) => currentMembership(s.me, s.shopId));
  const canOpen = mem?.role === 'owner' || mem?.perms?.orders === true;
  const canRead = mem?.role === 'owner' || mem?.perms?.finance_read === true || mem?.perms?.finance_manage === true;
  const [shift, setShift] = useState<Shift | null>(null);
  const [history, setHistory] = useState<Shift[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [opening, setOpening] = useState('0');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [lastClosed, setLastClosed] = useState<Shift | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cur = mem?.shop.currency || 'EGP';
  const fmt = (v: number | null | undefined) => money(lang, Number(v || 0), cur);

  const load = useCallback(async () => {
    const jobs: Promise<void>[] = [];
    if (canOpen) jobs.push(api<Shift | null>('/api/shop/finance/shift').then(setShift));
    if (canRead) jobs.push(api<Shift[]>('/api/shop/finance/shifts?limit=20').then(setHistory));
    await Promise.all(jobs);
    setLoaded(true);
  }, [canOpen, canRead]);

  useEffect(() => { load().catch(setError); }, [load]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  // المتوقع = العهدة + النقدي − المصروفات النقدية (نفس معادلة الخادم، للعرض قبل الإغلاق)
  const expected = shift ? Number(shift.opening_cash || 0) + Number(shift.totals?.cash || 0) - Number(shift.cash_expenses || 0) : 0;
  const countedNum = counted === '' ? null : Number(counted);
  const diff = countedNum === null ? null : Math.round((countedNum - expected) * 100) / 100;

  return (
    <div className="space-y-4 pb-20">
      <h1 className="text-2xl font-black">{ar ? 'الورديات والدرج' : 'Shifts & cash drawer'}</h1>
      {error != null && <Err error={error} />}

      {canOpen && (
        <section className="group-card space-y-3 p-5">
          <h2 className="text-lg font-bold">{ar ? 'ورديتي' : 'My shift'}</h2>
          {!loaded ? (
            <div className="space-y-2" aria-busy="true"><Skeleton className="h-4 w-40" /><Skeleton className="h-10 w-full max-w-xs" /></div>
          ) : !shift ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm">
                {ar ? 'العهدة الافتتاحية (عدّ فعلي)' : 'Opening float (counted)'}
                <Input type="number" min="0" step="0.01" value={opening} onChange={(e) => setOpening(e.target.value)} />
              </label>
              <Btn
                disabled={busy}
                onClick={() => act(async () => { setLastClosed(null); setShift(await api<Shift>('/api/shop/finance/shift/open', { method: 'POST', body: { opening_cash: opening } })); })}
              >
                {ar ? 'فتح وردية' : 'Open shift'}
              </Btn>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-stone-500">
                {ar ? 'مفتوحة بواسطة' : 'Opened by'} {shift.user_name} · {new Date(shift.opened_at).toLocaleString()}
              </p>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {[
                  ['opening', ar ? 'العهدة' : 'Opening', shift.opening_cash],
                  ['cash', ar ? 'نقدي محصّل' : 'Cash in', shift.totals?.cash || 0],
                  ['exp', ar ? 'مصروفات نقدية' : 'Cash out', shift.cash_expenses],
                  ['expected', ar ? 'المتوقع في الدرج' : 'Expected in drawer', expected],
                ].map(([key, label, value]) => (
                  <div className="rounded-xl bg-stone-50 p-3" key={String(key)}>
                    <p className="text-xs text-stone-500">{label as string}</p>
                    <p className="font-bold" dir="ltr">{fmt(value as number)}</p>
                  </div>
                ))}
              </div>
              <p className="text-sm" dir="ltr">
                {METHODS.filter((m) => m !== 'cash').map((m) => `${m}: ${fmt(shift.totals?.[m] || 0)}`).join(' · ')}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm">
                  {ar ? 'العدّ الفعلي في الدرج' : 'Counted cash'}
                  <Input type="number" min="0" step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} />
                </label>
                <label className="text-sm flex-1 min-w-48">
                  {ar ? 'سبب الفرق (اختياري)' : 'Reason for difference (optional)'}
                  <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
                </label>
                <Btn
                  disabled={busy || countedNum === null}
                  onClick={() => act(async () => {
                    if (!confirm(ar ? 'إغلاق الوردية نهائيًا؟' : 'Close this shift?')) return;
                    const closed = await api<Shift>('/api/shop/finance/shift/close', { method: 'POST', body: { counted_cash: counted, note } });
                    setLastClosed(closed); setCounted(''); setNote('');
                  })}
                >
                  {ar ? 'إغلاق الوردية' : 'Close shift'}
                </Btn>
              </div>
              {diff !== null && (
                <p className={`text-sm font-bold ${diff === 0 ? 'text-teal-700' : 'text-amber-700'}`}>
                  {ar ? 'الفرق المتوقع عند الإغلاق' : 'Difference if you close now'}: <span dir="ltr">{fmt(diff)}</span>
                </p>
              )}
            </div>
          )}
          {lastClosed && (
            <div className="rounded-xl bg-teal-50 p-3 text-sm font-bold">
              <p>
                {ar ? 'تقرير الإغلاق' : 'Closing report'}: {ar ? 'المتوقع' : 'Expected'} <span dir="ltr">{fmt(lastClosed.expected_cash)}</span>
                {' · '}{ar ? 'الفعلي' : 'Counted'} <span dir="ltr">{fmt(lastClosed.counted_cash)}</span>
                {' · '}{ar ? 'الفرق' : 'Difference'} <span dir="ltr">{fmt(lastClosed.difference)}</span>
              </p>
              {lastClosed.close_note && <p className="font-normal text-stone-600">{lastClosed.close_note}</p>}
            </div>
          )}
        </section>
      )}

      {canRead && (
        <section className="group-card space-y-2 p-5">
          <h2 className="text-lg font-bold">{ar ? 'سجل الورديات' : 'Shift history'}</h2>
          {!loaded && <Skeleton className="h-10 w-full" />}
          {loaded && history.length === 0 && <p className="text-sm text-stone-500">{ar ? 'لا توجد ورديات بعد.' : 'No shifts yet.'}</p>}
          {history.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2 border-t border-stone-100 py-2 text-sm">
              <span className="flex-1">
                {s.user_name} · {new Date(s.opened_at).toLocaleString()} ·{' '}
                {s.status === 'open' ? (ar ? 'مفتوحة' : 'Open') : (ar ? 'مقفولة' : 'Closed')}
                {s.status !== 'open' && (
                  <>
                    {' · '}{ar ? 'الفرق' : 'Difference'}{' '}
                    <span className={Number(s.difference || 0) === 0 ? 'text-teal-700' : 'text-amber-700'} dir="ltr">{fmt(s.difference)}</span>
                  </>
                )}
              </span>
              <Btn variant="soft" disabled={busy} onClick={() => act(async () => { setDetail(await api<Detail>(`/api/shop/finance/shifts/${s.id}`)); })}>
                {ar ? 'تفاصيل' : 'Details'}
              </Btn>
            </div>
          ))}
          {detail && (
            <div className="space-y-2 rounded-xl bg-stone-50 p-3 text-sm">
              <p className="font-bold">
                {detail.shift.user_name} · {ar ? 'المتوقع' : 'Expected'} <span dir="ltr">{fmt(detail.expected_cash)}</span>
                {detail.shift.status !== 'open' && (
                  <>
                    {' · '}{ar ? 'العدّ' : 'Counted'} <span dir="ltr">{fmt(detail.shift.counted_cash)}</span>
                    {' · '}{ar ? 'الفرق' : 'Difference'} <span dir="ltr">{fmt(detail.shift.difference)}</span>
                  </>
                )}
              </p>
              {detail.shift.expected_breakdown && (
                <p className="text-stone-600">
                  {ar ? 'تفصيل المتوقع' : 'Expected breakdown'}: {ar ? 'عهدة' : 'float'} <span dir="ltr">{fmt(detail.shift.expected_breakdown.opening_cash)}</span>
                  {' + '}{ar ? 'نقدي' : 'cash'} <span dir="ltr">{fmt(detail.shift.expected_breakdown.cash_payments)}</span>
                  {' − '}{ar ? 'مصروفات' : 'expenses'} <span dir="ltr">{fmt(detail.shift.expected_breakdown.cash_expenses)}</span>
                </p>
              )}
              <div>
                <p className="font-bold">{ar ? 'الحركات' : 'Transactions'} ({detail.events.length})</p>
                {detail.events.length === 0 && <p className="text-stone-500">{ar ? 'لا توجد حركات.' : 'No transactions.'}</p>}
                {detail.events.map((e) => (
                  <p key={e.id} className="text-stone-700">
                    {e.type === 'payment' ? (ar ? 'تحصيل' : 'Payment') : e.type === 'refund' ? (ar ? 'استرداد' : 'Refund') : (ar ? 'مصروف' : 'Expense')}
                    {' · '}<span dir="ltr">{fmt(e.amount)}</span> · {e.method} · {e.user_name}
                    {e.description ? ` · ${e.description}` : ''}
                  </p>
                ))}
              </div>
              <div>
                <p className="font-bold">{ar ? 'حضور الوردية' : 'Attendance in this shift'} ({detail.attendance.length})</p>
                {detail.attendance.length === 0 && <p className="text-stone-500">{ar ? 'مفيش تسجيل حضور في الوردية دي.' : 'No clock-ins recorded in this shift.'}</p>}
                {detail.attendance.map((a, i) => (
                  <p key={`${a.name}-${i}`} className="text-stone-700">
                    {a.name} · {a.kind === 'in' ? (ar ? 'دخول' : 'in') : (ar ? 'خروج' : 'out')} · {new Date(a.at).toLocaleTimeString()}
                    {a.minutes !== null ? ` · ${a.minutes} ${ar ? 'دقيقة' : 'min'}` : ''}
                  </p>
                ))}
              </div>
              <Btn variant="ghost" onClick={() => setDetail(null)}>{ar ? 'إغلاق التفاصيل' : 'Hide details'}</Btn>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
