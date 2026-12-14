import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useReducedMotion } from '../theme/useReducedMotion';
import { AppText } from './typography';
import { KineticCheck } from './KineticCheck';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function usePressScale(scaleTo = 0.97): {
  scale: Animated.Value;
  onPressIn: () => void;
  onPressOut: () => void;
} {
  const scale = useRef(new Animated.Value(1)).current;
  const animate = (to: number) =>
    Animated.spring(scale, {
      toValue: to,
      useNativeDriver: true,
      speed: 40,
      bounciness: 0,
    }).start();
  return {
    scale,
    onPressIn: () => animate(scaleTo),
    onPressOut: () => animate(1),
  };
}

/**
 * `BtnTint` — the Flutter `MorphActionPill`.
 *
 * The pill morphs its contents instead of swapping screens of text: idle shows
 * the icon + label, `loading` collapses to a spinner, and `done` morphs the
 * spinner slot into a self-drawing check with the `doneLabel` copy. Colour and
 * corner radius transition with the state, and a press scales the pill down.
 */
export function BtnTint({
  label,
  onPress,
  icon,
  disabled = false,
  loading = false,
  done = false,
  doneLabel,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  /** show the completed state with the drawn check */
  done?: boolean;
  doneLabel?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}): React.ReactElement {
  const { tokens } = useTheme();
  const reduced = useReducedMotion();
  const { scale, onPressIn, onPressOut } = usePressScale();
  const inactive = disabled || loading;
  const background = done ? tokens.success : inactive ? tokens.textMuted : tokens.tint;
  const shownLabel = done ? doneLabel ?? label : label;

  // A single cross-fade between the three content states (busy / done / idle).
  const content = useRef(new Animated.Value(1)).current;
  const key = loading ? 'busy' : done ? 'done' : 'idle';
  const previousKey = useRef(key);
  useEffect(() => {
    if (previousKey.current === key) return;
    previousKey.current = key;
    if (reduced) {
      content.setValue(1);
      return;
    }
    content.setValue(0);
    Animated.timing(content, { toValue: 1, duration: 180, useNativeDriver: true }).start();
  }, [content, key, reduced]);

  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? shownLabel}
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive || done}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={[styles.pill, { backgroundColor: background, opacity: disabled && !done ? 0.55 : 1 }]}
      >
        <Animated.View style={[styles.pillContent, { opacity: content }]}>
          {loading ? (
            <ActivityIndicator color={tokens.onTint} size="small" />
          ) : (
            <>
              {done ? (
                <View style={styles.icon}>
                  <KineticCheck size={18} color={tokens.success} strokeColor="#ffffff" reduced={reduced} />
                </View>
              ) : icon ? (
                <Ionicons name={icon} size={18} color={tokens.onTint} style={styles.icon} />
              ) : null}
              <AppText weight="semibold" size={15} color={tokens.onTint} numberOfLines={1}>
                {shownLabel}
              </AppText>
            </>
          )}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

export function BtnPlain({
  label,
  onPress,
  icon,
  tone = 'neutral',
  disabled = false,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  tone?: 'neutral' | 'danger' | 'tint';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { scale, onPressIn, onPressOut } = usePressScale();
  const color =
    tone === 'danger' ? tokens.danger : tone === 'tint' ? tokens.accentText : tokens.text;
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={[
          styles.pill,
          {
            backgroundColor: tokens.surface,
            borderWidth: 1,
            borderColor: tokens.border,
            opacity: disabled ? 0.5 : 1,
          },
        ]}
      >
        {icon ? <Ionicons name={icon} size={18} color={color} style={styles.icon} /> : null}
        <AppText weight="semibold" size={15} color={color} numberOfLines={1}>
          {label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  color,
  size = 22,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  color?: string;
  size?: number;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={styles.iconButton}
    >
      <Ionicons name={icon} size={size} color={color ?? tokens.text} />
    </Pressable>
  );
}

export function RowIcon({
  icon,
  tint,
  size = 32,
}: {
  icon: IconName;
  tint?: string;
  size?: number;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.rowIcon,
        { backgroundColor: tint ?? tokens.tint, width: size, height: size },
      ]}
    >
      <Ionicons name={icon} size={size * 0.55} color="#ffffff" />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  icon: { marginHorizontal: 6 },
  iconButton: { padding: 6 },
  rowIcon: { borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
