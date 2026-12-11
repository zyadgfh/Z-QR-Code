import { useState } from 'react';
import { api } from '../lib/api';
import { Lang } from '../lib/i18n';
import { saveCustomerPhone, saveWelcomeState } from '../lib/customerPhone';
import { readLoyaltyToken, saveLoyaltyToken, type LoyaltyInfo } from './LoyaltyVerifyCard';
import { AnimIcon, AnimatedCheck } from './ui';

/**
 * شاشة الترحيب عند مسح QR: الرقم أولًا.
 *   1) الرقم ← تسجيل تلقائي في ولاء المحل (POST /loyalty/register) وحفظه على الجهاز.
 *   2) الحماية والرسائل: Google Authenticator (تحقق بخطوتين يمنع سرقة النقاط) + ربط بوت Telegram
 *      ليصل الزبون إشعار قبول/جاهزية/إلغاء طلبه تلقائيًا.
 * خطوة الرقم إلزامية؛ خطوة الحماية يمكن تأجيلها مع تحذير واضح، وتعود للتذكير في الزيارة التالية.
 */

type Step = 'phone' | 'secure';
type RegisterResult = LoyaltyInfo & { auth: LoyaltyInfo['auth'] & { bot_username?: string | null } };

const PHONE_RE = /^[+\d][\d\s()-]{5,19}$/;

export default function WelcomeGate({
  slug,
  lang,
  shopName,
  logo,
  loyaltyEnabled,
  initialPhone,
  initialStep = 'phone',
  onDone,
}: {
  slug: string;
  lang: Lang;
  shopName: string;
  logo: string | null;
  loyaltyEnabled: boolean;
  initialPhone: string;
  initialStep?: Step;
  onDone: (phone: string) => void;
}) {
  const ar = lang === 'ar';
  const [step, setStep] = useState<Step>(initialStep);
  const [phone, setPhone] = useState(initialPhone);
  const [info, setInfo] = useState<RegisterResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(() => (initialPhone ? readLoyaltyToken(initialPhone) : null));

  // Google Authenticator
  const [totp, setTotp] = useState<{ secret: string; qr: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [needsTelegramProof, setNeedsTelegramProof] = useState(false);
  // Telegram
  const [tgLink, setTgLink] = useState<string | null>(null);
  const [tgCommand, setTgCommand] = useState<string | null>(null);
  const [tgCode, setTgCode] = useState('');
  const [confirmLater, setConfirmLater] = useState(false);

  const base = `/api/public/shops/${encodeURIComponent(slug)}/loyalty`;
  const cleanPhone = phone.trim();
  const phoneValid = PHONE_RE.test(cleanPhone);
  const totpOn = Boolean(info?.auth.totp_enabled);
  const tgOn = Boolean(info?.auth.telegram_linked);
  const tgAvailable = Boolean(info?.auth.telegram_available);

  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    let ok = true;
    try {
      await fn();
    } catch (e: any) {
      ok = false;
      setErr(e?.message || (ar ? 'تعذر الاتصال — حاول مرة أخرى' : 'Connection failed — try again'));
    }
    setBusy(false);
    return ok;
  };

  const refreshInfo = async (tok: string | null = token) => {
    // SEC-10: الرقم والتوكن في ترويسات، لا في الرابط (ما يتسجلش في سجلات البروكسي/المتصفح)
    const r = await api<RegisterResult>(base, {
      headers: { 'x-loyalty-phone': cleanPhone, ...(tok ? { 'x-loyalty-token': tok } : {}) },
    });
    setInfo(r);
    return r;
  };

  const finish = (state: 'done' | 'later') => {
    saveCustomerPhone(cleanPhone);
    saveWelcomeState(slug, state);
    onDone(cleanPhone);
  };

  // ---------- 1) الرقم ← تسجيل في الولاء ----------
  const submitPhone = () =>
    run(async () => {
      if (!phoneValid) throw new Error(ar ? 'اكتب رقم موبايل صحيح' : 'Enter a valid mobile number');
      const tok = readLoyaltyToken(cleanPhone);
      setToken(tok);
      const r = await api<RegisterResult>(`${base}/register`, {
        method: 'POST',
        body: { phone: cleanPhone, loyalty_token: tok || undefined },
      });
      saveCustomerPhone(cleanPhone);
      setInfo(r);
      // زبون عائد أكمل الحماية والربط من قبل: لا داعي للخطوة الثانية
      if (r.auth.totp_enabled && (r.auth.telegram_linked || !r.auth.telegram_available)) {
        saveWelcomeState(slug, 'done');
        onDone(cleanPhone);
        return;
      }
      setStep('secure');
    });

  // ---------- 2-أ) Google Authenticator ----------
  const startTotp = () =>
    run(async () => {
      try {
        const r = await api<{ secret: string; otpauth_url: string; setup_token?: string }>(`${base}/totp/setup`, {
          method: 'POST',
          body: { phone: cleanPhone, loyalty_token: token || undefined },
        });
        const QR = await import('qrcode');
        setTotp({ secret: r.secret, qr: await QR.toDataURL(r.otpauth_url, { margin: 1, width: 196 }) });
        setSetupToken(r.setup_token || null);
        setNeedsTelegramProof(false);
      } catch (e: any) {
        // SEC-09: إعداد Authenticator لرقم غير موثق مرفوض — لازم إثبات ملكية الرقم عبر Telegram أولًا
        if (e?.code === 'LOYALTY_AUTH_REQUIRED') {
          setNeedsTelegramProof(true);
          setMsg(
            tgOn
              ? ar
                ? 'رقمك مربوط بـ Telegram بالفعل — أرسل كود التحقق لنفسك أولًا لإثبات أنه رقمك.'
                : 'Your number is already linked to Telegram — verify with a Telegram code first.'
              : ar
                ? 'قبل تفعيل Google Authenticator لازم تثبت إن الرقم رقمك: اربط رقمك ببوت Telegram وشارك رقم هاتفك، وبعدها تفعّل التطبيق.'
                : 'Before turning on Google Authenticator you must prove the number is yours: link it to our Telegram bot and share your phone number, then set up the app.'
          );
          return;
        }
        throw e;
      }
    });

  const verify = (method: 'totp' | 'telegram', code: string) =>
    run(async () => {
      const r = await api<{ loyalty_token: string }>(`${base}/verify`, {
        method: 'POST',
        body: {
          phone: cleanPhone,
          method,
          code,
          ...(method === 'totp' && setupToken ? { setup_token: setupToken } : {}),
        },
      });
      saveLoyaltyToken(cleanPhone, r.loyalty_token);
      setToken(r.loyalty_token);
      await refreshInfo(r.loyalty_token);
      if (method === 'totp') {
        setTotp(null);
        setTotpCode('');
        setSetupToken(null);
        setMsg(ar ? 'تم تفعيل التحقق بخطوتين — نقاطك الآن محمية' : 'Two-step verification is on — your points are protected');
      } else {
        setTgCode('');
        setMsg(ar ? 'تم ربط Telegram — ستصلك رسائل طلبك تلقائيًا' : 'Telegram linked — order updates will reach you automatically');
      }
    });

  // ---------- 2-ب) بوت Telegram ----------
  const startTelegram = () =>
    run(async () => {
      const r = await api<{ deep_link: string | null; bot_url?: string | null; command?: string; telegram_linked?: boolean }>(
        `${base}/telegram/start-link`,
        { method: 'POST', body: { phone: cleanPhone } }
      );
      if (r.telegram_linked) {
        await refreshInfo();
        return;
      }
      const link = r.deep_link || r.bot_url || null;
      setTgLink(link);
      setTgCommand(r.command || null);
      if (link) window.open(link, '_blank', 'noopener,noreferrer');
      setMsg(
        ar
          ? 'في Telegram اضغط «Start» ثم «مشاركة رقم الهاتف»، وسيصلك كود من 6 أرقام اكتبه هنا.'
          : 'In Telegram tap "Start" then "Share phone number" — enter the 6-digit code you receive here.'
      );
    });

  const sendTelegramCode = () =>
    run(async () => {
      await api(`${base}/telegram/send-code`, { method: 'POST', body: { phone: cleanPhone } });
      setMsg(ar ? 'أرسلنا كودًا من 6 أرقام إلى محادثتك في Telegram.' : 'A 6-digit code was sent to your Telegram chat.');
    });

  const digits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 6);

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-grouped" dir={ar ? 'rtl' : 'ltr'} role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-8 pt-10">
        {/* الهوية */}
        <div className="flex flex-col items-center text-center">
          {logo ? (
            <img src={logo} alt="" className="h-20 w-20 rounded-[26px] object-cover shadow-apple" />
          ) : (
            <span className="flex h-20 w-20 items-center justify-center rounded-[26px] bg-[var(--tint)] text-white shadow-apple">
              <AnimIcon name="coffee" size={34} />
            </span>
          )}
          <h1 id="welcome-title" className="mt-4 text-2xl font-black text-label">
            {ar ? `أهلًا بك في ${shopName}` : `Welcome to ${shopName}`}
          </h1>
          <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
            <span className={`h-1.5 rounded-full transition-[width,background-color] ${step === 'phone' ? 'w-6 bg-[var(--tint)]' : 'w-1.5 bg-stone-300'}`} />
            <span className={`h-1.5 rounded-full transition-[width,background-color] ${step === 'secure' ? 'w-6 bg-[var(--tint)]' : 'w-1.5 bg-stone-300'}`} />
          </div>
        </div>

        {step === 'phone' ? (
          <div className="mt-6 space-y-4">
            <p className="text-center text-sm font-bold leading-relaxed text-stone-600">
              {ar ? 'قبل ما تبدأ، اكتب رقم موبايلك مرة واحدة فقط:' : 'Before you start, enter your mobile number once:'}
            </p>

            <ul className="space-y-2.5 rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
              {loyaltyEnabled && (
                <Benefit icon="gift" tone="text-amber-600 bg-amber-50">
                  {ar
                    ? 'تُسجَّل تلقائيًا في برنامج الولاء وتجمع نقاطًا مع كل طلب تستبدلها بخصومات.'
                    : 'You join the loyalty program automatically and earn points on every order.'}
                </Benefit>
              )}
              <Benefit icon="send" tone="text-sky-600 bg-sky-50">
                {ar
                  ? 'تصلك رسائل تلقائية بحالة طلبك (تم القبول، جاهز، أو أُلغي) عبر بوت Telegram أو واتساب.'
                  : 'You get automatic updates on your order (accepted, ready or cancelled) via our Telegram bot or WhatsApp.'}
              </Benefit>
              <Benefit icon="shield" tone="text-emerald-700 bg-emerald-50">
                {ar
                  ? 'في الخطوة التالية تثبت إن الرقم رقمك عبر بوت Telegram، وبعدها تفعّل التحقق بخطوتين بـ Google Authenticator حتى لا يستخدم أحد نقاطك بدون علمك.'
                  : 'Next, you prove the number is yours through our Telegram bot, then turn on two-step verification with Google Authenticator so nobody can use your points without you knowing.'}
              </Benefit>
            </ul>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitPhone();
              }}
              className="space-y-3"
            >
              <label className="block">
                <span className="mb-1.5 block text-xs font-extrabold text-stone-500">{ar ? 'رقم الموبايل' : 'Mobile number'}</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  dir="ltr"
                  autoFocus
                  placeholder="01xxxxxxxxx"
                  className="w-full rounded-2xl border border-stone-200 bg-white px-4 py-3.5 text-center text-lg font-black tracking-wider text-label outline-none transition focus:border-[var(--tint)] focus:ring-4 focus:ring-[var(--tint)]/15"
                />
              </label>
              <button
                type="submit"
                disabled={busy || !phoneValid}
                className="w-full rounded-2xl bg-[var(--tint)] px-4 py-3.5 text-base font-black text-white shadow-apple transition active:scale-[0.98] disabled:opacity-50"
              >
                {busy ? '…' : ar ? 'متابعة' : 'Continue'}
              </button>
            </form>
            <p className="text-center text-[11px] font-bold leading-relaxed text-stone-400">
              {ar
                ? 'رقمك يُستخدم للنقاط ورسائل الطلب فقط — لا إعلانات ولا مشاركة مع أي طرف.'
                : 'Your number is used only for points and order updates — no ads, never shared.'}
            </p>
            <button type="button" onClick={() => finish('later')} className="w-full py-1 text-xs font-bold text-stone-400 underline">
              {ar ? 'تصفح المنيو أولًا — سأدخل رقمي عند الطلب' : 'Browse the menu first — I will enter my number at checkout'}
            </button>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-[20px] border border-amber-200 bg-amber-50 p-3.5 text-amber-900">
              <AnimIcon name="warning" size={18} className="mt-0.5 shrink-0" />
              <p className="text-xs font-bold leading-relaxed">
                {ar
                  ? 'مهم: أي شخص يعرف رقمك قد يحاول استخدام نقاطك. فعّل التحقق بخطوتين عبر Google Authenticator، فلا يُستبدل أي نقطة إلا بكود من موبايلك أنت.'
                  : 'Important: anyone who knows your number could try to use your points. Turn on two-step verification with Google Authenticator so points can only be redeemed with a code from your phone.'}
              </p>
            </div>

            {/* أ) Google Authenticator */}
            <section className="rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
              <StepHeader
                icon="shield"
                done={totpOn}
                title={ar ? 'التحقق بخطوتين — Google Authenticator' : 'Two-step verification — Google Authenticator'}
                badge={ar ? (totpOn ? 'مفعّل' : 'مطلوب') : totpOn ? 'On' : 'Required'}
              />
              {!totpOn && (
                <div className="mt-3 space-y-2.5">
                  {!totp && !needsTelegramProof && (
                    <>
                      <p className="text-[11px] font-bold leading-relaxed text-stone-500">
                        {ar ? 'ثبّت التطبيق المجاني إن لم يكن عندك:' : 'Install the free app if you do not have it:'}{' '}
                        <a className="text-[var(--tint)] underline" href="https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2" target="_blank" rel="noopener noreferrer">
                          Android
                        </a>{' '}
                        ·{' '}
                        <a className="text-[var(--tint)] underline" href="https://apps.apple.com/app/google-authenticator/id388497605" target="_blank" rel="noopener noreferrer">
                          iPhone
                        </a>
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={startTotp}
                        className="w-full rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                      >
                        {busy ? '…' : ar ? 'إعداد Google Authenticator' : 'Set up Google Authenticator'}
                      </button>
                    </>
                  )}

                  {needsTelegramProof && (
                    <div className="space-y-2">
                      {!tgOn && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={startTelegram}
                          className="w-full rounded-2xl bg-sky-600 px-4 py-2.5 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                        >
                          {ar ? '١. اربط رقمك ببوت Telegram وأثبت ملكيته' : '1. Link your number to our Telegram bot and prove it is yours'}
                        </button>
                      )}
                      <TelegramCodeRow
                        ar={ar}
                        busy={busy}
                        code={tgCode}
                        onCode={(v) => setTgCode(digits(v))}
                        onSend={sendTelegramCode}
                        onVerify={() => verify('telegram', tgCode).then((ok) => ok && setNeedsTelegramProof(false))}
                      />
                    </div>
                  )}

                  {totp && (
                    <div className="space-y-2.5 rounded-2xl border border-stone-200 p-3 text-center">
                      <p className="text-[11px] font-bold text-stone-500">
                        {ar ? 'افتح التطبيق ← «+» ← «مسح رمز QR». على نفس الموبايل؟ انسخ المفتاح وأدخله يدويًا.' : 'Open the app, tap "+", then "Scan a QR code". Same phone? Copy the key and enter it manually.'}
                      </p>
                      <img src={totp.qr} alt="Google Authenticator QR" className="mx-auto h-40 w-40 rounded-xl" />
                      <code className="block select-all rounded-lg bg-stone-100 px-2 py-1.5 text-xs font-black tracking-wider text-stone-800" dir="ltr">
                        {totp.secret}
                      </code>
                      <CodeInput
                        ar={ar}
                        busy={busy}
                        value={totpCode}
                        onChange={(v) => setTotpCode(digits(v))}
                        onSubmit={() => verify('totp', totpCode)}
                        label={ar ? 'اكتب الكود الظاهر في التطبيق' : 'Enter the code shown in the app'}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* ب) بوت Telegram للرسائل التلقائية */}
            <section className="rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
              <StepHeader
                icon="send"
                done={tgOn}
                title={ar ? 'رسائل طلبك التلقائية — Telegram' : 'Automatic order updates — Telegram'}
                badge={ar ? (tgOn ? 'مرتبط' : 'مستحسن') : tgOn ? 'Linked' : 'Recommended'}
              />
              {!tgOn &&
                (tgAvailable ? (
                  <div className="mt-3 space-y-2.5">
                    <p className="text-[11px] font-bold leading-relaxed text-stone-500">
                      {ar
                        ? 'اربط رقمك ببوت Telegram لتصلك رسالة فور قبول طلبك وعند تجهيزه — بدون ما تتابع الشاشة.'
                        : 'Link your number to our Telegram bot to get a message when your order is accepted and when it is ready.'}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={startTelegram}
                      className="w-full rounded-2xl bg-sky-600 px-4 py-3 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                    >
                      {busy ? '…' : tgLink || tgCommand ? (ar ? 'فتح بوت Telegram مرة أخرى' : 'Open Telegram bot again') : ar ? 'ربط Telegram' : 'Link Telegram'}
                    </button>
                    {tgCommand && !tgLink && (
                      <code className="block select-all rounded-lg bg-stone-100 px-2 py-1.5 text-center text-xs font-black text-stone-800" dir="ltr">
                        {tgCommand}
                      </code>
                    )}
                    {(tgLink || tgCommand) && (
                      <CodeInput
                        ar={ar}
                        busy={busy}
                        value={tgCode}
                        onChange={(v) => setTgCode(digits(v))}
                        onSubmit={() => verify('telegram', tgCode)}
                        label={ar ? 'الكود الذي وصلك في Telegram' : 'Code you received in Telegram'}
                      />
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] font-bold leading-relaxed text-stone-500">
                    {ar ? 'سيبلغك المحل بحالة طلبك عبر واتساب على هذا الرقم.' : 'The shop will update you on WhatsApp at this number.'}
                  </p>
                ))}
            </section>

            {(err || msg) && (
              <p role="status" className={`rounded-2xl px-3 py-2 text-center text-xs font-bold ${err ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>
                {err || msg}
              </p>
            )}

            <button
              type="button"
              disabled={!totpOn}
              onClick={() => finish('done')}
              className="w-full rounded-2xl bg-[var(--tint)] px-4 py-3.5 text-base font-black text-white shadow-apple transition active:scale-[0.98] disabled:opacity-40"
            >
              {ar ? 'ابدأ الطلب' : 'Start ordering'}
            </button>
            {!totpOn &&
              (confirmLater ? (
                <div className="space-y-2 rounded-2xl bg-rose-50 p-3 text-center">
                  <p className="text-xs font-bold leading-relaxed text-rose-800">
                    {ar
                      ? 'نقاطك لن تكون محمية حتى تفعّل Google Authenticator. سنذكّرك في زيارتك القادمة.'
                      : 'Your points stay unprotected until you turn on Google Authenticator. We will remind you next visit.'}
                  </p>
                  <button type="button" onClick={() => finish('later')} className="text-xs font-black text-rose-700 underline">
                    {ar ? 'أفهم ذلك، أكمل الآن' : 'I understand, continue'}
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmLater(true)} className="w-full py-1 text-xs font-bold text-stone-400 underline">
                  {ar ? 'لاحقًا' : 'Later'}
                </button>
              ))}
            <button type="button" onClick={() => setStep('phone')} className="w-full py-1 text-[11px] font-bold text-stone-400">
              {ar ? 'تغيير الرقم' : 'Change number'} <span dir="ltr">({cleanPhone})</span>
            </button>
          </div>
        )}

        {step === 'phone' && err && (
          <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-3 py-2 text-center text-xs font-bold text-rose-700">
            {err}
          </p>
        )}
      </div>
    </div>
  );
}

function Benefit({ icon, tone, children }: { icon: 'gift' | 'send' | 'shield'; tone: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}>
        <AnimIcon name={icon} size={18} />
      </span>
      <span className="pt-1 text-[13px] font-bold leading-relaxed text-stone-700">{children}</span>
    </li>
  );
}

function StepHeader({ icon, done, title, badge }: { icon: 'shield' | 'send'; done: boolean; title: string; badge: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${done ? 'bg-emerald-600 text-white' : 'bg-stone-100 text-stone-600'}`}>
        {done ? <AnimatedCheck size={18} /> : <AnimIcon name={icon} size={18} />}
      </span>
      <h2 className="min-w-0 flex-1 text-sm font-black text-label">{title}</h2>
      <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${done ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{badge}</span>
    </div>
  );
}

function CodeInput({
  ar,
  busy,
  value,
  onChange,
  onSubmit,
  label,
}: {
  ar: boolean;
  busy: boolean;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  label: string;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.length === 6) onSubmit();
      }}
      className="space-y-1.5"
    >
      <span className="block text-[11px] font-extrabold text-stone-500">{label}</span>
      <div className="flex items-center gap-2">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="000000"
          inputMode="numeric"
          autoComplete="one-time-code"
          dir="ltr"
          aria-label={label}
          className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-center font-mono text-base font-black tracking-widest outline-none focus:border-[var(--tint)]"
        />
        <button
          type="submit"
          disabled={busy || value.length !== 6}
          className="rounded-xl bg-[var(--tint)] px-4 py-2.5 text-xs font-black text-white transition active:scale-95 disabled:opacity-50"
        >
          {busy ? '…' : ar ? 'تأكيد' : 'Verify'}
        </button>
      </div>
    </form>
  );
}

function TelegramCodeRow({
  ar,
  busy,
  code,
  onCode,
  onSend,
  onVerify,
}: {
  ar: boolean;
  busy: boolean;
  code: string;
  onCode: (v: string) => void;
  onSend: () => void;
  onVerify: () => void;
}) {
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={busy}
        onClick={onSend}
        className="w-full rounded-2xl bg-sky-600 px-4 py-2.5 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50"
      >
        {ar ? 'إرسال كود التحقق عبر Telegram' : 'Send verification code via Telegram'}
      </button>
      <CodeInput ar={ar} busy={busy} value={code} onChange={onCode} onSubmit={onVerify} label={ar ? 'الكود الذي وصلك في Telegram' : 'Code you received in Telegram'} />
    </div>
  );
}
