import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { money } from '../lib/i18n';
import { AnimIcon } from './ui';

/**
 * تقسيم الفاتورة والدفع الجزئي (شاشة الكاشير):
 * - يعرض الفاتورة الحية للجلسة، والتقسيم الحالي (بالصنف أو بالتساوي).
 * - كل جزء بمبلغه ومدفوعه ومتبقيّه، وكل دفعة بمين خدها وطريقتها ووقتها.
 * - الكاشير بياخد الدفعة الجديدة (كاش/بطاقة/أي طريقة مفعّلة في المحل)،
 *   ويقدر يسترد دفعة بسبب مكتوب (لو عنده صلاحية المالية).
 * الأرقام بتيجي من الخادم بالجنيه، والحساب الدقيق (القروش) هناك.
 */

type BillLine = { order_id: string; line_index: number; name: string; qty: number; amount: number };
type Share = { index: number; label: string; amount: number; paid: number; outstanding: number; lines: BillLine[] };
type Payment = {
  id: string;
  share_index: number | null;
  amount: number;
  refunded: number;
  net: number;
  method: string;
  method_kind: string;
  method_label_ar: string;
  method_label_en: string;
  by_name: string | null;
  at: number | null;
  covers: { share_index: number; amount: number }[];
  refunds: { amount: number; by_name: string | null; at: number | null; reason: string }[];
};
type Split = {
  id: string;
  mode: 'items' | 'persons';
  status: 'open' | 'settled' | 'cancelled';
  people: number | null;
  total: number;
  paid: number;
  outstanding: number;
  overpaid: number;
  settled: boolean;
  stale: boolean;
  stale_reason: string | null;
  shares: Share[];
  payments: Payment[];
};
type BillView = {
  session: { id: string; code: string | null; table_number: string | null; status: string };
  bill: { total: number; orders: number; lines: BillLine[] };
  split: Split | null;
};
type PayMethod = { id: string; label_ar: string; label_en?: string; kind: string; enabled?: boolean };

const errText = (e: unknown, fallback: string) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message?: string }).message || fallback) : fallback;

const key = (line: BillLine) => `${line.order_id}:${line.line_index}`;

export default function SessionSplit({
  sessionId,
  currency,
  lang,
  canRefund,
  onChanged,
  shared = false,
  billRevision,
}: {
  sessionId: string;
  currency: string;
  lang: 'ar' | 'en';
  canRefund: boolean;
  onChanged: () => void;
  shared?: boolean;
  billRevision?: string;
}) {
  const ar = lang === 'ar';
  const [view, setView] = useState<BillView | null>(null);
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // نموذج التقسيم الجديد
  const [mode, setMode] = useState<'persons' | 'items'>('persons');
  const [people, setPeople] = useState(shared ? 1 : 2);
  const [assign, setAssign] = useState<Record<string, number>>({});

  // نموذج الدفع
  const [method, setMethod] = useState('cash');
  const [amount, setAmount] = useState('');
  const [shareIndex, setShareIndex] = useState<number | null>(null);

  // نموذج الاسترداد
  const [refundFor, setRefundFor] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await api<BillView>(`/api/shop/sessions/${sessionId}/bill`);
      setView(data);
      setError('');
    } catch (e: unknown) {
      setError(errText(e, ar ? 'مش قادر أجيب الفاتورة دلوقتي' : 'Could not load the bill'));
    } finally {
      setLoading(false);
    }
  }, [sessionId, ar]);

  useEffect(() => {
    load();
  }, [load, billRevision]);

  useEffect(() => {
    api<{ methods: PayMethod[] }>('/api/shop/payment-methods')
      .then((d) => {
        const list = (d.methods || []).filter((m) => m.enabled !== false);
        setMethods(list);
        setMethod((cur) => (list.some((m) => m.id === cur) ? cur : list.find((m) => m.kind === 'cash')?.id || list[0]?.id || 'cash'));
      })
      .catch(() => {});
  }, []);

  const lines = view?.bill.lines || [];
  const split = view?.split || null;

  // توزيع مبدئي بالتبادل على الأجزاء — الكاشير بيعدّل بعده
  const roundRobin = useCallback(
    (count: number, rows: BillLine[]) => {
      const next: Record<string, number> = {};
      rows.forEach((line, i) => {
        next[key(line)] = count > 0 ? i % count : 0;
      });
      setAssign(next);
    },
    []
  );

  useEffect(() => {
    if (!split && lines.length) roundRobin(people, lines);
  }, [split, lines, people, roundRobin]);

  const methodLabel = (id: string) => {
    const hit = methods.find((m) => m.id === id);
    if (!hit) return id;
    return ar ? hit.label_ar : hit.label_en || hit.label_ar;
  };

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(done);
      setRefundFor(null);
      setRefundReason('');
      setAmount('');
      setShareIndex(null);
      await load();
      onChanged();
    } catch (e: unknown) {
      setError(errText(e, ar ? 'العملية ما تمتش، جرب تاني' : 'That did not go through'));
    } finally {
      setBusy(false);
    }
  };

  const createSplit = () => {
    if (mode === 'persons') {
      return act(
        () => api(`/api/shop/sessions/${sessionId}/split`, { method: 'POST', body: { mode: 'persons', people } }),
        ar ? 'الفاتورة اتقسمت بالتساوي' : 'Bill split evenly'
      );
    }
    const shares = Array.from({ length: people }, (_, index) => ({
      lines: lines.filter((line) => (assign[key(line)] ?? 0) === index).map((line) => ({ order_id: line.order_id, line_index: line.line_index })),
    }));
    return act(
      () => api(`/api/shop/sessions/${sessionId}/split`, { method: 'POST', body: { mode: 'items', shares } }),
      ar ? 'الفاتورة اتقسمت بالصنف' : 'Bill split by item'
    );
  };

  const takePayment = () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError(ar ? 'اكتب مبلغ صحيح' : 'Enter a valid amount');
      return;
    }
    return act(
      () =>
        api(`/api/shop/sessions/${sessionId}/split/payments`, {
          method: 'POST',
          body: { amount: value, method, share_index: shareIndex === null ? undefined : shareIndex },
        }),
      ar ? 'الدفعة اتسجلت' : 'Payment recorded'
    );
  };

  const refund = (paymentId: string) => {
    if (refundReason.trim().length < 2) {
      setError(ar ? 'اكتب سبب الاسترداد' : 'Write the refund reason');
      return;
    }
    return act(
      () =>
        api(`/api/shop/sessions/${sessionId}/split/payments/${paymentId}/refund`, {
          method: 'POST',
          body: { reason: refundReason.trim() },
        }),
      ar ? 'الدفعة اترجعت' : 'Payment refunded'
    );
  };

  const totals = useMemo(
    () => ({ total: view?.bill.total || 0, paid: split?.paid || 0, outstanding: split?.outstanding || 0 }),
    [view, split]
  );

  if (loading) {
    return <p className="px-2 py-3 text-xs font-bold text-[var(--label-3)]">{ar ? 'بجيب الفاتورة…' : 'Loading bill…'}</p>;
  }

  return (
    <div className="mt-3 rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--label-2)]">
          <AnimIcon name="receipt" size={14} />
          {ar ? 'فاتورة الترابيزة' : 'Table bill'}
        </p>
        <div className="flex items-center gap-3 text-[11px] font-black text-[var(--label-2)]">
          <span>{ar ? 'الإجمالي' : 'Total'}: <span className="qm-price">{money(lang, totals.total, currency)}</span></span>
          {split && (
            <>
              <span className="text-emerald-700">{ar ? 'مدفوع' : 'Paid'}: <span className="qm-price">{money(lang, totals.paid, currency)}</span></span>
              <span className={totals.outstanding > 0 ? 'text-amber-700' : 'text-stone-500'}>
                {ar ? 'متبقي' : 'Due'}: <span className="qm-price">{money(lang, totals.outstanding, currency)}</span>
              </span>
            </>
          )}
        </div>
      </div>

      {error && <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[11px] font-bold text-red-700">{error}</p>}
      {notice && <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-700">{notice}</p>}

      {lines.length === 0 ? (
        <p className="mt-2 text-[11px] font-bold text-[var(--label-3)]">
          {ar ? 'مفيش أصناف على الجلسة دي لسه.' : 'No items on this session yet.'}
        </p>
      ) : !split ? (
        <div className="mt-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setMode('persons')}
              className={`rounded-full px-3 py-1.5 text-[11px] font-extrabold transition ${mode === 'persons' ? 'bg-[var(--tint)] text-[var(--on-tint)]' : 'bg-cell text-[var(--label-2)]'}`}
            >
              {shared ? (ar ? 'حساب كامل أو بالتساوي' : 'Whole bill or equal shares') : (ar ? 'بالتساوي على أفراد' : 'Evenly by person')}
            </button>
            <button
              type="button"
              onClick={() => setMode('items')}
              className={`rounded-full px-3 py-1.5 text-[11px] font-extrabold transition ${mode === 'items' ? 'bg-[var(--tint)] text-[var(--on-tint)]' : 'bg-cell text-[var(--label-2)]'}`}
            >
              {ar ? 'بالصنف' : 'By item'}
            </button>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <span className="text-[11px] font-bold text-[var(--label-3)]">{ar ? 'عدد الأجزاء' : 'Shares'}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPeople((n) => Math.max(1, n - 1))}
                className="h-7 w-7 rounded-lg bg-cell text-sm font-black text-[var(--label-2)]"
              >
                −
              </button>
              <span className="w-7 text-center text-sm font-black text-[var(--label)]">{people}</span>
              <button
                type="button"
                onClick={() => setPeople((n) => Math.min(12, n + 1))}
                className="h-7 w-7 rounded-lg bg-cell text-sm font-black text-[var(--label-2)]"
              >
                +
              </button>
            </div>
            <span className="text-[11px] font-bold text-[var(--label-3)]">
              {mode === 'persons'
                ? ar
                  ? `${money(lang, Math.floor((totals.total / people) * 100) / 100, currency)} للفرد تقريبًا`
                  : `about ${money(lang, Math.floor((totals.total / people) * 100) / 100, currency)} each`
                : ar
                  ? 'وزّع كل صنف على جزء'
                  : 'put each item on a share'}
            </span>
          </div>

          {mode === 'items' && (
            <div className="mt-2 space-y-1.5">
              {lines.map((line) => (
                <div key={key(line)} className="flex items-center justify-between gap-2 rounded-xl bg-cell px-2.5 py-1.5">
                  <span className="min-w-0 truncate text-[11px] font-bold text-[var(--label)]">
                    {line.qty}× {line.name}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="qm-price text-[11px] font-black text-[var(--label-2)]">{money(lang, line.amount, currency)}</span>
                    <select
                      value={assign[key(line)] ?? 0}
                      onChange={(e) => setAssign((prev) => ({ ...prev, [key(line)]: Number(e.target.value) }))}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-1 text-[11px] font-bold text-[var(--label)]"
                    >
                      {Array.from({ length: people }, (_, i) => (
                        <option key={i} value={i}>
                          {ar ? `جزء ${i + 1}` : `Share ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={createSplit}
            className="mt-3 w-full rounded-xl bg-[var(--tint)] px-3 py-2 text-xs font-extrabold text-[var(--on-tint)] transition active:scale-95 disabled:opacity-50"
          >
            {busy ? '…' : ar ? 'اقسم الفاتورة' : 'Split the bill'}
          </button>
        </div>
      ) : (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--label-3)]">
            <span className="rounded-full bg-cell px-2 py-0.5 font-black text-[var(--label-2)]">
              {split.mode === 'persons' ? (ar ? `${split.people} أفراد` : `${split.people} people`) : ar ? 'بالصنف' : 'By item'}
            </span>
            {split.settled && <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-black text-emerald-700">{ar ? 'متسددة' : 'Settled'}</span>}
            {split.stale && <span className="rounded-full bg-amber-50 px-2 py-0.5 font-black text-amber-700">{ar ? 'الفاتورة اتغيرت — أعد التقسيم' : 'Bill changed — re-split'}</span>}
            {split.overpaid > 0 && (
              <span className="rounded-full bg-red-50 px-2 py-0.5 font-black text-red-700">
                {ar ? `مدفوع زيادة ${money(lang, split.overpaid, currency)}` : `overpaid ${money(lang, split.overpaid, currency)}`}
              </span>
            )}
            {split.payments.length === 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => api(`/api/shop/sessions/${sessionId}/split/cancel`, { method: 'POST' }), ar ? 'التقسيم اتلغى' : 'Split cancelled')}
                className="ms-auto rounded-full bg-cell px-2.5 py-1 font-extrabold text-red-600 disabled:opacity-50"
              >
                {ar ? 'إلغاء التقسيم' : 'Cancel split'}
              </button>
            )}
          </div>

          <div className="mt-2 space-y-1.5">
            {split.shares.map((share) => (
              <div
                key={share.index}
                className={`rounded-xl border px-2.5 py-2 ${
                  share.outstanding === 0 ? 'border-emerald-200 bg-emerald-50/40' : 'border-[var(--border)] bg-cell'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-[var(--label)]">
                    {ar ? 'جزء' : 'Share'} {share.label}
                    {share.lines.length > 0 && (
                      <span className="ms-1 font-bold text-[var(--label-3)]">
                        ({share.lines.map((l) => `${l.qty}× ${l.name}`).join('، ')})
                      </span>
                    )}
                  </span>
                  <span className="qm-price text-[11px] font-black text-[var(--label)]">{money(lang, share.amount, currency)}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-[var(--label-3)]">
                  <span>
                    {ar ? 'مدفوع' : 'paid'} <span className="qm-price">{money(lang, share.paid, currency)}</span>
                    {' · '}
                    {ar ? 'متبقي' : 'due'} <span className="qm-price">{money(lang, share.outstanding, currency)}</span>
                  </span>
                  {share.outstanding > 0 && !split.settled && (
                    <button
                      type="button"
                      onClick={() => {
                        setShareIndex(share.index);
                        setAmount(String(share.outstanding));
                      }}
                      className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-extrabold text-[var(--label-2)]"
                    >
                      {ar ? 'دفعة على الجزء' : 'Pay share'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {!split.settled && (
            <div className="mt-3 rounded-xl bg-cell p-2.5">
              <p className="text-[11px] font-extrabold text-[var(--label-2)]">
                {shareIndex === null
                  ? ar
                    ? 'دفعة على الفاتورة'
                    : 'Payment on the bill'
                  : ar
                    ? `دفعة على الجزء ${shareIndex + 1}`
                    : `Payment on share ${shareIndex + 1}`}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={ar ? 'المبلغ' : 'Amount'}
                  className="qm-price w-24 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-xs font-black text-[var(--label)]"
                />
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11px] font-bold text-[var(--label)]"
                >
                  {methods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {methodLabel(m.id)}
                    </option>
                  ))}
                </select>
                {shareIndex !== null && (
                  <button
                    type="button"
                    onClick={() => setShareIndex(null)}
                    className="rounded-lg bg-[var(--surface-2)] px-2 py-1.5 text-[10px] font-bold text-[var(--label-3)]"
                  >
                    {ar ? 'على الفاتورة كلها' : 'Whole bill'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={takePayment}
                  className="ms-auto rounded-xl bg-[var(--tint)] px-3 py-1.5 text-xs font-extrabold text-[var(--on-tint)] transition active:scale-95 disabled:opacity-50"
                >
                  {busy ? '…' : ar ? 'تحصيل' : 'Take payment'}
                </button>
              </div>
            </div>
          )}

          {split.payments.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-extrabold text-[var(--label-2)]">{ar ? 'الدفعات' : 'Payments'}</p>
              <div className="mt-1 space-y-1">
                {split.payments.map((p) => (
                  <div key={p.id} className="rounded-lg bg-cell px-2.5 py-1.5">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-[var(--label-2)]">
                      <span className="qm-price font-black">{money(lang, p.amount, currency)}</span>
                      <span>{ar ? p.method_label_ar : p.method_label_en || p.method_label_ar}</span>
                      <span className="truncate">{p.by_name || '—'}</span>
                      <span dir="ltr">{p.at ? new Date(p.at).toLocaleTimeString(ar ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}</span>
                      {canRefund && p.net > 0 && (
                        <button
                          type="button"
                          onClick={() => setRefundFor(refundFor === p.id ? null : p.id)}
                          className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-extrabold text-red-600"
                        >
                          {ar ? 'استرداد' : 'Refund'}
                        </button>
                      )}
                    </div>
                    {p.refunded > 0 && (
                      <p className="mt-0.5 text-[10px] font-bold text-red-600">
                        {ar ? 'مسترد' : 'refunded'} <span className="qm-price">{money(lang, p.refunded, currency)}</span>
                        {p.refunds.length > 0 && ` — ${p.refunds[p.refunds.length - 1].reason}`}
                      </p>
                    )}
                    {refundFor === p.id && (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <input
                          value={refundReason}
                          onChange={(e) => setRefundReason(e.target.value)}
                          placeholder={ar ? 'سبب الاسترداد' : 'Refund reason'}
                          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11px] font-bold text-[var(--label)]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => refund(p.id)}
                          className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-extrabold text-white disabled:opacity-50"
                        >
                          {busy ? '…' : ar ? 'تأكيد' : 'Confirm'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
