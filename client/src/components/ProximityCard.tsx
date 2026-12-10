import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { dashT } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { AnimIcon, Btn, Card, CardHead, Err, Field, Input, Ok, Switch } from './ui';

type Config = {
  enabled: boolean;
  lat: number | null;
  lng: number | null;
  radius_m: number;
  title: string;
  message: string;
  code: string | null;
};

type Discount = { id: string; code: string; type: 'percent' | 'fixed'; value: number; active?: boolean };

const RADIUS_MIN_M = 50;
const RADIUS_MAX_M = 5000;

const EMPTY: Config = { enabled: false, lat: null, lng: null, radius_m: 300, title: '', message: '', code: null };

/** عرض «قريب منك» (القرب الجغرافي) — إعداد المحل؛ موقع الزبون لا يوصل للسيرفر ولا يُخزَّن */
export default function ProximityCard() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [discounts, setDiscounts] = useState<Discount[]>([]);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [captured, setCaptured] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<any>('/api/shop/summary')
      .then((s) => {
        const p = (s.shop as any).proximity;
        setCfg(
          p
            ? {
                enabled: p.enabled === true,
                lat: typeof p.lat === 'number' ? p.lat : null,
                lng: typeof p.lng === 'number' ? p.lng : null,
                radius_m: p.radius_m || EMPTY.radius_m,
                title: p.title || '',
                message: p.message || '',
                code: p.code || null,
              }
            : { ...EMPTY }
        );
      })
      .catch((e) => setError(e.message));
    api<Discount[]>('/api/shop/discounts')
      .then((rows) => setDiscounts((rows || []).filter((d) => d.active !== false)))
      .catch(() => setDiscounts([]));
  }, []);

  const capture = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError(t('proximityCaptureFail'));
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCfg((c) =>
          c
            ? {
                ...c,
                lat: Math.round(pos.coords.latitude * 1e6) / 1e6,
                lng: Math.round(pos.coords.longitude * 1e6) / 1e6,
              }
            : c
        );
        setCaptured(true);
        setLocating(false);
      },
      () => {
        setError(t('proximityCaptureFail'));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const save = async () => {
    if (!cfg) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api<any>('/api/shop/settings', {
        method: 'PUT',
        body: {
          proximity: {
            enabled: cfg.enabled,
            lat: cfg.lat,
            lng: cfg.lng,
            radius_m: cfg.radius_m,
            title: cfg.title || null,
            message: cfg.message || null,
            code: cfg.code || null,
          },
        },
      });
      const p = out.proximity || {};
      setCfg({
        enabled: p.enabled === true,
        lat: typeof p.lat === 'number' ? p.lat : null,
        lng: typeof p.lng === 'number' ? p.lng : null,
        radius_m: p.radius_m || EMPTY.radius_m,
        title: p.title || '',
        message: p.message || '',
        code: p.code || null,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  if (!cfg) return null;
  const hasLocation = typeof cfg.lat === 'number' && typeof cfg.lng === 'number';

  return (
    <Card data-card id="proximity-card" className="scroll-mt-24">
      <CardHead icon="map-pin" title={t('proximity')} desc={t('proximityDesc')} />
      {error && <Err error={error} />}

      <div className="flex flex-wrap items-center gap-3">
        <Switch
          checked={cfg.enabled}
          onChange={(v) => setCfg({ ...cfg, enabled: v })}
          disabled={!hasLocation}
          label={t('proximityEnable')}
        />
        <span className={`text-sm font-extrabold ${hasLocation ? 'text-stone-700' : 'text-stone-400'}`}>{t('proximityEnable')}</span>
        {!hasLocation && <span className="text-xs font-bold text-amber-700 dark:text-amber-300">{t('proximityNeedLocation')}</span>}
      </div>

      <div className="mt-4 rounded-2xl bg-[#f5f5f7] p-3">
        <p className="mb-2 inline-flex items-center gap-1.5 text-xs font-black text-stone-500">
          <AnimIcon name="map-pin" size={14} />
          <span>{t('proximityLocation')}</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('proximityLat')}>
            <Input
              type="number"
              step="0.000001"
              min={-90}
              max={90}
              dir="ltr"
              value={cfg.lat ?? ''}
              onChange={(e) => setCfg({ ...cfg, lat: e.target.value === '' ? null : Number(e.target.value) })}
            />
          </Field>
          <Field label={t('proximityLng')}>
            <Input
              type="number"
              step="0.000001"
              min={-180}
              max={180}
              dir="ltr"
              value={cfg.lng ?? ''}
              onChange={(e) => setCfg({ ...cfg, lng: e.target.value === '' ? null : Number(e.target.value) })}
            />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Btn variant="soft" onClick={capture} disabled={locating}>
            <AnimIcon name="map-pin" size={14} />
            <span>{locating ? t('proximityCapturing') : t('proximityCapture')}</span>
          </Btn>
          {captured && <Ok>{t('proximityCaptured')}</Ok>}
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label={t('proximityRadius')}>
          <Input
            type="number"
            min={RADIUS_MIN_M}
            max={RADIUS_MAX_M}
            step={50}
            dir="ltr"
            value={cfg.radius_m}
            onChange={(e) => setCfg({ ...cfg, radius_m: Number(e.target.value) })}
          />
        </Field>
        <Field label={t('proximityCode')}>
          <select
            dir="ltr"
            className="w-full rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-sm font-semibold text-stone-800 outline-none focus:ring-2 focus:ring-[var(--accent-soft)]"
            value={cfg.code || ''}
            onChange={(e) => setCfg({ ...cfg, code: e.target.value || null })}
          >
            <option value="">{t('proximityNoCode')}</option>
            {discounts.map((d) => (
              <option key={d.id} value={d.code}>
                {d.code} ({d.type === 'percent' ? `${d.value}%` : `${d.value}`})
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('proximityTitle')}>
          <Input
            maxLength={60}
            placeholder={t('proximityTitlePh')}
            value={cfg.title}
            onChange={(e) => setCfg({ ...cfg, title: e.target.value })}
          />
        </Field>
        <Field label={t('proximityMessage')}>
          <Input
            maxLength={160}
            placeholder={t('proximityMessagePh')}
            value={cfg.message}
            onChange={(e) => setCfg({ ...cfg, message: e.target.value })}
          />
        </Field>
      </div>
      <p className="mt-2 text-xs font-semibold text-stone-500">{t('proximityRadiusHint')}</p>
      {discounts.length === 0 && <p className="mt-1 text-xs font-semibold text-stone-400">{t('proximityNoDiscounts')}</p>}

      <div className="mt-4 flex items-center gap-2">
        <Btn onClick={save} disabled={busy}>
          {busy ? '…' : t('saveThisSection')}
        </Btn>
        {saved && <Ok>{t('saved')}</Ok>}
      </div>
    </Card>
  );
}
