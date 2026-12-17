import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { useTheme, type Theme } from '../../lib/theme';
import { AnimIcon, Btn, Segmented, Spinner, StatusChip, type AnimIconName } from '../../components/ui';
import { toast } from '../../lib/toast';
import { useAuth, currentMembership, activeMemberships, type Membership } from '../../stores/auth';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import { dashT } from '../../lib/i18n';
import { fadeInUp } from '../../lib/anim';
import MfaGate from '../../components/MfaGate';
import { useIdleLogout } from '../../components/useIdleLogout';
import { StaffAlertsBanner } from '../../components/StaffAlerts';
import ChangePasswordCard from '../../components/ChangePassword';
import RecoveryTelegramCard from '../../components/RecoveryTelegramCard';
import StaffTelegramLinkCard from '../../components/StaffTelegramLinkCard';
import { API_BASE, authHeaders} from '../../lib/api';

/** هيكل لوحة الكافيه بأسلوب ميزان: خلفية رمادية مجمّعة، شريط جانبي كبطاقة، وشريط تبويب عائم على الموبايل */
export default function DashLayout() {
  const { token, me, loadMe, logout, shopId, setShop } = useAuth();
  const { lang, set: setLang } = useDashLang();
  const t = dashT(lang);
  useDocDir(lang);
  const navigate = useNavigate();
  const mainRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  // «حسابي» لغير المالك (المالك يجدها في الإعدادات): كلمة السر + طرق الاستعادة
  const [accountOpen, setAccountOpen] = useState(false);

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

  const mem: Membership | undefined = currentMembership(me, shopId);
  const myShops = activeMemberships(me);
  // صاحب أكتر من محل: اختيار صريح قبل أي قراءة أو كتابة، والخادم يرفض لو مش واضح
  if (!mem && myShops.length > 1) {
    return (
      <Center>
        <div className="w-full max-w-md space-y-2.5">
          <p className="font-bold text-stone-600">
            {lang === 'ar' ? 'عندك أكتر من محل — اختار المحل اللي هتشتغل عليه' : 'You have more than one shop — pick the one to work on'}
          </p>
          {myShops.map((m) => (
            <button
              key={m.shop_id}
              onClick={() => {
                setShop(m.shop_id);
                window.location.reload();
              }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white p-4 text-start shadow-sm transition hover:shadow-md"
            >
              <span className="min-w-0">
                <span className="block truncate font-extrabold text-stone-800">{m.shop.name}</span>
                <span className="block text-xs text-stone-400" dir="ltr">/{m.shop.slug}</span>
              </span>
              <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-600">{m.role}</span>
            </button>
          ))}
          <Btn variant="ghost" onClick={logout}>{t('logout')}</Btn>
        </div>
      </Center>
    );
  }
  if (!mem) {
    if (me.user.role === 'platform_admin') return <Navigate to="/admin" replace />;
    return (
      <Center>
        <p className="font-bold text-stone-500">{lang === 'ar' ? 'الحساب ده مش مربوط بأي كافيه' : 'This account isn’t linked to a café'}</p>
        <Btn variant="ghost" onClick={logout}>{t('logout')}</Btn>
      </Center>
    );
  }

  // كلمة مرور مؤقتة: تغييرها إلزامي قبل أي استخدام للوحة (BUG-02)
  if (mem.must_change_password || me.user.must_change_password) {
    return (
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-dvh bg-[#f5f5f7] px-4 py-10">
        <div className="mx-auto max-w-2xl space-y-4">
          <p className="font-bold text-stone-600">
            {lang === 'ar'
              ? 'كلمة السر الحالية مؤقتة. غيّرها الآن لتكمل استخدام اللوحة.'
              : 'Your current password is temporary. Change it now to continue.'}
          </p>
          <ChangePasswordCard onChanged={() => { loadMe(); }} />
          <Btn variant="ghost" onClick={logout}>{t('logout')}</Btn>
        </div>
      </div>
    );
  }

  const { shop, role } = mem;
  const locked = shop.status === 'locked';
  const warnDays = shop.days_left <= 3 && !locked;
  const warnText =
    shop.status === 'trial' ? t('trialBanner', { n: shop.days_left }) : t('paidBanner', { n: shop.days_left });

  // نفس قاعدة الخادم (hasPerm): الصلاحية لازم تكون true صراحةً؛ /me يملأ الافتراضي
  const canOrders = role === 'owner' || mem.perms?.orders === true;
  const rawNavItems: Array<{ to: string; label: string; icon: AnimIconName; show: boolean }> = [
    { to: '/dash', label: lang === 'ar' ? 'الصفحة الرئيسية' : 'Home', icon: 'home', show: true },
    { to: '/dash/orders', label: t('orders'), icon: 'receipt', show: canOrders || !!mem.perms?.finance_manage },
    { to: '/dash/floor', label: lang === 'ar' ? 'خريطة الصالة' : 'Floor plan', icon: 'table', show: canOrders },
    { to: '/dash/sessions', label: lang === 'ar' ? 'جلسات الزباين' : 'Guest sessions', icon: 'qr', show: canOrders },
    { to: '/dash/pos', label: lang === 'ar' ? 'نقطة البيع' : 'POS', icon: 'cart', show: canOrders },
    { to: '/dash/reservations', label: lang === 'ar' ? 'الحجوزات' : 'Reservations', icon: 'calendar', show: canOrders },
    { to: '/dash/ratings', label: lang === 'ar' ? 'تقييمات الزباين' : 'Ratings', icon: 'heart', show: canOrders || !!mem.perms?.finance_read },
    { to: '/dash/inventory', label: lang === 'ar' ? 'المخزون' : 'Inventory', icon: 'package', show: canOrders || !!mem.perms?.menu },
    { to: '/dash/purchase-orders', label: lang === 'ar' ? 'أوامر الشراء' : 'Purchase orders', icon: 'basket', show: canOrders || !!mem.perms?.menu },
    { to: '/dash/suppliers', label: lang === 'ar' ? 'المورّدون' : 'Suppliers', icon: 'truck', show: canOrders || !!mem.perms?.menu },
    { to: '/dash/kds', label: t('kdsTitle'), icon: 'chef', show: canOrders },
    { to: '/dash/display', label: t('displayTitle'), icon: 'monitor', show: canOrders },
    { to: '/dash/finance', label: lang === 'ar' ? 'المالية والصندوق' : 'Finance & drawer', icon: 'coins', show: role === 'owner' || !!mem.perms?.orders || !!mem.perms?.finance_read || !!mem.perms?.finance_manage },
    { to: '/dash/shifts', label: lang === 'ar' ? 'الورديات والدرج' : 'Shifts & drawer', icon: 'coins', show: role === 'owner' || !!mem.perms?.orders || !!mem.perms?.finance_read || !!mem.perms?.finance_manage },
    { to: '/dash/attendance', label: lang === 'ar' ? 'الحضور' : 'Attendance', icon: 'clock', show: role === 'owner' || !!mem.perms?.orders || !!mem.perms?.finance_read || !!mem.perms?.finance_manage },
    { to: '/dash/reports', label: lang === 'ar' ? 'التقارير' : 'Reports', icon: 'chart', show: role === 'owner' || !!mem.perms?.finance_read || !!mem.perms?.finance_manage },
    { to: '/dash/analytics', label: t('analytics'), icon: 'chart', show: role === 'owner' || !!mem.perms?.finance_read || !!mem.perms?.finance_manage },
    { to: '/dash/menu', label: t('menu'), icon: 'menu', show: role === 'owner' },
    { to: '/dash/discounts', label: lang === 'ar' ? 'أكواد الخصم' : 'Discount codes', icon: 'tag', show: role === 'owner' || !!mem.perms?.finance_manage },
    { to: '/dash/tables', label: t('tables'), icon: 'qr', show: role === 'owner' },
    { to: '/dash/staff', label: t('staff'), icon: 'users', show: role === 'owner' },
    { to: '/dash/settings', label: t('settings'), icon: 'settings', show: role === 'owner' },
  ];
  const navItems = rawNavItems.filter((n) => n.show);

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="dashboard-shell min-h-dvh">
      {/* شريط علوي زجاجي */}
      <header className="dashboard-header glass no-print sticky top-0 z-30">
        <div className="mx-auto flex w-full max-w-[1680px] items-center gap-2 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="brand-mark flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--tint)] text-base font-bold text-[var(--on-tint)]">
              {shop.name.trim().charAt(0)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold text-label">{shop.name}</p>
              <p className="hidden text-[11px] font-semibold text-stone-400 sm:block" dir="ltr">/{shop.slug}</p>
            </div>
            <span className="hidden sm:inline-flex"><StatusChip status={shop.status} t={t} /></span>
          </div>
          {/* مبدّل المحل: بيظهر بس لصاحب أكتر من محل، وكل طلب بعده بيحمل x-shop-id */}
          {myShops.length > 1 && (
            <select
              aria-label={lang === 'ar' ? 'المحل' : 'Shop'}
              value={mem.shop_id}
              onChange={(e) => {
                setShop(e.target.value);
                window.location.reload();
              }}
              className="min-h-9 max-w-40 rounded-full bg-fill px-3 py-1.5 text-xs font-bold text-label-2"
            >
              {myShops.map((m) => (
                <option key={m.shop_id} value={m.shop_id}>
                  {m.shop.name}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            className="min-h-9 rounded-full bg-fill px-3 py-1.5 text-xs font-bold text-label-2 transition hover:brightness-95"
          >
            {lang === 'ar' ? 'EN' : 'ع'}
          </button>
          <div className="hidden sm:block"><ThemeSwitcher lang={lang} /></div>
          {role !== 'owner' && (
            <button onClick={() => setAccountOpen(true)} className="min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold text-tint transition hover:bg-[var(--accent-soft)]">
              {lang === 'ar' ? 'حسابي' : 'My account'}
            </button>
          )}
          <button onClick={() => { logout(); navigate('/dash/login'); }} className="min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold text-tint transition hover:bg-[var(--accent-soft)]">
            {t('logout')}
          </button>
        </div>
      </header>
      {accountOpen && (
        <div role="dialog" aria-modal="true" aria-label={lang === 'ar' ? 'حسابي' : 'My account'}
          className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-4" onClick={() => setAccountOpen(false)}>
          <div className="mx-auto mt-10 max-w-lg space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-end">
              <Btn variant="soft" onClick={() => setAccountOpen(false)}>{lang === 'ar' ? 'إغلاق' : 'Close'}</Btn>
            </div>
            <ChangePasswordCard onChanged={() => { loadMe(); }} />
            <RecoveryTelegramCard />
            <StaffTelegramLinkCard />
          </div>
        </div>
      )}

      <div className="dashboard-frame mx-auto flex w-full max-w-[1680px] gap-5 p-4 sm:p-6 lg:gap-6 lg:px-8">
        {/* تنقل جانبي بأسلوب macOS */}
        <nav aria-label={lang === 'ar' ? 'تنقل لوحة التحكم' : 'Dashboard navigation'} className="dashboard-sidebar no-print sticky top-24 hidden h-fit w-56 shrink-0 flex-col gap-0.5 rounded-[22px] p-2 sm:flex xl:w-64">
          {navItems.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/dash'}
              className={({ isActive }) =>
                `ease-apple flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-[15px] font-semibold transition ${
                  isActive
                    ? 'tint-soft'
                    : 'text-label hover:bg-[var(--surface-2)]'
                }`
              }
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--tint)] text-[var(--on-tint)]"><AnimIcon name={n.icon} size={15} /></span>
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>

        <main ref={mainRef} className="dashboard-content min-w-0 flex-1">
          {/* تنقل سفلي (موبايل) */}
          <nav aria-label={lang === 'ar' ? 'تنقل سريع' : 'Quick navigation'} className="dashboard-mobile-tabs glass-float no-print fixed inset-x-3 bottom-3 z-40 flex gap-0.5 overflow-x-auto rounded-[28px] p-1.5 shadow-apple sm:hidden safe-bottom">
            {navItems.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.to === '/dash'}
                className={({ isActive }) =>
                  `inline-flex min-h-12 min-w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[22px] px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    isActive
                      ? 'tint-soft'
                      : 'text-label-3 hover:bg-[var(--surface-2)]'
                  }`
                }
              >
                <AnimIcon name={n.icon} size={19} />
                <span className="whitespace-nowrap">{n.label}</span>
              </NavLink>
            ))}
          </nav>

          {/* تنبيه التجربة/الاشتراك */}
          {warnDays && (
            <div className="mb-3 inline-flex w-full items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
              <AnimIcon name="hourglass" size={16} live />
              <span>{warnText}</span>
            </div>
          )}

          {/* القفل الكامل */}
          {locked ? (
            role === 'owner' ? (
              <RenewCard mem={mem} />
            ) : (
              <div className="group-card p-8 text-center shadow-apple">
                <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
                  <AnimIcon name="lock" size={26} />
                </div>
                <p className="text-lg font-bold text-stone-700">{lang === 'ar' ? 'الاشتراك خلص' : 'Subscription ended'}</p>
                <p className="mt-1 text-sm text-stone-500">{lang === 'ar' ? 'كلّم صاحب الكافيه عشان يجدد' : 'Ask the café owner to renew'}</p>
              </div>
            )
          ) : (
            <>
              <StaffAlertsBanner onOrderUpdated={() => window.dispatchEvent(new CustomEvent('qm-orders-refresh'))} />
              <Outlet context={{ mem }} />
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function RenewCard({ mem }: { mem: Membership }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [details, setDetails] = useState<{ monthly_price: number; payment_instructions: string; payment_instructions_en?: string } | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/shop/summary`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => d.subscription && setDetails(d.subscription))
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-lg group-card p-7 text-center shadow-apple">
      <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
        <AnimIcon name="lock" size={30} />
      </div>
      <h2 className="text-xl font-bold text-stone-900">{t('renewTitle')}</h2>
      <p className="mt-2 text-sm text-stone-500">{t('renewBody')}</p>
      {details && (
        <div className="mt-4 rounded-2xl bg-[#f5f5f7] p-4 text-start">
          <p className="mb-1 text-sm">
            <span className="font-bold text-stone-500">{t('monthlyPrice')}: </span>
            <span className="font-bold text-teal-700">{details.monthly_price} {lang === 'ar' ? 'ج.م' : 'EGP'}</span>
          </p>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-stone-600">{lang === 'en' && details.payment_instructions_en ? details.payment_instructions_en : details.payment_instructions}</p>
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
        toast(lang === 'ar' ? (t === 'dark' ? 'الوضع الداكن شغال' : t === 'light' ? 'الوضع الفاتح شغال' : 'هيمشي مع إعداد جهازك') : (t === 'dark' ? 'Dark mode on' : t === 'light' ? 'Light mode on' : 'Following your system'));
      }}
      options={[
        { value: 'light', label: <AnimIcon name="sun" size={14} />, title: lang === 'ar' ? 'فاتح' : 'Light' },
        { value: 'dark', label: <AnimIcon name="moon" size={14} />, title: lang === 'ar' ? 'داكن' : 'Dark' },
        { value: 'system', label: <AnimIcon name="monitor" size={14} />, title: lang === 'ar' ? 'حسب النظام' : 'System' },
      ]}
    />
  );
}
