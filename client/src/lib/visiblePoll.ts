/**
 * استطلاع واعٍ بظهور التبويب (PERF-04):
 * - التبويب ظاهر: كل `ms` (رقم، أو دالة لو الفاصل بيتغير، مثلًا حسب حالة الإشارة اللحظية).
 * - التبويب مخفي: كل `hiddenMs`، أو إيقاف تام إن كان null (الافتراضي).
 * - عند العودة للتبويب: تحديث فوري ثم استئناف الجدول.
 * يعيد دالة إيقاف لاستخدامها كتنظيف useEffect، ومعها reschedule() لإعادة حساب الفاصل فورًا.
 */
export function visibleInterval(
  fn: () => unknown,
  ms: number | (() => number),
  { hiddenMs = null }: { hiddenMs?: number | (() => number | null) | null } = {}
): (() => void) & { reschedule: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const hiddenDelay = () => (typeof hiddenMs === 'function' ? hiddenMs() : hiddenMs);
  const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  const schedule = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = null;
    const delay = isHidden() ? hiddenDelay() : typeof ms === 'function' ? ms() : ms;
    if (delay == null) return; // متوقف حتى يعود التبويب
    timer = setTimeout(() => {
      if (stopped) return;
      try {
        void fn();
      } finally {
        schedule();
      }
    }, delay);
  };

  const onVisibility = () => {
    if (stopped) return;
    if (!isHidden()) void fn();
    schedule();
  };

  document.addEventListener('visibilitychange', onVisibility);
  schedule();
  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  // إعادة حساب الجدول فورًا (مثلًا عند انقطاع البث والتبويب مخفي)
  return Object.assign(stop, { reschedule: schedule });
}
