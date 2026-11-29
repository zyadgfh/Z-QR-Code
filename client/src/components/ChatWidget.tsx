import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../lib/api';
import { Lang, custT } from '../lib/i18n';
import { AnimIcon, AnimatedCross } from './ui';

/**
 * نداء النادل — محادثة نصية حية مع الكاشير عبر المتصفح (بدون مكالمة):
 * زر عائم يفتح لوحة محادثة بالترابيزة. الجلسة لكل ترابيزة تعيش الزيارة
 * كاملة (طلبات متعددة)، وبعد محاسبة الزبون يغلقها الكاشير فتُحذف وتبدأ
 * جلسة جديدة تلقائيًا. التحديث بنمط التطبيق نفسه: استقصاء ذكي بالـ since.
 */
type Msg = { id: string; sender: 'customer' | 'staff'; body: string; created_at: number };
type Session = { id: string; table_number: number; status: 'open' | 'closed'; order_ids: string[] };

export default function ChatWidget({ slug, table, orderId, lang }: { slug: string; table: number; orderId?: string; lang: Lang }) {
  const t = custT(lang);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const sinceRef = useRef(0);
  const openRef = useRef(false);
  const lastSeenId = useRef<string | null>(null);

  openRef.current = open;

  const scrollDown = () => {
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  // سحب الرسائل الجديدة فقط — أثناء الفتح كل 3 ثوانٍ، والمغلق كل 8 ثوانٍ (لشارة غير المقروء)
  const poll = useCallback(async () => {
    try {
      const d = await api<{ session: Session; messages: Msg[] }>(`/api/public/shops/${slug}/chat?table=${table}&since=${sinceRef.current}`);
      setSession(d.session);
      if (d.messages.length) {
        sinceRef.current = d.messages[d.messages.length - 1].created_at;
        setMessages((m) => [...m, ...d.messages].slice(-200));
        if (!openRef.current) {
          const lastStaff = [...d.messages].reverse().find((x) => x.sender === 'staff');
          if (lastStaff && lastStaff.id !== lastSeenId.current) {
            lastSeenId.current = lastStaff.id;
            setUnread((u) => u + d.messages.filter((x) => x.sender === 'staff').length);
          }
        }
        scrollDown();
      }
      setError(null);
    } catch {
      /* صامت — المحاولة التالية */
    }
  }, [slug, table]);

  useEffect(() => {
    poll();
    const iv = setInterval(poll, open ? 3000 : 8000);
    return () => clearInterval(iv);
  }, [poll, open]);

  // فتح اللوحة يصفّر غير المقروء ويسحب الرسائل فورًا
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setUnread(0);
      lastSeenId.current = null;
      await poll();
      scrollDown();
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      await api(`/api/public/shops/${slug}/chat/messages`, {
        method: 'POST',
        body: { table, body, order_id: orderId || undefined },
      });
      setDraft('');
      await poll();
    } catch (e: any) {
      setError(e.message || t('callFail'));
    }
    setSending(false);
  };

  if (!table) return null;

  const closed = session?.status === 'closed';

  return (
    <>
      {/* الزر العائم — نمط واتساب مع شارة غير المقروء */}
      <button
        onClick={toggle}
        aria-label={t('callWaiter')}
        className="no-print fixed bottom-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 text-2xl text-white shadow-apple transition active:scale-90"
        style={{ insetInlineEnd: '1rem' }}
      >
        {unread > 0 && (
          <span className="absolute -top-1 -end-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1.5 text-xs font-black">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
        {open ? <AnimatedCross size={20} /> : <AnimIcon name="chat" size={24} />}
      </button>

      <AnimatePresence>
      {open && (
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 10 }}
          transition={reduced ? { duration: 0.12 } : { type: 'spring', bounce: 0.08, duration: 0.32 }}
          className="no-print fixed bottom-20 z-40 flex max-h-[70dvh] w-[calc(100%-2rem)] max-w-sm flex-col overflow-hidden rounded-[24px] border border-black/[0.06] bg-white shadow-apple ltr:origin-bottom-right rtl:origin-bottom-left"
          style={{ insetInlineEnd: '1rem' }}
        >
          <div className="flex items-center gap-2 bg-amber-500 px-4 py-3 text-white">
            <AnimIcon name="chat" size={18} />
            <div className="flex-1">
              <p className="text-sm font-extrabold">{t('chatTitle')}</p>
              <p className="text-[11px] font-bold opacity-80">
                {t('table')} {table} · {closed ? t('chatClosedSession') : t('chatLiveHint')}
              </p>
            </div>
            <button onClick={toggle} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-sm font-black" aria-label="close">
              <AnimatedCross size={14} />
            </button>
          </div>

          <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto bg-[#f5f5f7] p-3">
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

          {error && <p className="px-3 pb-1 text-xs font-bold text-red-600">{error}</p>}

          <div className="flex items-center gap-2 border-t border-stone-100 bg-white p-2.5">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, 500))}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && send()}
              placeholder={t('chatPh')}
              className="flex-1 rounded-full border border-stone-200 px-4 py-2.5 text-sm outline-none focus:border-amber-500"
              dir="auto"
            />
            <button
              onClick={send}
              disabled={sending || !draft.trim()}
              className="rounded-full bg-amber-500 px-4 py-2.5 text-sm font-extrabold text-white transition active:scale-90 disabled:opacity-50"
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
