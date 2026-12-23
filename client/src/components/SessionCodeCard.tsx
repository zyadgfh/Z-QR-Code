import { useEffect, useState } from 'react';
import { AnimIcon } from './ui';
import { money } from '../lib/i18n';
import { billOf, type Bill } from './SessionBill';
import { ensureSession, fetchSession, markCodeShown, openWithCode, wasCodeShown, type GuestSession } from '../lib/customerSession';
import { recordVisit } from '../lib/menuBeacon';

/**
 * كود الجلسة (طلب المالك 2026-12-07): جلسة واحدة لكل ترابيزة/زيارة وكود ٦ أرقام.
 * اللي معاه الكود يدخل نفس الجلسة، يضيف طلبه، ويشوف إجمالي الحساب — كله على فاتورة واحدة.
 * الكود بيتعرض للزبون مرة واحدة، وبيتقفل نهائيًا بعد المحاسبة.
 */
export default function SessionCodeCard({
  slug,
  lang,
  table,
  branchId,
  currency,
}: {
  slug: string;
  lang: 'ar' | 'en';
  table?: string | null;
  branchId?: string | null;
  currency?: string;
}) {
  const ar = lang === 'ar';
  const [session, setSession] = useState<GuestSession | null>(null);
  const [open, setOpen] = useState(false);
  const [entering, setEntering] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [bill, setBill] = useState<Bill | null>(null);

  useEffect(() => {
    let alive = true;
    setSession(null); setBill(null); setEntering(false); setOpen(false);
    ensureSession(slug, { table: table || undefined, branchId: branchId || undefined })
      .then(({ session: s, fresh, needsCode }) => {
        if (!alive) return;
        // سجل زيارات المالك: الترابيزة عليها جلسة مفتوحة — بتاعة الجهاز ده أو بتاعة صاحبه
        if (table && (s || needsCode)) recordVisit(slug, { table, branchId, sessionId: s?.id });
        if (needsCode) {
          setEntering(true);
          return;
        }
        if (!s) return;
        setSession(s);
        if (fresh && !wasCodeShown(slug, s.id)) {
          setOpen(true);
          markCodeShown(slug, s.id);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug, table, branchId]);

  // إجمالي الحساب بيتحدّث مع كل طلب جديد على نفس الكود (من غير ما الزبون يعمل حاجة)
  useEffect(() => {
    if (!session?.id || session.status !== 'open') {
      setBill(billOf(session));
      return;
    }
    const id = session.id;
    let alive = true;
    const load = async () => {
      const s = await fetchSession(slug, id);
      if (!alive) return;
      if (s) setSession(s);
      setBill(billOf(s));
    };
    load();
    const timer = setInterval(load, 25000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [session?.id, session?.status, slug]);

  const copy = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(ar ? 'النسخ مش متاح، اكتبه بإيدك' : 'Copy unavailable');
    }
  };

  const share = async () => {
    if (!session) return;
    const text = ar
      ? `كود جلستنا في الكافيه ${session.code} — افتح المنيو وادخل بيه عشان تطلب أو تشوف الحساب.`
      : `Our café session code ${session.code} — open the menu and use it to order or see the bill.`;
    const url = `${window.location.origin}/${slug}`;
    try {
      if (navigator.share) await navigator.share({ title: ar ? 'كود الجلسة' : 'Session code', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      /* المستخدم قفل المشاركة */
    }
  };

  const save = () => {
    if (!session) return;
    const body = ar
      ? `كود الجلسة: ${session.code}\nالرابط: ${window.location.origin}/${slug}\nأي حد معاه الكود ده يقدر يدخل نفس الجلسة ويضيف طلبه.\n`
      : `Session code: ${session.code}\nLink: ${window.location.origin}/${slug}\nAnyone with this code can join the same session and add an order.\n`;
    const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `session-${session.code}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const submitCode = async () => {
    setError('');
    setBusy(true);
    try {
      const s = await openWithCode(slug, code);
      setSession(s);
      setEntering(false);
      setOpen(false);
      setCode('');
      // الجلسة مرتبطة بترابيزة معينة: نروح على صفحتها عشان الطلبات تتجمع على نفس الفاتورة
      if (s.table_number && s.table_number !== table) {
        window.location.href = `/${slug}/t/${s.table_number}`;
      }
    } catch (e: any) {
      setError(e?.message || (ar ? 'الكود مش صالح' : 'Invalid code'));
    } finally {
      setBusy(false);
    }
  };

  const shell = 'rounded-[22px] bg-white p-4 shadow-apple';

  if (!open && !entering) {
    return (
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {session && session.status === 'open' ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-[11px] font-extrabold text-stone-700 shadow-sm"
          >
            <AnimIcon name="qr" size={13} />
            <span>{ar ? 'كود جلستك' : 'Session'}</span>
            <span dir="ltr" className="tracking-[0.18em] font-black text-teal-800">
              {session.code}
            </span>
            {bill && bill.count > 0 && (
              <>
                <span className="text-stone-300">·</span>
                <span className="qm-price text-teal-800">{money(lang, bill.total, currency)}</span>
              </>
            )}
          </button>
        ) : session && session.status === 'closed' ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-bold text-stone-500 shadow-sm">
            <AnimIcon name="receipt" size={13} />
            {ar ? 'الحساب اتقفل بعد المحاسبة' : 'Bill settled'}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => setEntering(true)}
          className="inline-flex items-center gap-2 rounded-full bg-white/80 px-3 py-1.5 text-[11px] font-bold text-stone-600 shadow-sm"
        >
          <AnimIcon name="qr" size={13} />
          {ar ? 'عندك كود جلسة؟' : 'Have a session code?'}
        </button>
      </div>
    );
  }

  if (entering) {
    return (
      <div className="pt-1">
        <div className={shell}>
          <p className="text-xs font-extrabold text-stone-900">{ar ? 'ادخل كود الجلسة' : 'Enter session code'}</p>
          <p className="mt-1 text-[11px] font-bold text-stone-500">
            {ar ? '٦ أرقام، وهتلاقي طلباتك وإجمالي الحساب زي ما هما.' : 'Six digits to reopen your session and bill.'}
          </p>
          <div className="mt-3 flex items-center gap-2">
            <input
              aria-label={ar ? 'كود الجلسة المكوّن من ٦ أرقام' : 'Six-digit session code'}
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-center text-lg font-extrabold tracking-[0.3em] outline-none focus:border-teal-600"
            />
            <button
              type="button"
              disabled={busy || code.length !== 6}
              onClick={submitCode}
              className="shrink-0 rounded-xl bg-teal-700 px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50"
            >
              {busy ? '…' : ar ? 'دخول' : 'Open'}
            </button>
          </div>
          {error && <p className="mt-2 text-[11px] font-bold text-red-600">{error}</p>}
          <button type="button" onClick={() => setEntering(false)} className="mt-2 text-[11px] font-bold text-stone-500">
            {ar ? 'إلغاء' : 'Cancel'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-1">
      <div className={shell}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-extrabold text-stone-900">{ar ? 'كود جلستك' : 'Your session code'}</p>
            <p className="mt-1 text-[11px] font-bold text-stone-500">
              {ar
                ? 'أي حد معاه الكود ده يدخل نفس الجلسة، يضيف طلبه، ويشوف إجمالي الحساب — كله على فاتورة واحدة.'
                : 'Anyone with this code joins the same session, adds an order and sees the running total.'}
            </p>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label={ar ? 'إغلاق' : 'Close'} className="text-stone-400">
            ×
          </button>
        </div>
        <p className="mt-3 break-all text-center text-[26px] font-black leading-none tracking-[0.28em] text-teal-800 sm:text-3xl sm:tracking-[0.4em]">{session?.code}</p>
        {bill && bill.count > 0 && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-stone-50 px-3 py-2">
            <span className="text-[11px] font-extrabold text-stone-600">
              {ar ? `إجمالي الحساب · ${bill.count} ${bill.count === 1 ? 'طلب' : 'طلبات'}` : `Bill total · ${bill.count} order${bill.count === 1 ? '' : 's'}`}
            </span>
            <span className="qm-price text-sm font-black text-stone-900">{money(lang, bill.total, currency)}</span>
          </div>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button type="button" onClick={copy} className="rounded-xl bg-stone-100 px-2 py-2 text-[11px] font-extrabold text-stone-700">
            {copied ? (ar ? 'اتنسخ' : 'Copied') : ar ? 'نسخ' : 'Copy'}
          </button>
          <button type="button" onClick={share} className="rounded-xl bg-stone-100 px-2 py-2 text-[11px] font-extrabold text-stone-700">
            {ar ? 'مشاركة' : 'Share'}
          </button>
          <button type="button" onClick={save} className="rounded-xl bg-stone-100 px-2 py-2 text-[11px] font-extrabold text-stone-700">
            {ar ? 'حفظ' : 'Save'}
          </button>
        </div>
        {error && <p className="mt-2 text-[11px] font-bold text-red-600">{error}</p>}
      </div>
    </div>
  );
}
