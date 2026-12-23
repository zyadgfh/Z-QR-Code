import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { initLandingScroll } from '../lib/landingScroll';
import { useTheme, type Theme } from '../lib/theme';
import {
  AnimIcon,
  AnimatedCheck,
  Btn,
  Err,
  Field,
  Input,
  LiquidSegmented,
  Modal,
  RollingNumber,
  SocialBrandIcon,
  type AnimIconName,
} from '../components/ui';
import { API_BASE, api } from '../lib/api';
import { useAuth } from '../stores/auth';

/**
 * صفحة الترحيب لأصحاب الكافيهات بأسلوب ميزان: خلفية رمادية مجمّعة، بطاقات بيضاء،
 * لقطات حقيقية من المنتج ببيانات كافيه تجريبي (ركن البُن)، وفيلم تعريفي بزر تشغيل.
 * الرقم والسعر من متغيرات VITE_ (انظر README).
 */
// مفيش أسعار ولا أرقام ثابتة في الكود: الأسعار ورقم التواصل بيتقروا وقت التشغيل من
// /api/public/platform، فأي تعديل من السوبر أدمن بيظهر هنا فورًا بدون نشر.
// (VITE_SALES_WHATSAPP بيبقى احتياطي لرقم المبيعات فقط، ومش رقم دفع.)
const SALES_WA_FALLBACK = ((import.meta.env.VITE_SALES_WHATSAPP as string | undefined) || '').replace(/\D/g, '');
const DEMO = (import.meta.env.VITE_DEMO_SLUG as string | undefined)?.trim() || '';
const BRAND = (import.meta.env.VITE_BRAND as string | undefined) || 'QR Menu';
const FILM = '/media/z-qr-film.mp4';
const FILM_POSTER = '/media/z-qr-film-poster.webp';

// منيو الكافيه التجريبي اللي في الفيلم واللقطات: أسماء وأسعار خيالية
const FOOD: ReadonlyArray<readonly [string, string, number]> = [
  ['latte', 'لاتيه', 55],
  ['iced-latte', 'آيس لاتيه', 65],
  ['kunafa', 'كنافة بالمانجو', 85],
  ['cappuccino', 'كابتشينو', 50],
  ['mango', 'عصير مانجو فريش', 60],
  ['cheesecake', 'تشيز كيك فراولة', 90],
  ['turkish', 'قهوة تركي', 35],
  ['mojito', 'موهيتو نعناع', 55],
  ['croissant', 'كرواسون شوكولاتة', 45],
  ['mint-tea', 'شاي بالنعناع', 25],
];

const STEPS: ReadonlyArray<readonly [AnimIconName, string, string, string]> = [
  ['qr', '#007AFF', 'الزبون يمسح الكود', 'كل ترابيزة ليها كود. المنيو بيفتح على موبايله على طول، من غير ما ينزّل أي تطبيق.'],
  ['cart', '#FF9500', 'يختار ويبعت', 'يحدد الحجم والإضافات ويكتب ملاحظته لو حابب، ويتابع طلبه بعد ما يبعته.'],
  ['bell', '#34C759', 'الطلب يوصلك', 'بتسمع تنبيه وتلاقي الطلب في اللوحة وعلى شاشة المطبخ. تقبله وتحدد هيجهز في قد إيه.'],
];

const SCREENS = [
  { id: 'orders', label: 'الطلبات', src: '/media/screens/dash-orders.webp', text: 'كل طلب جديد بيظهر هنا ومعاه صوت. تقبله، تكتب وقت التجهيز، وتعلّم عليه أول ما يجهز.' },
  { id: 'pos', label: 'الكاشير', src: '/media/screens/dash-pos.webp', text: 'اللي بيطلب من على الكاونتر بتسجله من هنا، ويدخل نفس قايمة الطلبات ونفس المطبخ.' },
  { id: 'analytics', label: 'التحليلات', src: '/media/screens/dash-analytics.webp', text: 'الإيراد وعدد الطلبات ومتوسط الفاتورة، لآخر أسبوع أو شهر أو تلات شهور.' },
  { id: 'tables', label: 'أكواد QR', src: '/media/screens/dash-tables.webp', text: 'تكتب عدد الترابيزات وتطبع الأكواد PDF. لو عدّلت المنيو بعدين، مش محتاج تطبع تاني.' },
] as const;

const FOR_GUEST: ReadonlyArray<readonly [AnimIconName | 'whatsapp', string, string, string]> = [
  ['image', '#FF9500', 'صورة لكل صنف', 'مع الأحجام والإضافات وسعر كل حاجة'],
  ['globe', '#007AFF', 'عربي وإنجليزي', 'الزبون يقلب اللغة بضغطة'],
  ['waiter', '#AF52DE', 'نداء الويتر ومحادثة الطاولة', 'زرار من الترابيزة بيوصل للوحة بتنبيه صوتي فوري'],
  ['gift', '#FF2D55', 'نقاط ولاء محمية بـ 2FA وتيليجرام', 'تأكيد ملكية رقم العميل قبل صرف النقاط لمنع أي انتحال'],
  ['timer', '#34C759', 'متابعة حالة الطلب لحظيًا', 'الزبون يشوف طلبه من القبول للتحضير لحد الاستلام'],
];

const FOR_YOU: ReadonlyArray<readonly [AnimIconName | 'whatsapp', string, string, string]> = [
  ['chef', '#FF3B30', 'شاشة باريستا وجرس استلام فوري', 'الباريستا يرن الجرس للكاشير والويتر ويبعت تنبيهات نواقص فورية للمدير'],
  ['users', '#5856D6', 'حسابات مخصصة للفريق', 'مالك، كاشير، باريستا، وويتر — كل موظف بصلاحياته مع حماية 2FA'],
  ['building', '#8E8E93', 'أكتر من فرع', 'كل فرع بطلباته وعنوانه، وباقة أوفر من اشتراكين منفصلين.'],
  ['bell', '#34C759', 'تنبيهات صوتية وإشعارات لحظية', 'تنبيه صوتي مفعّل تلقائيًا للطلبات الجديدة ونداء الطاولات وإشعارات تيليجرام'],
  ['upload', '#007AFF', 'المنيو بذكاء Gemini أو CSV', 'ارفع صورة منيو ورقي أو ملف CSV وتصدّر تقاريرك وقت ما تحب'],
];

const FAQS = [
  ['إزاي أسجّل حساب للكافيه بتاعي؟', 'اضغط على «تسجيل حساب جديد» من أعلى الصفحة، اكتب اسم الكافيه واختار اسم المستخدم (بريدك الإلكتروني أو رقم موبايلك) وكلمة السر، وهيوصلك التفعيل فور مراجعة إدارة المنصة وتدخل بنفس بياناتك من «دخول الكافيهات».'],
  ['محتاج أجهزة أو برنامج؟', 'لا. اللوحة بتفتح من المتصفح على أي موبايل أو تابلت أو لابتوب، ومتاح كمان تطبيق أندرويد أصلي للعملاء والكافيهات المشتركة.'],
  ['فيه عمولة على الطلبات؟', 'لا. اشتراك شهري ثابت وبس، ومفيش نسبة على أي طلب.'],
  ['عندي أكتر من فرع؟', 'الاشتراك الأساسي لفرع واحد، وللفرعين والتلاتة باقات أوفر (شوف قسم السعر). لو أكتر من 3، كلمنا على واتساب ونتفق على السعر.'],
  ['الدفع إزاي؟', 'فودافون كاش أو إنستا باي. بترفع صورة التحويل من الإعدادات، والاشتراك بيتفعّل بعد المراجعة.'],
  ['لو وقفت الاشتراك؟', 'المنيو بيتقفل لحد ما تجدد، وأصنافك وبياناتك بتفضل محفوظة زي ما هي.'],
] as const;

export default function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme } = useTheme();
  const reduced = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [screen, setScreen] = useState<(typeof SCREENS)[number]['id']>('orders');
  const [filmOpen, setFilmOpen] = useState(false);
  const [signupOpen, setSignupOpen] = useState(() => searchParams.get('signup') === '1');
  const [plans, setPlans] = useState<Record<number, number> | null>(null);
  const [platform, setPlatform] = useState<{ support_whatsapp: string } | null>(null);

  useEffect(() => {
    if (searchParams.get('signup') === '1') {
      setSignupOpen(true);
    }
  }, [searchParams]);

  const closeSignup = () => {
    setSignupOpen(false);
    if (searchParams.get('signup') === '1') {
      const next = new URLSearchParams(searchParams);
      next.delete('signup');
      setSearchParams(next, { replace: true });
    }
  };

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    // نفس عنوان الـSEO بالحرف: Googlebot يشغّل JavaScript، فعنوان العميل يتفوّق على عنوان الخادم لو اختلفا
    document.title = 'برنامج منيو إلكتروني وطلبات للكافيهات | ' + BRAND;
  }, []);

  useEffect(() => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (cancelled) return;
      dispose = initLandingScroll(rootRef.current);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      dispose?.();
    };
  }, []);

  // الأسعار ورقم التواصل من إعدادات المنصة وقت التشغيل (مفيش أرقام في الكود)
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/public/platform`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        const map: Record<number, number> = {};
        for (const p of Array.isArray(d.plans) ? d.plans : []) {
          if (p && Number(p.branches) && Number(p.price) > 0) map[Number(p.branches)] = Number(p.price);
        }
        setPlans(map);
        setPlatform({ support_whatsapp: d.support_whatsapp || '' });
      })
      .catch(() => alive && setPlans({}));
    return () => {
      alive = false;
    };
  }, []);

  const msg = encodeURIComponent('السلام عليكم، عايز أجرب منيو QR للكافيه بتاعي (التجربة المجانية)');
  const salesWa = (platform?.support_whatsapp || SALES_WA_FALLBACK).replace(/\D/g, '');
  const cta = salesWa ? `https://wa.me/${salesWa}?text=${msg}` : '#';
  const price1 = plans?.[1] ?? null;
  const price2 = plans?.[2] ?? null;
  const price3 = plans?.[3] ?? null;
  const current = SCREENS.find((s) => s.id === screen) || SCREENS[0];

  return (
    <div ref={rootRef} dir="rtl" className="min-h-dvh bg-grouped text-label">
      {/* شريط علوي زجاجي */}
      <nav className="glass sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl xl:max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <a href="#top" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--tint)] text-[var(--on-tint)]">
              <AnimIcon name="qr" size={18} />
            </span>
            <span className="text-[17px] font-bold">{BRAND}</span>
          </a>
          <div className="hidden items-center gap-1 text-[14px] font-medium text-label-2 md:flex">
            <a href="#how" className="rounded-full px-3 py-1.5 transition hover:bg-[var(--surface-3)]">بيشتغل إزاي</a>
            <a href="#film" className="rounded-full px-3 py-1.5 transition hover:bg-[var(--surface-3)]">الفيلم</a>
            <a href="#price" className="rounded-full px-3 py-1.5 transition hover:bg-[var(--surface-3)]">السعر</a>
            <a href="#faq" className="rounded-full px-3 py-1.5 transition hover:bg-[var(--surface-3)]">أسئلة</a>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden sm:block">
              <LiquidSegmented<Theme>
                value={theme}
                onChange={setTheme}
                options={[
                  { value: 'light', label: <AnimIcon name="sun" size={15} />, title: 'فاتح' },
                  { value: 'dark', label: <AnimIcon name="moon" size={15} />, title: 'داكن' },
                  { value: 'system', label: <AnimIcon name="monitor" size={15} />, title: 'زي الجهاز' },
                ]}
              />
            </div>
            <Link
              to="/dash"
              className="btn-tint inline-flex min-h-10 items-center gap-1.5 px-4 py-2 text-[13px] font-bold shadow-apple"
            >
              <AnimIcon name="store" size={15} />
              <span>دخول الكافيهات</span>
            </Link>
            <button
              type="button"
              onClick={() => setSignupOpen(true)}
              className="ease-apple inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--tint)] bg-cell px-4 py-2 text-[13px] font-bold text-tint shadow-sm transition hover:bg-[var(--tint-soft)] active:scale-[0.97]"
            >
              <AnimIcon name="plus" size={14} />
              <span>تسجيل حساب جديد</span>
            </button>
          </div>
        </div>
      </nav>

      {/* البطل: النص + لقطات حقيقية في إطار لابتوب وموبايل */}
      <header id="top" className="relative overflow-hidden" style={{ background: 'var(--hero-glow)' }}>
        <div className="mx-auto grid max-w-6xl xl:max-w-7xl items-center gap-12 px-5 pb-16 pt-12 lg:grid-cols-[1fr_1.15fr] lg:pt-20">
          <div className="text-center lg:text-start">
            <span data-hero-badge className="tint-soft inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold">
              <AnimIcon name="coffee" size={14} />
              <span>معمول للكافيهات في مصر</span>
            </span>
            <h1 data-hero-lead className="mt-4 text-[33px] font-bold leading-[1.2] sm:text-[46px] xl:text-[52px]">
              منيو QR لكافيهك،
              <br />
              <span className="text-tint sm:whitespace-nowrap">والطلب يوصلك على طول.</span>
            </h1>
            <p data-hero-sub className="mx-auto mt-5 max-w-xl text-[17px] leading-relaxed text-label-2 lg:mx-0">
              الزبون يمسح الكود اللي على الترابيزة، يشوف الأصناف بصورها ويبعت طلبه. وانت تسمع التنبيه وتلاقي الطلب قدامك في اللوحة.
              اشتراك شهري ثابت، ومن غير عمولة.
            </p>
            <div data-hero-cta className="mt-8 flex flex-wrap justify-center gap-3 lg:justify-start">
              <Link
                to="/dash"
                className="btn-tint inline-flex min-h-12 items-center gap-2 px-6 py-3 text-[16px] font-bold shadow-apple"
              >
                <AnimIcon name="store" size={18} />
                <span>دخول الكافيهات</span>
              </Link>
              <button
                type="button"
                onClick={() => setSignupOpen(true)}
                className="ease-apple inline-flex min-h-12 items-center gap-2 rounded-full border-2 border-[var(--tint)] bg-cell px-6 py-3 text-[16px] font-bold text-tint shadow-apple transition hover:bg-[var(--tint-soft)] active:scale-[0.97]"
              >
                <AnimIcon name="plus" size={17} />
                <span>تسجيل حساب جديد</span>
              </button>
              <button type="button" onClick={() => setFilmOpen(true)} className="btn-plain inline-flex min-h-12 items-center gap-2.5 px-5 py-3 text-[15px]">
                <PlayGlyph className="h-7 w-7" />
                <span>اتفرج على الفيلم</span>
                <span className="text-[13px] font-medium text-label-3" dir="ltr">3:37</span>
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-4 lg:justify-start">
              {DEMO && (
                <Link to={`/${DEMO}/t/3`} className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-tint hover:underline">
                  <AnimIcon name="utensils" size={15} />
                  <span>افتح منيو تجريبي من موبايلك</span>
                </Link>
              )}
              <a
                href={cta}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#25D366] hover:underline"
              >
                <SocialBrandIcon platform="whatsapp" size={15} />
                <span>تواصل مع المبيعات على واتساب</span>
              </a>
            </div>
            <dl className="mx-auto mt-10 grid max-w-md grid-cols-3 overflow-hidden rounded-[18px] bg-cell text-center shadow-apple lg:mx-0">
              {[
                ['7 أيام', 'تجربة مجانية'],
                [price1 ? `${price1} ج.م` : 'حسب الباقة', 'في الشهر'],
                ['0%', 'عمولة'],
              ].map(([v, k], i) => (
                <div key={k} className={`px-2 py-3.5 ${i ? 'border-s-[0.5px] hairline' : ''}`}>
                  <dt className="sr-only">{k}</dt>
                  <dd className="text-[19px] font-bold">{v}</dd>
                  <dd className="text-[12px] font-medium text-label-3">{k}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div data-hero-stage className="relative mx-auto w-full max-w-[640px] pb-10 lg:pb-0">
            <LaptopFrame src="/media/screens/dash-orders.webp" alt="لوحة الطلبات لكافيه تجريبي اسمه ركن البن" />
            <div className="absolute -bottom-2 end-0 w-[30%] min-w-[120px] lg:-bottom-10 lg:-end-8">
              <PhoneFrame src="/media/screens/menu-phone.webp" alt="منيو ركن البن على موبايل الزبون" />
            </div>
          </div>
        </div>
      </header>

      {/* صور الأصناف: أكتر حاجة بتفرّق المنيو */}
      <section data-reveal className="py-14">
        <div className="mx-auto max-w-6xl xl:max-w-7xl px-5">
          <p className="section-label">المنيو</p>
          <h2 className="mt-1 text-[30px] font-bold sm:text-[36px]">صور تفتح النفس</h2>
          <p className="mt-2 max-w-2xl text-[16px] leading-relaxed text-label-2">
            حط صورة لكل صنف، والزبون يختار وهو شايف هياخد إيه. دي أصناف من منيو كافيه تجريبي عملناه للعرض.
          </p>
        </div>
        <div className="landing-marquee mt-7" aria-label="أمثلة من أصناف المنيو">
          <div className="landing-marquee__track">
            {[...FOOD, ...FOOD].map(([img, name, price], i) => (
              <figure key={i} aria-hidden={i >= FOOD.length} className="group-card w-[200px] shrink-0 overflow-hidden sm:w-[230px]">
                <img src={`/media/food/${img}.webp`} alt={i < FOOD.length ? name : ''} loading="lazy" width={460} height={460} className="aspect-square w-full object-cover" />
                <figcaption className="flex items-center justify-between gap-2 px-3.5 py-3">
                  <span className="truncate text-[15px] font-semibold">{name}</span>
                  <span className="shrink-0 text-[14px] font-bold text-tint">{price} ج.م</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* بيشتغل إزاي */}
      <section id="how" data-reveal className="mx-auto max-w-6xl xl:max-w-7xl scroll-mt-20 px-5 py-10">
        <p className="section-label">بيشتغل إزاي</p>
        <h2 className="mt-1 text-[30px] font-bold sm:text-[36px]">من الترابيزة للمطبخ في تلات خطوات</h2>
        <div className="mt-7 grid gap-4 md:grid-cols-3">
          {STEPS.map(([icon, color, title, text], i) => (
            <div key={title} className="group-card p-5">
              <div className="flex items-center gap-3">
                <span className="row-icon h-10 w-10 rounded-[11px]" style={{ background: color }}>
                  <AnimIcon name={icon} size={20} />
                </span>
                <span className="text-[13px] font-semibold text-label-3">خطوة {i + 1}</span>
              </div>
              <h3 className="mt-4 text-[19px] font-bold">{title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-label-2">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* الفيلم */}
      <section id="film" data-reveal className="mx-auto max-w-6xl xl:max-w-7xl scroll-mt-20 px-5 py-10">
        <p className="section-label">الفيلم</p>
        <h2 className="mt-1 text-[30px] font-bold sm:text-[36px]">شوف السيستم شغال في أقل من 4 دقايق</h2>
        <p className="mt-2 max-w-2xl text-[16px] leading-relaxed text-label-2">
          طلب حقيقي من أوله لآخره على كافيه تجريبي: من مسح الكود لحد ما المطبخ يعلّم عليه جاهز.
        </p>
        <div className="mt-7">
          <FilmPlayer open={filmOpen} onOpen={() => setFilmOpen(true)} />
        </div>
      </section>

      {/* لقطات اللوحة */}
      <section data-reveal className="mx-auto max-w-6xl xl:max-w-7xl px-5 py-10">
        <p className="section-label">لوحة التحكم</p>
        <h2 className="mt-1 text-[30px] font-bold sm:text-[36px]">كل حاجة في الكافيه قدامك</h2>
        <div className="mt-6 flex justify-center">
          <div role="tablist" aria-label="لقطات اللوحة" className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-[var(--surface-3)] p-1">
            {SCREENS.map((s) => (
              <button
                key={s.id}
                role="tab"
                aria-selected={s.id === screen}
                onClick={() => setScreen(s.id)}
                className={`ease-apple min-h-9 shrink-0 rounded-full px-4 py-1.5 text-[14px] font-semibold transition ${
                  s.id === screen ? 'bg-cell text-label shadow-apple' : 'text-label-2'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mx-auto mt-4 max-w-xl text-center text-[15px] leading-relaxed text-label-2">{current.text}</p>
        <div className="mx-auto mt-6 max-w-4xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={current.id}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{ duration: reduced ? 0 : 0.28, ease: [0.28, 0.11, 0.32, 1] }}
            >
              <LaptopFrame src={current.src} alt={`لقطة ${current.label} من لوحة كافيه تجريبي`} />
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      {/* المزايا كقوائم مجمّعة */}
      <section data-reveal className="mx-auto grid max-w-6xl xl:max-w-7xl gap-6 px-5 py-10 md:grid-cols-2">
        <FeatureGroup title="للزبون" rows={FOR_GUEST} />
        <FeatureGroup title="ليك وللفريق" rows={FOR_YOU} />
      </section>

      {/* السعر */}
      <section id="price" data-reveal className="mx-auto max-w-6xl xl:max-w-7xl scroll-mt-20 px-5 py-10">
        <div className="group-card mx-auto max-w-xl overflow-hidden text-center">
          <div className="px-6 pb-6 pt-8" style={{ background: 'var(--hero-glow)' }}>
            <p className="section-label">السعر</p>
            <h2 className="mt-1 text-[26px] font-bold">سعر واضح، من غير مفاجآت</h2>
            <p className="mt-4 text-[56px] font-bold leading-none text-tint">
              {price1 ? (
                <>
                  <RollingNumber value={price1} />
                  <span className="ms-2 text-[18px] font-semibold text-label-2">ج.م في الشهر</span>
                </>
              ) : (
                <span className="text-[26px]">كلمنا لمعرفة السعر</span>
              )}
            </p>
            <p className="mt-2 text-[15px] font-semibold text-label-2">لفرع واحد</p>
            <p className="mt-3 text-[15px] text-label-2">أول 7 أيام مجانًا، ومن غير ما تدفع حاجة مقدّم.</p>
          </div>
          <ul className="group-rows border-t-[0.5px] hairline text-start">
            {['من غير عمولة على أي طلب', 'الدفع فودافون كاش أو إنستا باي', 'لو احتجت حاجة، بتكلمنا على واتساب على طول'].map((x) => (
              <li key={x} className="flex items-center gap-3 px-6 py-3.5 text-[15px]">
                <CheckGlyph />
                <span>{x}</span>
              </li>
            ))}
          </ul>
          <div className="border-t-[0.5px] hairline px-6 py-4 text-start">
            <p className="mb-2 text-[13px] font-semibold text-label-3">عندك أكتر من فرع؟</p>
            <dl className="grid gap-2 text-[15px]">
              {[
                ['فرعين', price2 ? `${price2} ج.م في الشهر` : 'كلمنا'],
                ['3 فروع', price3 ? `${price3} ج.م في الشهر` : 'كلمنا'],
                ['أكتر من 3 فروع', 'كلمنا على واتساب'],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-4 py-2.5">
                  <dt className="font-semibold">{k}</dt>
                  <dd className="font-bold text-tint">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="space-y-2.5 p-6 pt-4">
            <button
              type="button"
              onClick={() => setSignupOpen(true)}
              className="btn-tint inline-flex min-h-12 w-full items-center justify-center gap-2 px-6 py-3 text-[16px] font-bold"
            >
              <AnimIcon name="plus" size={17} />
              <span>تسجيل حساب جديد (تجربة 7 أيام مجانًا)</span>
            </button>
            <a
              href={cta}
              target="_blank"
              rel="noopener noreferrer"
              className="ease-apple inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 py-2.5 text-[15px] font-semibold text-white transition hover:brightness-105 active:scale-[0.98]"
            >
              <SocialBrandIcon platform="whatsapp" size={17} />
              <span>أو كلّمنا على واتساب</span>
            </a>
            {salesWa && <p className="mt-2 text-[13px] text-label-3" dir="ltr">+{salesWa.replace(/^(\d{2})(\d{3})(\d{3})(\d+)$/, '$1 $2 $3 $4')}</p>}
          </div>
        </div>
      </section>

      {/* الأسئلة */}
      <section id="faq" data-reveal className="mx-auto max-w-3xl scroll-mt-20 px-5 pb-16 pt-6">
        <h2 className="mb-3 px-1 text-[26px] font-bold">أسئلة بتتسأل كتير</h2>
        <div className="group-card group-rows overflow-hidden">
          {FAQS.map(([q, a], idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex min-h-14 w-full items-center justify-between gap-3 px-5 py-3.5 text-start text-[16px] font-semibold transition active:bg-[var(--surface-2)]"
                >
                  <span>{q}</span>
                  <motion.span
                    animate={{ rotate: isOpen ? 180 : 0 }}
                    transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.25 }}
                    className="inline-flex text-label-3"
                  >
                    <AnimIcon name="chevron-down" size={16} />
                  </motion.span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={reduced ? { opacity: 1 } : { height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      transition={reduced ? { duration: 0 } : { duration: 0.22, ease: [0.28, 0.11, 0.32, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="px-5 pb-4 text-[15px] leading-relaxed text-label-2">{a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </section>

      <footer className="border-t-[0.5px] hairline">
        <div className="mx-auto flex max-w-6xl xl:max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-[13px] text-label-3">
          <span>{BRAND} · z-qr-menu.vercel.app</span>
          <span className="flex flex-wrap gap-4">
            <Link to="/terms" className="hover:text-tint">الشروط</Link>
            <Link to="/privacy" className="hover:text-tint">الخصوصية</Link>
            <Link to="/dash" className="font-bold text-tint hover:underline">دخول الكافيهات</Link>
            <button type="button" onClick={() => setSignupOpen(true)} className="font-bold text-tint hover:underline">
              تسجيل حساب جديد
            </button>
          </span>
        </div>
      </footer>

      {signupOpen && <SignupRequestModal onClose={closeSignup} />}
    </div>
  );
}

/** نافذة طلب تسجيل حساب كافيه جديد: تقبل البريد الإلكتروني أو رقم الهاتف + كلمة المرور وترسل الطلب للسوبر أدمن */
function SignupRequestModal({ onClose }: { onClose: () => void }) {
  const [shopName, setShopName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [slug, setSlug] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{ shop_name: string; username_normalized: string; slug: string } | null>(null);
  const navigate = useNavigate();
  const signIn = useAuth((s) => s.signIn);

  const trimmedUser = username.trim();
  const detectedKind = trimmedUser.includes('@')
    ? 'بريد إلكتروني'
    : /^\+?[\d\s\-()]{6,}$/.test(trimmedUser)
      ? 'رقم هاتف'
      : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (shopName.trim().length < 2) {
      setError('اكتب اسم الكافيه أو المطعم (حرفين على الأقل)');
      return;
    }
    if (password.length < 8) {
      setError('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
      return;
    }
    if (password !== confirmPassword) {
      setError('تأكيد كلمة المرور غير مطابق');
      return;
    }
    if (phone.replace(/\D/g, '').length < 6) {
      setError('اكتب رقم تليفون الكافيه للتواصل');
      return;
    }
    setBusy(true);
    try {
      // تسجيل فوري (البند 3): الحساب والمحال يُنشأان الآن — الجلسة ترجع كوكي للويب
      const json = await api<{ shop?: { slug?: string } }>('/api/auth/onboarding/signup', {
        method: 'POST',
        body: {
          shop_name: shopName.trim(),
          username: trimmedUser,
          password,
          phone: phone.trim(),
          slug: slug.trim() || undefined,
        },
      });
      setSubmitted({ shop_name: shopName.trim(), username_normalized: trimmedUser, slug: json?.shop?.slug || '' });
      signIn();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title="تسجيل حساب كافيه جديد" onClose={onClose}>
      {submitted ? (
        <div className="space-y-4 py-2 text-center" dir="rtl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
            <AnimatedCheck variant="celebrate" size={34} />
          </div>
          <h3 className="text-lg font-extrabold text-stone-900">حسابك جاهز — ابدأ إعداد كافيك</h3>
          <p className="text-sm leading-relaxed text-stone-600">
            أنشأنا حسابك ومحلك <span className="font-bold text-stone-900">«{submitted.shop_name}»</span> فورًا بدون انتظار.
            أكمل أربع خطوات قصيرة — الهوية والعملة، المواعيد والطاولات، منيو CSV، ثم النشر — وينشر منيوك للزبائن.
          </p>
          <div className="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-2.5 font-mono text-sm font-bold text-stone-800" dir="ltr">
            {submitted.slug || submitted.username_normalized}
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <Btn
              onClick={() => {
                onClose();
                navigate('/dash/onboarding');
              }}
            >
              <AnimIcon name="rocket" size={15} />
              <span>ابدأ الإعداد الآن</span>
            </Btn>
            <Link to="/dash" onClick={onClose} className="btn-ghost inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-200 px-5 py-2.5 text-sm font-bold text-stone-700 hover:bg-stone-50">
              <AnimIcon name="store" size={15} />
              <span>دخول الكافيهات</span>
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3.5" dir="rtl">
          <p className="text-xs leading-relaxed text-stone-500">
            أنشئ حسابك الآن ويُفتح لك كافيك مباشرة — تكمل الإعداد في أربع خطوات أقل من 10 دقائق، والتجربة المجانية 7 أيام.
          </p>
          <Field label="اسم الكافيه أو المطعم">
            <Input
              required
              minLength={2}
              maxLength={60}
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="مثال: كافيه ركن البن"
            />
          </Field>
          <Field label="رقم تليفون الكافيه (للتواصل وتأكيد الحساب)">
            <Input
              required
              dir="ltr"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="01xxxxxxxxx"
              autoComplete="tel"
            />
          </Field>
          <Field label="الرابط المختصر للمنيو (اختياري — يُشتق من الاسم)">
            <Input
              dir="ltr"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              placeholder="rokn-bunn"
            />
          </Field>
          <Field
            label={
              <span className="flex items-center justify-between gap-2">
                <span>اسم المستخدم (بريد إلكتروني أو رقم هاتف)</span>
                {detectedKind && (
                  <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700">
                    {detectedKind}
                  </span>
                )}
              </span>
            }
          >
            <Input
              required
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="owner@cafe.com أو 01012345678"
              autoComplete="username"
            />
          </Field>
          <Field label="كلمة المرور (8 أحرف على الأقل)">
            <div className="relative">
              <Input
                required
                minLength={8}
                type={showPass ? 'text' : 'password'}
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                aria-label="كلمة المرور (8 أحرف على الأقل)"
                className="pe-16"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute end-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-extrabold text-teal-700"
              >
                {showPass ? 'إخفاء' : 'إظهار'}
              </button>
            </div>
          </Field>
          <Field label="تأكيد كلمة المرور">
            <Input
              required
              minLength={8}
              type={showPass ? 'text' : 'password'}
              dir="ltr"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
          {error && <Err error={error} />}
          <div className="flex items-center justify-end gap-2 pt-2">
            <Btn type="button" variant="ghost" onClick={onClose}>إلغاء</Btn>
            <Btn type="submit" disabled={busy}>
              <AnimIcon name="rocket" size={15} />
              <span>{busy ? 'جاري الإنشاء…' : 'إنشاء الحساب وبدء الإعداد'}</span>
            </Btn>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** إطار لابتوب بسيط بالـ CSS: شاشة بحواف داكنة + قاعدة */
function LaptopFrame({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="w-full" dir="ltr">
      <div className="rounded-t-[18px] bg-[#1d1d1f] p-[1.6%] pb-[2%] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.35)] ring-1 ring-black/10">
        <img src={src} alt={alt} width={1800} height={1125} className="block aspect-[16/10] w-full rounded-[6px] bg-white object-cover object-top" />
      </div>
      <div className="relative mx-[-5%] h-[14px] rounded-b-[14px] bg-gradient-to-b from-[#d6d6db] to-[#a9a9ae] dark:from-[#4a4a50] dark:to-[#2c2c30]">
        <span className="absolute start-1/2 top-0 h-[6px] w-[16%] -translate-x-1/2 rounded-b-[8px] bg-black/15" />
      </div>
    </div>
  );
}

/** إطار موبايل: لقطة ويب داخل إطار جهاز (مش لقطة تطبيق) */
function PhoneFrame({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="rounded-[18%/8.5%] bg-[#1d1d1f] p-[4.5%] shadow-[0_30px_60px_-18px_rgba(0,0,0,0.45)] ring-1 ring-white/10">
      <div className="relative overflow-hidden rounded-[14%/6.6%] bg-white">
        <img src={src} alt={alt} width={780} height={1688} className="block aspect-[390/844] w-full object-cover object-top" />
        <span className="absolute left-1/2 top-[1.6%] h-[3.2%] w-[30%] -translate-x-1/2 rounded-full bg-black" aria-hidden />
      </div>
    </div>
  );
}

/** الفيلم: صورة غلاف وزرار تشغيل، والفيديو مش بيتحمّل غير لما الزائر يدوس */
function FilmPlayer({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [open]);
  return (
    <div ref={ref} className="group-card relative mx-auto aspect-video max-w-4xl overflow-hidden bg-black">
      {open ? (
        <video src={FILM} poster={FILM_POSTER} controls autoPlay playsInline preload="metadata" className="h-full w-full bg-black" />
      ) : (
        <button type="button" onClick={onOpen} className="group absolute inset-0 h-full w-full" aria-label="شغّل الفيلم التعريفي، 3 دقايق و40 ثانية">
          <img src={FILM_POSTER} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]" />
          <span className="absolute inset-0 bg-black/20 transition group-hover:bg-black/10" />
          <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-full bg-white/85 py-2.5 pe-6 ps-2.5 text-[16px] font-semibold text-black shadow-apple backdrop-blur-md transition group-active:scale-95">
            <PlayGlyph className="h-11 w-11" />
            <span>شغّل الفيلم</span>
            <span className="text-[13px] font-medium text-black/50" dir="ltr">3:37</span>
          </span>
        </button>
      )}
    </div>
  );
}

function FeatureGroup({ title, rows }: { title: string; rows: ReadonlyArray<readonly [AnimIconName | 'whatsapp', string, string, string]> }) {
  return (
    <div>
      <p className="section-label mb-2">{title}</p>
      <div className="group-card overflow-hidden">
        {rows.map(([icon, color, name, sub], i) => (
          <div key={name} className="flex items-center gap-3 ps-4">
            <span className="row-icon" style={{ background: color }}>
              {icon === 'whatsapp' ? <SocialBrandIcon platform="whatsapp" size={16} /> : <AnimIcon name={icon} size={16} />}
            </span>
            <div className={`min-w-0 flex-1 py-3 pe-4 ${i ? 'border-t-[0.5px] hairline' : ''}`}>
              <p className="text-[15px] font-semibold">{name}</p>
              <p className="text-[13px] text-label-3">{sub}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PlayGlyph({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--tint)] text-[var(--on-tint)] ${className}`} aria-hidden>
      <svg viewBox="0 0 24 24" className="h-[45%] w-[45%] translate-x-[8%]" fill="currentColor">
        <path d="M7 4.8v14.4c0 .8.9 1.3 1.6.9l11.3-7.2c.6-.4.6-1.4 0-1.8L8.6 3.9C7.9 3.5 7 4 7 4.8Z" />
      </svg>
    </span>
  );
}

function CheckGlyph() {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white" aria-hidden>
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.2 4.2L19 7" />
      </svg>
    </span>
  );
    }
