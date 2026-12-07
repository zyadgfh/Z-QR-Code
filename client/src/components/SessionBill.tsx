import { useEffect, useState } from 'react';
import { money } from '../lib/i18n';
import { AnimIcon } from './ui';
import { fetchSession, readSessionId, type GuestSession } from '../lib/customerSession';

/**
 * إجمالي حساب الجلسة عند الزبون (طلب المالك 2026-12-07):
 * كل الطلبات اللي على نفس الكود بتتجمع في رقم واحد، وبيتحدّث كل ٢٥ ثانية وعند رجوع الصفحة للواجهة.
 * بيختفي لو الكود اتقفل بعد المحاسبة، أو لو الطلب مش تابع للجلسة المحفوظة على الجهاز.
 */
export type Bill = { code: string; count: number; total: number };

export function billOf(s: GuestSession | null, orderId?: string): Bill | null {
  if (!s || s.status !== 'open') return null;
  if (orderId && !(s.order_ids || []).includes(orderId)) return null;
  const orders = ((s.orders || []) as Array<{ state?: string; status?: string; total?: number }>).filter(
    (o) => o.state !== 'cancelled' && o.status !== 'cancelled'
  );
  return {
    code: s.code,
    count: orders.length,
    total: orders.reduce((sum, o) => sum + Number(o.total || 0), 0),
  };
}

/** إجمالي الجلسة المحفوظة على الجهاز — null لو مفيش جلسة مفتوحة */
export function useSessionBill(slug: string, orderId?: string) {
  const [bill, setBill] = useState<Bill | null>(null);
  useEffect(() => {
    const id = readSessionId(slug);
    if (!id) {
      setBill(null);
      return;
    }
    let alive = true;
    const load = async () => {
      const s = await fetchSession(slug, id);
      if (!alive) return;
      setBill(billOf(s, orderId));
    };
    load();
    // أول ثواني بعد الطلب الجلسة بتكون لسه بتتحدّث: نسأل بسرعة على 3 و8 ثواني بدل ما نستنى 25
    const early = [setTimeout(load, 3000), setTimeout(load, 8000)];
    const timer = setInterval(load, 25000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      early.forEach(clearTimeout);
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [slug, orderId]);
  return bill;
}

/** كارت «إجمالي حساب الجلسة» — بيتحط تحت طلب الزبون في صفحة المتابعة */
export default function SessionBill({
  slug,
  lang,
  currency,
  orderId,
}: {
  slug: string;
  lang: 'ar' | 'en';
  currency?: string;
  orderId?: string;
}) {
  const bill = useSessionBill(slug, orderId);
  if (!bill || bill.count === 0) return null;
  const ar = lang === 'ar';
  return (
    <div className="mt-4 rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-stone-500">
          <AnimIcon name="receipt" size={14} />
          <span>{ar ? 'إجمالي حساب الجلسة' : 'Session bill'}</span>
        </span>
        <span dir="ltr" className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-black tracking-[0.18em] text-stone-600">
          {bill.code}
        </span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <span className="qm-price text-2xl font-black text-stone-900">{money(lang, bill.total, currency)}</span>
        <span className="pb-1 text-[11px] font-bold text-stone-500">
          {ar
            ? `${bill.count} ${bill.count === 1 ? 'طلب' : 'طلبات'} على نفس الفاتورة`
            : `${bill.count} order${bill.count === 1 ? '' : 's'} on one bill`}
        </span>
      </div>
    </div>
  );
}
