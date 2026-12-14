import React, { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLang } from '../i18n/LangProvider';
import { useReducedMotion } from '../theme/useReducedMotion';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export type KineticPreset = 'pop' | 'bounce' | 'glide' | 'ring' | 'celestial';

/**
 * `KineticIcon` — the Flutter `KineticIcon`: an icon that announces itself with
 * a short, preset-specific entrance instead of appearing statically.
 *
 * Each preset maps 1:1 to the Dart `flutter_animate` chain:
 *   pop       scale 0.84 -> 1 (ease-out-back) + fade
 *   bounce    translateY 3 -> 0 + fade
 *   glide     translateX -4 -> 0 (mirrored in RTL) + fade
 *   ring      scale 0.86 -> 1 + a small shake
 *   celestial rotate -0.08 -> 0 + scale
 */
export function KineticIcon({
  name,
  size = 18,
  color,
  preset = 'pop',
  mirrorInRtl = false,
}: {
  name: IconName;
  size?: number;
  color?: string;
  preset?: KineticPreset;
  mirrorInRtl?: boolean;
}): React.ReactElement {
  const { isRtl } = useLang();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;

  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    }).start();
  }, [preset, progress, reduced]);

  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.84, 1] });
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [3, 0] });
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [(mirrorInRtl && isRtl ? 4 : -4), 0],
  });
  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['-0.08rad', '0rad'] });
  const shake = progress.interpolate({
    inputRange: [0, 0.45, 0.7, 1],
    outputRange: ['0rad', '0.08rad', '-0.05rad', '0rad'],
  });

  const transform =
    preset === 'bounce'
      ? [{ translateY }, { scale }]
      : preset === 'glide'
        ? [{ translateX }]
        : preset === 'celestial'
          ? [{ rotate }, { scale }]
          : preset === 'ring'
            ? [{ scale }, { rotate: shake }]
            : [{ scale }];

  return (
    <Animated.View style={{ opacity, transform }}>
      <Ionicons name={name} size={size} color={color} />
    </Animated.View>
  );
}
