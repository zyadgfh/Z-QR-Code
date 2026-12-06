import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { dashT, timeAgo } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { ensureAudio, playAlertIfEnabled } from '../lib/sound';
import { AnimIcon, AnimatedCheck } from './ui';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useShopSignal } from '../lib/signal';

/**
 * نداءات الويتر بضغطة واحدة — بانر أعلى لوحة الطلبات:
 * «طاولة 7 تطلب الويتر» مع زر «قادم إليك» (الزبون يرى رسالة الطمأنة فورًا)
 * ثم «تم» لإتمام الخدمة وحذف النداء نهائيًا. صفير عند نداء جديد.
 */
type WCall = { id: string; table_number: number; status: 'pending' | 'on_the_way'; created_at: number; acknowledged_at: number | null };

export default function WaiterCalls() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [calls, setCalls] = useState<WCall[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const seenPendingRef = useRef<Set<string>>(new Set());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(tick);
  }, []);

  const load = useCallback(async () => {
    try {
      const d = await api<WCall[]>('/api/shop/waiter-calls');
      setCalls(d);
      let shouldBeep = false;
      const nextPending = new Set<string>();
      for (const c of d) {
        if (c.status === 'pending') {
          nextPending.add(c.id);
          if (!seenPendingRef.current.has(c.id)) shouldBeep = true;
        }
      }
      seenPendingRef.current = nextPending;
      if (shouldBeep) playAlertIfEnabled();
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  // إشارة لحظية من Firestore؛ والاستطلاع احتياطي كل 30 ثانية لما تكون شغالة
  const stopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  const live = useShopSignal('waiter', () => void load());
  const liveRef = useLiveRef(live, () => stopRef.current?.reschedule());

  useEffect(() => {
    load();
    const stop = visibleInterval(load, () => pollMs(liveRef.current, 5000), { hiddenMs: () => (liveRef.current ? null : 30000) });
    stopRef.current = stop;
    const onLive = () => { void load(); };
    window.addEventListener('qm-shop-changed', onLive);
    return () => {
      stop();
      stopRef.current = null;
      window.removeEventListener('qm-shop-changed', onLive);
    };
  }, [load, liveRef]);

  // تكرار النغمة ما دام هناك نداء ويتر في انتظار الرد
  useEffect(() => {
    if (!calls || !calls.some((c) => c.status === 'pending')) return;
    const iv = setInterval(playAlertIfEnabled, 4500);
    return () => clearInterval(iv);
  }, [calls]);

  if (!calls || (!calls.length && !error)) return null;

  const act = async (c: WCall, action: 'acknowledge' | 'complete') => {
    setBusy(c.id + action);
    setError(null);
    try {
      await api(`/api/shop/waiter-calls/${c.id}/${action}`, { method: 'POST' });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(null);
  };

  return (
    <div className="rounded-[22px] border border-amber-200 bg-amber-50 p-4 shadow-apple">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-amber-900">
        <AnimIcon name="waiter" size={16} live={calls.some((c) => c.status === 'pending')} />
        <span>{t('waiterTitle')}</span>
        {calls.filter((c) => c.status === 'pending').length > 0 && (
          <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-black text-white">
            {calls.filter((c) => c.status === 'pending').length}
          </span>
        )}
      </h2>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}
      <div className="space-y-2">
        {calls.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-sm">
            <span className={`rounded-xl px-2.5 py-1 text-sm font-extrabold ${c.status === 'pending' ? 'animate-pulse bg-amber-100 text-amber-900' : 'bg-teal-50 text-teal-800'}`}>
              {lang === 'ar' ? `ترابيزة ${c.table_number}` : `Table ${c.table_number}`}
            </span>
            {c.status === 'pending' ? (
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-800">
                <AnimIcon name="waiter" size={14} live />
                <span>{t('waiterPending')}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-teal-700">
                <AnimIcon name="footprints" size={14} />
                <span>{t('waiterComing')}</span>
              </span>
            )}
            <span className="text-[11px] font-bold text-stone-400">{timeAgo(lang, c.created_at, now)}</span>
            {c.status === 'pending' ? (
              <button
                onClick={() => act(c, 'acknowledge')}
                disabled={busy === c.id + 'acknowledge'}
                className="ms-auto inline-flex items-center gap-1.5 rounded-2xl bg-teal-700 px-4 py-1.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
              >
                {busy === c.id + 'acknowledge' ? (
                  '…'
                ) : (
                  <>
                    <AnimatedCheck variant="stroke" size={14} />
                    <span>{t('waiterAckBtn')}</span>
                  </>
                )}
              </button>
            ) : (
              <button
                onClick={() => act(c, 'complete')}
                disabled={busy === c.id + 'complete'}
                className="ms-auto inline-flex items-center gap-1.5 rounded-2xl bg-stone-100 px-4 py-1.5 text-xs font-extrabold text-stone-600 transition active:scale-95 disabled:opacity-50"
              >
                {busy === c.id + 'complete' ? (
                  '…'
                ) : (
                  <>
                    <AnimatedCheck variant="stroke" size={14} />
                    <span>{t('waiterDoneBtn')}</span>
                  </>
                )}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
