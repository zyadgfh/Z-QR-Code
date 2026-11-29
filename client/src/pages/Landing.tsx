import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { heroWave, revealSections } from '../lib/anim';
import { useTheme, type Theme } from '../lib/theme';
import {
  AnimIcon,
  LiquidSegmented,
  OdometerStepper,
  PebbleRating,
  RollingNumber,
  SocialBrandIcon,
  StretchSwitch,
  type AnimIconName,
} from '../components/ui';

/** صفحة هبوط لأصحاب الكافيهات والمحلات — الرقم والأسعار من متغيرات VITE_ (انظر README) */
const SALES_WA = ((import.meta.env.VITE_SALES_WHATSAPP as string | undefined) || '').replace(/\D/g, '');
const PRICE = (import.meta.env.VITE_MONTHLY_PRICE as string | undefined) || '150';
const DEMO = (import.meta.env.VITE_DEMO_SLUG as string | undefined) || 'nile-cafe';
const BRAND = (import.meta.env.VITE_BRAND as string | undefined) || 'QR Menu';

const features: ReadonlyArray<readonly [AnimIconName, string, string]> = [
  ['chat', 'طلب من الترابيزة وواتساب', 'الزبون يمسح الكود، يختار، ويبعت الطلب. نسخة كمان تروح على واتساب المحل.'],
  ['ban', 'من غير عمولة', 'اشتراك شهري ثابت. مفيش نسبة على أي طلب ولا وسيط بينك وبين زبونك.'],
  ['smartphone', 'ويب وتطبيق أندرويد وآيفون موثّق', 'لوحة تحكم حية بـ Liquid Glass وتطبيق جوال موقّع وموثّق لمتابعة الطلبات بصوت تنبيه فوري.'],
  ['qr', 'كود QR جاهز للطباعة', 'كود لكل ترابيزة بملف طباعة، وتعديل المنيو يظهر فورًا من غير ما تطبع تاني.'],
  ['globe', 'عربي بالكامل', 'واجهة RTL وأسعار بالجنيه، وإنجليزي للسياح لو عايز.'],
  ['trophy', 'نقاط ولاء وكودات خصم', 'رجّع زباينك بنقاط وخصومات من غير ما تدفع لحد.'],
];

const faqs = [
  ['محتاج أجهزة أو برنامج؟', 'لا. اللوحة بتفتح من أي موبايل أو تابلت، وكمان متاح تطبيق موثّق للأندرويد والآيفون.'],
  ['مين بيجهز المنيو؟', 'ممكن ترفع صورة المنيو بتاعك بالذكاء الاصطناعي ويتحول لأصناف خلال ثوانٍ، أو نجهزه معاك.'],
  ['فيه عمولة على الطلبات؟', 'لا. الاشتراك الشهري الثابت هو الوحيد مهما زاد عدد طلباتك.'],
  ['لو وقفت الاشتراك؟', 'المنيو بيتقفل بس مؤقتًا، وكل بياناتك وأصنافك تفضل محفوظة لو رجعت في أي وقت.'],
] as const;

export default function Landing() {
  const rootRef = useRef<HTMLDivElement>(null);
  const { theme, setTheme } = useTheme();
  const reduced = useReducedMotion();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  // معاينة حية تفاعلية لـ UI Moments في بطاقة الاستعراض
  const [demoQty, setDemoQty] = useState(2);
  const [demoBell, setDemoBell] = useState(true);
  const [demoStars, setDemoStars] = useState(5);

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    document.title = BRAND + ' | منيو QR لكافيهك';
  }, []);

  useEffect(() => {
    const mmHero = heroWave(rootRef.current);
    const mmRev = revealSections(rootRef.current);
    return () => {
      mmHero?.revert();
      mmRev?.revert();
    };
  }, []);

  const msg = encodeURIComponent('السلام عليكم، عايز أجرب منيو QR لمحلي (تجربة مجانية)');
  const cta = SALES_WA ? `https://wa.me/${SALES_WA}?text=${msg}` : '#';
  const numericPrice = Number(PRICE) || 150;

  return (
    <div ref={rootRef} dir="rtl" className="auth-ambient min-h-dvh text-stone-900">
      <div className="auth-orb auth-orb--teal" aria-hidden="true" />
      <div className="auth-orb auth-orb--mint" aria-hidden="true" />

      {/* شريط علوي زجاجي هادئ بلغة آبل */}
      <nav className="glass sticky top-0 z-30">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-600 to-teal-800 text-sm font-black text-white shadow-apple">
              Q
            </span>
            <span className="text-base font-black tracking-tight text-stone-900">{BRAND}</span>
          </div>
          <div className="flex items-center gap-2">
            <LiquidSegmented<Theme>
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'light', label: <AnimIcon name="sun" size={15} />, title: 'فاتح' },
                { value: 'dark', label: <AnimIcon name="moon" size={15} />, title: 'داكن' },
                { value: 'system', label: <AnimIcon name="monitor" size={15} />, title: 'تلقائي' },
              ]}
            />
            <Link
              to="/dash"
              className="rounded-full bg-white/85 px-3.5 py-1.5 text-xs font-extrabold text-stone-700 shadow-xs backdrop-blur transition hover:bg-white active:scale-95"
            >
              دخول المحلات
            </Link>
          </div>
        </div>
      </nav>

      {/* قسم البطل بموجة GSAP متتابعة (heroWave) */}
      <header className="relative z-10 mx-auto max-w-4xl px-5 pb-10 pt-12 text-center sm:pt-16">
        <span
          data-hero-badge
          className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/15 bg-white/80 px-3.5 py-1 text-xs font-black text-teal-800 shadow-xs backdrop-blur"
        >
          <AnimIcon name="sparkles" size={14} />
          <span>تصميم Liquid Glass · بدون عمولة · أندرويد وآيفون موثّق</span>
        </span>
        <h1 data-hero-lead className="mt-4 text-3xl font-black leading-tight tracking-tight sm:text-5xl">
          منيو QR لكافيهك. طلبات على واتساب. من غير عمولة.
        </h1>
        <p data-hero-sub className="mx-auto mt-4 max-w-xl text-base font-semibold leading-relaxed text-stone-600 sm:text-lg">
          نجهزلك المنيو ونطبعلك كود الترابيزات. تبدأ في يوم واحد، وبتدفع {PRICE} جنيه في الشهر بس.
        </p>
        <div data-hero-cta className="mt-7 flex flex-wrap justify-center gap-3">
          <a
            href={cta}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-[#25D366] px-6 py-3.5 text-sm font-black text-white shadow-apple transition hover:brightness-95 active:scale-[0.97] sm:text-base"
          >
            <SocialBrandIcon platform="whatsapp" size={18} />
            <span>ابدأ تجربة مجانية على واتساب</span>
          </a>
          <Link
            to={`/${DEMO}/t/3`}
            className="glass-float inline-flex items-center gap-2 rounded-full border border-white/60 px-6 py-3.5 text-sm font-black text-stone-900 shadow-apple transition hover:bg-white active:scale-[0.97] sm:text-base"
          >
            <AnimIcon name="utensils" size={17} />
            <span>جرّب منيو ديمو حي</span>
          </Link>
        </div>
        {!SALES_WA && (
          <p className="mt-3 text-xs font-bold text-red-600">
            تنبيه للمالك: اضبط VITE_SALES_WHATSAPP عشان زر واتساب يشتغل.
          </p>
        )}

        {/* بطاقة معاينة حية تفاعلية من UI Moments */}
        <div
          data-hero-stage
          className="auth-glass mx-auto mt-10 max-w-2xl rounded-[28px] p-5 text-start"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-3.5 dark:border-white/10">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-700 text-lg text-white shadow-xs">
                <AnimIcon name="coffee" size={20} />
              </span>
              <div>
                <p className="text-sm font-black text-stone-900">معاينة تفاعلية حية — كافيه النيل</p>
                <p className="text-xs font-bold text-stone-400">جرّب اللمسات الفيزيائية بنفسك الآن</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold text-stone-500">جرس المطبخ</span>
              <StretchSwitch checked={demoBell} onChange={setDemoBell} label="جرس المطبخ" />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-teal-700 dark:bg-stone-800 dark:text-teal-300">
                <AnimIcon name="drink" size={22} />
              </span>
              <div>
                <p className="text-sm font-black text-stone-900">لاتيه مثلج كراميل</p>
                <p className="text-xs font-extrabold text-teal-700">
                  الإجمالي: <RollingNumber value={demoQty * 65} suffix=" ج.م" />
                </p>
              </div>
            </div>
            <OdometerStepper value={demoQty} min={1} max={10} onChange={setDemoQty} />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#f5f5f7] px-3.5 py-2.5 dark:bg-stone-900/60">
            <span className="text-xs font-extrabold text-stone-500">تقييم الزبون بعد الطلب:</span>
            <PebbleRating value={demoStars} onChange={setDemoStars} />
          </div>
        </div>
      </header>

      {/* المزايا */}
      <section className="relative z-10 mx-auto grid max-w-4xl gap-4 px-5 sm:grid-cols-2 lg:grid-cols-3">
        {features.map(([icon, title, desc]) => (
          <div
            key={title}
            data-reveal
            className="rounded-[24px] border border-black/[0.04] bg-white p-5 shadow-apple transition-transform duration-200 hover:-translate-y-0.5"
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
              <AnimIcon name={icon} size={21} />
            </span>
            <h3 className="mt-3 text-base font-black tracking-tight text-stone-900">{title}</h3>
            <p className="mt-1 text-sm font-semibold leading-relaxed text-stone-600">{desc}</p>
          </div>
        ))}
      </section>

      {/* التسعير الواضح */}
      <section data-reveal className="relative z-10 mx-auto mt-10 max-w-4xl px-5">
        <div className="rounded-[28px] border border-black/[0.04] bg-white p-7 text-center shadow-apple">
          <h2 className="text-2xl font-black tracking-tight">سعر واحد واضح</h2>
          <p className="mt-2 text-5xl font-black text-teal-700">
            <RollingNumber value={numericPrice} /> <span className="text-lg">ج.م / شهر</span>
          </p>
          <p className="mt-2 text-sm font-semibold text-stone-600 sm:text-base">
            13 يوم تجربة مجانية. بعدها الدفع فودافون كاش أو إنستا باي، وتتفعل في نفس اليوم.
          </p>
        </div>
      </section>

      {/* الأسئلة الشائعة بانتقال ناعم غير مقطوع */}
      <section data-reveal className="relative z-10 mx-auto mt-10 max-w-4xl px-5 pb-16">
        <h2 className="mb-3.5 text-xl font-black tracking-tight">أسئلة سريعة</h2>
        <div className="space-y-2.5">
          {faqs.map(([q, a], idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={q} className="overflow-hidden rounded-2xl border border-black/[0.04] bg-white shadow-apple">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-3 p-4 text-start font-extrabold text-stone-900 transition active:scale-[0.99]"
                >
                  <span>{q}</span>
                  <motion.span
                    animate={{ rotate: isOpen ? 180 : 0 }}
                    transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.25 }}
                    className="inline-flex text-stone-400"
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
                      transition={reduced ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <p className="px-4 pb-4 text-sm font-semibold leading-relaxed text-stone-600">{a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
        <p className="mt-8 text-center text-xs font-bold text-stone-500">
          <Link to="/terms" className="hover:text-teal-700">الشروط</Link> ·{' '}
          <Link to="/privacy" className="hover:text-teal-700">الخصوصية</Link> ·{' '}
          <Link to="/dash" className="hover:text-teal-700">دخول أصحاب المحلات</Link>
        </p>
      </section>
    </div>
  );
}
