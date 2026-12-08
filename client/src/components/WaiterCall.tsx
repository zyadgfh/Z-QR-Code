import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { readClientToken, saveClientToken } from '../lib/clientSession';
import { Lang, custT } from '../lib/i18n';
import { ensureAudio, playAlertIfEnabled } from '../lib/sound';
import { AnimIcon, AnimatedCheck } from './ui';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useSignal } from '../lib/signal';

/**
 * نداء الويتر بضغطة واحدة — زر مستقل عن المحادثة:
 * idle: زر جرس الخدمة → الضغط يرسل النداء للكاشير.
 * pending: «وصل طلبك للكاشير — الويتر قادم…» مع إمكانية الإلغاء.
 * on_the_way: «الويتر قادم إليك، شكرًا لصبرك» حتى يضغط الويتر «تم».
 */
type Call = { id: string; table_number: number; status: 'pending' | 'on_the_way' };

export default function WaiterCall({ slug, table, lang, bottomClass = 'bottom-20', side = 'end' }: { slug: string; table: number; lang: Lang; bottomClass?: string; side?: 'start' | 'end' }) {
  const sideStyle = side === 'start' ? { insetInlineStart: '0.5rem' } : { insetInlineEnd: '1rem' };
  const t = custT(lang);
  const [call, setCall] = useState<Call | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef(false);
  const callTokenRef = useRef<string | null>(null);
  // false when another phone at this table made the call: only that phone can cancel it
  const [canCancel, setCanCancel] = useState(true);

  useEffect(() => {
    callTokenRef.current = readClientToken('waiter', `${slug}:${table}`);
  }, [slug, table]);

  const prevStatusRef = useRef<Call['status'] | null>(null);

  const poll = useCallback(async () => {
    try {
      const d = await api<{ call: Call | null; signal?: string }>(`/api/public/shops/${slug}/waiter-call?table=${table}`);
      if (d.signal) setSignalId(d.signal);
      if (prevStatusRef.current === 'pending' && d.call?.status === 'on_the_way') {
        playAlertIfEnabled();
      }
      prevStatusRef.current = d.call?.status || null;
      setCall(d.call);
      setError(null);
    } catch {
      /* صامت — المحاولة التالية */
    }
  }, [slug, table]);

  // إشارة الترابيزة اللحظية: "الويتر جاي" بتظهر فورًا، والاستطلاع احتياطي كل 30 ثانية
  const [signalId, setSignalId] = useState<string | null>(null);
  const stopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  // بنسمع بس والنداء شغال (مستني الويتر)، فتصفّح المنيو مابيحمّلش مكتبة Firebase
  const live = useSignal(call ? signalId : null, () => void poll());
  const liveRef = useLiveRef(live, () => stopRef.current?.reschedule());

  useEffect(() => {
    if (!table) return;
    if (!loaded.current) {
      loaded.current = true;
      poll();
    }
    const stop = visibleInterval(poll, () => pollMs(liveRef.current, 7000));
    stopRef.current = stop;
    return () => {
      stop();
      stopRef.current = null;
    };
  }, [poll, table, liveRef]);

  const send = async () => {
    if (busy || call) return;
    ensureAudio();
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ call: Call; client_token?: string | null; can_cancel?: boolean }>(`/api/public/shops/${encodeURIComponent(slug)}/waiter-call`, { method: 'POST', clientToken: callTokenRef.current, body: { table } });
      setCanCancel(d.can_cancel !== false);
      if (d.client_token) {
        callTokenRef.current = d.client_token;
        saveClientToken('waiter', `${slug}:${table}`, d.client_token);
      }
      setCall(d.call);
    } catch (e: any) {
      setError(e.message || t('callFail'));
    }
    setBusy(false);
  };

  const cancel = async () => {
    if (!call || busy) return;
    setBusy(true);
    try {
      await api(`/api/public/shops/${slug}/waiter-call/${call.id}/cancel`, { method: 'POST', clientToken: callTokenRef.current });
      setCall(null);
    } catch {
      setCall(null);
    }
    setBusy(false);
  };

  if (!table) return null;

  // حالة نشطة: بطاقة حالة بدل الزر
  if (call) {
    return (
      <div className={`no-print fixed z-40 w-[calc(100%-2rem)] max-w-xs ${bottomClass}`} style={sideStyle}>
        {call.status === 'on_the_way' ? (
          <div className="rounded-[20px] border border-teal-200 bg-teal-50 px-4 py-3 shadow-apple">
            <p className="inline-flex items-center gap-2 text-sm font-extrabold text-teal-800" dir="auto">
              <AnimatedCheck variant="badge" tone="teal" size={20} />
              <span>{t('callComing')}</span>
            </p>
          </div>
        ) : (
          <div className="rounded-[20px] border border-amber-200 bg-amber-50 px-4 py-3 shadow-apple">
            <p className="inline-flex items-center gap-2 text-sm font-extrabold text-amber-800" dir="auto">
              <AnimIcon name="hourglass" size={16} live />
              <span>{t('callSent')}</span>
            </p>
            <div className="mt-1 flex items-center justify-between">
              {canCancel && callTokenRef.current ? (
                <button onClick={cancel} disabled={busy} className="text-[11px] font-bold text-stone-400 underline">
                  {t('callCancel')}
                </button>
              ) : <span />}
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-300 border-t-amber-600" />
            </div>
          </div>
        )}
      </div>
    );
  }

  // idle: الزر الدائري
  return (
    <div className={`no-print fixed z-40 ${bottomClass}`} style={sideStyle}>
      <button
        onClick={send}
        disabled={busy}
        aria-label={t('callWaiter')}
        className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-600 text-2xl text-white shadow-apple transition active:scale-90 disabled:opacity-60"
      >
        {busy ? (
          <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
        ) : (
          <AnimIcon name="waiter" size={24} />
        )}
      </button>
      {error && (
        <p className="mt-1.5 w-40 rounded-xl bg-red-50 px-2 py-1.5 text-center text-[10px] font-bold text-red-700">{error}</p>
      )}
    </div>
  );
}
