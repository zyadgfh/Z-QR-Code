/**
 * محرك الحركات — GSAP بلمسة آبل (مهارات /gsap + /appledesign1 الرسمية).
 *
 * القواعد المطبقة:
  * 1. تسجيل الإضافات مرة واحدة على مستوى الوحدة (ScrollTrigger · useGSAP).
 * 2. كل حركة تُسجل تحت الاستعلام (prefers-reduced-motion: no-preference) عبر gsap.matchMedia()،
 *    وتعيد سياقًا له revert() للتنظيف الحتمي عند unmount.
 * 3. الاقتصار على خصائص طبقة الـ Compositor (x, y, scale, scaleX, scaleY, opacity/autoAlpha)
 *    ومنع Stagger الميكانيكي الطويل على القوائم الكبيرة (سقف إجمالي ≤ 280ms وفق مهارة choreograph).
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(ScrollTrigger, useGSAP);

export { gsap, ScrollTrigger, useGSAP };

const MOTION_OK = '(prefers-reduced-motion: no-preference)';

/** ظهور تدريجي للأقسام عند التمرير — للعناصر ذات data-reveal */
export function revealSections(root: HTMLElement | null) {
  if (!root) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    root.querySelectorAll('[data-reveal]').forEach((el) => {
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
          scrollTrigger: { trigger: el, start: 'top 94%', once: true },
        }
      );
    });
  });
  return mm;
}

/**
 * دخول متدرج عضوي للبطاقات — للعناصر ذات data-card داخل الحاوية.
 * يطبق قاعدة choreograph: التدرج غير منتظم (ease: power2.out) وبسقف زمني ≤ 0.26s
 * حتى لا ينتظر العنصر رقم 20 ثانية كاملة قبل ظهوره.
 */
export function staggerCards(container: HTMLElement | null) {
  if (!container) return null;
  const cards = container.querySelectorAll('[data-card]');
  if (!cards.length) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    const amount = Math.min(0.26, Math.max(0.04, (cards.length - 1) * 0.045));
    gsap.fromTo(
      cards,
      { opacity: 0, y: 12, scale: 0.985 },
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.42,
        ease: 'power2.out',
        stagger: { amount, ease: 'power1.out' },
        overwrite: 'auto',
        clearProps: 'transform,opacity',
      }
    );
  });
  return mm;
}

/** موجة افتتاحية منسقة بـ gsap.timeline() لصفحة الهبوط التسويقية (Lead → Support → CTA) */
export function heroWave(root: HTMLElement | null) {
  if (!root) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    const tl = gsap.timeline({ defaults: { ease: 'power3.out', overwrite: 'auto' } });
    const badge = root.querySelector('[data-hero-badge]');
    const lead = root.querySelector('[data-hero-lead]');
    const sub = root.querySelector('[data-hero-sub]');
    const cta = root.querySelector('[data-hero-cta]');
    const stage = root.querySelector('[data-hero-stage]');

    tl.addLabel('intro', 0);
    if (badge) tl.fromTo(badge, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.38, clearProps: 'transform,opacity' }, 'intro');
    if (lead) tl.fromTo(lead, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.52, clearProps: 'transform,opacity' }, 'intro+=0.06');
    if (sub) tl.fromTo(sub, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.46, clearProps: 'transform,opacity' }, '<0.1');
    if (cta) tl.fromTo(cta, { opacity: 0, y: 12, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: 0.42, clearProps: 'transform,opacity' }, '<0.1');
    if (stage) tl.fromTo(stage, { opacity: 0, y: 22, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.56, clearProps: 'transform,opacity' }, '<0.08');
  });
  return mm;
}

/** تحريك أشرطة التحليلات على الـ Compositor حصريًا (scaleX / scaleY بدل width / height) */
export function animateMeterBars(root: HTMLElement | null) {
  if (!root) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    const hBars = root.querySelectorAll('[data-bar-x]');
    const vBars = root.querySelectorAll('[data-bar-y]');
    if (hBars.length) {
      gsap.fromTo(
        hBars,
        { scaleX: 0 },
        {
          scaleX: 1,
          duration: 0.55,
          ease: 'power3.out',
          stagger: { amount: 0.18 },
          overwrite: 'auto',
          clearProps: 'transform',
        }
      );
    }
    if (vBars.length) {
      gsap.fromTo(
        vBars,
        { scaleY: 0, transformOrigin: 'bottom center' },
        {
          scaleY: 1,
          duration: 0.5,
          ease: 'power2.out',
          stagger: { amount: 0.22 },
          overwrite: 'auto',
          clearProps: 'transform',
        }
      );
    }
  });
  return mm;
}

/** دخول الشيت السفلي بحركة زنبركية ناعمة */
export function sheetIn(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { opacity: 0, y: 26, scale: 0.97 },
      { opacity: 1, y: 0, scale: 1, duration: 0.38, ease: 'power3.out', overwrite: 'auto', clearProps: 'transform,opacity' }
    );
  });
  return mm;
}

/** ظهور عنصر بنبضة مرنة (أيقونة النجاح مثلًا — مسموح في لحظات البهجة النادرة فقط) */
export function popIn(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { scale: 0.6, opacity: 0 },
      { scale: 1, opacity: 1, duration: 0.55, ease: 'elastic.out(1, 0.55)', overwrite: 'auto', clearProps: 'transform,opacity' }
    );
  });
  return mm;
}

/** دخول إشعار فوري هادئ على طبقة الـ Compositor دون ارتداد مفرط */
export function toastIn(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { opacity: 0, y: -10, scale: 0.96 },
      { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: 'power2.out', overwrite: 'auto', clearProps: 'transform,opacity' }
    );
  });
  return mm;
}

/** نبضة هالة متكررة (بطاقة الطلب المنتظر) — إلزامية التنظيف عبر mm.revert() */
export function haloPulse(el: HTMLElement) {
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { boxShadow: '0 0 0 0 rgba(245,158,11,0.45)' },
      { boxShadow: '0 0 0 16px rgba(245,158,11,0)', duration: 1.5, repeat: -1, ease: 'power1.out' }
    );
  });
  return mm;
}

/** هزة أفقية خفيفة (رسائل الخطأ بأسلوب iOS / Code Shake من UI Moments) */
export function shake(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { x: 0 },
      {
        x: 0,
        duration: 0.42,
        ease: 'power1.out',
        overwrite: 'auto',
        clearProps: 'transform',
        keyframes: [{ x: -7 }, { x: 6 }, { x: -4 }, { x: 2 }, { x: 0 }],
      }
    );
  });
  return mm;
}

/** ظهور هادئ لكل الحاوية عند تحميل الصفحة */
export function fadeInUp(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.42, ease: 'power2.out', overwrite: 'auto', clearProps: 'transform,opacity' }
    );
  });
  return mm;
}

/**
 * عدّاد رقمي تصاعدي (count-up) للبطاقات التحليلية — إضافة جولة لوحات القيادة.
 * يتحرك على كائن وسيط ويعرض عبر دالة تنسيق يوفرها المستدعي (عملة/نسبة/عدد).
 * مع reduced-motion أو عناصر مطفأة يعرض القيمة النهائية فورًا بلا حركة.
 * يرجع دالة تنظيف (mm.revert) على نمط الحزمة، ووقف الحركة عند unmount.
 */
export function countUp(el: HTMLElement | null, to: number, format: (n: number) => string, duration = 0.9) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    const proxy = { v: 0 };
    const tween = gsap.to(proxy, {
      v: to,
      duration,
      ease: 'power2.out',
      overwrite: 'auto',
      onUpdate: () => {
        el.textContent = format(proxy.v);
      },
      onComplete: () => {
        el.textContent = format(to);
      },
    });
    return () => {
      tween.kill();
      el.textContent = format(to);
    };
  });
  mm.add('(prefers-reduced-motion: reduce)', () => {
    el.textContent = format(to);
  });
  return mm;
}

/**
 * رسم SVG تدريجي (draw-on) لمخططات اللوحة:
 * - path[data-draw] خط: حساب getComputedTextLength مكافئ عبر getTotalLength ثم تحريك dashoffset.
 * - circle[data-arc] حلقة دونات: تحريك stroke-dashoffset من الإزاحة الكاملة إلى هدف البيانات.
 * - [data-fade-in] تعبئة/نص يظهر بعد اكتمال الرسم بتأخير منسق.
 * كل الخصائص قابلة للتوليف على الـ Compositor (stroke-dashoffset تدعمه المتصفحات الحديثة).
 */
export function drawOn(root: HTMLElement | SVGElement | null) {
  if (!root) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    const tl = gsap.timeline({ defaults: { ease: 'power2.inOut', overwrite: 'auto' } });
    const paths = (root as HTMLElement).querySelectorAll<SVGPathElement>('path[data-draw]');
    paths.forEach((path, i) => {
      const len = path.getTotalLength?.() ?? 0;
      if (!len) return;
      gsap.set(path, { strokeDasharray: len, strokeDashoffset: len });
      tl.to(path, { strokeDashoffset: 0, duration: 0.85 }, i * 0.12);
    });
    const arcs = (root as HTMLElement).querySelectorAll<SVGCircleElement>('circle[data-arc]');
    arcs.forEach((arc, i) => {
      const target = Number(arc.dataset.arcTarget ?? '0');
      const circumference = Number(arc.dataset.arcLength ?? '0');
      if (!circumference) return;
      gsap.set(arc, { strokeDasharray: `${circumference} ${circumference}`, strokeDashoffset: circumference });
      tl.to(arc, { strokeDashoffset: Math.max(0, circumference - target), duration: 0.8 }, 0.1 + i * 0.14);
    });
    const fades = (root as HTMLElement).querySelectorAll('[data-fade-in]');
    if (fades.length) {
      tl.fromTo(fades, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.05, clearProps: 'transform,opacity' }, 0.55);
    }
    return () => {
      tl.kill();
      paths.forEach((p) => {
        p.style.strokeDasharray = '';
        p.style.strokeDashoffset = '';
      });
      arcs.forEach((a) => {
        a.style.strokeDasharray = '';
        a.style.strokeDashoffset = '';
      });
    };
  });
  return mm;
}

/** انتقال دخول سريع عند تبديل صفحات اللوحة (مسار Route change) — أخف من sheetIn */
export function pageIn(el: HTMLElement | null) {
  if (!el) return null;
  const mm = gsap.matchMedia();
  mm.add(MOTION_OK, () => {
    gsap.fromTo(
      el,
      { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: 0.28, ease: 'power2.out', overwrite: 'auto', clearProps: 'transform,opacity' }
    );
  });
  return mm;
}
