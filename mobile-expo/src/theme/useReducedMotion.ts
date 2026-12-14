import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Mirrors Flutter's `MediaQuery.disableAnimationsOf(context)` and the OS
 * "remove animations" / "reduce motion" setting.
 *
 * When it is on, every animation in the app collapses to its end state instead
 * of tweening. The value is read once on mount and kept in sync through the
 * platform change event so toggling the setting in system preferences takes
 * effect without a restart.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;

    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduced(enabled);
      })
      .catch(() => {
        // Platform does not expose the flag (older web builds); keep animations.
      });

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduced(enabled);
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return reduced;
}

/**
 * Animation duration honouring the reduce-motion setting: `0` when the user
 * asked for no motion, otherwise the requested duration.
 */
export function motionDuration(reduced: boolean, ms: number): number {
  return reduced ? 0 : ms;
}
