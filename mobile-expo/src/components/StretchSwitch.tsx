import React, { useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { motionDuration, useReducedMotion } from '../theme/useReducedMotion';

/**
 * `Switch` — the Flutter `StretchSwitch`: the track stretches on press before
 * it toggles. Built from views and an animated knob, no native switch module.
 */
export function StretchSwitch({
  value,
  onChanged,
  disabled = false,
  label,
}: {
  value: boolean;
  onChanged: (value: boolean) => void;
  disabled?: boolean;
  label?: string;
}): React.ReactElement {
  const { tokens } = useTheme();
  const stretch = useRef(new Animated.Value(0)).current;
  const knob = useRef(new Animated.Value(value ? 1 : 0)).current;
  const reduced = useReducedMotion();

  React.useEffect(() => {
    Animated.timing(knob, {
      toValue: value ? 1 : 0,
      duration: motionDuration(reduced, 200),
      useNativeDriver: true,
    }).start();
  }, [knob, reduced, value]);

  const animateStretch = (to: number) => {
    // Reduce-motion: the track does not stretch, it only toggles.
    if (reduced) {
      stretch.setValue(0);
      return;
    }
    Animated.spring(stretch, { toValue: to, useNativeDriver: false, speed: 30, bounciness: 4 }).start();
  };

  const trackWidth = 52;
  const knobSize = 24;
  const travel = trackWidth - knobSize - 8;

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      onPress={() => {
        if (!disabled) onChanged(!value);
      }}
      onPressIn={() => animateStretch(1)}
      onPressOut={() => animateStretch(0)}
      disabled={disabled}
    >
      <Animated.View
        style={[
          styles.track,
          {
            backgroundColor: value ? tokens.tint : tokens.surface3,
            opacity: disabled ? 0.5 : 1,
            transform: [{ scaleX: stretch.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] }) }],
          },
        ]}
      >
        <Animated.View
          style={[
            styles.knob,
            {
              backgroundColor: '#ffffff',
              transform: [
                {
                  translateX: knob.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }),
                },
              ],
            },
          ]}
        >
          <View style={styles.knobInner} />
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 52,
    height: 32,
    borderRadius: 999,
    padding: 4,
    justifyContent: 'center',
  },
  knob: {
    width: 24,
    height: 24,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  knobInner: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.06)',
  },
});
