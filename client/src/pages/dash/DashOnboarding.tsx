import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { API_BASE, api } from '../../lib/api';
import { dashT } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, AnimatedCheck, Btn, Err, Field, Input, Spinner } from '../../components/ui';

/**
 * إعداد المقهى في أربع خطوات (البند 3): الهوية والعملة ← المواعيد والطاولات ←
 * منيو CSV ← النشر. نفس ترتيب المسار على تطبيق Expo، وباستخدام نفس endpoints
 * (/api/shop/settings، /api/shop/menu/import، /api/shop/onboarding/publish).
 */

type ImportResult = {
  dry_run: boolean;
  created_categories: number;
  created_items: number;
  errors: Array<{ row: number; error: string }>;
};

type OnboardingStatus = {
  published: boolean;
  url: string | null;
  shop: {
    name: string;
    slug: string;
    currency: string;
    tax_percent: number | null;
    hours: Array<{ open: string; close: string } | null> | null;
    table_count: number | null;
  };
  steps: { identity: boolean; hours: boolean; menu: boolean };
  menu_items: number;
  missing: string[];
};

const CURRENCIES = ['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'USD', 'EUR'];
const DEFAULT_HOURS: Array<{ open: string; close: string } | null> = Array(7).fill({ open: '09:00', close: '23:00' });
const DAY_DATE = new Date(Date.UTC(2024, 0, 7)); // 2024-01-07 = الأحد (0=الأحد في مصفوفة المواعيد)

export default function DashOnboarding() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const navigate = useNavigate();
  const ar = lang === 'ar';

  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);

  // الخطوة 1 — الهوية والمال
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('EGP');
  const [tax, setTax] = useState('');
  // الخطوة 2 — المواعيد والطاولات
  const [hoursOn, setHoursOn] = useState(false);
  const [hours, setHours] = useState<Array<{ open: string; close: string } | null>>(DEFAULT_HOURS);
  const [tables, setTables] = useState('10');
  // الخطوة 3 — CSV
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [importedCount, setImportedCount] = useState(0);

  const load = useCallback(async () => {
    try {
      const s = await api<OnboardingStatus>('/api/shop/onboarding');
      setStatus(s);
      setName((v) => v || s.shop.name);
      setCurrency(s.shop.currency || 'EGP');
      setTax((v) => v || (s.shop.tax_percent !== null && s.shop.tax_percent !== undefined ? String(s.shop.tax_percent) : ''));
      setTables((v) => (v === '10' && s.shop.table_count ? String(s.shop.table_count) : v));
      if (Array.isArray(s.shop.hours)) {
        setHours(s.shop.hours);
        setHoursOn(true);
      }
      return s;
    } catch {
      return null;
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const go = (n: number) => {
    setError(null);
    setNotice(null);
    setStep(n);
  };

  const saveIdentity = async () => {
    setBusy(true);
    setError(null);
    try {
      if (name.trim().length < 2) throw new Error(ar ? 'اسم الكافيه حرفين على الأقل' : 'Café name needs at least 2 characters');
      const taxNum = Number(tax);
      if (!Number.isFinite(taxNum) || taxNum < 0 || taxNum > 30) throw new Error(ar ? 'الضريبة من 0 إلى 30' : 'Tax must be 0–30');
      await api('/api/shop/settings', { method: 'PUT', body: { name: name.trim(), currency, tax_percent: taxNum } });
      await load();
      go(1);
    } catch (e: any) {
      setError(e?.message || 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const saveSchedule = async () => {
    setBusy(true);
    setError(null);
    try {
      const tableNum = Number(tables);
      if (!Number.isFinite(tableNum) || tableNum < 1 || tableNum > 100) throw new Error(ar ? 'الطاولات بين 1 و100' : 'Tables must be 1–100');
      if (hoursOn) {
        const bad = hours.some((d) => d && (!/^\d{2}:\d{2}$/.test(d.open) || !/^\d{2}:\d{2}$/.test(d.close)));
        if (bad) throw new Error(ar ? 'صيغة الوقت HH:MM' : 'Time format must be HH:MM');
      }
      await api('/api/shop/settings', {
        method: 'PUT',
        body: { hours: hoursOn ? hours : null, table_count: tableNum },
      });
      await load();
      go(2);
    } catch (e: any) {
      setError(e?.message || 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/shop/menu/import-template`, { credentials: 'include' });
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'menu-template.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError(ar ? 'تعذر تنزيل القالب' : 'Could not download the template');
    }
  };

  const runImport = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!csv.trim()) throw new Error(ar ? 'الصق محتوى CSV أولًا' : 'Paste the CSV contents first');
      const res = await api<ImportResult>('/api/shop/menu/import', { method: 'POST', body: { csv, dry_run: dryRun } });
      setPreview(res);
      if (!dryRun) {
        setImportedCount(res.created_items);
        setNotice(t('obImported', { n: res.created_items }));
        await load();
      }
    } catch (e: any) {
      setError(e?.message || 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ published: boolean; url: string }>('/api/shop/onboarding/publish', { method: 'POST', body: {} });
      setPublishedUrl(res.url);
      await load();
    } catch (e: any) {
      setError(e?.message || 'خطأ');
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <Spinner label={t('loading')} />;
  if (status?.published && !publishedUrl) return <Navigate to="/dash" replace />;

  const steps = [t('obS1'), t('obS2'), t('obS3'), t('obS4')];
  const ready = status ? status.steps.identity && status.steps.hours && status.steps.menu : false;

  return (
    <div dir={ar ? 'rtl' : 'ltr'} className="mx-auto w-full max-w-2xl space-y-5 pb-16 pt-4">
      {/* شريط الخطوات */}
      <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
        <h1 className="text-xl font-extrabold text-stone-900">{t('obTitle')}</h1>
        <p className="mt-1 text-sm leading-relaxed text-stone-500">{t('obIntro')}</p>
        <div className="mt-4 flex items-center gap-2">
          {steps.map((label, i) => (
            <div key={label} className="flex flex-1 flex-col items-center gap-1.5">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold transition ${
                  i < step || publishedUrl
                    ? 'bg-teal-700 text-white'
                    : i === step
                      ? 'bg-tint text-white ring-4 ring-teal-100'
                      : 'bg-stone-100 text-stone-400'
                }`}
              >
                {i < step || publishedUrl ? <AnimatedCheck variant="stroke" tone="white" size={14} /> : i + 1}
              </div>
              <span className={`text-center text-[11px] font-bold ${i === step ? 'text-teal-800' : 'text-stone-400'}`}>{label}</span>
            </div>
          ))}
        </div>
        {!publishedUrl && <p className="mt-3 text-xs font-bold text-stone-400">{t('obStep', { n: step + 1 })}</p>}
      </div>

      {error && <Err error={error} />}
      {notice && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-extrabold text-teal-800">{notice}</div>
      )}

      {/* النشر تم — بدل المحتوى */}
      {publishedUrl ? (
        <div className="rounded-3xl border border-teal-200 bg-white p-6 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50">
            <AnimatedCheck variant="celebrate" size={30} />
          </div>
          <h2 className="mt-3 text-lg font-extrabold text-stone-900">{t('obLive')}</h2>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <a
              href={publishedUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-tint inline-flex min-h-11 items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold"
            >
              <AnimIcon name="store" size={15} />
              <span>{t('obView')}</span>
            </a>
            <Btn variant="ghost" onClick={() => navigate('/dash')}>
              {t('obOpenDash')}
            </Btn>
          </div>
        </div>
      ) : step === 0 ? (
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 font-extrabold text-stone-800">{t('obS1')}</h2>
          <div className="space-y-4">
            <Field label={t('obName')}>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} minLength={2} />
            </Field>
            <Field label={t('obSlug')}>
              <Input value={status?.shop.slug || ''} dir="ltr" readOnly className="bg-stone-50 text-stone-500" />
            </Field>
            <p className="-mt-2 text-xs font-bold text-stone-400">{t('obSlugLock')}</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={t('obCurrency')}>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-bold"
                  dir="ltr"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('obTax')}>
                <>
                  <Input
                    value={tax}
                    onChange={(e) => setTax(e.target.value)}
                    inputMode="decimal"
                    dir="ltr"
                    placeholder="0"
                  />
                  <p className="mt-1 text-xs font-bold text-stone-400">{t('obTaxHint')}</p>
                </>
              </Field>
            </div>
          </div>
          <div className="mt-5 flex justify-end">
            <Btn onClick={saveIdentity} disabled={busy}>
              <span>{busy ? '…' : t('obContinue')}</span>
            </Btn>
          </div>
        </div>
      ) : step === 1 ? (
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 font-extrabold text-stone-800">{t('obS2')}</h2>
          <div className="space-y-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-extrabold text-stone-700">
              <input
                type="checkbox"
                checked={hoursOn}
                onChange={(e) => setHoursOn(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              {t('obHoursOn')}
            </label>
            {!hoursOn && <p className="text-xs font-bold text-stone-400">{t('obAlways')}</p>}
            {hoursOn && (
              <div className="space-y-2">
                {hours.map((d, i) => {
                  const dayName = DAY_DATE.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', {
                    weekday: 'long',
                    timeZone: 'UTC',
                  });
                  return (
                    <div key={i} className="flex items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2">
                      <span className="w-24 shrink-0 text-sm font-extrabold text-stone-600">{dayName}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setHours((hs) => hs.map((x, xi) => (xi === i ? (x ? null : { open: '09:00', close: '23:00' }) : x)))
                        }
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${
                          d ? 'bg-teal-700 text-white' : 'bg-white text-stone-400 shadow-sm'
                        }`}
                      >
                        {d ? t('obOpen') : t('obClosed')}
                      </button>
                      {d && (
                        <>
                          <input
                            type="time"
                            value={d.open}
                            onChange={(e) =>
                              setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, open: e.target.value } : x)))
                            }
                            className="rounded-xl border border-stone-200 bg-white px-2 py-1.5 text-sm font-bold"
                            dir="ltr"
                          />
                          <span className="text-stone-300">→</span>
                          <input
                            type="time"
                            value={d.close}
                            onChange={(e) =>
                              setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, close: e.target.value } : x)))
                            }
                            className="rounded-xl border border-stone-200 bg-white px-2 py-1.5 text-sm font-bold"
                            dir="ltr"
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <Field label={t('obTables')}>
              <Input
                value={tables}
                onChange={(e) => setTables(e.target.value.replace(/\D/g, ''))}
                inputMode="numeric"
                dir="ltr"
                maxLength={3}
              />
            </Field>
          </div>
          <div className="mt-5 flex justify-between">
            <Btn variant="ghost" onClick={() => go(0)}>
              {t('obPrev')}
            </Btn>
            <Btn onClick={saveSchedule} disabled={busy}>
              <span>{busy ? '…' : t('obContinue')}</span>
            </Btn>
          </div>
        </div>
      ) : step === 2 ? (
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 font-extrabold text-stone-800">{t('obS3')}</h2>
          <p className="mb-3 text-sm leading-relaxed text-stone-500">{t('obCsvDesc')}</p>
          <div className="mb-3">
            <Btn variant="ghost" onClick={downloadTemplate}>
              <AnimIcon name="download" size={15} />
              <span>{t('obTemplate')}</span>
            </Btn>
          </div>
          <textarea
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            rows={8}
            dir="ltr"
            placeholder={t('obCsvPh')}
            className="w-full rounded-2xl border border-stone-200 bg-white px-3 py-2.5 font-mono text-sm"
          />
          {preview && (
            <div className="mt-3 rounded-2xl bg-stone-50 p-3 text-sm">
              <p className="font-extrabold text-stone-700">
                {preview.dry_run
                  ? ar
                    ? `معاينة: ${preview.errors.length} ملاحظة — لم يُكتب شيء`
                    : `Preview: ${preview.errors.length} notes — nothing written`
                  : t('obImported', { n: preview.created_items })}
              </p>
              {preview.errors.length > 0 && (
                <ul className="mt-1.5 max-h-32 space-y-1 overflow-auto text-xs text-stone-500">
                  {preview.errors.map((e) => (
                    <li key={`${e.row}-${e.error}`} dir="rtl">
                      <span className="font-bold text-stone-600">#{e.row}</span> {e.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="mt-4 flex flex-wrap justify-between gap-2">
            <Btn variant="ghost" onClick={() => go(1)}>
              {t('obPrev')}
            </Btn>
            <div className="flex gap-2">
              <Btn variant="ghost" onClick={() => runImport(true)} disabled={busy}>
                {t('obPreview')}
              </Btn>
              <Btn onClick={() => runImport(false)} disabled={busy}>
                <span>{busy ? '…' : t('obImport')}</span>
              </Btn>
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <Btn variant="ghost" onClick={() => go(3)} disabled={!status?.steps.menu}>
              {t('obNext')} →
            </Btn>
          </div>
        </div>
      ) : (
        <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-extrabold text-stone-800">{t('obS4')}</h2>
          <ul className="space-y-2">
            {(
              [
                { ok: status?.steps.identity, label: t('obNeed', { what: t('obWhatTax') }) },
                { ok: status?.steps.hours, label: t('obNeed', { what: t('obWhatHours') }) },
                {
                  ok: status?.steps.menu,
                  label: status?.steps.menu
                    ? ar
                      ? `المنيو: ${status?.menu_items ?? 0} صنف`
                      : `Menu: ${status?.menu_items ?? 0} items`
                    : t('obNeed', { what: t('obWhatMenu') }),
                },
              ] as Array<{ ok?: boolean; label: string }>
            ).map((row) => (
              <li key={row.label} className="flex items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-sm font-bold">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full ${
                    row.ok ? 'bg-teal-700 text-white' : 'bg-stone-200 text-stone-500'
                  }`}
                >
                  {row.ok ? <AnimatedCheck variant="stroke" tone="white" size={12} /> : <span className="text-[10px]">—</span>}
                </span>
                <span className={row.ok ? 'text-stone-700' : 'text-stone-500'}>{row.label}</span>
              </li>
            ))}
          </ul>
          <div className="mt-5 flex justify-between">
            <Btn variant="ghost" onClick={() => go(2)}>
              {t('obPrev')}
            </Btn>
            <Btn onClick={publish} disabled={busy || !ready}>
              <AnimIcon name="rocket" size={15} />
              <span>{busy ? '…' : t('obPublish')}</span>
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}
