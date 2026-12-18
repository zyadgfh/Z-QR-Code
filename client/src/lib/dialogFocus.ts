import { useEffect, type RefObject } from 'react';

/**
 * إدارة التركيز لأي حوار (شيت، نافذة، درج):
 *   1) عند الفتح ينتقل التركيز لأول عنصر قابل للتركيز داخل الحوار.
 *   2) Tab وShift+Tab يدوران داخل الحوار ولا يخرجان للصفحة اللي وراه.
 *   3) Escape يقفل الحوار.
 *   4) عند الإغلاق يرجع التركيز للعنصر اللي فتح الحوار.
 *
 * كانت النسخة دي جوه FluidSheet بس؛ الدرج والنوافذ اليدوية (حسابي، شاشة الترحيب،
 * قائمة الأدمن على الموبايل) كانت بتفتح والكيبورد يفضل على الزر اللي وراها.
 * الفحص على المصدر في tests/a11y-web.test.mjs بيتأكد إن كل حوار بيستخدم الهوك.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusableIn(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement
  );
}

export function useDialogFocus(
  open: boolean,
  onClose: () => void,
  panelRef: RefObject<HTMLElement | null>,
  opts: { initialFocus?: RefObject<HTMLElement | null>; restoreFocus?: boolean } = {}
) {
  const { initialFocus, restoreFocus = true } = opts;

  useEffect(() => {
    if (!open) return;
    const previous = (document.activeElement as HTMLElement | null) || null;
    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const first = initialFocus?.current || focusableIn(panel)[0];
      (first || panel).focus({ preventScroll: true });
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const list = focusableIn(panel);
      if (list.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !panel.contains(active)) {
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
      if (restoreFocus && previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, onClose, panelRef, initialFocus, restoreFocus]);
}
