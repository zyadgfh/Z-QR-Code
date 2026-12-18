import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { AnimIcon, Btn, Card, CardHead, EmptyState, Err, Field, Input, Modal, Spinner, Textarea } from './ui';

/**
 * تذاكر الدعم لصاحب الكافيه (المرحلة 3): يفتح تذكرة، يتابع ردود المنصة، ويرد.
 * الملاحظات الداخلية للمنصة ما بتوصلش هنا أصلًا — الخادم بيشيلها قبل الرد.
 */

type Ticket = {
  id: string;
  subject: string;
  status: 'open' | 'closed';
  awaiting: 'platform' | 'owner' | null;
  created_at: number;
  updated_at: number;
  message_count?: number;
};

type Message = {
  id: string;
  body: string;
  author_type: 'owner' | 'platform';
  author_email: string | null;
  internal?: boolean;
  created_at: number;
};

type Session = {
  id: string;
  admin_email: string;
  reason: string;
  started_at: number;
  expires_at: number;
  ended_at: number | null;
  active: boolean;
  duration_ms: number;
};

export default function SupportCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [counts, setCounts] = useState<{ open: number; awaiting_owner: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<Ticket | null>(null);
  const [thread, setThread] = useState<Message[] | null>(null);
  const [reply, setReply] = useState('');
  const [threadError, setThreadError] = useState<string | null>(null);

  const load = () => {
    api<{ tickets: Ticket[]; counts: { open: number; awaiting_owner: number } }>('/api/shop/support/tickets')
      .then((out) => {
        setTickets(out.tickets);
        setCounts(out.counts);
      })
      .catch((e) => setError(e.message));
  };

  useEffect(load, []);

  const openThread = async (ticket: Ticket) => {
    setActive(ticket);
    setThread(null);
    setThreadError(null);
    setReply('');
    try {
      const out = await api<{ ticket: Ticket; messages: Message[] }>(`/api/shop/support/tickets/${ticket.id}`);
      setThread(out.messages);
      setActive(out.ticket);
    } catch (e: any) {
      setThreadError(e.message);
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/shop/support/tickets', { method: 'POST', body: { subject, body } });
      setSubject('');
      setBody('');
      setOpen(false);
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const send = async () => {
    if (!active) return;
    setBusy(true);
    setThreadError(null);
    try {
      await api(`/api/shop/support/tickets/${active.id}/messages`, { method: 'POST', body: { body: reply } });
      setReply('');
      await openThread(active);
      load();
    } catch (e: any) {
      setThreadError(e.message);
    }
    setBusy(false);
  };

  const badge = counts?.awaiting_owner ? ` (${counts.awaiting_owner})` : '';

  return (
    <Card data-card>
      <CardHead
        icon="chat"
        title={(ar ? 'الدعم' : 'Support') + badge}
        desc={ar ? 'كلّمنا من هنا: تذكرة مكتوبة بنتابعها معاك لحد ما تتقفل' : 'Open a written ticket and we follow it to the end'}
        action={<Btn onClick={() => setOpen(true)}>{ar ? 'تذكرة جديدة' : 'New ticket'}</Btn>}
      />
      {error && <Err error={error} />}
      {!tickets && !error && <Spinner label={ar ? 'بنحمّل التذاكر' : 'Loading tickets'} />}
      {tickets && tickets.length === 0 && (
        <EmptyState icon="chat" title={ar ? 'مفيش تذاكر' : 'No tickets yet'} desc={ar ? 'لو حاجة وقفت معاك، افتح تذكرة وهنرد عليك هنا.' : 'If something is stuck, open a ticket and we reply here.'} />
      )}
      {tickets && tickets.length > 0 && (
        <ul className="space-y-1.5">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <button onClick={() => void openThread(ticket)} className="flex w-full items-center gap-2.5 rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-start transition hover:brightness-95">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white text-stone-600 shadow-2xs">
                  <AnimIcon name={ticket.status === 'closed' ? 'lock' : 'chat'} size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-extrabold text-stone-700">{ticket.subject}</span>
                  <span className="block text-[11px] font-bold text-stone-400">
                    {ticket.status === 'closed'
                      ? ar ? 'مقفولة' : 'Closed'
                      : ticket.awaiting === 'owner'
                        ? ar ? 'مستنية ردك' : 'Waiting for you'
                        : ar ? 'مع فريق الدعم' : 'With support'}
                  </span>
                </span>
                <span className="shrink-0 text-[10px] font-bold text-stone-400">{fmtDate(lang, ticket.updated_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={ar ? 'تذكرة دعم جديدة' : 'New support ticket'}>
        <div className="space-y-3">
          <Field label={ar ? 'الموضوع' : 'Subject'}>
            <Input value={subject} maxLength={140} onChange={(e) => setSubject(e.target.value)} placeholder={ar ? 'مثال: المنيو مش بيفتح على الموبايل' : 'e.g. The menu does not open on mobile'} />
          </Field>
          <Field label={ar ? 'التفاصيل' : 'Details'}>
            <Textarea rows={5} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} placeholder={ar ? 'اكتب إيه اللي حصل، وإمتى، وعلى أي جهاز' : 'What happened, when, and on which device'} />
          </Field>
          {error && <Err error={error} />}
          <div className="flex justify-end gap-2">
            <Btn variant="soft" onClick={() => setOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</Btn>
            <Btn onClick={() => void create()} disabled={busy || subject.trim().length < 3 || body.trim().length < 3}>
              {ar ? 'ابعت التذكرة' : 'Send ticket'}
            </Btn>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(active)} onClose={() => setActive(null)} title={active ? active.subject : ''} wide>
        {active && (
          <div className="space-y-3">
            <p className="text-xs font-bold text-stone-400">
              {active.status === 'closed'
                ? ar ? 'التذكرة مقفولة — أي رد بيرجّعها مفتوحة' : 'Closed. Replying reopens it.'
                : active.awaiting === 'owner'
                  ? ar ? 'فريق الدعم رد — دورك' : 'Support replied. Your turn.'
                  : ar ? 'مع فريق الدعم' : 'With support'}
            </p>
            {!thread && !threadError && <Spinner label={ar ? 'بنحمّل المحادثة' : 'Loading thread'} />}
            {threadError && <Err error={threadError} />}
            {thread && (
              <ul className="max-h-80 space-y-2 overflow-y-auto pe-1">
                {thread.map((m) => (
                  <li key={m.id} className={`rounded-2xl px-3.5 py-2.5 text-sm ${m.author_type === 'owner' ? 'bg-teal-50 text-teal-900' : 'bg-[#f5f5f7] text-stone-700'}`}>
                    <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-stone-400">
                      {m.author_type === 'owner' ? (ar ? 'أنت' : 'You') : ar ? 'فريق الدعم' : 'Support'} · {fmtDate(lang, m.created_at)}
                    </p>
                    <p className="whitespace-pre-wrap font-bold leading-relaxed">{m.body}</p>
                  </li>
                ))}
              </ul>
            )}
            <Field label={ar ? 'ردك' : 'Your reply'}>
              <Textarea rows={3} value={reply} maxLength={4000} onChange={(e) => setReply(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Btn onClick={() => void send()} disabled={busy || reply.trim().length < 3}>{ar ? 'ابعت' : 'Send'}</Btn>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

/** سجل جلسات دعم المنصة على المحل: مين دخل، إمتى، وكام دقيقة — المالك بيشوفه دايمًا */
export function SupportAccessCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [rows, setRows] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Session[]>('/api/shop/support/access')
      .then(setRows)
      .catch((e) => setError(e.message));
  }, []);

  return (
    <Card data-card>
      <CardHead
        icon="shield"
        title={ar ? 'دخول فريق الدعم' : 'Support access'}
        desc={ar ? 'كل مرة حد من المنصة فتح لوحتك للمساعدة، بتتسجل هنا بمدةها' : 'Every time platform support opened your dashboard, with how long'}
      />
      {error && <Err error={error} />}
      {!rows && !error && <Spinner label={ar ? 'بنحمّل' : 'Loading'} />}
      {rows && rows.length === 0 && <EmptyState icon="shield" title={ar ? 'محدش دخل' : 'Nobody opened it'} />}
      {rows && rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((s) => (
            <li key={s.id} className="flex items-center gap-2.5 rounded-2xl bg-[#f5f5f7] px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-extrabold text-stone-700" dir="ltr">{s.admin_email}</span>
                <span className="block text-[11px] font-bold text-stone-400">
                  {fmtDate(lang, s.started_at)} · {Math.max(1, Math.round(s.duration_ms / 60000))} {ar ? 'دقيقة' : 'min'}
                  {s.reason ? ` · ${s.reason}` : ''}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${s.active ? 'bg-amber-50 text-amber-700' : 'bg-stone-100 text-stone-500'}`}>
                {s.active ? (ar ? 'مفتوحة' : 'Active') : ar ? 'انتهت' : 'Ended'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
