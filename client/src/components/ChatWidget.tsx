import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../lib/api';
import { readClientToken, saveClientToken } from '../lib/clientSession';
import { Lang, custT } from '../lib/i18n';
import { mergeChatMessages, nextChatSince } from '../lib/chatSync.mjs';
import { ensureAudio, playAlertIfEnabled } from '../lib/sound';
import { AnimIcon, AnimatedCross } from './ui';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useSignal } from '../lib/signal';

/**
 * نداء الويتر — محادثة نصية حية مع الكاشير عبر المتصفح (بدون مكالمة):
 * زر عائم يفتح لوحة محادثة بالترابيزة. الجلسة لكل ترابيزة تعيش الزيارة
 * كاملة (طلبات متعددة)، وبعد محاسبة الزبون يغلقها الكاشير فتُحذف وتبدأ
 * جلسة جديدة تلقائيًا. التحديث بنمط التطبيق نفسه: استقصاء ذكي بالـ since.
 */
type Msg = { id: string; sender: 'customer' | 'staff'; body: string; created_at: number };
type Session = { id: string; table_number: number; status: 'open' | 'closed'; order_ids: string[] };

/**
 * side 'start' puts the button on the photo side of the menu rows, so it never
 * covers the add (+) buttons, which sit on the end side.
 */
export default function ChatWidget({ slug, table, orderId, lang, side = 'end', bottomClass = 'bottom-4', panelBottomClass = 'bottom-20', openSignal = 0 }: { slug: string; table: number; orderId?: string; lang: Lang; side?: 'start' | 'end'; bottomClass?: string; panelBottomClass?: string; openSignal?: number }) {
  const sideStyle = side === 'start' ? { insetInlineStart: '0.5rem' } : { insetInlineEnd: '1rem' };
  const t = custT(lang);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const headingId = useId();
  const reduced = useReducedMotion();
  const sinceRef = useRef(0);
  // فتح المحادثة من زر خارجي في صفحة الطلب
  useEffect(() => {
    if (openSignal > 0) setOpen(true);
  }, [openSignal]);
  const sessionIdRef = useRef<string | null>(null);
  const scopeRef = useRef<object>({});
  const inFlightRef = useRef<object | null>(null);
  const openRef = useRef(false);
  const seenIdsRef = useRef(new Set<string>());
  const chatTokenRef = useRef<string | null>(null);

  openRef.current = open;

  const scrollDown = () => {
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  // إعادة ضبط الحالة عند تغيير المحل أو الطاولة، وتجاهل ردود النطاق السابق.
  useEffect(() => {
    const scope = {};
    scopeRef.current = scope;
    sinceRef.current = 0;
    sessionIdRef.current = null;
    chatTokenRef.current = readClientToken('chat', `${slug}:${table}`);
    seenIdsRef.current.clear();
    setSession(null);
    setMessages([]);
    setUnread(0);
    setDraft('');
    setSending(false);
    setError(null);
    return () => { if (scopeRef.current === scope) scopeRef.current = {}; };
  }, [slug, table]);

  // لا تتداخل الاستقصاءات؛ إعادة قراءة آخر مللي ثانية تمنع ضياع رسائل بالطابع نفسه.
  const poll = useCallback(async () => {
    const scope = scopeRef.current;
    if (inFlightRef.current === scope) return;
    inFlightRef.current = scope;
    try {
      const getMessages = (since: number) => api<{ session: Session | null; client_token?: string | null; messages: Msg[]; signal?: string }>(
        `/api/public/shops/${encodeURIComponent(slug)}/chat?table=${table}&since=${since}`,
        { clientToken: chatTokenRef.current }
      );
      let d = await getMessages(nextChatSince(sinceRef.current));
      if (scopeRef.current !== scope) return;
      if (d.signal) setSignalId(d.signal);
      if (d.client_token) {
        chatTokenRef.current = d.client_token;
        saveClientToken('chat', `${slug}:${table}`, d.client_token);
      }
      // no session yet: this device has not sent a message (or staff closed it)
      if (!d.session) {
        if (sessionIdRef.current !== null) {
          sessionIdRef.current = null;
          sinceRef.current = 0;
          seenIdsRef.current.clear();
          setMessages([]);
        }
        setSession(null);
        return;
      }
      const changed = sessionIdRef.current !== null && sessionIdRef.current !== d.session.id;
      if (changed) {
        d = await getMessages(0);
        if (scopeRef.current !== scope) return;
        sinceRef.current = 0;
        seenIdsRef.current.clear();
        setUnread(0);
      }
      sessionIdRef.current = d.session!.id;
      setSession(d.session);
      setMessages((messages) => mergeChatMessages(messages, d.messages, changed));
      if (d.messages.length) {
        const hadInitialLoad = sinceRef.current > 0;
        const seen = seenIdsRef.current;
        const unseenStaff = d.messages.filter((message) => message.sender === 'staff' && !seen.has(message.id));
        d.messages.forEach((message) => seen.add(message.id));
        while (seen.size > 1000) seen.delete(seen.values().next().value!);
        sinceRef.current = Math.max(sinceRef.current, ...d.messages.map((message) => message.created_at));
        if (unseenStaff.length && hadInitialLoad) playAlertIfEnabled();
        if (!openRef.current && unseenStaff.length) setUnread((count) => count + unseenStaff.length);
        scrollDown();
      }
    } catch {
      /* صامت — المحاولة التالية */
    } finally {
      if (inFlightRef.current === scope) inFlightRef.current = null;
    }
  }, [slug, table]);

  // إشارة الترابيزة اللحظية من Firestore: الرسالة بتوصل فورًا، والاستطلاع احتياطي كل 30 ثانية
  const [signalId, setSignalId] = useState<string | null>(null);
  const stopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  // المكتبة بتتحمّل بس لما يكون فيه محادثة فعلًا، فتصفّح المنيو بيفضل خفيف
  const live = useSignal(session ? signalId : null, () => void poll());
  const liveRef = useLiveRef(live, () => stopRef.current?.reschedule());

  useEffect(() => {
    poll();
    const stop = visibleInterval(poll, () => pollMs(liveRef.current, open ? 3000 : 8000));
    stopRef.current = stop;
    return () => {
      stop();
      stopRef.current = null;
    };
  }, [poll, open, liveRef]);

  // فتح اللوحة يصفّر غير المقروء ويسحب الرسائل فورًا
  const toggle = async () => {
    const next = !open;
    openRef.current = next;
    setOpen(next);
    if (next) {
      setUnread(0);
      await poll();
      scrollDown();
    }
  };

  const closeChat = () => {
    openRef.current = false;
    setOpen(false);
    triggerRef.current?.focus();
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    const scope = scopeRef.current;
    setSending(true);
    setError(null);
    try {
      const sent = await api<{ client_token?: string | null }>(`/api/public/shops/${encodeURIComponent(slug)}/chat/messages`, {
        method: 'POST',
        clientToken: chatTokenRef.current,
        body: { table, body, order_id: orderId || undefined },
      });
      if (scopeRef.current !== scope) return;
      // the first message opens this device's session and returns its token
      if (sent && sent.client_token) {
        chatTokenRef.current = sent.client_token;
        saveClientToken('chat', `${slug}:${table}`, sent.client_token);
      }
      setDraft((current) => current.trim() === body ? '' : current);
      await poll();
    } catch (e: unknown) {
      if (scopeRef.current === scope) setError(e instanceof Error ? e.message : t('callFail'));
    } finally {
      if (scopeRef.current === scope) setSending(false);
    }
  };

  if (!table) return null;

  const closed = session?.status === 'closed';

  return (
    <>
      {/* الزر العائم — نمط واتساب مع شارة غير المقروء */}
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`${open ? t('chatClose') : t('chatTitle')}${unread ? `, ${t('chatUnread', { n: unread })}` : ''}`}
        className={`no-print fixed ${bottomClass} z-40 flex h-12 w-12 items-center justify-center rounded-full bg-teal-700 text-2xl text-white shadow-apple transition active:scale-90`}
        style={sideStyle}
      >
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -top-1 -end-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1.5 text-xs font-black">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
        {open ? <AnimatedCross size={20} /> : <AnimIcon name="chat" size={24} />}
      </button>

      <AnimatePresence>
      {open && (
        <motion.div
          id={panelId}
          role="region"
          aria-labelledby={headingId}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              closeChat();
            }
          }}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 10 }}
          transition={reduced ? { duration: 0.12 } : { type: 'spring', bounce: 0.08, duration: 0.32 }}
          className={`no-print fixed ${panelBottomClass} z-50 flex max-h-[60dvh] w-[calc(100%-2rem)] max-w-sm flex-col overflow-hidden rounded-[24px] border border-black/[0.06] bg-white shadow-apple ${side === 'start' ? 'ltr:origin-bottom-left rtl:origin-bottom-right' : 'ltr:origin-bottom-right rtl:origin-bottom-left'}`}
          style={sideStyle}
        >
          <div className="flex items-center gap-2 bg-teal-700 px-4 py-3 text-white">
            <AnimIcon name="chat" size={18} />
            <div className="flex-1">
              <p id={headingId} className="text-sm font-extrabold">{t('chatTitle')}</p>
              <p className="text-[11px] font-bold opacity-80">
                {t('table')} {table} · {closed ? t('chatClosedSession') : t('chatLiveHint')}
              </p>
            </div>
            <button type="button" onClick={closeChat} className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/20 text-sm font-black" aria-label={t('chatClose')}>
              <AnimatedCross size={14} />
            </button>
          </div>

          <div ref={listRef} role="log" aria-label={t('chatMessagesLabel')} aria-live="polite" aria-relevant="additions" className="flex-1 space-y-2 overflow-y-auto bg-[#f5f5f7] p-3">
            {messages.length === 0 && (
              <p className="py-6 text-center text-xs font-bold text-stone-400">{t('chatEmpty')}</p>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`flex ${m.sender === 'customer' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm font-semibold leading-relaxed shadow-sm ${
                    m.sender === 'customer' ? 'bg-teal-700 text-white' : 'bg-white text-stone-800'
                  }`}
                >
                  <p dir="auto" className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`mt-0.5 text-[10px] font-bold ${m.sender === 'customer' ? 'text-teal-100' : 'text-stone-400'}`}>
                    {new Date(m.created_at).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {error && <p role="alert" className="px-3 pb-1 text-xs font-bold text-red-600">{error}</p>}

          <div className="flex items-center gap-2 border-t border-stone-100 bg-white p-2.5">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 500))}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(); }}
              aria-label={t('chatMessageLabel')}
              placeholder={t('chatPh')}
              className="min-w-0 flex-1 rounded-full border border-stone-200 px-4 py-2.5 text-sm focus:border-teal-700"
              dir="auto"
            />
            <button
              type="button"
              onClick={send}
              disabled={sending || !draft.trim()}
              className="min-h-11 rounded-full bg-teal-700 px-4 py-2.5 text-sm font-extrabold text-white transition active:scale-90 disabled:opacity-50"
            >
              {sending ? '…' : t('chatSend')}
            </button>
          </div>
          <p className="bg-white px-4 pb-2.5 text-center text-[10px] font-bold text-stone-400">{t('chatSessionNote')}</p>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
}
