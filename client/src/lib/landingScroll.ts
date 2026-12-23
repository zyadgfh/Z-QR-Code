/**
 * حركات التمرير لصفحة الهبوط العامة فقط (GSAP + ScrollTrigger).
 *
 * - يُحمَّل GSAP و ScrollTrigger بكسل (dynamic import) بعد الرسم الأول فلا يعطّل الظهور.
 * - لا يفعل شيئًا إطلاقًا عند تفعيل prefers-reduced-motion: reduce (لا تحميل ولا تعديل أنماط).
 * - لا يخفي أي قسم في CSS أو HTML: تبقى الصفحة مقروءة بالكامل عند تعطيل JavaScript.
 * - يحرّك خصائص طبقة Compositor فقط (opacity و y) دون أي إزاحة تخطيط (CLS = 0).
 */

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
const MOTION_OK_QUERY = '(prefers-reduced-motion: no-preference)';

export function initLandingScroll(root: HTMLElement | null): () => void {
  if (!root || typeof window === 'undefined') return () => {};
  if (window.matchMedia?.(REDUCED_QUERY).matches) return () => {};

  let cancelled = false;
  let mm: { revert: () => void } | null = null;

  Promise.all([import('gsap'), import('gsap/ScrollTrigger')])
    .then(([{ gsap }, { ScrollTrigger }]) => {
      if (cancelled || window.matchMedia?.(REDUCED_QUERY).matches) return;

      gsap.registerPlugin(ScrollTrigger);

      const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
      if (!sections.length) return;

      const media = gsap.matchMedia();
      mm = media;

      media.add(MOTION_OK_QUERY, () => {
        const foldLimit = window.innerHeight * 0.94;
        sections.forEach((el) => {
          // تجنّب وميض الاختفاء للأقسام الظاهرة بالفعل أو التي تجاوزها المستخدم أثناء التحميل الكسول
          if (el.getBoundingClientRect().top < foldLimit) return;

          gsap.fromTo(
            el,
            { opacity: 0, y: 18 },
            {
              opacity: 1,
              y: 0,
              duration: 0.5,
              ease: 'power2.out',
              overwrite: 'auto',
              clearProps: 'transform,opacity',
              scrollTrigger: {
                trigger: el,
                start: 'top 92%',
                once: true,
              },
            }
          );
        });
      });
    })
    .catch(() => {
      // في حال فشل تحميل الحزمة تبقى كل الأقسام ظاهرة ومقروءة كما هي
    });

  return () => {
    cancelled = true;
    mm?.revert();
    mm = null;
  };
}
