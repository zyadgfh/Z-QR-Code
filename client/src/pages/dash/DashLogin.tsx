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

  const frame = (children: React.ReactNode, title: string) => (
    <div dir={dir} className="auth-ambient flex min-h-dvh items-center justify-center p-4">
      <form
        ref={cardRef}
        onSubmit={view === 'mfa' ? submitChallenge : view === 'forgot' ? (e) => e.preventDefault() : submitLogin}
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
    return frame(
      <>
        <p className="text-sm leading-relaxed text-stone-500">{t('resetUnavailable')}</p>
        <button type="button" onClick={() => { setView('login'); setError(null); }} className="w-full text-[13px] font-semibold text-tint hover:underline">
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
        <button type="button" onClick={() => { setView('forgot'); setError(null); setNotice(null); }} className="ms-auto text-[13px] font-semibold text-tint hover:underline">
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
