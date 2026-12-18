import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/i18n';
import { AnimIcon, Btn, Card, CardHead, EmptyState, Err, Field, Input, LiquidSegmented, Spinner, Textarea } from '../../components/ui';

/**
 * طابور تذاكر الدعم في لوحة المنصة (المرحلة 3).
 * الرد العادي بيوصل لصاحب الكافيه، والملاحظة الداخلية بتتسجل في التدقيق وبس،
 * ومستحيل توصل للمالك لأن الخادم بيشيلها من ردّه.
 */

type Ticket = {
  id: string;
  shop_id: string;
  shop_name: string;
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

export default function SupportQueue({ lang }: { lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const [filter, setFilter] = useState<'open' | 'closed' | 'all'>('open');
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<Ticket | null>(null);
  const [thread, setThread] = useState<Message[] | null>(null);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  const load = () => {
    const qs = filter === 'all' ? '' : `?status=${filter}`;
    api<Ticket[]>(`/api/admin/support/tickets${qs}`)
      .then(setTickets)
      .catch((e) => setError(e.message));
  };

  useEffect(load, [filter]);

  const openThread = async (ticket: Ticket) => {
    setActive(ticket);
    setThread(null);
    setThreadError(null);
    setReply('');
    setInternal(false);
    try {
      const out = await api<{ ticket: Ticket; messages: Message[] }>(`/api/admin/support/tickets/${ticket.id}`);
      setThread(out.messages);
      setActive(out.ticket);
    } catch (e: any) {
      setThreadError(e.message);
    }
  };

  const send = async () => {
    if (!active) return;
    setBusy(true);
    setThreadError(null);
    try {
      await api(`/api/admin/support/tickets/${active.id}/messages`, { method: 'POST', body: { body: reply, internal } });
      setReply('');
      setInternal(false);
      await openThread(active);
      load();
    } catch (e: any) {
      setThreadError(e.message);
    }
    setBusy(false);
  };

  const setStatus = async (action: 'close' | 'reopen') => {
    if (!active) return;
    setBusy(true);
    try {
      await api(`/api/admin/support/tickets/${active.id}/${action}`, { method: 'POST', body: {} });
      await openThread(active);
      load();
    } catch (e: any) {
      setThreadError(e.message);
    }
    setBusy(false);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHead
          icon="chat"
          title={ar ? 'تذاكر الدعم' : 'Support tickets'}
          desc={ar ? 'كل تذكرة مفتوحة من أي كافيه، وردّك بيروح للمالك. الملاحظة الداخلية تفضل بينا.' : 'Every ticket from every café. Replies reach the owner; internal notes stay here.'}
          action={
            <LiquidSegmented<'open' | 'closed' | 'all'>
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'open', label: ar ? 'مفتوحة' : 'Open' },
                { value: 'closed', label: ar ? 'مقفولة' : 'Closed' },
                { value: 'all', label: ar ? 'الكل' : 'All' },
              ]}
            />
          }
        />
        {error && <Err error={error} />}
        {!tickets && !error && <Spinner label={ar ? 'بنحمّل الطابور' : 'Loading queue'} />}
        {tickets && tickets.length === 0 && <EmptyState icon="chat" title={ar ? 'الطابور فاضي' : 'Queue is clear'} />}
        {tickets && tickets.length > 0 && (
          <ul className="space-y-1.5">
            {tickets.map((t) => (
              <li key={t.id}>
                <button onClick={() => void openThread(t)} className="flex w-full flex-wrap items-center gap-2.5 rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-start transition hover:brightness-95">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white text-stone-600 shadow-2xs">
                    <AnimIcon name={t.status === 'closed' ? 'lock' : 'chat'} size={14} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-extrabold text-stone-700">{t.subject}</span>
                    <span className="block truncate text-[11px] font-bold text-stone-400">
                      {t.shop_name} · {t.status === 'closed' ? (ar ? 'مقفولة' : 'Closed') : t.awaiting === 'platform' ? (ar ? 'مستنية ردنا' : 'Needs us') : ar ? 'مستنية المالك' : 'Waiting on owner'}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] font-bold text-stone-400">{fmtDate(lang, t.updated_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {active && (
        <Card>
          <CardHead
            icon="receipt"
            title={active.subject}
            desc={`${active.shop_name} · ${active.status === 'closed' ? (ar ? 'مقفولة' : 'Closed') : ar ? 'مفتوحة' : 'Open'}`}
            action={
              <div className="flex gap-1.5">
                {active.status === 'closed' ? (
                  <Btn variant="soft" onClick={() => void setStatus('reopen')} disabled={busy}>{ar ? 'إعادة فتح' : 'Reopen'}</Btn>
                ) : (
                  <Btn variant="soft" onClick={() => void setStatus('close')} disabled={busy}>{ar ? 'إغلاق' : 'Close'}</Btn>
                )}
              </div>
            }
          />
          {threadError && <Err error={threadError} />}
          {!thread && !threadError && <Spinner label={ar ? 'بنحمّل المحادثة' : 'Loading thread'} />}
          {thread && (
            <ul className="mb-3 max-h-96 space-y-2 overflow-y-auto pe-1">
              {thread.map((m) => (
                <li
                  key={m.id}
                  className={`rounded-2xl px-3.5 py-2.5 text-sm ${
                    m.internal ? 'border border-dashed border-amber-300 bg-amber-50 text-amber-900'
                      : m.author_type === 'platform' ? 'bg-teal-50 text-teal-900'
                      : 'bg-[#f5f5f7] text-stone-700'
                  }`}
                >
                  <p className="mb-1 text-[10px] font-black uppercase tracking-wide text-stone-400">
                    {m.internal ? (ar ? 'ملاحظة داخلية' : 'Internal note') : m.author_type === 'platform' ? (ar ? 'المنصة' : 'Platform') : (ar ? 'صاحب الكافيه' : 'Café owner')}
                    {' · '}{fmtDate(lang, m.created_at)}
                  </p>
                  <p className="whitespace-pre-wrap font-bold leading-relaxed">{m.body}</p>
                </li>
              ))}
            </ul>
          )}
          <Field label={ar ? 'الرد' : 'Reply'}>
            <Textarea rows={3} value={reply} maxLength={4000} onChange={(e) => setReply(e.target.value)} placeholder={ar ? 'اكتب الرد اللي هيوصل لصاحب الكافيه' : 'This text reaches the café owner'} />
          </Field>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-stone-600">
              <Input type="checkbox" className="h-4 w-4" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
              {ar ? 'ملاحظة داخلية (المالك مايشوفهاش)' : 'Internal note (owner cannot see it)'}
            </label>
            <Btn onClick={() => void send()} disabled={busy || reply.trim().length < 3}>{internal ? (ar ? 'احفظ الملاحظة' : 'Save note') : ar ? 'ابعت للمالك' : 'Send to owner'}</Btn>
          </div>
        </Card>
      )}
    </div>
  );
}
