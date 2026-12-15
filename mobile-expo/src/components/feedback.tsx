import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './typography';
import { motionDuration, useReducedMotion } from '../theme/useReducedMotion';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** `Skeleton` — a soft shimmering block, no layout jump. */
export function Skeleton({
  width = 120,
  height = 12,
  radius = 8,
  style,
}: {
  width?: number;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { tokens } = useTheme();
  const pulse = useRef(new Animated.Value(0.45)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    // Reduce-motion: a static placeholder instead of a pulsing skeleton.
    if (reduced) {
      pulse.setValue(0.6);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.85, duration: 750, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 750, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);

  return (
    <Animated.View
      accessibilityRole="progressbar"
      style={[
        { width, height, borderRadius: radius, backgroundColor: tokens.surface3, opacity: pulse },
        style,
      ]}
    />
  );
}

export function SkeletonList({ rows = 4 }: { rows?: number }): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View style={styles.skeletonList}>
      {Array.from({ length: rows }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.skeletonCard,
            { backgroundColor: tokens.surface, borderColor: tokens.border },
          ]}
        >
          <Skeleton width={140} height={14} />
          <Skeleton width={90} height={11} />
          <Skeleton width={220} height={11} />
        </View>
      ))}
    </View>
  );
}

/** `EmptyState` — drawn icon, title, description, optional action. */
export function EmptyState({
  icon = 'file-tray-outline',
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: tokens.accentSoft }]}>
        <Ionicons name={icon} size={26} color={tokens.accentText} />
      </View>
      <AppText weight="bold" size={16} style={styles.center}>
        {title}
      </AppText>
      {description ? (
        <AppText size={13} color={tokens.textMuted} style={styles.center}>
          {description}
        </AppText>
      ) : null}
      {actionLabel && onAction ? (
        <AppText
          weight="semibold"
          size={13.5}
          color={tokens.accentText}
          onPress={onAction}
          accessibilityRole="button"
          style={styles.emptyAction}
        >
          {actionLabel}
        </AppText>
      ) : null}
    </View>
  );
}

/** `Toast` — a short-lived inline message above the content. */
export function Toast({
  message,
  onHidden,
  duration = 2400,
  tone = 'neutral',
}: {
  message: string | null;
  onHidden?: () => void;
  duration?: number;
  tone?: 'neutral' | 'danger' | 'success';
}): React.ReactElement | null {
  const { tokens } = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!message) return;
    Animated.timing(opacity, {
      toValue: 1,
      duration: motionDuration(reduced, 160),
      useNativeDriver: true,
    }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, {
        toValue: 0,
        duration: motionDuration(reduced, 180),
        useNativeDriver: true,
      }).start(() => {
        onHidden?.();
      });
    }, duration);
    return () => clearTimeout(timer);
  }, [duration, message, onHidden, opacity, reduced]);

  if (!message) return null;
  const bg = tone === 'danger' ? tokens.danger : tone === 'success' ? tokens.success : tokens.text;

  return (
    <Animated.View style={[styles.toast, { backgroundColor: bg, opacity }]}>
      <AppText weight="semibold" size={13} color="#ffffff" style={styles.center}>
        {message}
      </AppText>
    </Animated.View>
  );
}

/** `KineticCheck` — the success stroke check, drawn as an SVG path. */
export function KineticCheck({
  size = 44,
  color,
  strokeColor,
}: {
  size?: number;
  color?: string;
  strokeColor?: string;
}): React.ReactElement {
  const { tokens } = useTheme();
  const fill = useRef(new Animated.Value(0)).current;
  const stroke = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) {
      // The check appears complete instead of drawing itself on.
      fill.setValue(1);
      stroke.setValue(1);
      return;
    }
    Animated.sequence([
      Animated.timing(fill, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(stroke, { toValue: 1, duration: 260, useNativeDriver: true }),
    ]).start();
  }, [fill, reduced, stroke]);

  return (
    <Animated.View
      accessibilityRole="image"
      accessibilityLabel="confirmed"
      style={[
        styles.checkCircle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color ?? tokens.accentSoft,
          transform: [{ scale: fill.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
          opacity: fill,
        },
      ]}
    >
      <Svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24">
        <Path
          d="M5 12.5 L10 17.5 L19 7"
          stroke={strokeColor ?? tokens.tint}
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}

/** `Meter` — the analytics bar, drawn with views. */
export function Meter({ ratio, tint }: { ratio: number; tint?: string }): React.ReactElement {
  const { tokens } = useTheme();
  const clamped = Math.max(0, Math.min(1, ratio));
  return (
    <View style={[styles.meterTrack, { backgroundColor: tokens.surface3 }]}>
      <View
        style={[
          styles.meterFill,
          { width: `${clamped * 100}%`, backgroundColor: tint ?? tokens.tint },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonList: { padding: 16, gap: 12 },
  skeletonCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  empty: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24, gap: 8 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyAction: { paddingVertical: 8, paddingHorizontal: 12 },
  center: { textAlign: 'center' },
  toast: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    maxWidth: '90%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
  },
  checkCircle: { alignItems: 'center', justifyContent: 'center' },
  meterTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  meterFill: { height: 8, borderRadius: 999 },
});
