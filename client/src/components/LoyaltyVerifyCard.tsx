import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Lang } from '../lib/i18n';
import { AnimIcon, AnimatedCheck, AnimatedStar } from './ui';

export type LoyaltyInfo = {
  enabled: boolean;
  // SEC-09: الرصيد null لحد ما الرقم يتوثق — معرفة الرقم لوحدها ما بقتش تكشف النقاط
  points: number | null;
  points_visible?: boolean;
  points_per_unit: number;
  redeem_value: number;
  max_percent: number;
  verified: boolean;
  auth: {
    totp_enabled: boolean;
    telegram_linked: boolean;
    telegram_available: boolean;
  };
};

const TOKEN_PREFIX = 'qm-loyalty-tok:';

export function readLoyaltyToken(phone: string): string | null {
  try {
    const clean = phone.replace(/[\s\-().]/g, '');
    return sessionStorage.getItem(TOKEN_PREFIX + clean);
  } catch {
    return null;
  }
}

export function saveLoyaltyToken(phone: string, token: string) {
  try {
    const clean = phone.replace(/[\s\-().]/g, '');
    sessionStorage.setItem(TOKEN_PREFIX + clean, token);
  } catch {
    /* ignore */
  }
}

export default function LoyaltyVerifyCard({
  slug,
  lang,
  phone,
  onPhoneChange,
  phoneRequired = false,
  redeem,
  onRedeemChange,
  onVerifiedChange,
}: {
  slug: string;
  lang: Lang;
  phone: string;
  onPhoneChange: (v: string) => void;
  phoneRequired?: boolean;
  redeem: string;
  onRedeemChange: (v: string) => void;
  onVerifiedChange: (state: { info: LoyaltyInfo | null; token: string | null }) => void;
}) {
  const ar = lang === 'ar';
  const [info, setInfo] = useState<LoyaltyInfo | null>(null);
  const [token, setToken] = useState<string | null>(() => readLoyaltyToken(phone));
  const [method, setMethod] = useState<'telegram' | 'totp'>('totp');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [totpSetupData, setTotpSetupData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [tgDeepLink, setTgDeepLink] = useState<string | null>(null);
  const [tgCommand, setTgCommand] = useState<string | null>(null);
  const [showManageAuth, setShowManageAuth] = useState(false);

  // مزامنة التوكن المخزن عند تغير الرقم
  useEffect(() => {
    const saved = readLoyaltyToken(phone);
    setToken(saved);
    setTotpSetupData(null);
    setSetupToken(null);
    setTgDeepLink(null);
    setCode('');
    setErr(null);
    setMsg(null);
  }, [phone]);

  // جلب رصيد الولاء وحالة التوثيق
  useEffect(() => {
    const ph = phone.trim();
    if (!ph || ph.length < 7) {
      setInfo(null);
      onVerifiedChange({ info: null, token: null });
      return;
    }
    const savedTok = readLoyaltyToken(ph);
    const timer = setTimeout(() => {
      // SEC-10: لا توكن ولا رقم في الرابط
      api<LoyaltyInfo>(`/api/public/shops/${encodeURIComponent(slug)}/loyalty`, {
        headers: { 'x-loyalty-phone': ph, ...(savedTok ? { 'x-loyalty-token': savedTok } : {}) },
      })
        .then((r) => {
          if (!r.enabled) {
            setInfo(null);
            onVerifiedChange({ info: null, token: null });
            return;
          }
          setInfo(r);
          // اختيار الطريقة الأنسب تلقائيًا للعميل مع إتاحة التبديل بين الطريقتين
          if (r.auth?.telegram_linked && !r.auth?.totp_enabled) setMethod('telegram');
          else if (r.auth?.totp_enabled) setMethod('totp');
          else if (r.auth?.telegram_available) setMethod('telegram');
          const validTok = r.verified ? savedTok : null;
          setToken(validTok);
          onVerifiedChange({ info: r, token: validTok });
        })
        .catch(() => {
          setInfo(null);
          onVerifiedChange({ info: null, token: null });
        });
    }, 380);
    return () => clearTimeout(timer);
  }, [phone, slug]);

  const startTotpSetup = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ secret: string; otpauth_url: string; setup_token?: string }>(
        `/api/public/shops/${encodeURIComponent(slug)}/loyalty/totp/setup`,
        {
          method: 'POST',
          body: { phone: phone.trim(), loyalty_token: token || undefined },
        }
      );
      const QR = await import('qrcode');
      const qrDataUrl = await QR.toDataURL(r.otpauth_url, { margin: 1, width: 196 });
      setTotpSetupData({ secret: r.secret, qrDataUrl });
      setSetupToken(r.setup_token || null);
      setMsg(
        ar
          ? 'امسح رمز QR بتطبيق Google Authenticator ثم أدخل الرمز المكون من 6 أرقام أدناه.'
          : 'Scan this QR code in Google Authenticator, then enter the 6-digit code below.'
      );
    } catch (e: any) {
      // SEC-09: أول تفعيل لرقم لازم يثبت ملكيته أولًا (تيليجرام)، فبنوديه لمسار تيليجرام
      if (e && e.code === 'LOYALTY_AUTH_REQUIRED') {
        setMethod('telegram');
        setMsg(
          ar
            ? 'قبل تفعيل Google Authenticator لازم تثبت إن الرقم رقمك: اربط رقمك ببوت تيليجرام واضغط مشاركة رقم الهاتف، وبعدها تقدر تفعّل التطبيق.'
            : 'Before turning on Google Authenticator you must prove the number is yours: link it to our Telegram bot and share your phone number, then set up the app.'
        );
        return;
      }
      setErr(e.message);
    }
    setBusy(false);
  };

  const startTelegramLink = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ deep_link: string | null; bot_url?: string | null; command?: string }>(
        `/api/public/shops/${encodeURIComponent(slug)}/loyalty/telegram/start-link`,
        {
          method: 'POST',
          body: { phone: phone.trim() },
        }
      );
      const link = r.deep_link || r.bot_url || null;
      setTgCommand(r.command || null);
      if (link) {
        setTgDeepLink(link);
        window.open(link, '_blank', 'noopener,noreferrer');
        setMsg(
          ar
            ? 'افتح بوت تيليجرام واضغط «مشاركة رقم الهاتف» ليصلك كود التحقق المكون من 6 أرقام فورًا.'
            : 'Open the Telegram bot and tap "Share phone number" to receive your 6-digit verification code.'
        );
      } else if (r.command) {
        setMsg(
          ar
            ? 'أرسل الأمر أدناه لبوت تيليجرام الخاص بالمنصة ثم اضغط مشاركة رقم الهاتف لاستلام الكود.'
            : 'Send the command below to the Telegram bot, then share your phone number to get the code.'
        );
      } else {
        setErr(
          ar
            ? 'بوت تيليجرام غير مفعل حاليًا — يمكنك استخدام Google Authenticator فورًا.'
            : 'Telegram bot is not configured right now — please use Google Authenticator.'
        );
      }
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };

  const sendTelegramOtp = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await api(`/api/public/shops/${encodeURIComponent(slug)}/loyalty/telegram/send-code`, {
        method: 'POST',
        body: { phone: phone.trim() },
      });
      setMsg(
        ar
          ? 'تم إرسال كود مكون من 6 أرقام إلى محادثتك في تيليجرام.'
          : 'A 6-digit verification code was sent to your Telegram chat.'
      );
    } catch (e: any) {
      if (e && e.code === 'TELEGRAM_NOT_LINKED') {
        await startTelegramLink();
        return;
      }
      setErr(e.message);
    }
    setBusy(false);
  };

  const verify = async () => {
    const cleanCode = code.replace(/\s+/g, '');
    if (cleanCode.length !== 6) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await api<{ loyalty_token: string }>(
        `/api/public/shops/${encodeURIComponent(slug)}/loyalty/verify`,
        {
          method: 'POST',
          body: {
            phone: phone.trim(),
            method,
            code: cleanCode,
            ...(method === 'totp' && setupToken ? { setup_token: setupToken } : {}),
          },
        }
      );
      saveLoyaltyToken(phone.trim(), r.loyalty_token);
      setToken(r.loyalty_token);
      setCode('');
      setTotpSetupData(null);
      setSetupToken(null);
      setShowManageAuth(false);
      const updated: LoyaltyInfo | null = info
        ? {
            ...info,
            verified: true,
            auth: {
              ...info.auth,
              totp_enabled: method === 'totp' ? true : info.auth.totp_enabled,
              telegram_linked: method === 'telegram' ? true : info.auth.telegram_linked,
            },
          }
        : null;
      setInfo(updated);
      onVerifiedChange({ info: updated, token: r.loyalty_token });
      setMsg(ar ? 'تم تأكيد ملكية الرقم بنجاح — يمكنك استرداد نقاطك الآن' : 'Phone verified — you can redeem points now');
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };

  const wantsRedeem = Math.floor(Number(redeem)) > 0;
  const needsAuthBox = Boolean(info && ((!info.verified && (wantsRedeem || showManageAuth)) || showManageAuth));

  return (
    <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="loyalty-phone" className="inline-flex items-center gap-1.5 text-xs font-extrabold text-stone-700">
          <AnimatedStar size={14} className="text-amber-500" />
          <span>
            {phoneRequired
              ? ar
                ? 'رقم الهاتف للتوصيل ونقاط الولاء'
                : 'Phone number (delivery & loyalty)'
              : ar
                ? 'رقم الهاتف لكسب واسترداد نقاط الولاء (اختياري)'
                : 'Phone for loyalty points (optional)'}
          </span>
        </label>
        {info?.verified && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
            <AnimatedCheck variant="stroke" tone="emerald" size={12} />
            <span>{ar ? 'موثق' : 'Verified'}</span>
          </span>
        )}
      </div>

      <input
        id="loyalty-phone"
        value={phone}
        onChange={(e) => onPhoneChange(e.target.value.slice(0, 20))}
        placeholder={ar ? '01xxxxxxxxx' : 'Phone number'}
        inputMode="tel"
        dir="ltr"
        className="w-full rounded-2xl border border-stone-200 p-2.5 text-sm font-bold outline-none focus:border-teal-600"
      />

      {info && (
        <div className="space-y-2.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-stone-50 px-3 py-2">
            <span className="text-xs font-bold text-stone-600">{ar ? 'رصيد نقاطك الحالي' : 'Available points'}</span>
            <span className="text-sm font-black text-teal-700" dir="ltr">
              {info.points == null
                ? '•••'
                : `${info.points} pts · ≈ ${Math.round(info.points * info.redeem_value * 100) / 100}`}
            </span>
          </div>

          {info.points == null && (
            <p className="text-[11px] font-bold text-stone-500">
              {ar ? 'أكد ملكية الرقم لعرض رصيد نقاطك.' : 'Verify your number to see your points balance.'}
            </p>
          )}

          {info.points != null && info.points > 0 && (
            <div>
              <input
                aria-label={ar ? 'عدد النقاط المراد استردادها في هذا الطلب' : 'Points to redeem on this order'}
                value={redeem}
                onChange={(e) => onRedeemChange(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                placeholder={ar ? 'عدد النقاط المراد استردادها في هذا الطلب' : 'Points to redeem on this order'}
                inputMode="numeric"
                dir="ltr"
                className="w-full rounded-2xl border border-stone-200 p-2.5 text-sm font-extrabold outline-none focus:border-teal-600"
              />
            </div>
          )}

          {!needsAuthBox && (
            <button
              type="button"
              onClick={() => setShowManageAuth(true)}
              className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-700 underline underline-offset-2"
            >
              <AnimIcon name="shield" size={13} />
              <span>
                {info.verified
                  ? ar
                    ? 'إدارة طرق حماية النقاط (تيليجرام / Google Authenticator)'
                    : 'Manage point protection (Telegram / Authenticator)'
                  : ar
                    ? 'تأكيد ملكية الرقم لحماية واسترداد النقاط'
                    : 'Verify phone ownership to protect & redeem points'}
              </span>
            </button>
          )}

          {needsAuthBox && (
            <div className="rounded-2xl border border-teal-200 bg-teal-50/60 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-900">
                  <AnimIcon name="shield" size={14} />
                  <span>
                    {ar
                      ? 'اختر طريقة التحقق من رقم هاتفك'
                      : 'Choose how to verify your phone number'}
                  </span>
                </p>
                {!wantsRedeem && (
                  <button
                    type="button"
                    onClick={() => setShowManageAuth(false)}
                    className="text-[11px] font-bold text-stone-500"
                  >
                    {ar ? 'إغلاق' : 'Close'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMethod('totp');
                    setErr(null);
                    setMsg(null);
                  }}
                  className={`rounded-xl px-2.5 py-2 text-xs font-extrabold transition ${
                    method === 'totp'
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'bg-white text-stone-700 border border-stone-200'
                  }`}
                >
                  Google Authenticator
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMethod('telegram');
                    setErr(null);
                    setMsg(null);
                  }}
                  className={`rounded-xl px-2.5 py-2 text-xs font-extrabold transition ${
                    method === 'telegram'
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'bg-white text-stone-700 border border-stone-200'
                  }`}
                >
                  Telegram Bot
                </button>
              </div>

              {method === 'totp' ? (
                <div className="space-y-2">
                  {!info.auth.totp_enabled && !totpSetupData && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={startTotpSetup}
                      className="w-full rounded-xl bg-white border border-teal-300 px-3 py-2 text-xs font-extrabold text-teal-900 shadow-sm transition active:scale-95 disabled:opacity-50"
                    >
                      {busy
                        ? '…'
                        : ar
                          ? 'إعداد Google Authenticator لأول مرة لهذا الرقم'
                          : 'Set up Google Authenticator for this phone'}
                    </button>
                  )}

                  {totpSetupData && (
                    <div className="rounded-xl bg-white p-3 text-center space-y-2 border border-stone-200">
                      <img
                        src={totpSetupData.qrDataUrl}
                        alt="Authenticator QR"
                        className="mx-auto h-40 w-40 rounded-lg"
                      />
                      <p className="text-[11px] font-bold text-stone-500">
                        {ar ? 'أو أدخل المفتاح يدويًا في التطبيق:' : 'Or enter key manually in Authenticator:'}
                      </p>
                      <code className="block select-all rounded-lg bg-stone-100 px-2 py-1 text-xs font-black tracking-wider text-stone-800" dir="ltr">
                        {totpSetupData.secret}
                      </code>
                    </div>
                  )}

                  {(info.auth.totp_enabled || totpSetupData) && (
                    <div className="flex items-center gap-2">
                      <input
                        aria-label={ar ? 'كود Google Authenticator المكوّن من ٦ أرقام' : '6-digit Google Authenticator code'}
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                        placeholder="000000"
                        inputMode="numeric"
                        dir="ltr"
                        className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-2 text-center font-mono text-base font-black tracking-widest outline-none focus:border-teal-700"
                      />
                      <button
                        type="button"
                        disabled={busy || code.length !== 6}
                        onClick={verify}
                        className="rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                      >
                        {busy ? '…' : ar ? 'تأكيد' : 'Verify'}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {!info.auth.telegram_linked ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={startTelegramLink}
                        className="flex-1 rounded-xl bg-white border border-teal-300 px-3 py-2 text-xs font-extrabold text-teal-900 shadow-sm transition active:scale-95 disabled:opacity-50"
                      >
                        {busy
                          ? '…'
                          : ar
                            ? '1. ربط الرقم عبر بوت تيليجرام واستلام الكود'
                            : '1. Link phone via Telegram Bot & get code'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={sendTelegramOtp}
                        className="flex-1 rounded-xl bg-white border border-teal-300 px-3 py-2 text-xs font-extrabold text-teal-900 shadow-sm transition active:scale-95 disabled:opacity-50"
                      >
                        {busy
                          ? '…'
                          : ar
                            ? 'إرسال كود التحقق عبر بوت تيليجرام'
                            : 'Send 6-digit code via Telegram Bot'}
                      </button>
                    )}
                    {tgDeepLink && (
                      <a
                        href={tgDeepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-xl bg-sky-600 px-3 py-2 text-xs font-extrabold text-white"
                      >
                        {ar ? 'فتح تيليجرام' : 'Open Telegram'}
                      </a>
                    )}
                  </div>
                  {tgCommand && !tgDeepLink && (
                    <code className="block select-all rounded-lg bg-white border border-stone-200 px-2.5 py-1.5 text-center text-xs font-black text-stone-800" dir="ltr">
                      {tgCommand}
                    </code>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      aria-label={ar ? 'كود التحقق المُرسل إلى تيليجرام' : 'Verification code sent to Telegram'}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                      placeholder="000000"
                      inputMode="numeric"
                      dir="ltr"
                      className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-2 text-center font-mono text-base font-black tracking-widest outline-none focus:border-teal-700"
                    />
                    <button
                      type="button"
                      disabled={busy || code.length !== 6}
                      onClick={verify}
                      className="rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                    >
                      {busy ? '…' : ar ? 'تأكيد' : 'Verify'}
                    </button>
                  </div>
                </div>
              )}

              {msg && <p className="text-xs font-bold text-teal-800">{msg}</p>}
              {err && <p className="text-xs font-bold text-red-600">{err}</p>}
            </div>
          )}

          {!needsAuthBox && msg && <p className="text-xs font-bold text-emerald-700">{msg}</p>}
        </div>
      )}
    </div>
  );
}
