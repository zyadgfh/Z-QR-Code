import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { type BranchPlan, CHOOSE_TIER_EVENT, supportLink, tierLabel } from '../lib/branchPlan';
import { dashT } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { AnimIcon, AnimatedCheck, AnimatedCross, Btn, Card, CardHead, Err, Field, Input, Ok } from './ui';

type Branch = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  active: boolean;
};

/** الفروع (F-04) — إدارة صلاحية الإعدادات، فاتورة اشتراك واحدة للمحل الأم */
export default function BranchesCard() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [list, setList] = useState<Branch[] | null>(null);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [plan, setPlan] = useState<BranchPlan | null>(null);
  const [limitHit, setLimitHit] = useState(false);

  const flash = (k: string) => {
    setSavedKey(k);
    setTimeout(() => setSavedKey((x) => (x === k ? null : x)), 2000);
  };

  const load = async () => {
    try {
      setList(await api<Branch[]>('/api/shop/branches'));
    } catch (e: any) {
      setError(e.message);
    }
    api<BranchPlan>('/api/shop/branch-plan').then(setPlan).catch(() => setPlan(null));
  };

  useEffect(() => {
    load();
  }, []);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/shop/branches', { method: 'POST', body: { name, address: address || undefined, phone: phone || undefined } });
      setName('');
      setAddress('');
      setPhone('');
      flash('add');
      await load();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'BRANCH_LIMIT') {
        setLimitHit(true);
        await load();
      } else setError(e.message);
    }
    setBusy(false);
  };

  const full = limitHit || (plan ? !plan.can_add_branch : false);
  const nextTiers = plan ? [2, 3].filter((n) => n > plan.branch_limit && n <= plan.self_serve_max) : [];
  const choose = (n: number) => window.dispatchEvent(new CustomEvent(CHOOSE_TIER_EVENT, { detail: n }));

  const patch = async (id: string, body: Record<string, unknown>, k: string) => {
    setError(null);
    try {
      await api(`/api/shop/branches/${id}`, { method: 'PUT', body });
      flash(k);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm(lang === 'ar' ? 'حذف الفرع؟ الطلبات القديمة تحتفظ باسمه.' : 'Delete branch? Past orders keep its name.')) return;
    setError(null);
    try {
      await api(`/api/shop/branches/${id}`, { method: 'DELETE' });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Card data-card>
      <CardHead icon="building" title={t('branches')} desc={t('branchesDesc')} />
      {plan && (
        <p className="mb-3 text-xs font-extrabold text-stone-500">
          {lang === 'ar' ? 'باقتك: ' : 'Your package: '}
          <span className="text-stone-800">{tierLabel(plan.branch_limit, lang)}</span>
          <span className="text-stone-400">
            {' · '}
            {lang === 'ar' ? `مستخدم ${plan.branches_used} من ${plan.branch_limit}` : `${plan.branches_used} of ${plan.branch_limit} in use`}
          </span>
        </p>
      )}
      {error && <Err error={error} />}
      {list === null ? (
        <p className="text-sm font-bold text-stone-400">…</p>
      ) : list.length === 0 ? (
        <p className="text-sm font-bold text-stone-400">{t('noBranches')}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((b) => (
            <li key={b.id} data-card className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2.5">
              <span className="text-sm font-black text-stone-700">{b.name}</span>
              {b.address && <span className="text-xs font-bold text-stone-400">{b.address}</span>}
              <button
                onClick={() => patch(b.id, { active: !b.active }, `act-${b.id}`)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold transition active:scale-95 ${b.active ? 'bg-teal-700 text-white' : 'bg-white text-stone-400 shadow-sm'}`}
              >
                {b.active ? <AnimatedCheck variant="stroke" size={14} /> : <AnimatedCross size={13} />}
                <span>{t('branchActive')}</span>
              </button>
              {savedKey === `act-${b.id}` && <Ok>{t('saved')}</Ok>}
              <Btn variant="ghost" className="ms-auto !px-2 text-stone-400 hover:text-red-500" onClick={() => remove(b.id)} aria-label={t('delete')}>
                <AnimIcon name="trash" size={15} />
              </Btn>
            </li>
          ))}
        </ul>
      )}

      {full ? (
        <div role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-black text-amber-900">{lang === 'ar' ? 'يرجى ترقية الخطة لإضافة فروع جديدة' : 'Please upgrade your plan to add new branches'}</p>
          <p className="mt-1 text-xs font-bold text-amber-800/80">
            {lang === 'ar'
              ? `باقتك الحالية ${tierLabel(plan?.branch_limit ?? 1, lang)} وكلها مستخدمة.`
              : `Your current package covers ${tierLabel(plan?.branch_limit ?? 1, lang)} and all are in use.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {nextTiers.map((n) => (
              <Btn key={n} variant="soft" onClick={() => choose(n)}>
                {tierLabel(n, lang)} · {plan?.prices[String(n)]} {lang === 'ar' ? 'ج.م/شهر' : 'EGP/mo'}
              </Btn>
            ))}
            <a
              href={supportLink(plan, lang)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center rounded-xl px-3 py-2 text-sm font-extrabold text-amber-900 underline"
            >
              {lang === 'ar' ? 'أكتر من 3 فروع؟ كلم الدعم' : 'More than 3? Contact support'}
            </a>
          </div>
        </div>
      ) : (
      <>
      <div className="mt-4 grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-3">
        <Field label={t('branchName')}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('branchAddress')}><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label={t('branchPhone')}><Input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Btn onClick={add} disabled={busy || name.trim().length < 2}>
          {busy ? (
            '…'
          ) : (
            <>
              <AnimIcon name="plus" size={14} />
              <span>{t('addBranch')}</span>
            </>
          )}
        </Btn>
        {savedKey === 'add' && <Ok>{t('saved')}</Ok>}
      </div>
      </>
      )}
    </Card>
  );
}
