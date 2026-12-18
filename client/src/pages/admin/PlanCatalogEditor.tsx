import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { AnimIcon, Btn, Card, CardHead, Chip, Err, Field, Input, Ok, Spinner } from '../../components/ui';

/**
 * محرر كتالوج الباقات والميزات (المرحلة 3): الباقات وأعلام الميزات بقت بيانات
 * في القاعدة، والتعديل من هنا بيسري على الخادم فورًا بلا نشر. الشاشة بتقرأ
 * الكتالوج الفعلي (الافتراضي أو المحفوظ)، وبتورّي مصدره وهل الكاش شغال.
 */

type Plan = {
  id: string;
  name_ar: string;
  name_en: string;
  branches: number;
  staff: number | null;
  items: number | null;
  orders_per_month: number | null;
  modules: string[];
};

type Catalog = {
  plans: Plan[];
  branch_prices: Record<string, number>;
  branch_prices_source: 'settings' | 'catalog';
  grace_days: number;
  modules: Record<string, { ar: string; en: string }>;
  module_keys: string[];
  source: 'db' | 'defaults';
  rev: number;
  updated_at: number | null;
  feature_flags: Array<{ key: string; enabled: boolean; shops_enabled: string[]; shops_disabled: string[]; note?: string }>;
  cache?: { loads: number; cached_at: number; source: string };
  cache_ttl_ms?: number;
};

const LIMIT_FIELDS: Array<{ key: 'branches' | 'staff' | 'items' | 'orders_per_month'; ar: string; en: string }> = [
  { key: 'branches', ar: 'فروع', en: 'Branches' },
  { key: 'staff', ar: 'موظفون', en: 'Staff' },
  { key: 'items', ar: 'أصناف', en: 'Items' },
  { key: 'orders_per_month', ar: 'طلبات/شهر', en: 'Orders/mo' },
];

export default function PlanCatalogEditor({ lang, onSaved }: { lang: 'ar' | 'en'; onSaved?: () => void }) {
  const ar = lang === 'ar';
  const [data, setData] = useState<Catalog | null>(null);
  const [draft, setDraft] = useState<Catalog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    api<Catalog>('/api/admin/plan-catalog')
      .then((out) => {
        setData(out);
        setDraft(JSON.parse(JSON.stringify(out)));
      })
      .catch(setError);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error && !draft) return <Card><Err error={error} /></Card>;
  if (!draft) return <Spinner label={ar ? 'بنقرأ كتالوج الباقات' : 'Loading the plan catalog'} />;

  const setPlanField = (id: string, key: string, value: unknown) => {
    setSaved(false);
    setDraft((cur) => {
      if (!cur) return cur;
      return {
        ...cur,
        plans: cur.plans.map((p) => (p.id === id ? { ...p, [key]: value } : p)),
      };
    });
  };

  const toggleModule = (id: string, module: string) => {
    setDraft((cur) => {
      if (!cur) return cur;
      return {
        ...cur,
        plans: cur.plans.map((p) => {
          if (p.id !== id) return p;
          const has = p.modules.includes(module);
          return { ...p, modules: has ? p.modules.filter((m) => m !== module) : [...p.modules, module] };
        }),
      };
    });
    setSaved(false);
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const out = await api<Catalog>('/api/admin/plan-catalog', {
        method: 'PUT',
        body: {
          plans: draft.plans.map((p) => ({
            id: p.id,
            name_ar: p.name_ar,
            name_en: p.name_en,
            branches: p.branches,
            staff: p.staff === null ? null : Number(p.staff),
            items: p.items === null ? null : Number(p.items),
            orders_per_month: p.orders_per_month === null ? null : Number(p.orders_per_month),
            modules: p.modules,
          })),
          branch_prices: draft.branch_prices,
          grace_days: Number(draft.grace_days),
        },
      });
      setData(out);
      setDraft(JSON.parse(JSON.stringify(out)));
      setSaved(true);
      onSaved?.();
    } catch (e) {
      setError(e instanceof ApiError ? e : e);
    }
    setBusy(false);
  };

  const reset = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const out = await api<Catalog>('/api/admin/plan-catalog', { method: 'DELETE' });
      setData(out);
      setDraft(JSON.parse(JSON.stringify(out)));
      setSaved(true);
      onSaved?.();
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };

  const toggleFlag = async (key: string, enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/feature-flags/${key}`, { method: 'PUT', body: { enabled } });
      load();
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };

  const dirty = JSON.stringify(draft) !== JSON.stringify(data);
  const flagOf = (key: string) => draft.feature_flags.find((f) => f.key === key);
  const num = (v: number | null) => (v === null || v === undefined ? '' : String(v));

  return (
    <Card data-card>
      <CardHead
        icon="layers"
        title={ar ? 'كتالوج الباقات والميزات' : 'Plan catalog & feature flags'}
        desc={
          ar
            ? 'الحدود والوحدات وسعر سلم الفروع وأيام السماح — كلها بيانات في القاعدة. أي تعديل هنا بيسري على الخادم فورًا بلا نشر، وبيتسجل في سجل التدقيق.'
            : 'Limits, modules, the branch price ladder and grace days are data now. Edits apply server-side with no deploy and are written to the audit log.'
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold text-stone-500">
        <Chip color={draft.source === 'db' ? 'teal' : 'stone'}>
          {draft.source === 'db'
            ? ar
              ? `محفوظ في القاعدة (نسخة ${draft.rev})`
              : `Saved in the database (rev ${draft.rev})`
            : ar
              ? 'الافتراضي المدمج'
              : 'Built-in defaults'}
        </Chip>
        {draft.updated_at ? (
          <span>
            {ar ? 'آخر تعديل: ' : 'Last edit: '}
            <span dir="ltr">{new Date(draft.updated_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</span>
          </span>
        ) : null}
        {data?.cache ? (
          <span className="text-stone-400">
            {ar ? `كاش: ${data.cache.loads} قراءة` : `cache: ${data.cache.loads} loads`}
          </span>
        ) : null}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-start text-xs">
          <thead className="text-[11px] font-black text-stone-400">
            <tr>
              <th className="p-2 text-start">{ar ? 'الباقة' : 'Plan'}</th>
              {LIMIT_FIELDS.map((f) => (
                <th key={f.key} className="p-2 text-start">
                  {ar ? f.ar : f.en}
                </th>
              ))}
              <th className="p-2 text-start">{ar ? 'الوحدات' : 'Modules'}</th>
            </tr>
          </thead>
          <tbody>
            {draft.plans.map((p) => (
              <tr key={p.id} className="border-t border-stone-100">
                <td className="p-2">
                  <span className="block font-extrabold text-stone-800">{ar ? p.name_ar : p.name_en}</span>
                  <span className="block text-[11px] font-mono text-stone-400" dir="ltr">
                    {p.id}
                  </span>
                </td>
                {LIMIT_FIELDS.map((f) => (
                  <td key={f.key} className="p-2">
                    <Input
                      dir="ltr"
                      className="max-w-24"
                      inputMode="numeric"
                      placeholder={ar ? 'بلا حد' : 'No limit'}
                      value={num(p[f.key])}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        setPlanField(p.id, f.key, raw === '' ? (f.key === 'branches' ? 1 : null) : Number(raw));
                      }}
                    />
                  </td>
                ))}
                <td className="p-2">
                  <div className="flex flex-wrap gap-1.5">
                    {draft.module_keys.map((m) => {
                      const on = p.modules.includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleModule(p.id, m)}
                          aria-pressed={on}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold transition ${on ? 'bg-teal-50 text-teal-800' : 'bg-stone-100 text-stone-400'}`}
                        >
                          {ar ? draft.modules[m]?.ar : draft.modules[m]?.en}
                        </button>
                      );
                    })}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <Field label={ar ? 'أيام السماح بعد انتهاء الاشتراك' : 'Grace days after the paid period'}>
          <Input
            type="number"
            min={0}
            max={30}
            dir="ltr"
            value={String(draft.grace_days)}
            onChange={(e) => setDraft({ ...draft, grace_days: Number(e.target.value) })}
          />
        </Field>
        {[1, 2, 3].map((n) => (
          <Field key={n} label={ar ? `سعر باقة ${n} فرع (ج.م/شهر)` : `${n}-branch price (EGP/mo)`}>
            <Input
              type="number"
              min={1}
              dir="ltr"
              value={String(draft.branch_prices[String(n)] ?? '')}
              onChange={(e) => setDraft({ ...draft, branch_prices: { ...draft.branch_prices, [String(n)]: Number(e.target.value) } })}
            />
          </Field>
        ))}
      </div>
      <p className="mt-2 text-[11px] font-bold text-stone-400">
        {ar
          ? 'سلم الأسعار ده هو اللي بيتحصّل فعلًا (بيتكتب في إعدادات المنصة مع الحفظ)، والسعر المخصص لأي محل بيفضل فوقه.'
          : 'This ladder is what actually gets charged (it is written into the platform settings on save); a shop’s custom price still wins.'}
      </p>

      <div className="mt-5 border-t border-stone-100 pt-4">
        <p className="mb-1 text-sm font-extrabold text-stone-700">{ar ? 'مفاتيح الميزات' : 'Feature flags'}</p>
        <p className="mb-3 text-[11px] font-bold text-stone-400">
          {ar
            ? 'مفتاح مقفول بيقفل الوحدة على كل المحلات (حتى اللي خطتها فيها)، ما عدا المحلات المستثناة من بطاقة اشتراك المحل.'
            : 'A closed flag locks the module for every shop (even ones whose plan includes it), except shops excepted from the shop subscription card.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {draft.module_keys.map((key) => {
            const flag = flagOf(key);
            const enabled = !flag || flag.enabled !== false;
            return (
              <button
                key={key}
                type="button"
                disabled={busy}
                onClick={() => toggleFlag(key, !enabled)}
                className={`flex items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-extrabold transition ${
                  enabled ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <AnimIcon name={enabled ? 'rocket' : 'lock'} size={13} />
                {ar ? draft.modules[key]?.ar : draft.modules[key]?.en}
                <span className="text-[10px] font-bold opacity-70">{enabled ? (ar ? 'مفتوحة' : 'on') : ar ? 'مقفولة' : 'off'}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Btn onClick={save} disabled={busy || !dirty}>
          {busy ? '…' : ar ? 'حفظ الكتالوج' : 'Save catalog'}
        </Btn>
        <Btn variant="soft" onClick={load} disabled={busy}>
          {ar ? 'تراجع' : 'Reload'}
        </Btn>
        <Btn variant="ghost" onClick={reset} disabled={busy}>
          {ar ? 'استعادة الافتراضي' : 'Reset to defaults'}
        </Btn>
        {saved && <Ok>{ar ? 'اتحفظ وسرى على الخادم فورًا' : 'Saved and live on the server'}</Ok>}
      </div>
      {error ? <Err error={error} /> : null}
    </Card>
  );
}
