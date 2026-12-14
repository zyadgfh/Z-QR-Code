import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { AppText } from './typography';
import { motionDuration, useReducedMotion } from '../theme/useReducedMotion';

/**
 * `RollingNumber` — an animated number for analytics. It rolls to the new value
 * on change; the displayed text is always the settled value so it stays
 * readable and accessible at any moment.
 */
export function RollingNumber({
  value,
  prefix = '',
  suffix = '',
  size = 20,
  color,
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  size?: number;
  color?: string;
}): React.ReactElement {
  const [shown, setShown] = useState(value);
  const fade = useRef(new Animated.Value(1)).current;
  const previous = useRef(value);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    const out = motionDuration(reduced, 90);
    if (out === 0) {
      // Reduce-motion: swap the number with no fade at all.
      setShown(value);
      fade.setValue(1);
      return;
    }
    Animated.timing(fade, { toValue: 0, duration: out, useNativeDriver: true }).start(() => {
      setShown(value);
      Animated.timing(fade, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    });
  }, [fade, reduced, value]);

  const rounded = Number.isInteger(shown) ? String(shown) : shown.toFixed(2);

  return (
    <Animated.View style={{ opacity: fade }}>
      <AppText weight="bold" size={size} color={color} style={styles.text}>
        {`${prefix}${rounded}${suffix}`}
      </AppText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  text: { fontVariant: ['tabular-nums'] },
});
