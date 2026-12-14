import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { AppText } from './typography';
import { motionDuration, useReducedMotion } from '../theme/useReducedMotion';

/**
 * `Stepper` — the Flutter `OdometerStepper`: a quantity control whose number
 * rolls on change.
 */
export function Stepper({
  value,
  onChanged,
  min = 0,
  max = 20,
  size = 'md',
}: {
  value: number;
  onChanged: (value: number) => void;
  min?: number;
  max?: number;
  size?: 'sm' | 'md';
}): React.ReactElement {
  const { tokens } = useTheme();
  const { strings } = useLang();
  const roll = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();

  useEffect(() => {
    roll.setValue(0);
    Animated.timing(roll, {
      toValue: 1,
      duration: motionDuration(reduced, 180),
      useNativeDriver: true,
    }).start();
  }, [reduced, roll, value]);

  const dim = size === 'sm' ? 30 : 34;

  const button = (
    direction: 'minus' | 'plus',
    disabled: boolean,
    label: string,
    onPress: () => void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={[
        styles.button,
        {
          width: dim,
          height: dim,
          backgroundColor: disabled ? tokens.surface2 : tokens.surface3,
          borderRadius: 999,
        },
      ]}
    >
      <Ionicons
        name={direction === 'minus' ? 'remove' : 'add'}
        size={size === 'sm' ? 14 : 16}
        color={disabled ? tokens.textMuted : tokens.text}
      />
    </Pressable>
  );

  return (
    <View style={[styles.row, { borderColor: tokens.border, backgroundColor: tokens.surface }]}>
      {button('minus', value <= min, strings.decreaseQty, () => onChanged(Math.max(min, value - 1)))}
      <Animated.View
        style={{
          transform: [{ translateY: roll.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
          opacity: roll,
        }}
      >
        <AppText weight="bold" size={size === 'sm' ? 13 : 15} style={styles.value}>
          {value}
        </AppText>
      </Animated.View>
      {button('plus', value >= max, strings.increaseQty, () => onChanged(Math.min(max, value + 1)))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 6,
  },
  button: { alignItems: 'center', justifyContent: 'center' },
  value: { minWidth: 22, textAlign: 'center' },
});
