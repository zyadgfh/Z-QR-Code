import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../../lib/api';
import { useAuth, currentMembership } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { Btn, Err, Input, Skeleton } from '../../components/ui';

/**
 * الحضور: كل موظف له كود قصير بيتطبع QR ويتعلّق على الكاشير. الكاشير بيمسحه
 * (أو بيكتبه) فيسجل دخول أو خروج، والتسجيل بيرتبط بورديته المفتوحة.
 * المالك بيشوف مين موجود دلوقتي وساعات الفترة.
 */
type StaffCard = { user_id: string; name: string; role: string; active: boolean; code: string; code_display: string; on_now: boolean; since: number | null; minutes: number };
type OnNow = { user_id: string; name: string; since: number; minutes: number; hours: number };
type SummaryRow = { user_id: string; name: string; sessions_count: number; minutes: number; hours: number; open: boolean };
type Summary = { from: string; to: string; staff: SummaryRow[]; totals: { staff: number; minutes: number; hours: number; open: number } };

function today() {
  return new Date().toISOString().slice(0, 10);
}
function daysAgo(n: number) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}

export default function DashAttendance() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const mem = useAuth((s) => currentMembership(s.me, s.shopId));
  const isOwner = mem?.role === 'owner';
  const canScan = isOwner || mem?.perms?.orders === true;
  const canRead = isOwner || mem?.perms?.finance_read === true || mem?.perms?.finance_manage === true;
  const [cards, setCards] = useState<StaffCard[]>([]);
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [onNow, setOnNow] = useState<OnNow[]>([]);
  const [code, setCode] = useState('');
  const [scanResult, setScanResult] = useState<{ name: string; kind: string; minutes: number | null } | null>(null);
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const jobs: Promise<void>[] = [];
    if (isOwner) {
      jobs.push(api<StaffCard[]>('/api/shop/attendance/staff').then(async (rows) => {
        setCards(rows);
        const images: Record<string, string> = {};
        for (const row of rows) {
          if (!row.code_display) continue;
          images[row.user_id] = await QRCode.toDataURL(row.code_display, { width: 220, margin: 1, color: { dark: '#1c1c1e' } });
        }
        setQrs(images);
      }));
    }
    if (canScan) jobs.push(api<{ on_now: OnNow[] }>('/api/shop/attendance/now').then((r) => setOnNow(r.on_now || [])));
    if (canRead) jobs.push(api<Summary>(`/api/shop/attendance/summary?from=${from}&to=${to}`).then(setSummary));
    await Promise.all(jobs);
    setLoaded(true);
  }, [isOwner, canScan, canRead, from, to]);

  useEffect(() => { load().catch(setError); }, [load]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const scan = () => act(async () => {
    const out = await api<{ staff: { name: string }; kind: string; minutes: number | null }>('/api/shop/attendance/scan', { method: 'POST', body: { code } });
    setScanResult({ name: out.staff.name, kind: out.kind, minutes: out.minutes });
    setCode('');
  });

  return (
    <div className="space-y-4 pb-20">
      <h1 className="text-2xl font-black">{ar ? 'حضور الموظفين' : 'Staff attendance'}</h1>
      {error != null && <Err error={error} />}

      {canScan && (
        <section className="group-card space-y-3 p-5">
          <h2 className="text-lg font-bold">{ar ? 'تسجيل دخول / خروج' : 'Clock in / clock out'}</h2>
          <p className="text-sm text-stone-500">
            {ar ? 'امسح كود الموظف أو اكتبه، واضغط تسجيل. التسجيل بيرتبط بورديتك المفتوحة.' : 'Scan or type the staff code. The entry is tied to your open shift.'}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm flex-1 min-w-56">
              {ar ? 'الكود' : 'Code'}
              <Input dir="ltr" autoFocus value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) scan(); }} placeholder="ZQR-XXXXXXXX" />
            </label>
            <Btn disabled={busy || !code.trim()} onClick={scan}>{ar ? 'تسجيل' : 'Record'}</Btn>
          </div>
          {scanResult && (
            <p className="rounded-xl bg-teal-50 p-3 text-sm font-bold">
              {scanResult.name} · {scanResult.kind === 'in' ? (ar ? 'دخول' : 'clocked in') : (ar ? 'خروج' : 'clocked out')}
              {scanResult.minutes !== null ? ` · ${scanResult.minutes} ${ar ? 'دقيقة' : 'min'}` : ''}
            </p>
          )}
        </section>
      )}

      {canScan && (
        <section className="group-card space-y-2 p-5">
          <h2 className="text-lg font-bold">{ar ? 'موجود دلوقتي' : 'On now'} ({onNow.length})</h2>
          {!loaded && <Skeleton className="h-10 w-full" />}
          {loaded && onNow.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش حد مسجل دخول دلوقتي.' : 'Nobody is clocked in right now.'}</p>}
          {onNow.map((row) => (
            <p key={row.user_id} className="text-sm">
              <span className="font-bold">{row.name}</span> · {ar ? 'من' : 'since'} {new Date(row.since).toLocaleTimeString()} · {row.minutes} {ar ? 'دقيقة' : 'min'}
            </p>
          ))}
          <Btn variant="ghost" disabled={busy} onClick={() => act(async () => {})}>{ar ? 'تحديث' : 'Refresh'}</Btn>
        </section>
      )}

      {isOwner && (
        <section className="group-card space-y-3 p-5">
          <h2 className="text-lg font-bold">{ar ? 'بطاقات الأكواد' : 'Staff code cards'}</h2>
          <p className="text-sm text-stone-500">
            {ar ? 'كل موظف بياخد كود ثابت. لو الكود اتسرّب أو الموظف مشي، اعمل كود جديد والقديم يبطل فورًا.' : 'Each staff member has a fixed code. If a code leaks or someone leaves, rotate it and the old one stops working.'}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((card) => (
              <div key={card.user_id} className="rounded-2xl border border-stone-100 p-3">
                <div className="flex items-center gap-3">
                  {qrs[card.user_id] ? <img src={qrs[card.user_id]} alt={card.code_display} className="h-20 w-20 rounded-lg" /> : <div className="h-20 w-20 rounded-lg bg-stone-100" />}
                  <div className="min-w-0">
                    <p className="truncate font-bold">{card.name}</p>
                    <p className="text-xs text-stone-500">{card.role}</p>
                    <p className="font-mono text-sm" dir="ltr">{card.code_display}</p>
                    <p className={`text-xs font-bold ${card.on_now ? 'text-teal-700' : 'text-stone-400'}`}>
                      {card.on_now ? (ar ? `موجود · ${card.minutes} دقيقة` : `on · ${card.minutes} min`) : (ar ? 'بره' : 'off')}
                    </p>
                  </div>
                </div>
                <Btn variant="soft" className="mt-2" disabled={busy} onClick={() => act(async () => { await api(`/api/shop/attendance/staff/${card.user_id}/code`, { method: 'POST', body: {} }); })}>
                  {ar ? 'كود جديد' : 'New code'}
                </Btn>
              </div>
            ))}
          </div>
          {loaded && cards.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش موظفين مسجلين.' : 'No staff yet.'}</p>}
        </section>
      )}

      {canRead && (
        <section className="group-card space-y-3 p-5">
          <h2 className="text-lg font-bold">{ar ? 'ساعات الفترة' : 'Hours in a period'}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{ar ? 'من' : 'From'}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="text-sm">{ar ? 'إلى' : 'To'}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <Btn variant="soft" disabled={busy} onClick={() => act(async () => {})}>{ar ? 'تحديث' : 'Refresh'}</Btn>
          </div>
          {summary && (
            <>
              <p className="text-sm text-stone-500">
                {ar ? 'الإجمالي' : 'Total'}: {summary.totals.hours} {ar ? 'ساعة' : 'hours'} · {summary.totals.staff} {ar ? 'موظف' : 'staff'}
                {summary.totals.open > 0 ? ` · ${summary.totals.open} ${ar ? 'لسه مسجل' : 'still clocked in'}` : ''}
              </p>
              {summary.staff.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش حضور في الفترة دي.' : 'No attendance in this period.'}</p>}
              {summary.staff.map((row) => (
                <div key={row.user_id} className="flex items-center justify-between border-t border-stone-100 py-2 text-sm">
                  <span className="font-bold">{row.name}{row.open ? (ar ? ' (داخل)' : ' (in)') : ''}</span>
                  <span dir="ltr">{row.hours} h · {row.sessions_count} {ar ? 'جلسة' : 'sessions'}</span>
                </div>
              ))}
            </>
          )}
        </section>
      )}
    </div>
  );
}
