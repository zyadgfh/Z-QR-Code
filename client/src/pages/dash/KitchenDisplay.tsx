import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { toast } from '../../lib/toast';
import { dashT, timeAgo } from '../../lib/i18n';
import { alertBeep, ensureAudio, isSoundEnabled, playAlertIfEnabled, setSoundEnabled } from '../../lib/sound';
import { useOrdersLive, type Order } from '../../hooks/useOrdersLive';
import { useAuth } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, AnimatedCheck, LivePulseDot, Spinner } from '../../components/ui';
import { BaristaReportButton, StaffAlertsBanner } from '../../components/StaffAlerts';

/**
 * شاشة التحضير والباريستا (KDS):
 *  - بطاقات كبيرة بخط واضح وتباين عالٍ وتحديث لحظي + صوت تنبيه تلقائي لكل طلب جديد أو مقبول للتحضير.
 *  - الباريستا يضغط «جاهز» عند انتهاء التحضير: الحالة تصبح جاهزة ويُنبه الويتر تلقائيًا لاستلامها.
 *  - زر نداء إضافي لإعادة تنبيه الويتر، وزر مباشر لإرسال ملاحظة/تنبيه للمدير أو الكاشير.
 */
export default function KitchenDisplay() {
  const { token, me, loadMe } = useAuth();
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const { orders, load, live } = useOrdersLive();
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const seenStatesRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (token && !me) void loadMe();
  }, [token, me, loadMe]);

  useEffect(() => {
    const sync = () => setSoundOn(isSoundEnabled());
    window.addEventListener('qm-sound-changed', sync);
    return () => window.removeEventListener('qm-sound-changed', sync);
  }, []);

  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(iv);
  }, []);

  const role = me?.memberships[0]?.role || 'barista';
  const isBarista = role === 'barista';
  const canAccept = role === 'owner' || role === 'cashier' || role === 'staff';
  const canSetReady = role !== 'waiter';
  const canDeliver = !isBarista;
  const canCallPickup = role === 'barista' || role === 'owner' || role === 'cashier' || role === 'staff';

  const active = useMemo(
    () =>
      (orders ?? []).filter((o) => {
        if (o.status === 'done' || o.status === 'cancelled') return false;
        // الباريستا يركز على الطلبات المقبولة قيد التحضير والطلبات الجاهزة بالبار
        if (isBarista && o.status === 'pending') return false;
        return true;
      }),
    [orders, isBarista]
  );

  const pendingCount = useMemo(() => active.filter((o) => o.status === 'pending').length, [active]);

  // تنبيه صوتي فوري لأي طلب جديد أو مقبول يدخل شاشة التحضير
  useEffect(() => {
    if (!orders) return;
    const nextSet = new Set<string>();
    let shouldChime = false;
    for (const o of active) {
      const key = `${o.id}:${o.status}`;
      nextSet.add(key);
      if (seenStatesRef.current && !seenStatesRef.current.has(key)) {
        shouldChime = true;
      }
    }
    seenStatesRef.current = nextSet;
    if (shouldChime) playAlertIfEnabled();
  }, [orders, active]);

  // صفير متكرر للطلبات الجديدة المعلقة لدى الكاشير/المدير
  useEffect(() => {
    if (!soundOn || !canAccept || pendingCount === 0) return;
    playAlertIfEnabled();
    const iv = setInterval(playAlertIfEnabled, 3500);
    return () => clearInterval(iv);
  }, [soundOn, canAccept, pendingCount]);

  if (!token) return <Navigate to="/login" replace />;
  const shopName = me?.memberships[0]?.shop.name || '';

  const toggleSound = () => {
    ensureAudio();
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) setTimeout(alertBeep, 120);
  };

  const accept = async (o: Order, eta: number) => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/accept`, { method: 'POST', body: { eta_minutes: eta } });
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const callPickup = async (o: Order) => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/call-pickup`, { method: 'POST' });
      toast(ar ? 'تم إرسال جرس نداء فوري للويتر والكاشير لاستلام الطلب' : 'Waiter & cashier notified immediately for pickup');
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const stage = async (o: Order, s: 'ready' | 'done') => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/stage`, { method: 'POST', body: { stage: s } });
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const ringButton = (o: Order) => (
    <button
      disabled={busyId === o.id}
      onClick={() => callPickup(o)}
      className={`flex w-full items-center justify-center gap-2 rounded-2xl py-2.5 text-sm font-extrabold transition active:scale-[0.98] disabled:opacity-50 ${
        o.pickup_called_at ? 'bg-white/15 text-emerald-200' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
      }`}
    >
      <AnimIcon name="bell" size={16} live={Boolean(o.pickup_called_at)} />
      <span>
        {o.pickup_called_at
          ? ar
            ? `إعادة نداء الاستلام${o.pickup_call_count && o.pickup_call_count > 1 ? ` (×${o.pickup_call_count})` : ''}`
            : `Ring Pickup Again${o.pickup_call_count && o.pickup_call_count > 1 ? ` (×${o.pickup_call_count})` : ''}`
          : ar
            ? 'نداء الويتر للاستلام'
            : 'Call the waiter'}
      </span>
    </button>
  );

  return (
    <div dir={ar ? 'rtl' : 'ltr'} className="min-h-screen bg-zinc-950 text-zinc-100 select-none">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-white/10 bg-zinc-950/85 px-5 py-3.5 backdrop-blur-xl">
        <LivePulseDot tone={live ? 'emerald' : 'amber'} size={12} />
        <h1 className="text-lg font-black tracking-tight">
          {shopName ? `${shopName} · ` : ''}
          {t('kdsTitle')}
        </h1>
        <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold tabular-nums">
          {active.length} {ar ? 'طلب نشط' : 'active'}
        </span>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <BaristaReportButton dark />
          <button
            onClick={toggleSound}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold transition ${
              soundOn ? 'bg-teal-600 text-white' : 'bg-white/10 text-zinc-300 hover:bg-white/15'
            }`}
          >
            <AnimIcon name={soundOn ? 'bell' : 'bell-off'} size={15} />
            <span>{soundOn ? t('muteSound') : t('enableSound')}</span>
          </button>
          {!isBarista && (
            <Link
              to="/dash"
              className="rounded-full bg-white/10 px-4 py-2 text-xs font-extrabold text-zinc-200 hover:bg-white/15"
            >
              {t('kdsExit')}
            </Link>
          )}
        </div>
      </header>

      {!isBarista && (
        <div className="px-5 pt-4">
          <StaffAlertsBanner onOrderUpdated={() => void load()} />
        </div>
      )}

      {!orders ? (
        <div className="grid place-items-center py-32">
          <Spinner />
        </div>
      ) : active.length === 0 ? (
        <div className="grid place-items-center py-36 text-center">
          <div>
            <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-emerald-500/15">
              <AnimatedCheck variant="stroke" tone="emerald" size={34} />
            </div>
            <p className="text-xl font-black text-zinc-300">{t('kdsEmpty')}</p>
            <p className="mt-1 text-sm text-zinc-500">
              {live ? (ar ? 'اتصال لحظي مباشر' : 'Live connected') : (ar ? 'جاري التحديث…' : 'Syncing…')}
            </p>
          </div>
        </div>
      ) : (
        <main className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {active.map((o) => {
            const ageMin = Math.floor((now - o.created_at) / 60000);
            const late = o.status !== 'ready' && ageMin >= (o.eta_minutes || 15);
            const ring =
              o.status === 'pending'
                ? 'border-red-500/70 bg-red-950/35'
                : o.status === 'ready'
                  ? 'border-emerald-500/60 bg-emerald-950/25'
                  : o.pickup_called_at
                    ? 'border-emerald-400/70 bg-emerald-950/30'
                    : late
                      ? 'border-amber-400/70 bg-amber-950/25'
                      : 'border-sky-500/40 bg-zinc-900';

            const badge =
              o.service === 'takeaway'
                ? (ar ? 'تيك أواي' : 'Takeaway')
                : o.service === 'delivery'
                  ? (ar ? 'توصيل' : 'Delivery')
                  : o.service === 'pos' && !o.table_number
                    ? (ar ? 'طلب كاشير' : 'Counter POS')
                    : `${ar ? 'ترابيزة' : 'Table'} ${o.table_number ?? '—'}`;

            return (
              <article key={o.id} className={`flex flex-col rounded-3xl border-2 p-5 shadow-2xl transition ${ring}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-2xl font-black tracking-tight">{badge}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-bold text-zinc-400">
                      <span className="font-mono">#{o.id.slice(-4)}</span>
                      <span>·</span>
                      <span>{timeAgo(lang, o.created_at, now)}</span>
                      {o.branch_name && <span className="rounded-full bg-white/10 px-2 py-0.5">{o.branch_name}</span>}
                      {o.pickup_called_at && o.status === 'preparing' && (
                        <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-emerald-500/25 px-2.5 py-0.5 text-emerald-200">
                          <AnimIcon name="bell" size={12} live />
                          <span>{ar ? 'تم نداء الويتر' : 'Pickup rung'}</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-black tabular-nums ${
                      late ? 'bg-amber-400 text-zinc-950' : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    {ageMin} {t('min')}
                  </span>
                </div>

                <ul className="my-4 flex-1 space-y-2 border-y border-white/10 py-3">
                  {o.items.map((it, i) => (
                    <li key={i} className="flex items-baseline gap-2.5 text-lg font-extrabold leading-snug">
                      <span className="inline-grid min-w-[2.1rem] place-items-center rounded-xl bg-white/15 px-2 py-0.5 font-black tabular-nums text-amber-300">
                        {it.qty}×
                      </span>
                      <div className="min-w-0 flex-1">
                        <div>{lang === 'en' && it.name_en ? it.name_en : it.name}</div>
                        {it.options.length > 0 && (
                          <div className="text-xs font-bold text-zinc-400">
                            {it.options.map((op) => op.option_name).join('، ')}
                          </div>
                        )}
                        {it.note && (
                          <div className="mt-1 inline-flex items-start gap-1 rounded-lg bg-amber-400/20 px-2 py-0.5 text-xs font-black text-amber-200">
                            <span>{it.note}</span>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>

                {o.note && (
                  <p className="mb-3 flex items-start gap-2 rounded-2xl bg-amber-400/15 px-3.5 py-2.5 text-sm font-bold text-amber-200">
                    <AnimIcon name="pencil" size={16} className="mt-0.5 shrink-0" />
                    <span>{o.note}</span>
                  </p>
                )}

                {o.status === 'pending' && canAccept && (
                  <div>
                    <div className="mb-1.5 text-xs font-extrabold text-zinc-400">{t('kdsAcceptIn')}</div>
                    <div className="grid grid-cols-4 gap-2">
                      {[10, 15, 20, 30].map((m) => (
                        <button
                          key={m}
                          disabled={busyId === o.id}
                          onClick={() => accept(o, m)}
                          className="rounded-2xl bg-teal-600 py-3.5 text-base font-black text-white shadow-lg transition active:scale-95 disabled:opacity-50"
                        >
                          {m}
                          <span className="block text-[10px] font-bold opacity-80">{t('min')}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {o.status === 'preparing' && (
                  <div className="space-y-2">
                    {canSetReady && (
                      <button
                        disabled={busyId === o.id}
                        onClick={() => stage(o, 'ready')}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-4 text-lg font-black text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <AnimatedCheck variant="stroke" tone="white" size={22} />
                        <span>{ar ? 'جاهز — نادِّ الويتر' : 'Ready — call the waiter'}</span>
                      </button>
                    )}
                    {canCallPickup && ringButton(o)}
                  </div>
                )}

                {o.status === 'ready' && (
                  <div className="space-y-2">
                    {canDeliver ? (
                      <button
                        disabled={busyId === o.id}
                        onClick={() => stage(o, 'done')}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 py-4 text-lg font-black text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <AnimatedCheck variant="stroke" tone="white" size={22} />
                        <span>{t('delivered')}</span>
                      </button>
                    ) : (
                      <div className="rounded-2xl bg-emerald-500/15 py-3 text-center text-sm font-extrabold text-emerald-300">
                        {ar ? 'جاهز — في انتظار الويتر يستلمه' : 'Ready — waiting for the waiter'}
                      </div>
                    )}
                    {!canDeliver && canCallPickup && ringButton(o)}
                  </div>
                )}
              </article>
            );
          })}
        </main>
      )}
    </div>
  );
}
