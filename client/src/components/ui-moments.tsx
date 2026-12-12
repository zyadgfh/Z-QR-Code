import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import NumberFlow, { type Format } from '@number-flow/react';
import clsx from 'clsx';
import { AnimatedCheck, AnimatedStar, AnimIcon } from './anim-icons';
import {
  APPLE_SPRINGS,
  MomentSpring,
  VelocityTracker,
  clamp,
  prefersReducedMotion,
  projectMomentum,
  rubberBand,
  squash,
} from '../lib/ui-moments';

/**
 * حزمة مكونات UI Moments التفاعلية — مستوردة ومطوّرة وفق:
 * - UI Moments (guanmo-ai/ui-moments & delineate/ui-moments — MIT)
 * - مهارة /appledesign1 (apple-design · gestures · choreograph · animation-performance)
 * - نظام تصميم ميزان (أسطح رمادية مجمّعة + لون تمييز واحد من الثيم --tint + دعم RTL والوضع الداكن)
 */

// ============================================================================
// 1) StretchSwitch — مفتاح تبديل بفيزياء التمدد المطاطي وتأخير الحافة الخلفية
// ============================================================================
export function StretchSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const [stretching, setStretching] = useState(false);

  const toggle = () => {
    if (disabled) return;
    if (!reduced) {
      setStretching(true);
      window.setTimeout(() => setStretching(false), 180);
    }
    onChange(!checked);
  };

  const pillScale = reduced
    ? { scaleX: 1, scaleY: 1 }
    : stretching
      ? squash(0.22) // تمدد أفقي مع حفظ الحجم (sx ≈ 1.25, sy ≈ 0.80) أثناء الانتقال
      : pressed
        ? squash(0.12) // استجابة فورية لحظة اللمس (pointer-down)
        : { sx: 1, sy: 1 };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onPointerDown={() => !disabled && setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onClick={toggle}
      className={clsx(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-teal-600 dark:bg-teal-500' : 'bg-stone-300 dark:bg-stone-600'
      )}
    >
      <motion.span
        layout
        transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0.16, duration: 0.34 }}
        animate={{
          scaleX: 'sx' in pillScale ? pillScale.sx : pillScale.scaleX,
          scaleY: 'sy' in pillScale ? pillScale.sy : pillScale.scaleY,
        }}
        className={clsx(
          'block h-5 w-5 rounded-full bg-white shadow-sm',
          checked ? 'ms-auto' : 'me-auto'
        )}
      />
    </button>
  );
}

// ============================================================================
// 2) LiquidSegmented — منتقي مقاطع بمؤشر كبسولة زجاجية منزلقة (Shared Layout)
// ============================================================================
export function LiquidSegmented<T extends string>({
  value,
  options,
  onChange,
  className = '',
  size = 'sm',
}: {
  value: T;
  options: { value: T; label: React.ReactNode; title?: string }[];
  onChange: (v: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const groupId = useId();
  const reduced = useReducedMotion();

  return (
    <div
      role="tablist"
      className={clsx(
        'inline-flex flex-wrap items-center gap-0.5 rounded-full bg-[var(--surface-3)] p-1',
        className
      )}
    >
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            title={o.title || (typeof o.label === 'string' ? o.label : undefined)}
            onClick={() => onChange(o.value)}
            className={clsx(
              'relative z-10 inline-flex items-center justify-center rounded-full font-extrabold transition-[transform,color] duration-150 active:scale-[0.96]',
              size === 'md' ? 'px-3.5 py-1.5 text-xs sm:text-sm' : 'px-2.5 py-1 text-xs',
              active ? 'text-stone-900 dark:text-stone-50' : 'text-stone-500 hover:text-stone-700 dark:text-stone-400'
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-pill-${groupId}`}
                transition={reduced ? { duration: 0 } : APPLE_SPRINGS.critical}
                className="absolute inset-0 -z-10 rounded-full bg-white shadow-sm dark:bg-[#3a3d48]"
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ============================================================================
// 3) RollingNumber — عدّاد أرقام متدحرج (NumberFlow + tabular-nums)
// ============================================================================
export function RollingNumber({
  value,
  suffix,
  prefix,
  className = '',
  format,
}: {
  value: number;
  suffix?: string;
  prefix?: string;
  className?: string;
  format?: Format;
}) {
  const reduced = useReducedMotion();
  if (!Number.isFinite(value)) {
    return <span className={clsx('tabular-nums', className)}>—</span>;
  }
  return (
    <span dir="ltr" className={clsx('inline-flex items-baseline gap-0.5 tabular-nums', className)}>
      {prefix && <span>{prefix}</span>}
      <NumberFlow value={value} format={format} animated={!reduced} />
      {suffix && <span className="text-[0.85em] font-bold">{suffix}</span>}
    </span>
  );
}

// ============================================================================
// 4) OdometerStepper — عدّاد كمية ميكانيكي بأسطوانة أرقام ومقاومة حواف مطاطية
// ============================================================================
export function OdometerStepper({
  value,
  min = 0,
  max = 10,
  onChange,
  size = 'md',
  className = '',
  ar,
}: {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  size?: 'sm' | 'md';
  className?: string;
  /** لغة تسميات قارئ الشاشة — تُقرأ من اتجاه الصفحة إن لم تُمرَّر */
  ar?: boolean;
}) {
  const isAr = ar ?? (typeof document === 'undefined' || document.documentElement.lang !== 'en');
  const reduced = useReducedMotion();
  const [dir, setDir] = useState<1 | -1>(1);
  const [edgeNudge, setEdgeNudge] = useState<number>(0);

  const nudgeEdge = (sign: 1 | -1) => {
    if (reduced) return;
    setEdgeNudge(sign * 4);
    window.setTimeout(() => setEdgeNudge(0), 150);
  };

  const step = (delta: 1 | -1) => {
    const next = value + delta;
    if (next < min) {
      nudgeEdge(-1);
      return;
    }
    if (next > max) {
      nudgeEdge(1);
      return;
    }
    setDir(delta);
    onChange(next);
  };

  return (
    <motion.div
      animate={{ x: edgeNudge }}
      transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0.45, duration: 0.3 }}
      className={clsx(
        'inline-flex shrink-0 select-none items-center rounded-2xl border border-stone-200/90 bg-white shadow-2xs dark:border-white/10 dark:bg-stone-800',
        size === 'sm' ? 'gap-0.5 p-0.5' : 'gap-1 p-1',
        className
      )}
    >
      <button
        type="button"
        onClick={() => step(-1)}
        aria-label={isAr ? 'إنقاص الكمية' : 'Decrease quantity'}
        className={clsx(
          'relative inline-flex items-center justify-center rounded-xl font-black text-stone-600 transition-[transform,background-color,color] duration-150 hover:bg-stone-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-[var(--tint)] focus-visible:ring-offset-1 dark:text-stone-300 dark:hover:bg-white/10',
          // بعد اللمس 44px: الحجم البصري صغير، والهدف الملموس يمتد رأسيًا عبر after
          'after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[""]',
          size === 'sm' ? 'h-7 w-7 text-sm' : 'h-8 w-8 text-base',
          value <= min && 'opacity-45'
        )}
      >
        −
      </button>

      <div
        dir="ltr"
        aria-live="polite"
        aria-atomic="true"
        className={clsx(
          'relative overflow-hidden text-center font-extrabold tabular-nums text-stone-900 dark:text-stone-100',
          size === 'sm' ? 'h-6 w-6 leading-6 text-xs' : 'h-7 w-7 leading-7 text-sm'
        )}
      >
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.span
            key={value}
            custom={dir}
            initial={reduced ? { opacity: 1 } : { y: dir * 13, opacity: 0, filter: 'blur(1px)' }}
            animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
            exit={reduced ? { opacity: 0 } : { y: -dir * 13, opacity: 0, filter: 'blur(1px)' }}
            transition={reduced ? { duration: 0 } : { type: 'spring', bounce: 0.14, duration: 0.28 }}
            className="block w-full"
          >
            {value}
          </motion.span>
        </AnimatePresence>
      </div>

      <button
        type="button"
        onClick={() => step(1)}
        aria-label={isAr ? 'زيادة الكمية' : 'Increase quantity'}
        className={clsx(
          'relative inline-flex items-center justify-center rounded-xl font-black transition-[transform,background-color,color] duration-150 active:scale-90 focus-visible:ring-2 focus-visible:ring-[var(--tint)] focus-visible:ring-offset-1',
          'after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[""]',
          size === 'sm'
            ? 'h-7 w-7 bg-teal-700 text-sm text-white hover:bg-teal-800'
            : 'h-8 w-8 bg-teal-50 text-base text-teal-800 hover:bg-teal-100 dark:bg-teal-500/20 dark:text-teal-300',
          value >= max && 'opacity-45'
        )}
      >
        +
      </button>
    </motion.div>
  );
}

// ============================================================================
// 5) MorphActionBtn — زر إجراء يتحوّل بسلاسة (Idle → Busy Ring → Check Burst)
// ============================================================================
export function MorphActionBtn({
  busy = false,
  done = false,
  disabled = false,
  onClick,
  idleLabel,
  busyLabel,
  doneLabel,
  className = '',
  variant = 'primary',
}: {
  busy?: boolean;
  done?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  idleLabel: React.ReactNode;
  busyLabel?: React.ReactNode;
  doneLabel?: React.ReactNode;
  className?: string;
  variant?: 'primary' | 'glass';
}) {
  const reduced = useReducedMotion();
  const stateKey = busy ? 'busy' : done ? 'done' : 'idle';

  return (
    <motion.button
      type="button"
      layout
      onClick={onClick}
      disabled={disabled || busy}
      whileTap={disabled || busy || reduced ? undefined : { scale: 0.97 }}
      transition={reduced ? { duration: 0 } : APPLE_SPRINGS.critical}
      className={clsx(
        'relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-2xl px-4 py-3 font-extrabold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-55',
        variant === 'glass'
          ? 'glass-float border border-white/60 text-teal-800 shadow-apple dark:text-teal-300'
          : done
            ? 'bg-emerald-600 text-white shadow-apple'
            : 'bg-teal-700 text-white shadow-apple hover:bg-teal-800 disabled:bg-stone-300',
        className
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {stateKey === 'busy' && (
          <motion.span
            key="busy"
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.9 }}
            transition={reduced ? { duration: 0 } : APPLE_SPRINGS.critical}
            className="inline-flex items-center gap-2"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current" />
            {busyLabel && <span>{busyLabel}</span>}
          </motion.span>
        )}
        {stateKey === 'done' && (
          <motion.span
            key="done"
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.75 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
            transition={reduced ? { duration: 0 } : APPLE_SPRINGS.taut}
            className="inline-flex items-center gap-1.5"
          >
            <AnimatedCheck variant="stroke" size={16} />
            <span>{doneLabel || idleLabel}</span>
          </motion.span>
        )}
        {stateKey === 'idle' && (
          <motion.span
            key="idle"
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={reduced ? { duration: 0 } : APPLE_SPRINGS.critical}
            className="inline-flex items-center gap-1.5"
          >
            {idleLabel}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

// ============================================================================
// 6) SwipeConfirmTrack — مسار السحب للتأكيد (1:1 Pointer + Momentum + RTL)
// ============================================================================
export function SwipeConfirmTrack({
  label,
  busyLabel,
  busy = false,
  disabled = false,
  onConfirm,
}: {
  label: React.ReactNode;
  busyLabel?: React.ReactNode;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLSpanElement>(null);

  const springRef = useRef<MomentSpring>(new MomentSpring(0, 'rubber'));
  const velocityRef = useRef<VelocityTracker>(new VelocityTracker());
  const rafRef = useRef<number>(0);
  const dragState = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startProgressPx: number;
    maxTravel: number;
    rtl: boolean;
  } | null>(null);

  const paint = (px: number, maxTravel: number, rtl: boolean) => {
    const thumb = thumbRef.current;
    const fill = fillRef.current;
    const hint = hintRef.current;
    if (!thumb) return;
    const signedX = rtl ? -px : px;
    thumb.style.transform = `translate3d(${signedX}px, 0, 0)`;
    const ratio = maxTravel > 0 ? clamp(px / maxTravel, 0, 1) : 0;
    if (fill) {
      fill.style.transform = `scaleX(${clamp(0.14 + ratio * 0.86, 0, 1)})`;
      fill.style.opacity = String(0.18 + ratio * 0.55);
    }
    if (hint) {
      hint.style.opacity = String(clamp(1 - ratio * 1.45, 0, 1));
    }
  };

  const runSpringTo = (targetPx: number, initialVelPx: number, maxTravel: number, rtl: boolean, commitAfter = false) => {
    cancelAnimationFrame(rafRef.current);
    if (prefersReducedMotion()) {
      springRef.current.snap(targetPx);
      paint(targetPx, maxTravel, rtl);
      if (commitAfter) onConfirm();
      return;
    }
    const sp = springRef.current;
    sp.target = targetPx;
    sp.v = initialVelPx;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const moving = sp.step(dt);
      paint(sp.x, maxTravel, rtl);
      if (moving) {
        rafRef.current = requestAnimationFrame(tick);
      } else if (commitAfter) {
        onConfirm();
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    if (!busy) {
      const track = trackRef.current;
      const thumb = thumbRef.current;
      if (track && thumb) {
        const rtl = getComputedStyle(track).direction === 'rtl';
        const maxTravel = Math.max(1, track.clientWidth - thumb.clientWidth - 8);
        springRef.current.snap(0);
        paint(0, maxTravel, rtl);
      }
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [busy]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || busy || e.button !== 0) return;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!track || !thumb) return;
    cancelAnimationFrame(rafRef.current);
    const rtl = getComputedStyle(track).direction === 'rtl';
    const maxTravel = Math.max(1, track.clientWidth - thumb.clientWidth - 8);
    thumb.setPointerCapture(e.pointerId);
    velocityRef.current.reset(e.clientX, e.clientY, e.timeStamp);
    dragState.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startProgressPx: springRef.current.x,
      maxTravel,
      rtl,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragState.current;
    if (!st || !st.active || e.pointerId !== st.pointerId) return;
    velocityRef.current.push(e.clientX, e.clientY, e.timeStamp);
    const rawDelta = st.rtl ? st.startX - e.clientX : e.clientX - st.startX;
    const desired = st.startProgressPx + rawDelta;
    let bounded = desired;
    if (desired < 0) bounded = rubberBand(desired, 48, 0.45);
    else if (desired > st.maxTravel) bounded = st.maxTravel + rubberBand(desired - st.maxTravel, 48, 0.45);
    springRef.current.snap(bounded);
    paint(bounded, st.maxTravel, st.rtl);
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const st = dragState.current;
    if (!st || !st.active || e.pointerId !== st.pointerId) return;
    st.active = false;
    const thumb = thumbRef.current;
    if (thumb && thumb.hasPointerCapture(e.pointerId)) {
      thumb.releasePointerCapture(e.pointerId);
    }
    if (cancelled) {
      runSpringTo(0, 0, st.maxTravel, st.rtl, false);
      return;
    }
    const { vx } = velocityRef.current.velocity(e.timeStamp);
    const forwardVel = st.rtl ? -vx : vx;
    // معادلة آبل لإسقاط الزخم: السحبة الخاطفة السريعة تُكمل الإجراء حتى قبل منتصف المسار
    const projected = springRef.current.x + projectMomentum(forwardVel, 0.992);
    const shouldCommit = springRef.current.x >= st.maxTravel * 0.72 || (projected >= st.maxTravel * 0.85 && forwardVel > 280);
    if (shouldCommit) {
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(12);
      runSpringTo(st.maxTravel, forwardVel, st.maxTravel, st.rtl, true);
    } else {
      runSpringTo(0, forwardVel, st.maxTravel, st.rtl, false);
    }
  };

  return (
    <div
      ref={trackRef}
      className={clsx(
        // لا تأكيد بالنقر: الإجراء يُفعَّل بالسحب فقط (أو Enter/Space على المقبض لمستخدمي الكيبورد)
        'glass-float relative flex h-14 w-full select-none items-center overflow-hidden rounded-[22px] border border-teal-700/15 p-1 shadow-apple',
        (disabled || busy) && 'pointer-events-none opacity-65'
      )}
    >
      <div
        ref={fillRef}
        className="pointer-events-none absolute inset-0 origin-left rtl:origin-right bg-gradient-to-r from-teal-600/30 to-teal-500/45"
        style={{ transform: 'scaleX(0.14)', opacity: 0.18 }}
      />

      <button
        ref={thumbRef}
        type="button"
        disabled={disabled || busy}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled && !busy) {
            e.preventDefault();
            onConfirm();
          }
        }}
        style={{ touchAction: 'pan-y' }}
        className="relative z-10 flex h-12 w-12 shrink-0 cursor-grab items-center justify-center rounded-[18px] bg-teal-700 text-lg font-black text-white shadow-apple active:cursor-grabbing"
        aria-label={typeof label === 'string' ? label : 'confirm'}
      >
        {busy ? (
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/35 border-t-white" />
        ) : (
          <AnimIcon name="arrow-right" size={20} strokeWidth={2.5} />
        )}
      </button>

      <span
        ref={hintRef}
        className="pointer-events-none line-clamp-2 flex-1 px-1 text-center text-[13px] font-extrabold leading-tight text-teal-900 sm:text-base dark:text-teal-200"
      >
        {busy ? busyLabel || label : label}
      </span>
    </div>
  );
}

// ============================================================================
// 7) PebbleRating — تقييم نجوم بلمسة فيزيائية مرنة وموجة متتابعة (UI Moments)
// ============================================================================
export function PebbleRating({
  value,
  onChange,
}: {
  value: number;
  onChange: (stars: number) => void;
}) {
  const reduced = useReducedMotion();
  const [hoverVal, setHoverVal] = useState<number>(0);
  const display = hoverVal || value;

  return (
    <div
      role="radiogroup"
      className="inline-flex items-center gap-2"
      onPointerLeave={() => setHoverVal(0)}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const lit = n <= display;
        return (
          <motion.button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} / 5`}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') setHoverVal(n);
            }}
            onClick={() => {
              if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(8);
              onChange(n);
            }}
            whileTap={reduced ? undefined : { scaleX: 1.18, scaleY: 0.84 }}
            animate={
              reduced
                ? { scale: 1 }
                : lit
                  ? { scale: 1.08, rotate: n === value ? [0, -8, 6, 0] : 0 }
                  : { scale: 1, rotate: 0 }
            }
            transition={
              reduced
                ? { duration: 0 }
                : {
                    type: 'spring',
                    bounce: 0.36,
                    duration: 0.42,
                    delay: lit ? (n - 1) * 0.028 : 0,
                  }
            }
            className={clsx(
              'flex h-11 w-11 items-center justify-center rounded-2xl border transition-colors duration-150',
              lit
                ? 'border-amber-300/80 bg-amber-50 text-amber-400 shadow-xs dark:border-amber-400/30 dark:bg-amber-500/15'
                : 'border-stone-200/80 bg-stone-50 text-stone-300 hover:border-stone-300 dark:border-white/10 dark:bg-stone-800 dark:text-stone-600'
            )}
          >
            <AnimatedStar size={20} filled={lit} />
          </motion.button>
        );
      })}
    </div>
  );
}

// ============================================================================
// 8) StepTrack — مسار خطوات حي لمتابعة حالة الطلب (استلام ← تحضير ← جاهز)
// ============================================================================
export function StepTrack({
  activeStep,
  labels,
}: {
  /** فهرس المرحلة الحالية (0 = تم الإرسال/انتظار …) */
  activeStep: number;
  labels: string[];
}) {
  const reduced = useReducedMotion();
  return (
    <div className="mt-3 rounded-[22px] border border-black/[0.04] bg-white px-4 py-3.5 shadow-apple dark:border-white/10">
      <div className="relative flex items-center justify-between">
        {labels.map((lbl, idx) => {
          const done = idx <= activeStep;
          const current = idx === activeStep;
          return (
            <React.Fragment key={lbl}>
              <div className="relative z-10 flex flex-col items-center gap-1 text-center">
                <motion.div
                  animate={
                    reduced
                      ? {}
                      : current
                        ? { scale: [1, 1.09, 1] }
                        : { scale: 1 }
                  }
                  transition={
                    current && !reduced
                      ? { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
                      : APPLE_SPRINGS.critical
                  }
                  className={clsx(
                    'flex h-8 w-8 items-center justify-center rounded-full text-xs font-black transition-colors duration-200',
                    current && !reduced && 'qm-dot-pulse',
                    done
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'bg-stone-200 text-stone-600 dark:bg-stone-700 dark:text-stone-300'
                  )}
                >
                  {idx < activeStep ? <AnimatedCheck variant="stroke" size={14} /> : idx + 1}
                </motion.div>
                <span
                  className={clsx(
                    'text-[11px] font-extrabold',
                    done ? 'text-teal-800 dark:text-teal-300' : 'text-stone-500 dark:text-stone-400'
                  )}
                >
                  {lbl}
                </span>
              </div>
              {idx < labels.length - 1 && (
                <div className="mx-1.5 mb-4 h-1 flex-1 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-700">
                  <motion.div
                    initial={false}
                    animate={{ scaleX: activeStep > idx ? 1 : 0 }}
                    transition={reduced ? { duration: 0 } : { duration: 0.7, ease: [0.22, 0.9, 0.28, 1] }}
                    className="h-full w-full origin-left rtl:origin-right rounded-full bg-teal-600 dark:bg-teal-400"
                  />
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 9) FluidSheet — شيت سفلي/مودال قابل للسحب بفيزياء آبل (1:1 Drag + Rubber-Band)
// ============================================================================
export function FluidSheet({
  open,
  onClose,
  children,
  dir,
  ariaLabelledBy,
  maxWidthClass = 'sm:max-w-lg',
  roundedClass = 'rounded-t-[28px] sm:rounded-[28px]',
  showGrabber = true,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  dir?: 'rtl' | 'ltr';
  ariaLabelledBy?: string;
  maxWidthClass?: string;
  roundedClass?: string;
  showGrabber?: boolean;
}) {
  const reduced = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const springRef = useRef<MomentSpring>(new MomentSpring(0, 'rubber'));
  const velRef = useRef<VelocityTracker>(new VelocityTracker());
  const rafRef = useRef<number>(0);
  const dragRef = useRef<{ active: boolean; pointerId: number; startY: number } | null>(null);

  // إدارة التركيز: ينتقل للشيت عند الفتح، ويُحتجز بداخله (Tab)، ثم يرجع لمكانه عند الإغلاق.
  // بدونها كان الكيبورد يفضل على الزر اللي ورا الحجاب، فيفضل مستخدم الكيبورد خارج النافذة.
  const restoreRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    restoreRef.current = (document.activeElement as HTMLElement | null) || null;

    const focusables = () => {
      const panel = panelRef.current;
      if (!panel) return [] as HTMLElement[];
      return Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement);
    };

    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const first = focusables()[0];
      (first || panel).focus({ preventScroll: true });
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active ? panel.contains(active) : false;
      if (!inside) {
        e.preventDefault();
        first.focus({ preventScroll: true });
        return;
      }
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(rafRef.current);
      const back = restoreRef.current;
      if (back && typeof back.focus === 'function' && document.contains(back)) {
        back.focus({ preventScroll: true });
      }
    };
  }, [open, onClose]);

  const applyOffset = (y: number) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) panel.style.transform = y === 0 ? '' : `translate3d(0, ${y}px, 0)`;
    if (backdrop && y > 0) {
      const progress = clamp(y / 320, 0, 1);
      backdrop.style.opacity = String(1 - progress * 0.75);
    } else if (backdrop) {
      backdrop.style.opacity = '';
    }
  };

  const onGrabDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    cancelAnimationFrame(rafRef.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    velRef.current.reset(e.clientX, e.clientY, e.timeStamp);
    dragRef.current = { active: true, pointerId: e.pointerId, startY: e.clientY - springRef.current.x };
  };

  const onGrabMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || !st.active || e.pointerId !== st.pointerId) return;
    velRef.current.push(e.clientX, e.clientY, e.timeStamp);
    const dy = e.clientY - st.startY;
    // مقاومة مطاطية عند السحب للأعلى، وتتبع 1:1 عند السحب للأسفل للإغلاق
    const mapped = dy < 0 ? rubberBand(dy, 90, 0.35) : dy;
    springRef.current.snap(mapped);
    applyOffset(mapped);
  };

  const onGrabEnd = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const st = dragRef.current;
    if (!st || !st.active || e.pointerId !== st.pointerId) return;
    st.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { vy } = velRef.current.velocity(e.timeStamp);
    const curY = springRef.current.x;
    if (!cancelled && (curY > 110 || (curY > 30 && vy > 520))) {
      onClose();
      springRef.current.snap(0);
      return;
    }
    if (prefersReducedMotion()) {
      springRef.current.snap(0);
      applyOffset(0);
      return;
    }
    const sp = springRef.current;
    sp.target = 0;
    sp.v = vy;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const moving = sp.step(dt);
      applyOffset(sp.x);
      if (moving) rafRef.current = requestAnimationFrame(tick);
      else applyOffset(0);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={backdropRef}
          initial={reduced ? { opacity: 0 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.12 : 0.22 }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={ariaLabelledBy}
            tabIndex={-1}
            dir={dir}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 34, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 28, scale: 0.98 }}
            transition={reduced ? { duration: 0.12 } : APPLE_SPRINGS.sheet}
            className={clsx(
              'safe-bottom max-h-[92dvh] w-full overflow-y-auto bg-white p-5 shadow-apple',
              roundedClass,
              maxWidthClass
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {showGrabber && (
              <div
                onPointerDown={onGrabDown}
                onPointerMove={onGrabMove}
                onPointerUp={(e) => onGrabEnd(e, false)}
                onPointerCancel={(e) => onGrabEnd(e, true)}
                style={{ touchAction: 'none' }}
                className="-mx-5 -mt-3 mb-2 flex cursor-grab justify-center py-2.5 active:cursor-grabbing sm:hidden"
                aria-hidden="true"
              >
                <span className="h-1.5 w-12 rounded-full bg-stone-300 dark:bg-stone-600" />
              </div>
            )}
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
