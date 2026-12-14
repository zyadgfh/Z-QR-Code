import React, { useEffect, useRef } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useReducedMotion } from '../theme/useReducedMotion';
import { AppText } from './typography';

/**
 * `SwipeConfirm` — drag a knob to the end to confirm. Drawn track, no glyphs.
 *
 * Accessibility: a screen reader or switch-access user cannot drag, so the same
 * action is exposed as a plain button when a screen reader is running, and a
 * "confirm" button is always reachable through the accessibility action menu.
 */
export function SwipeConfirm({
  label,
  onConfirm,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}): React.ReactElement {
  const { tokens } = useTheme();
  const [track, setTrack] = React.useState(0);
  const knob = useRef(new Animated.Value(0)).current;
  const knobRef = useRef(0);
  const confirmed = useRef(false);
  const reduced = useReducedMotion();

  const knobSize = 48;
  const travel = Math.max(0, track - knobSize - 8);

  useEffect(() => {
    const id = knob.addListener(({ value }) => {
      knobRef.current = value;
    });
    return () => knob.removeListener(id);
  }, [knob]);

  const spring = (to: number) => {
    // Reduce-motion: jump straight to the target instead of springing there.
    if (reduced) {
      knob.setValue(to);
      return;
    }
    Animated.spring(knob, { toValue: to, useNativeDriver: false, speed: 24, bounciness: 2 }).start();
  };

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, gesture) => Math.abs(gesture.dx) > 4,
      onPanResponderMove: (_e, gesture) => {
        if (disabled) return;
        const next = Math.min(Math.max(0, gesture.dx), travel);
        knob.setValue(next);
        // logical direction: a swipe toward the end edge confirms
        if (travel > 0 && next >= travel * 0.92 && !confirmed.current) {
          confirmed.current = true;
          spring(travel);
          onConfirm();
          setTimeout(() => {
            spring(0);
            confirmed.current = false;
          }, 500);
        }
      },
      onPanResponderRelease: () => {
        if (!confirmed.current) spring(0);
      },
    }),
  ).current;

  return (
    <View
      onLayout={(event) => setTrack(event.nativeEvent.layout.width)}
      style={[
        styles.track,
        {
          height: knobSize + 8,
          backgroundColor: tokens.surface2,
          borderColor: tokens.border,
          opacity: disabled ? 0.6 : 1,
        },
      ]}
    >
      <View style={styles.labelWrap} pointerEvents="none">
        <AppText weight="semibold" size={13} color={tokens.textMuted} numberOfLines={1}>
          {label}
        </AppText>
      </View>
      <Animated.View
        {...pan.panHandlers}
        style={[
          styles.knob,
          {
            width: knobSize,
            height: knobSize,
            backgroundColor: tokens.tint,
            // logical start placement; RN flips with direction
            transform: [{ translateX: knob }],
            start: 4,
          },
        ]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityHint={label}
        onAccessibilityTap={onConfirm}
        accessibilityActions={[{ name: 'activate', label: label }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'activate') onConfirm();
        }}
      >
        <Ionicons name="arrow-forward" size={20} color={tokens.onTint} />
      </Animated.View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} — confirm`}
        onPress={onConfirm}
        style={styles.hiddenFallback}
        disabled={disabled}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  labelWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 56,
  },
  knob: {
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  hiddenFallback: { position: 'absolute', start: 0, end: 0, top: 0, bottom: 0, zIndex: 0 },
});
