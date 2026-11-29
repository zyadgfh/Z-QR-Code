/**
 * محرك UI Moments الفيزيائي غير الخطي + معادلات آبل (WWDC Designing Fluid Interfaces).
 *
 * مستورد ومكيَّف بترخيص MIT من:
 * - UI Moments (guanmo-ai/ui-moments) & delineate/ui-moments (appautomaton/delineate)
 * - مهارة /appledesign1 (Emil Kowalski — apple-design · gestures · choreograph)
 *
 * المزايا الأساسية:
 * 1. حل تحليلي مغلق (Closed-form analytical 2nd-order spring) يعمل بنفس المنحنى بالضبط على شاشات
 *    60Hz و120Hz ProMotion و144Hz دون انحراف رقمي حتى لو تأخر إطار.
 * 2. خمس مواد فيزيائية مميزة: mechanical · rubber · taut · viscous · fluid.
 * 3. معادلة آبل الرسمية لإسقاط الزخم (projectMomentum) ومقاومة الحواف المطاطية (rubberBand).
 * 4. حفظ المساحة/الحجم الدقيق عند الضغط والارتداد: squash(s) = (exp(s), exp(-s)).
 */

export type MomentMaterial = 'mechanical' | 'rubber' | 'taut' | 'viscous' | 'fluid';

export interface SpringSpec {
  /** التردد الزاوي الطبيعي (rad/s) */
  readonly omega: number;
  /** معامل التخميد (< 1 ارتدادي، = 1 حرج بلا ارتداد، > 1 مفرط التخميد) */
  readonly zeta: number;
}

export const MOMENT_MATERIALS: Record<MomentMaterial, SpringSpec> = {
  mechanical: { omega: 38, zeta: 0.62 }, // عدّاد الأودوميتر والمفاتيح الميكانيكية الدقيقة
  rubber: { omega: 18, zeta: 0.34 },     // السحب للتأكيد، التمدد المطاطي، ارتداد السيليكون
  taut: { omega: 34, zeta: 0.22 },       // التحوّل السريع للأزرار وتقييم النجوم
  viscous: { omega: 14, zeta: 0.52 },    // انتقال المؤشر الزجاجي السائل بين التبويبات
  fluid: { omega: 12, zeta: 0.38 },      // الأمواج والتقدم المائي الناعم
};

/** إعدادات زنبرك آبل الجاهزة لمكتبة Motion (bounce + duration توافق UISpringTimingParameters) */
export const APPLE_SPRINGS = {
  /** الافتراضي في آبل: تخميد حرج (damping 1.0) — سريع وهادئ بلا ارتداد مشتت */
  critical: { type: 'spring' as const, bounce: 0, duration: 0.34 },
  /** انتقال الشيت السفلي واللوحات المنبثقة */
  sheet: { type: 'spring' as const, bounce: 0.08, duration: 0.42 },
  /** تفاعل مسبوق بزخم إصبع (سحب/رمي) — ارتداد طفيف فيزيائي (damping ~0.82) */
  momentum: { type: 'spring' as const, bounce: 0.18, duration: 0.4 },
  /** لحظة بهجة نادرة (تقييم، إتمام طلب بنجاح) */
  taut: { type: 'spring' as const, bounce: 0.28, duration: 0.46 },
};

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** حفظ المساحة الدقيق (sx * sy === 1) عند ضغط الأزرار والنجوم في UI Moments */
export function squash(strain: number): { sx: number; sy: number } {
  return { sx: Math.exp(strain), sy: Math.exp(-strain) };
}

/**
 * مقاومة الحواف المطاطية الرسمية من آبل (Rubber-banding — WWDC 2018):
 * بدل التوقف الجامد عند الحافة، يتباطأ العنصر تدريجيًا بنسبة 0.55 ليشعر المستخدم بالاستجابة.
 */
export function rubberBand(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0 || overshoot === 0) return 0;
  const sign = overshoot < 0 ? -1 : 1;
  const abs = Math.abs(overshoot);
  return sign * ((abs * dimension * constant) / (dimension + constant * abs));
}

/**
 * معادلة آبل الرسمية لإسقاط موضع التوقف من سرعة الإفلات (Momentum Projection):
 * تحدد إلى أين تتجه الإيماءة لا أين توقفت فقط (تجعل النقرة الخاطفة السريعة تُكمل الإجراء).
 */
export function projectMomentum(initialVelocityPxPerSec: number, decelerationRate = 0.998): number {
  return ((initialVelocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** فحص احترام تفضيل المستخدم لتقليل الحركة */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** متتبع سرعة المؤشر خلال آخر ~85ms لاستخراج سرعة إفلات نظيفة وتسليمها للزنبرك */
export class VelocityTracker {
  private samples: Array<{ t: number; x: number; y: number }> = [];

  reset(x: number, y: number, t = performance.now()): void {
    this.samples = [{ t, x, y }];
  }

  push(x: number, y: number, t = performance.now()): void {
    this.samples.push({ t, x, y });
    const cutoff = t - 85;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) {
      this.samples.shift();
    }
  }

  velocity(now = performance.now()): { vx: number; vy: number } {
    if (this.samples.length < 2) return { vx: 0, vy: 0 };
    const last = this.samples[this.samples.length - 1];
    if (now - last.t > 95) return { vx: 0, vy: 0 };
    const first = this.samples[0];
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.004) return { vx: 0, vy: 0 };
    return {
      vx: clamp((last.x - first.x) / dt, -2200, 2200),
      vy: clamp((last.y - first.y) / dt, -2200, 2200),
    };
  }
}

/** زنبرك فيزيائي تحليلي من الدرجة الثانية (Closed-Form 2nd-Order Oscillator) */
export class MomentSpring {
  x: number;
  v: number;
  target: number;
  omega: number;
  zeta: number;

  constructor(initial: number, spec: MomentMaterial | SpringSpec = 'rubber') {
    const p = typeof spec === 'string' ? MOMENT_MATERIALS[spec] : spec;
    this.x = initial;
    this.v = 0;
    this.target = initial;
    this.omega = p.omega;
    this.zeta = p.zeta;
  }

  /** يتقدم بمقدار dt ثانية، ويعيد true طالما الزنبرك في حالة حركة */
  step(dt: number, epsPos = 1e-3, epsVel = 1e-2): boolean {
    const safeDt = clamp(dt, 0, 0.064);
    const u = this.x - this.target;
    const v = this.v;
    if (Math.abs(u) <= epsPos && Math.abs(v) <= epsVel) {
      this.x = this.target;
      this.v = 0;
      return false;
    }

    const w = this.omega;
    const z = this.zeta;
    let u1: number;
    let v1: number;

    if (z < 1 - 1e-4) {
      const wd = w * Math.sqrt(1 - z * z);
      const exp = Math.exp(-z * w * safeDt);
      const cos = Math.cos(wd * safeDt);
      const sin = Math.sin(wd * safeDt);
      const a = u;
      const b = (v + z * w * u) / wd;
      u1 = exp * (a * cos + b * sin);
      v1 = exp * ((b * wd - a * z * w) * cos - (a * wd + b * z * w) * sin);
    } else if (z > 1 + 1e-4) {
      const sq = Math.sqrt(z * z - 1);
      const r1 = -w * (z - sq);
      const r2 = -w * (z + sq);
      const c2 = (v - r1 * u) / (r2 - r1);
      const c1 = u - c2;
      const e1 = Math.exp(r1 * safeDt);
      const e2 = Math.exp(r2 * safeDt);
      u1 = c1 * e1 + c2 * e2;
      v1 = c1 * r1 * e1 + c2 * r2 * e2;
    } else {
      const exp = Math.exp(-w * safeDt);
      const a = u;
      const b = v + w * u;
      u1 = exp * (a + b * safeDt);
      v1 = exp * (b - w * (a + b * safeDt));
    }

    if (Math.abs(u1) <= epsPos && Math.abs(v1) <= epsVel) {
      this.x = this.target;
      this.v = 0;
      return false;
    }

    this.x = this.target + u1;
    this.v = v1;
    return true;
  }

  impulse(dv: number): void {
    this.v += dv;
  }

  snap(value: number): void {
    this.x = value;
    this.target = value;
    this.v = 0;
  }
}
