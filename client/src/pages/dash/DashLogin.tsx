import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../stores/auth';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import { dashT } from '../../lib/i18n';
import { AnimIcon, Btn, Err, Field, Input, Ok } from '../../components/ui';
import { fadeInUp } from '../../lib/anim';
import { API_BASE } from '../../lib/api';

type LoginRes = {
  token?: string;
  mfa_required?: boolean;
  mfa_token?: string;
  user?: { id: string; email: string; role: string; mfa_enabled?: boolean; mfa_enforced?: boolean };
};

/** حقل كلمة مرور بكاشف الإظهار (Agency — إجراء حقيقي بسيط بأسلوب iOS) */
function PassField({
  t,
  label,
  autoComplete,
  value,
  onChange,
  required = true,
}: {
  t: (k: any) => string;
  label: string;
  autoComplete: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label}>
      <div className="relative">
        <Input
          type={show ? 'text' : 'password'}
          dir="ltr"
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          aria-label={label}
          className="pe-20"
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="absolute end-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-extrabold text-teal-700"
          aria-label={show ? t('hidePassword') : t('showPassword')}
        >
          {show ? t('hidePassword') : t('showPassword')}
        </button>
      </div>
    </Field>
  );
}

/** تسجيل الدخول + توضيح استعادة الحساب + خطوة التحقق الثانية (SEC-03) — بلغة آبل: زجاج Liquid Glass على خلفية محيطية هادئة */
export default function DashLogin({ admin = false }: { admin?: boolean }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  useDocDir(lang);
  const setToken = useAuth((s) => s.setToken);
  const setMfaToken = useAuth((s) => s.setMfaToken);
  const mfaToken = useAuth((s) => s.mfaToken);
  const loadMe = useAuth((s) => s.loadMe);
  const navigate = useNavigate();

  const [view, setView] = useState<'login' | 'forgot' | 'mfa'>('login');
  const cardRef = useRef<HTMLFormElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const mm = fadeInUp(cardRef.current);
    return () => mm?.revert();
  }, []);
  // انتقال ناعم بين الوضعات (دخول/استعادة/تحقق) — سياق gsap.matchMedia يُنظف دائمًا
  useEffect(() => {
    const mm = fadeInUp(contentRef.current);
    return () => mm?.revert();
  }, [view]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  // استعادة كلمة السر: المستخدم يختار تيليجرام أو Google Authenticator
  const [recMethod, setRecMethod] = useState<'telegram' | 'totp' | null>(null);
  const [recStep, setRecStep] = useState<'choose' | 'code'>('choose');
  const [recCode, setRecCode] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    new URLSearchParams(window.location.search).get('idle') ? t('idleNotice') : null
  );

  const proceed = async (me: any) => {
    if (!admin) {
      const isPlatformAdmin = me?.user.role === 'platform_admin' && !(me.memberships?.length > 0);
      navigate(isPlatformAdmin ? '/admin' : '/dash', { replace: true });
    } else {
      navigate('/admin', { replace: true });
    }
  };

  const post = async (path: string, body: unknown, token?: string) => {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error?.message || 'خطأ');
    return json;
  };

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const json: LoginRes = await post('/api/auth/login', { email, password });
      if (json.mfa_required && json.mfa_token) {
        setMfaToken(json.mfa_token);
        setView('mfa');
        setBusy(false);
        return;
      }
      if (!json.token) throw new Error('خطأ');
      setToken(json.token);
      const me = await loadMe();
      await proceed(me);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const submitChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const json = await post('/api/auth/2fa/challenge', { code }, mfaToken || undefined);
      setMfaToken(null);
      setToken(json.token);
      const me = await loadMe();
      await proceed(me);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const ar = lang === 'ar';
  const openForgot = () => {
    setView('forgot');
    setRecStep('choose');
    setRecMethod(null);
    setRecCode('');
    setNewPw('');
    setNewPw2('');
    setError(null);
    setNotice(null);
  };

  const submitRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (recStep === 'choose') {
      if (!email.trim()) return setError(ar ? 'اكتب البريد أو رقم الهاتف' : 'Enter your email or phone number');
      if (!recMethod) return setError(ar ? 'اختار طريقة الاستعادة' : 'Choose a recovery method');
      setBusy(true);
      try {
        if (recMethod === 'telegram') {
          const json = await post('/api/auth/recovery/telegram/send', { identifier: email.trim() });
          setNotice(json?.message || null);
        } else {
          setNotice(ar ? 'افتح تطبيق Google Authenticator واكتب الرمز الحالي (6 أرقام).' : 'Open Google Authenticator and enter the current 6-digit code.');
        }
        setRecStep('code');
      } catch (err: any) {
        setError(err.message);
      }
      setBusy(false);
      return;
    }
    if (newPw.length < 8) return setError(ar ? 'كلمة السر الجديدة لازم تكون 8 حروف أو أكتر' : 'The new password must be at least 8 characters');
    if (newPw !== newPw2) return setError(ar ? 'كلمتا السر مش متطابقتين' : 'Passwords do not match');
    setBusy(true);
    try {
      const json = await post('/api/auth/recovery/reset', { identifier: email.trim(), method: recMethod, code: recCode.trim(), new_password: newPw });
      setView('login');
      setPassword('');
      setNotice(
        json?.mfa_required_on_login
          ? (ar ? 'تم تغيير كلمة السر وتسجيل الخروج من كل الأجهزة. سجّل الدخول بالكلمة الجديدة ثم رمز المصادق.' : 'Password changed and all devices signed out. Sign in with the new password, then your authenticator code.')
          : (ar ? 'تم تغيير كلمة السر وتسجيل الخروج من كل الأجهزة. سجّل الدخول بالكلمة الجديدة.' : 'Password changed and all devices signed out. Sign in with the new password.')
      );
    } catch (err: any) {
      setError(err.message);
    }
    setBusy(false);
  };

  const frame = (children: React.ReactNode, title: string) => (
    <div dir={dir} className="auth-ambient flex min-h-dvh items-center justify-center p-4">
      <form
        ref={cardRef}
        onSubmit={view === 'mfa' ? submitChallenge : view === 'forgot' ? submitRecovery : submitLogin}
        className="auth-glass relative z-10 w-full max-w-[400px] rounded-[28px] p-8"
      >
        <div className="mb-7 text-center">
          <div className="relative mx-auto mb-4 h-16 w-16">
            <div className="relative flex h-16 w-16 items-center justify-center rounded-[18px] bg-[var(--tint)] text-[var(--on-tint)] shadow-apple">
              <AnimIcon name="qr" size={30} />
            </div>
          </div>
          <h1 className="text-[28px] font-bold text-label">{title}</h1>
          <p className="mt-1.5 text-[15px] font-medium text-label-3">{t('loginTagline')}</p>
        </div>
        <div ref={contentRef} className="space-y-3.5">
          {notice && <Ok>{notice}</Ok>}
          {children}
          {error && <Err error={error} />}
        </div>
        <p className="mt-7 text-center text-[11px] font-semibold text-stone-400">QR Menu</p>
      </form>
    </div>
  );

  if (view === 'mfa') {
    return frame(
      <>
        <p className="text-sm leading-relaxed text-stone-500">{t('mfaChallengeDesc')}</p>
        <Field label={recoveryMode ? t('mfaUseRecovery') : t('mfaChallenge')}>
          <Input
            dir="ltr"
            required
            inputMode={recoveryMode ? 'text' : 'numeric'}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={recoveryMode ? 'xxxx-xxxx' : '123456'}
            autoComplete="one-time-code"
            className="text-center text-lg tracking-[0.45em]"
          />
        </Field>
        <button type="button" onClick={() => setRecoveryMode((v) => !v)} className="text-[13px] font-semibold text-tint hover:underline">
          {recoveryMode ? t('mfaUseTotp') : t('mfaUseRecovery')}
        </button>
        <Btn type="submit" variant="primary" disabled={busy || !code} className="min-h-12 w-full py-3 text-[16px]">
          {t('signin')}
        </Btn>
      </>,
      t('mfaChallenge')
    );
  }

  if (view === 'forgot') {
    const methodBtn = (m: 'telegram' | 'totp', title: string, desc: string) => (
      <button
        type="button"
        onClick={() => setRecMethod(m)}
        aria-pressed={recMethod === m}
        className={`w-full rounded-2xl border p-3 text-start transition ${recMethod === m ? 'border-[var(--tint)] bg-[var(--accent-soft)]' : 'border-stone-200 hover:bg-stone-50'}`}
      >
        <span className="block text-sm font-black text-label">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">{desc}</span>
      </button>
    );
    return frame(
      <>
        {recStep === 'choose' ? (
          <>
            <p className="text-sm leading-relaxed text-stone-500">
              {ar ? 'اختار الطريقة اللي فعّلتها قبل كده في حسابك:' : 'Choose the method you enabled on your account:'}
            </p>
            <Field label={ar ? 'البريد الإلكتروني أو رقم الهاتف' : 'Email or phone number'}>
              <Input type="text" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@cafe.com / 01012345678" autoComplete="username" />
            </Field>
            <div className="space-y-2" role="radiogroup" aria-label={ar ? 'طريقة الاستعادة' : 'Recovery method'}>
              {methodBtn('telegram', ar ? 'بوت تيليجرام' : 'Telegram bot', ar ? 'هيوصلك رمز من 6 أرقام على تيليجرام المربوط بحسابك.' : 'A 6-digit code is sent to the Telegram chat linked to your account.')}
              {methodBtn('totp', 'Google Authenticator', ar ? 'اكتب الرمز الحالي من تطبيق المصادق (لو التحقق بخطوتين مفعّل).' : 'Enter the current code from your authenticator app (if two-step verification is on).')}
            </div>
            <Btn type="submit" variant="primary" disabled={busy || !recMethod || !email.trim()} className="min-h-12 w-full py-3 text-[16px]">
              {recMethod === 'telegram' ? (ar ? 'ابعت الرمز على تيليجرام' : 'Send code on Telegram') : (ar ? 'متابعة' : 'Continue')}
            </Btn>
          </>
        ) : (
          <>
            <Field label={recMethod === 'telegram' ? (ar ? 'الرمز من تيليجرام' : 'Code from Telegram') : (ar ? 'رمز Google Authenticator' : 'Google Authenticator code')}>
              <Input dir="ltr" required inputMode="numeric" maxLength={6} value={recCode} onChange={(e) => setRecCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456" autoComplete="one-time-code" className="text-center text-lg tracking-[0.45em]" />
            </Field>
            <PassField t={t} label={ar ? 'كلمة السر الجديدة' : 'New password'} autoComplete="new-password" value={newPw} onChange={setNewPw} />
            <PassField t={t} label={ar ? 'تأكيد كلمة السر' : 'Confirm password'} autoComplete="new-password" value={newPw2} onChange={setNewPw2} />
            <Btn type="submit" variant="primary" disabled={busy || recCode.length !== 6 || !newPw} className="min-h-12 w-full py-3 text-[16px]">
              {ar ? 'تغيير كلمة السر' : 'Change password'}
            </Btn>
            <button type="button" onClick={() => { setRecStep('choose'); setError(null); setNotice(null); }} className="w-full text-[13px] font-semibold text-tint hover:underline">
              {recMethod === 'telegram' ? (ar ? 'ماوصلش رمز؟ ارجع وجرّب تاني أو اختار طريقة تانية' : "Didn't get a code? Go back or pick another method") : (ar ? 'اختار طريقة تانية' : 'Pick another method')}
            </button>
          </>
        )}
        <p className="text-[11px] leading-relaxed text-stone-400">
          {ar ? 'مفعّلتش أي طريقة؟ صاحب الكافيه يقدر يعمل لك كلمة سر مؤقتة من صفحة الفريق، وصاحب الكافيه يكلّم إدارة المنصة.' : 'No method enabled? The café owner can set a temporary password from the Staff page; owners can contact the platform team.'}
        </p>
        <button type="button" onClick={() => { setView('login'); setError(null); setNotice(null); }} className="w-full text-[13px] font-semibold text-tint hover:underline">
          {t('backToLogin')}
        </button>
      </>,
      t('forgot')
    );
  }

  return frame(
    <>
      <Field label={lang === 'ar' ? 'البريد الإلكتروني أو رقم الهاتف' : 'Email or phone number'}>
        <Input
          type="text"
          dir="ltr"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="owner@cafe.com / 01012345678"
          autoComplete="username"
        />
      </Field>
      <PassField t={t} label={t('password')} autoComplete="current-password" value={password} onChange={setPassword} />
      <div className="flex items-center justify-between gap-2">
        {!admin && (
          <Link to="/?signup=1" className="text-[13px] font-bold text-tint hover:underline">
            {lang === 'ar' ? 'تسجيل حساب كافيه جديد' : 'Create new cafe account'}
          </Link>
        )}
        <button type="button" onClick={openForgot} className="ms-auto text-[13px] font-semibold text-tint hover:underline">
          {t('forgot')}
        </button>
      </div>
      <Btn type="submit" variant="primary" disabled={busy} className="min-h-12 w-full py-3 text-[16px]">
        {t('signin')}
      </Btn>
    </>,
    admin ? t('adminTitle') : t('dashboard')
  );
}
