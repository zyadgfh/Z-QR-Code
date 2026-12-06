import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { dashT } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { ensureAudio, playAlertIfEnabled } from '../lib/sound';
import { AnimIcon } from './ui';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useShopSignal } from '../lib/signal';

/**
 * محادثات الترابيزات (نداء الويتر نصيًا) — بانر أعلى لوحة الطلبات:
 * جلسة مفتوحة لكل ترابيزة تعيش الزيارة (طلبات متعددة)، وبعد محاسبة الزبون
 * ومغادرته يغلقها الكاشير فتُحذف نهائيًا وتبدأ المحادثة التالية جلسة جديدة.
 */
type Session = {
  id: string;
  table_number: number;
  status: string;
  order_ids: string[];
  message_count: number;
  created_at: number;
  last_message_at: number;
  last_message?: { sender: 'customer' | 'staff'; body: string; created_at: number } | null;
  unread_staff?: number;
};
type Msg = { id: string; sender: 'customer' | 'staff'; body: string; created_at: number };

export default function ChatSessions() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Record<string, Msg[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const sinceRef = useRef<Record<string, number>>({});
  const seenStampRef = useRef<Map<string, string>>(new Map());
  const expandedRef = useRef<string | null>(null);
  expandedRef.current = expanded;

  const load = useCallback(async () => {
    try {
      const d = await api<Session[]>('/api/shop/chats');
      setSessions(d);
      let shouldBeep = false;
      const nextMap = new Map<string, string>();
      for (const s of d) {
        const stamp = `${s.unread_staff || 0}:${s.last_message?.sender === 'customer' ? s.last_message.created_at : 0}`;
        const prev = seenStampRef.current.get(s.id);
        nextMap.set(s.id, stamp);
        if ((s.unread_staff || 0) > 0 && prev !== stamp) {
          shouldBeep = true;
        } else if (prev === undefined && s.last_message?.sender === 'customer') {
          shouldBeep = true;
        }
      }
      seenStampRef.current = nextMap;
      if (shouldBeep) playAlertIfEnabled();
      setError(null);
      // تحديث المحادثة المفتوحة فورًا
      const id = expandedRef.current;
      if (id && d.some((s) => s.id === id)) loadMessages(id);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  const loadMessages = useCallback(async (id: string) => {
    try {
      const d = await api<{ session: Session; messages: Msg[] }>(`/api/shop/chats/${id}/messages?since=${sinceRef.current[id] || 0}`);
      setMsgs((m) => ({
        ...m,
        [id]: [...(m[id] || []), ...d.messages.filter((x) => !(m[id] || []).some((y) => y.id === x.id))].slice(-200),
      }));
      if (d.messages.length) sinceRef.current[id] = d.messages[d.messages.length - 1].created_at;
      api(`/api/shop/chats/${id}/seen`, { method: 'POST' }).catch(() => {});
    } catch {
      /* صامت */
    }
  }, []);

  // إشارة لحظية من Firestore؛ والاستطلاع احتياطي كل 30 ثانية لما تكون شغالة
  const stopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  const msgStopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  const live = useShopSignal('chat', () => void load());
  const liveRef = useLiveRef(live, () => {
    stopRef.current?.reschedule();
    msgStopRef.current?.reschedule();
  });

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

  // المحادثة المفتوحة: الإشارة بتحمّل رسايلها مع load، فالاستطلاع هنا احتياطي بس والإشارة شغالة
  useEffect(() => {
    if (!expanded) return;
    loadMessages(expanded);
    const stop = visibleInterval(() => loadMessages(expanded), () => pollMs(liveRef.current, 3000));
    msgStopRef.current = stop;
    return () => {
      stop();
      msgStopRef.current = null;
    };
  }, [expanded, loadMessages, liveRef]);

  if (!sessions || (!sessions.length && !error)) return null;

  const reply = async (id: string) => {
    const body = (drafts[id] || '').trim();
    if (!body) return;
    try {
      await api(`/api/shop/chats/${id}/reply`, { method: 'POST', body: { body } });
      setDrafts((d) => ({ ...d, [id]: '' }));
      await loadMessages(id);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const close = async (id: string) => {
    try {
      await api(`/api/shop/chats/${id}/close`, { method: 'POST' });
      setExpanded((e) => (e === id ? null : e));
      setMsgs((m) => ({ ...m, [id]: [] }));
      sinceRef.current[id] = 0;
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="rounded-[22px] border border-amber-200 bg-amber-50 p-4 shadow-apple">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-amber-900">
        <AnimIcon name="chat" size={16} />
        <span>{lang === 'ar' ? 'محادثات الترابيزات' : 'Table chats'}</span>
        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-black text-amber-900">{sessions.length}</span>
      </h2>
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}
      {sessions.length === 0 && !error && (
        <p className="text-xs font-bold text-amber-700/70">{lang === 'ar' ? 'مفيش محادثات مفتوحة دلوقتي' : 'No open chats'}</p>
      )}
      <div className="space-y-2">
        {sessions.map((s) => {
          const isOpen = expanded === s.id;
          return (
            <div key={s.id} className="rounded-2xl bg-white shadow-sm">
              <button
                onClick={() => setExpanded(isOpen ? null : s.id)}
                className="flex w-full flex-wrap items-center gap-2 p-3 text-start"
              >
                <span className="rounded-xl bg-amber-100 px-2.5 py-1 text-sm font-extrabold text-amber-900">
                  {lang === 'ar' ? `ترابيزة ${s.table_number}` : `Table ${s.table_number}`}
                </span>
                {s.unread_staff ? (
                  <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-black text-white">{s.unread_staff}</span>
                ) : null}
                <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-xs font-bold text-stone-500">
                  {s.last_message ? (
                    <>
                      <AnimIcon name={s.last_message.sender === 'customer' ? 'user' : 'monitor'} size={13} />
                      <span className="truncate">{s.last_message.body}</span>
                    </>
                  ) : (
                    '…'
                  )}
                </span>
                <span className="text-[11px] font-bold text-stone-400">
                  {new Date(s.last_message_at || s.created_at).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
                </span>
                {s.order_ids.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700">
                    <AnimIcon name="receipt" size={12} />
                    <span>{s.order_ids.length}</span>
                  </span>
                )}
              </button>

              {isOpen && (
                <div className="border-t border-stone-100 p-3">
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {(msgs[s.id] || []).map((m) => (
                      <div key={m.id} className={`flex ${m.sender === 'customer' ? 'justify-start' : 'justify-end'}`}>
                        <div
                          className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm font-semibold leading-relaxed ${
                            m.sender === 'customer' ? 'bg-[#f5f5f7] text-stone-800' : 'bg-teal-700 text-white'
                          }`}
                        >
                          <p dir="auto" className="whitespace-pre-wrap break-words">{m.body}</p>
                          <p className={`mt-0.5 text-[10px] font-bold ${m.sender === 'customer' ? 'text-stone-400' : 'text-teal-100'}`}>
                            {new Date(m.created_at).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      value={drafts[s.id] || ''}
                      onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: e.target.value.slice(0, 500) }))}
                      onKeyDown={(e) => e.key === 'Enter' && reply(s.id)}
                      placeholder={t('chatReplyPh')}
                      className="flex-1 rounded-full border border-stone-200 px-4 py-2 text-sm outline-none focus:border-amber-500"
                      dir="auto"
                    />
                    <button
                      onClick={() => reply(s.id)}
                      className="rounded-full bg-amber-500 px-4 py-2 text-sm font-extrabold text-white transition active:scale-90"
                    >
                      {t('chatSend')}
                    </button>
                    <button
                      onClick={() => close(s.id)}
                      title={t('chatCloseDesc')}
                      className="rounded-full bg-red-50 px-3.5 py-2 text-xs font-extrabold text-red-600 transition active:scale-90"
                    >
                      {t('chatCloseBtn')}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10px] font-bold text-stone-400">{t('chatCloseDesc')}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
