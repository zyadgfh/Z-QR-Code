import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { money } from '../lib/i18n';
import { AnimatedCheck, AnimatedCross, AnimIcon, Btn, Card, CardHead, Err, Spinner } from './ui';

/**
 * صندوق مقترحات تعديل المنيو (المرحلة 4).
 *
 * أي تعديل مقترح — من الذكاء الاصطناعي أو من أي وكيل — بيوصل هنا كـ«معلّق»،
 * والمالك بيشوف الفرق قبل/بعد ويوافق أو يرفض. المنيو الحقيقي ما بيتغيّرش غير
 * بموافقة، وكل قرار بيتسجل في السجل تحت بأسفل البطاقة (مين، إمتى، قبل وبعد).
 */

type Proposal = {
  id: string;
  item_id: string;
  item_name: string | null;
  kind: 'price' | 'description' | 'name_en' | 'category' | 'image';
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  status: string;
  source: string;
  note: string | null;
  display?: { before: string | null; after: string | null } | null;
  created_at: number;
};

type ApprovalRow = {
  id: string;
  proposal_id: string;
  item_name: string | null;
  kind: string;
  action: 'approve' | 'reject' | 'blocked_stale';
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  actor_name: string | null;
  note: string | null;
  at: number;
};

const KIND_LABEL: Record<string, { ar: string; en: string }> = {
  price: { ar: 'السعر', en: 'Price' },
  description: { ar: 'الوصف', en: 'Description' },
  name_en: { ar: 'الاسم الإنجليزي', en: 'English name' },
  category: { ar: 'التصنيف', en: 'Category' },
  image: { ar: 'الصورة', en: 'Image' },
};

const ACTION_LABEL: Record<string, { ar: string; en: string }> = {
  approve: { ar: 'تمت الموافقة', en: 'Approved' },
  reject: { ar: 'مرفوض', en: 'Rejected' },
  blocked_stale: { ar: 'اترفض: الصنف اتغيّر', en: 'Blocked: item changed' },
};

function fmtTime(ts: number) {
  try {
    return new Date(ts).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '';
  }
}

export default function ProposalsCard({ lang, currency = 'EGP' }: { lang: 'ar' | 'en'; currency?: string }) {
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [log, setLog] = useState<ApprovalRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [p, a] = await Promise.all([
        api<{ items: Proposal[] }>('/api/shop/ai/proposals?status=pending'),
        api<{ items: ApprovalRow[] }>('/api/shop/ai/approvals'),
      ]);
      setItems(p.items || []);
      setLog((a.items || []).slice(0, 8));
      setError(null);
    } catch (e: any) {
      setError(e.message || 'خطأ');
      setItems([]);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const decide = async (id: string, action: 'approve' | 'reject') => {
    setBusy(id + action);
    setError(null);
    try {
      await api(`/api/shop/ai/proposals/${id}/${action}`, { method: 'POST', body: {} });
      await load();
    } catch (e: any) {
      setError(e.message || 'خطأ');
    }
    setBusy(null);
  };

  const show = (value: unknown) => {
    if (value === null || value === undefined || value === '') return lang === 'ar' ? '(فاضي)' : '(empty)';
    if (typeof value === 'number') return money(lang, value, currency);
    return String(value).slice(0, 90);
  };

  return (
    <Card data-card>
      <CardHead
        icon="sparkles"
        title={lang === 'ar' ? 'مقترحات تعديل المنيو' : 'Menu change proposals'}
        desc={
          lang === 'ar'
            ? 'أي تعديل مقترح من الذكاء الاصطناعي بيقف هنا لحد ما توافق — المنيو ما بيتغيّرش لوحده'
            : 'AI suggestions wait here until you approve — nothing changes the live menu by itself'
        }
      />
      {items === null ? (
        <div className="flex justify-center py-4">
          <Spinner />
        </div>
      ) : items.length === 0 ? (
        <p className="py-2 text-sm font-bold text-stone-400">
          {lang === 'ar' ? 'مفيش مقترحات معلّقة دلوقتي' : 'No pending proposals right now'}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((p) => (
            <li key={p.id} className="rounded-2xl border border-stone-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-extrabold text-stone-800">
                  {p.item_name || p.item_id}
                  <span className="ms-2 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-black text-teal-800">
                    {KIND_LABEL[p.kind] ? KIND_LABEL[p.kind][lang] : p.kind}
                  </span>
                  {p.source === 'ai' && (
                    <span className="ms-1 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-black text-violet-700">
                      {lang === 'ar' ? 'اقتراح AI' : 'AI'}
                    </span>
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <Btn variant="primary" onClick={() => decide(p.id, 'approve')} disabled={busy !== null}>
                    {busy === p.id + 'approve' ? '…' : lang === 'ar' ? 'موافقة وتطبيق' : 'Approve'}
                  </Btn>
                  <Btn variant="ghost" onClick={() => decide(p.id, 'reject')} disabled={busy !== null}>
                    {busy === p.id + 'reject' ? '…' : lang === 'ar' ? 'رفض' : 'Reject'}
                  </Btn>
                </div>
              </div>
              <div className="mt-2 grid gap-1 text-xs font-bold sm:grid-cols-2">
                <p className="text-stone-500">
                  {lang === 'ar' ? 'قبل' : 'Before'}:{' '}
                  {p.display ? p.display.before || '—' : Object.entries(p.before || {}).map(([, v]) => show(v)).join(' · ')}
                </p>
                <p className="text-teal-800">
                  {lang === 'ar' ? 'بعد' : 'After'}:{' '}
                  {p.display ? p.display.after || '—' : Object.entries(p.after || {}).map(([, v]) => show(v)).join(' · ')}
                </p>
              </div>
              {p.note && <p className="mt-1 text-[11px] font-bold text-stone-400">{p.note}</p>}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="mt-2"><Err error={error} /></div>}

      {log.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-black text-stone-500">
            {lang === 'ar' ? 'سجل الموافقات' : 'Approval log'} ({log.length})
          </summary>
          <ul className="mt-2 space-y-1 text-[11px] font-bold text-stone-500">
            {log.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-1.5">
                {row.action === 'approve' ? (
                  <AnimatedCheck variant="stroke" tone="emerald" size={12} />
                ) : (
                  <AnimatedCross size={12} />
                )}
                <span className="text-stone-800">{ACTION_LABEL[row.action] ? ACTION_LABEL[row.action][lang] : row.action}</span>
                <span>· {row.item_name || ''}</span>
                <span>· {KIND_LABEL[row.kind] ? KIND_LABEL[row.kind][lang] : row.kind}</span>
                <span className="text-stone-400">· {row.actor_name || '—'}</span>
                <span className="text-stone-400">· {fmtTime(row.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
