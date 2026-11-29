import { useEffect, useRef, useState } from 'react';
import type { Room } from 'livekit-client';
import { api } from '../lib/api';
import { dashT } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { connectVoice } from '../lib/voice';
import { alertBeep, ensureAudio } from '../lib/sound';

/**
 * نداءات النادل الصوتية (LiveKit) — بانر أعلى لوحة الطلبات:
 * نداءات معلّقة تُحدَّث كل 12 ثانية + صفير عند نداء جديد،
 * والرد يفتح اتصال صوتي حي مع الزبون عبر المتصفح.
 */
type Call = {
  id: string;
  room: string;
  table_number: number | null;
  order_id: string | null;
  status: 'pending' | 'answered';
  created_at: number;
};

export default function VoiceCalls() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [enabled, setEnabled] = useState(false);
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // الاتصال الصوتي الجاري من هذه اللوحة
  const roomRef = useRef<Room | null>(null);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const pendingRef = useRef<number>(0);

  useEffect(() => {
    let alive = true;
    api<{ enabled: boolean }>('/api/public/voice/config')
      .then((d) => alive && setEnabled(Boolean(d.enabled)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      try {
        const d = await api<Call[]>('/api/shop/calls');
        if (!alive) return;
        setCalls(d);
        const pending = d.filter((c) => c.status === 'pending').length;
        // صفير عند نداء جديد بعد أول تحميل + تفعيل الصوت بأول لمسة
        if (pending > 0 && pending > pendingRef.current) {
          ensureAudio();
          alertBeep();
        }
        pendingRef.current = pending;
        setError(null);
      } catch (e: any) {
        if (alive) setError(e.message);
      }
    };
    load();
    const poll = setInterval(load, 12000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [enabled]);

  // تنظيف: مغادرة الصفحة تقطع الاتصال
  useEffect(
    () => () => {
      roomRef.current?.disconnect().catch(() => {});
    },
    []
  );

  if (!enabled || !calls || (!calls.length && !error)) return null;

  const answer = async (c: Call) => {
    setAnswering(c.id);
    setError(null);
    try {
      const d = await api<{ id: string; room: string; token: string; ws_url: string }>(`/api/shop/calls/${c.id}/answer`, { method: 'POST' });
      const room = await connectVoice(d.ws_url, d.token, {
        onDisconnected: () => {
          roomRef.current = null;
          setLiveId(null);
        },
      });
      roomRef.current = room;
      setLiveId(c.id);
      setCalls((list) => (list || []).map((x) => (x.id === c.id ? { ...x, status: 'answered' } : x)));
    } catch (e: any) {
      setError(e.message);
    }
    setAnswering(null);
  };

  const hangup = async (c: Call) => {
    try {
      await roomRef.current?.disconnect();
    } catch { /* مقفول */ }
    roomRef.current = null;
    setLiveId(null);
    api(`/api/shop/calls/${c.id}/close`, { method: 'POST' }).catch(() => {});
    setCalls((list) => (list || []).map((x) => (x.id === c.id ? { ...x, status: 'closed' as any } : x)));
  };

  const active = calls.filter((c) => c.status !== ('closed' as any));

  return (
    <div className="rounded-[22px] border border-amber-200 bg-amber-50 p-4 shadow-apple">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-amber-900">
        🙋 {lang === 'ar' ? 'نداءات الترابيزات الصوتية' : 'Table voice calls'}
      </h2>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}
      {active.length === 0 && !error && (
        <p className="text-xs font-bold text-amber-700/70">{lang === 'ar' ? 'لا توجد نداءات نشطة الآن' : 'No active calls'}</p>
      )}
      <div className="space-y-2">
        {active.map((c) => {
          const isLive = liveId === c.id;
          return (
            <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-sm">
              <span className="text-sm font-extrabold text-stone-800">
                {c.table_number ? (lang === 'ar' ? `ترابيزة ${c.table_number}` : `Table ${c.table_number}`) : lang === 'ar' ? 'نداء' : 'Call'}
              </span>
              <span className="text-[11px] font-bold text-stone-400">
                {new Date(c.created_at).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
              </span>
              {isLive ? (
                <>
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-500 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-teal-600" />
                  </span>
                  <span className="text-xs font-extrabold text-teal-700">{lang === 'ar' ? 'متصل الآن 🔊' : 'Live 🔊'}</span>
                  <button onClick={() => hangup(c)} className="ms-auto rounded-2xl bg-red-50 px-4 py-1.5 text-xs font-extrabold text-red-600">
                    {lang === 'ar' ? 'إنهاء' : 'Hang up'}
                  </button>
                </>
              ) : c.status === 'answered' ? (
                <span className="ms-auto text-xs font-bold text-stone-400">{lang === 'ar' ? 'تم الرد' : 'Answered'}</span>
              ) : (
                <button
                  onClick={() => answer(c)}
                  disabled={answering === c.id}
                  className="ms-auto rounded-2xl bg-teal-700 px-4 py-1.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                >
                  {answering === c.id ? '…' : lang === 'ar' ? 'رد 🔊' : 'Answer 🔊'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
