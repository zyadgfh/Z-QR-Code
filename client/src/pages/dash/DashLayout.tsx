import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { useTheme, type Theme } from '../../lib/theme';
import { AnimIcon, Btn, Segmented, Spinner, StatusChip, type AnimIconName } from '../../components/ui';
import { toast } from '../../lib/toast';
import { useAuth, Membership } from '../../stores/auth';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import { dashT } from '../../lib/i18n';
import { fadeInUp } from '../../lib/anim';
import MfaGate from '../../components/MfaGate';
import { useIdleLogout } from '../../components/useIdleLogout';

/** هيكل لوحة المحل بأسلوب macOS: شريط علوي زجاجي، جانب أنيق، محتوى ناعم */
export default function DashLayout() {
  const { token, me, loadMe, logout } = useAuth();
  const { lang, set: setLang } = useDashLang();
  const t = dashT(lang);
  useDocDir(lang);
  const navigate = useNavigate();
  const mainRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!token) {
      navigate('/dash/login', { replace: true });
      return;
    }
    loadMe().finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // خمول 30 دقيقة → خروج تلقائي مع إشعار (SEC-02)
  useIdleLogout(() => {
    useAuth.getState().logout();
    navigate('/dash/login?idle=1');
  }, 30);

  const enteredRef = useRef(false);
  useEffect(() => {
    if (!ready || !me || enteredRef.current) return;
    enteredRef.current = true;
    const mm = fadeInUp(mainRef.current);
    return () => mm?.revert();
  }, [ready, me]);

  if (!ready) return <Spinner label={t('loading')} />;
  if (!me) return <Navigate to="/dash/login" replace />;

  // بوابة التحقق بخطوتين الإلزامية (SEC-03) — تمنع الوصول للوحة قبل التفعيل
  if (me.user.mfa_enforced && !me.user.mfa_enabled) {
    return (
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-dvh bg-[#f5f5f7]">
        <MfaGate />
      </div>
    );
  }

  const mem: Membership | undefined = me.memberships[0];
  if (!mem) {
    if (me.user.role === 'platform_admin') return <Navigate to="/admin" replace />;
    return (
      <Center>
        <p className="font-bold text-stone-500">لا يوجد محل مرتبط بهذا الحساب</p>
        <Btn variant="ghost" onClick={logout}>{t('logout')}</Btn>
      </Center>
    );
  }

  const { shop, role } = mem;
  const locked = shop.status === 'locked';
  const warnDays = shop.days_left <= 3 && !locked;
  const warnText =
    shop.status === 'trial' ? t('trialBanner', { n: shop.days_left }) : t('paidBanner', { n: shop.days_left });

  const rawNavItems: Array<{ to: string; label: string; icon: AnimIconName; show: boolean }> = [
    { to: '/dash', label: t('orders'), icon: 'receipt', show: true },
    { to: '/dash/pos', label: lang === 'ar' ? 'نقطة البيع' : 'POS', icon: 'cart', show: true },
    { to: '/dash/kds', label: t('kdsTitle'), icon: 'chef', show: true },
    { to: '/dash/display', label: t('displayTitle'), icon: 'monitor', show: true },
    { to: '/dash/analytics', label: t('analytics'), icon: 'chart', show: role === 'owner' },
    { to: '/dash/menu', label: t('menu'), icon: 'menu', show: role === 'owner' },
    { to: '/dash/tables', label: t('tables'), icon: 'qr', show: role === 'owner' },
    { to: '/dash/staff', label: t('staff'), icon: 'users', show: role === 'owner' },
    { to: '/dash/settings', label: t('settings'), icon: 'settings', show: role === 'owner' },
  ];
  const navItems = rawNavItems.filter((n) => n.show);

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="dashboard-shell accent-blue-scope min-h-dvh">
      {/* شريط علوي زجاجي */}
      <header className="dashboard-header glass no-print sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="brand-mark flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] text-sm font-black text-white shadow-apple">
              {shop.name.trim().charAt(0)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold text-stone-900">{shop.name}</p>
              <p className="text-[11px] font-semibold text-stone-400" dir="ltr">/{shop.slug}</p>
            </div>
            <StatusChip status={shop.status} t={t} />
          </div>
          <button
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            className="rounded-full bg-white/80 px-3 py-1.5 text-xs font-extrabold text-stone-600 shadow-sm backdrop-blur transition hover:bg-white"
          >
            {lang === 'ar' ? 'EN' : 'ع'}
          </button>
          <ThemeSwitcher lang={lang} />
          <button onClick={() => { logout(); navigate('/dash/login'); }} className="rounded-full px-3 py-1.5 text-xs font-bold text-stone-400 transition hover:bg-black/5">
            {t('logout')}
          </button>
        </div>
      </header>

      <div className="dashboard-frame mx-auto flex max-w-6xl gap-5 p-4 sm:p-6">
        {/* تنقل جانبي بأسلوب macOS */}
        <nav aria-label={lang === 'ar' ? 'تنقل لوحة التحكم' : 'Dashboard navigation'} className="dashboard-sidebar no-print sticky top-24 hidden h-fit w-52 shrink-0 flex-col gap-1 rounded-[26px] p-2 sm:flex">
          {navItems.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/dash'}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm font-bold transition ${
                  isActive
                    ? 'bg-gradient-to-r from-[var(--accent)] to-[var(--accent-strong)] text-white shadow-apple'
                    : 'text-stone-600 hover:bg-black/5'
                }`
              }
            >
              <AnimIcon name={n.icon} size={16} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>

        <main ref={mainRef} className="dashboard-content min-w-0 flex-1">
          {/* تنقل سفلي (موبايل) */}
          <nav aria-label={lang === 'ar' ? 'تنقل سريع' : 'Quick navigation'} className="dashboard-mobile-tabs glass-float no-print fixed inset-x-3 bottom-3 z-40 flex gap-1 overflow-x-auto rounded-[24px] p-1.5 shadow-apple sm:hidden safe-bottom">
            {navItems.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/dash'}
                className={({ isActive }) =>
                  `inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-[18px] px-3.5 py-2 text-xs font-extrabold transition ${
                    isActive
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-stone-600 hover:bg-black/5 dark:text-stone-300'
                  }`
                }
              >
                <AnimIcon name={n.icon} size={14} />
                <span>{n.label}</span>
              </NavLink>
            ))}
          </nav>

          {/* تنبيه التجربة/الاشتراك */}
          {warnDays && (
            <div className="mb-3 inline-flex w-full items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-extrabold text-amber-800">
              <AnimIcon name="hourglass" size={16} live />
              <span>{warnText}</span>
            </div>
          )}

          {/* القفل الكامل */}
          {locked ? (
            role === 'owner' ? (
              <RenewCard mem={mem} />
            ) : (
              <div className="rounded-3xl border border-black/[0.04] bg-white p-8 text-center shadow-apple">
                <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
                  <AnimIcon name="lock" size={26} />
                </div>
                <p className="text-lg font-extrabold text-stone-700">الاشتراك منتهي</p>
                <p className="mt-1 text-sm text-stone-500">تواصل مع صاحب المحل لتفعيل الاشتراك</p>
              </div>
            )
          ) : (
            <Outlet context={{ mem }} />
          )}
        </main>
      </div>
    </div>
  );
}

function RenewCard({ mem }: { mem: Membership }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [details, setDetails] = useState<{ monthly_price: number; payment_instructions: string } | null>(null);

  useEffect(() => {
    fetch('/api/shop/summary', { headers: { authorization: `Bearer ${useAuth.getState().token}` } })
      .then((r) => r.json())
      .then((d) => d.subscription && setDetails(d.subscription))
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-lg rounded-3xl border border-black/[0.04] bg-white p-7 text-center shadow-apple">
      <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
        <AnimIcon name="lock" size={30} />
      </div>
      <h2 className="text-xl font-extrabold text-stone-900">{t('renewTitle')}</h2>
      <p className="mt-2 text-sm text-stone-500">{t('renewBody')}</p>
      {details && (
        <div className="mt-4 rounded-2xl bg-[#f5f5f7] p-4 text-start">
          <p className="mb-1 text-sm">
            <span className="font-bold text-stone-500">{t('monthlyPrice')}: </span>
            <span className="font-extrabold text-teal-700">{details.monthly_price} ج.م</span>
          </p>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-stone-600">{details.payment_instructions}</p>
        </div>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">{children}</div>;
}


/** مبدّل المظهر (D7): فاتح / داكن / حسب النظام — محفوظ ويُطبق فورًا */
function ThemeSwitcher({ lang }: { lang: 'ar' | 'en' }) {
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.setTheme);
  return (
    <Segmented<Theme>
      value={theme}
      onChange={(t) => {
        setTheme(t);
        toast(lang === 'ar' ? (t === 'dark' ? 'الوضع الداكن مفعّل' : t === 'light' ? 'الوضع الفاتح مفعّل' : 'حسب إعداد نظامك') : (t === 'dark' ? 'Dark mode on' : t === 'light' ? 'Light mode on' : 'Following your system'));
      }}
      options={[
        { value: 'light', label: <AnimIcon name="sun" size={14} />, title: lang === 'ar' ? 'فاتح' : 'Light' },
        { value: 'dark', label: <AnimIcon name="moon" size={14} />, title: lang === 'ar' ? 'داكن' : 'Dark' },
        { value: 'system', label: <AnimIcon name="monitor" size={14} />, title: lang === 'ar' ? 'حسب النظام' : 'System' },
      ]}
    />
  );
}
