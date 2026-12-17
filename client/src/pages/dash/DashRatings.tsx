import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money, timeAgo } from '../../lib/i18n';
import { useAuth, currentMembership} from '../../stores/auth';
import { Err, Spinner } from '../../components/ui';

type Rating = {
  order_id: string;
  stars: number;
  comment: string;
  at: number;
  table_number: number | null;
  service: string | null;
  total: number;
  items: string[];
};
type Data = {
  count: number;
  last30_count: number;
  average: number | null;
  distribution: Record<string, number>;
  recent: Rating[];
};

// نجمة SVG مرسومة هنا بدل حرف النجمة: حروف الزخرفة ممنوعة في ملفات المشروع (اختبار no-emoji)
const Star = ({ filled, size }: { filled: boolean; size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false" className={filled ? 'text-amber-500' : 'text-stone-300'}>
    <path
      fill="currentColor"
      d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.6 9.7l5.8-.8z"
    />
  </svg>
);

const Stars = ({ n, size = 16 }: { n: number; size?: number }) => (
  <span aria-label={`${n} / 5`} className="inline-flex items-center gap-0.5" dir="ltr">
    {[1, 2, 3, 4, 5].map((i) => (
      <Star key={i} filled={i <= n} size={size} />
    ))}
  </span>
);

export default function DashRatings() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const currency = useAuth((st) => currentMembership(st.me, st.shopId)?.shop.currency) || 'EGP';
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Data>('/api/shop/ratings'));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error != null) return <Err error={error} />;
  if (!data) return <Spinner label={t('loading')} />;

  const maxBar = Math.max(1, ...Object.values(data.distribution).map((v) => Number(v) || 0));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-black text-stone-900">{ar ? 'تقييمات الزباين' : 'Guest ratings'}</h1>
        <p className="text-sm font-semibold text-stone-400">{ar ? 'اللي الزباين قالوه بعد الأكل — من صفحة الطلب' : 'What guests said after their meal, straight from the order page'}</p>
      </div>

      <div className="grid gap-3 md:grid-cols-[240px_1fr]">
        <div className="group-card p-4 text-center">
          <div className="text-5xl font-black tabular-nums text-stone-900">{data.average ?? '—'}</div>
          <div className="mt-1 flex justify-center"><Stars n={Math.round(Number(data.average) || 0)} size={18} /></div>
          <p className="mt-2 text-xs font-extrabold text-stone-400">
            {ar ? `${data.last30_count} تقييم في آخر 30 يوم` : `${data.last30_count} ratings in the last 30 days`}
          </p>
          <p className="text-xs font-bold text-stone-400">{ar ? `الإجمالي ${data.count}` : `${data.count} total`}</p>
        </div>

        <div className="group-card p-4">
          <h2 className="mb-3 text-sm font-black text-stone-700">{ar ? 'التوزيع (30 يوم)' : 'Distribution (30 days)'}</h2>
          <ul className="space-y-1.5">
            {[5, 4, 3, 2, 1].map((s) => {
              const v = Number(data.distribution[String(s)] || 0);
              return (
                <li key={s} className="flex items-center gap-2 text-xs font-extrabold text-stone-500">
                  <span className="w-6 tabular-nums" dir="ltr">{s}/5</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100">
                    <span className="block h-full rounded-full bg-amber-400" style={{ width: `${Math.round((v / maxBar) * 100)}%` }} />
                  </span>
                  <span className="w-8 text-end tabular-nums">{v}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="group-card divide-y divide-black/5">
        {data.recent.length === 0 && (
          <p className="p-8 text-center text-sm font-bold text-stone-400">
            {ar ? 'لسه مفيش تقييمات — أول تقييم هيظهر هنا' : 'No ratings yet — the first one will show up here'}
          </p>
        )}
        {data.recent.map((r) => (
          <div key={r.order_id} className="flex flex-wrap items-start gap-3 p-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Stars n={r.stars} />
                <span className="text-xs font-extrabold text-stone-400" dir="ltr">#{r.order_id.slice(-4)}</span>
                {r.table_number ? (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-600">{ar ? `ترابيزة ${r.table_number}` : `Table ${r.table_number}`}</span>
                ) : (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-600">
                    {r.service === 'takeaway' ? (ar ? 'تيك أواي' : 'Takeaway') : r.service === 'delivery' ? (ar ? 'توصيل' : 'Delivery') : (ar ? 'كاشير' : 'Counter')}
                  </span>
                )}
                <span className="text-[11px] font-bold text-stone-400">{timeAgo(lang, r.at, Date.now())}</span>
              </div>
              {r.comment && <p className="mt-1 rounded-xl bg-stone-50 px-3 py-2 text-sm font-bold text-stone-700">{r.comment}</p>}
              {r.items.length > 0 && <p className="mt-1 truncate text-[11px] font-bold text-stone-400">{r.items.join(' · ')}</p>}
            </div>
            <span className="shrink-0 text-sm font-black tabular-nums text-stone-500">{money(lang, r.total, currency)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
