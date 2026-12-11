import { useState } from 'react';
import { custT, type Lang } from '../lib/i18n';
import { AnimIcon } from './ui';
import { formatDistance, proximityState, type PublicProximity } from '../lib/proximity.mjs';

type Phase = 'idle' | 'asking' | 'near' | 'far' | 'denied' | 'unsupported' | 'error';

/**
 * عرض «قريب منك» للزبون — القرب الجغرافي بنسخة الويب.
 *
 * الموقع بيتبعت للمتصفح بس لما الزبون يدوس الزر (إذن صريح)، والمسافة بتتحسب هنا
 * على الجهاز. مفيش تخزين للإحداثيات، مفيش إرسال للسيرفر، ومفيش تتبع في الخلفية:
 * المتصفح مايقدرش يعمل geofencing والتطبيق مقفول، فدي النسخة اللي تنفع فعلًا.
 */
export default function NearbyOffer({ proximity, lang }: { proximity: PublicProximity | null; lang: Lang }) {
  const t = custT(lang);
  const [phase, setPhase] = useState<Phase>('idle');
  const [distance, setDistance] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);

  if (!proximity || hidden) return null;

  const share = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPhase('unsupported');
      return;
    }
    setPhase('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // الإحداثيات عاشت جوه الاستدعاء ده بس — مفيش تخزين ولا إرسال لأي مكان
        const result = proximityState(
          { ...proximity, enabled: true },
          { lat: pos.coords.latitude, lng: pos.coords.longitude }
        );
        if (result.state === 'off') {
          setPhase('error');
          return;
        }
        setDistance(result.distance_m);
        setPhase(result.state);
      },
      (err) => setPhase(err && err.code === 1 ? 'denied' : 'error'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  };

  const copyCode = async () => {
    if (!proximity.code) return;
    try {
      await navigator.clipboard.writeText(proximity.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false); // الكود ظاهر ومحدد يدويًا لو النسخ مقفول
    }
  };

  const near = phase === 'near';
  const away = distance !== null ? formatDistance(lang, distance) : '';

  return (
    <div
      data-proximity={phase}
      className={`mt-4 rounded-[22px] border p-4 transition ${
        near ? 'border-[var(--tint)]/40 bg-[var(--accent-soft)]' : 'border-[var(--border)] bg-[var(--surface-2)]'
      }`}
    >
      <div className="flex items-start gap-3">
        <span className="tint-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
          <AnimIcon name="map-pin" size={18} />
        </span>

        <div className="min-w-0 flex-1">
          {/* العنوان قبل الإذن محايد — نص العرض صاحب المحل مايظهرش غير بعد ما الزبون يشارك */}
          <p className="text-sm font-extrabold text-label">{near ? proximity.title || t('nearTitle') : t('nearPrompt')}</p>

          {phase === 'idle' && (
            <p className="mt-1 text-xs font-medium leading-relaxed text-label-2">{t('nearAsk')}</p>
          )}
          {phase === 'asking' && <p className="mt-1 text-xs font-bold text-label-2">{t('nearAsking')}</p>}
          {phase === 'near' && (
            <>
              <p className="mt-1 text-xs font-bold text-tint">{t('nearWithin', { d: away })}</p>
              {proximity.message && (
                <p className="mt-1.5 text-sm font-semibold leading-relaxed text-label">{proximity.message}</p>
              )}
              {proximity.code && (
                <button
                  type="button"
                  onClick={copyCode}
                  className="mt-2 inline-flex min-h-9 items-center gap-2 rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-black text-label transition active:scale-95"
                >
                  <span dir="ltr" className="tracking-widest">{proximity.code}</span>
                  <span className="text-[11px] font-bold text-label-3">{copied ? t('nearCopied') : t('nearCopy')}</span>
                </button>
              )}
            </>
          )}
          {phase === 'far' && <p className="mt-1 text-xs font-medium leading-relaxed text-label-2">{t('nearFar', { d: away })}</p>}
          {phase === 'denied' && <p className="mt-1 text-xs font-medium leading-relaxed text-label-2">{t('nearDenied')}</p>}
          {phase === 'unsupported' && <p className="mt-1 text-xs font-medium leading-relaxed text-label-2">{t('nearUnsupported')}</p>}
          {phase === 'error' && <p className="mt-1 text-xs font-medium leading-relaxed text-label-2">{t('nearError')}</p>}

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {phase === 'idle' || phase === 'asking' ? (
              <button
                type="button"
                onClick={share}
                disabled={phase === 'asking'}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--tint)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--on-tint)] transition hover:brightness-105 active:scale-95 disabled:opacity-60"
              >
                <AnimIcon name="map-pin" size={14} />
                <span>{t('nearShare')}</span>
              </button>
            ) : null}
            {phase === 'far' || phase === 'denied' || phase === 'error' ? (
              <button
                type="button"
                onClick={share}
                className="inline-flex min-h-9 items-center rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-xs font-extrabold text-label-2 transition hover:text-tint active:scale-95"
              >
                {t('nearRetry')}
              </button>
            ) : null}
            {phase !== 'asking' && (
              <button
                type="button"
                onClick={() => setHidden(true)}
                className="text-[11px] font-bold text-label-3 transition hover:text-label"
              >
                {t('nearHide')}
              </button>
            )}
          </div>

          <p className="mt-2 text-[10px] font-medium leading-relaxed text-label-3">{t('nearPrivacy')}</p>
        </div>
      </div>
    </div>
  );
}
