import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type CheckStyle = 'stroke' | 'badge' | 'celebrate';

/**
 * `KineticCheck` — the Flutter `AnimatedStrokeCheck`.
 *
 * The checkmark is a vector path whose `strokeDashoffset` animates from the full
 * path length to zero, so the tick draws itself instead of popping in. `badge`
 * adds a spring-scale disc behind it and `celebrate` a fading halo ring.
 *
 * With reduce-motion on, the finished state is rendered immediately.
 */
export function KineticCheck({
  size = 20,
  color = '#007aff',
  strokeColor = '#ffffff',
  style = 'stroke',
  duration = 460,
  reduced = false,
}: {
  size?: number;
  color?: string;
  strokeColor?: string;
  style?: CheckStyle;
  duration?: number;
  reduced?: boolean;
}): React.ReactElement {
  const draw = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const pop = useRef(new Animated.Value(reduced ? 1 : 0.6)).current;
  const halo = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduced) {
      draw.setValue(1);
      pop.setValue(1);
      halo.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(draw, { toValue: 1, duration, useNativeDriver: false }),
      Animated.spring(pop, { toValue: 1, useNativeDriver: false, speed: 16, bounciness: 9 }),
      ...(style === 'celebrate'
        ? [
            Animated.sequence([
              Animated.delay(Math.round(duration * 0.4)),
              Animated.timing(halo, { toValue: 1, duration: 520, useNativeDriver: false }),
            ]),
          ]
        : []),
    ]).start();
  }, [draw, duration, halo, pop, reduced, style]);

  // The tick path inside a 24×24 viewBox; 20 is a good length estimate for the
  // dash animation and keeps the stroke exactly in sync at every size.
  const pathLength = 20;
  const dashOffset = draw.interpolate({ inputRange: [0, 1], outputRange: [pathLength, 0] });
  const haloScale = halo.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.45] });
  const haloOpacity = halo.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 0.45, 0] });

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="confirmed"
      style={[styles.box, { width: size, height: size }]}
    >
      {style === 'celebrate' ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: size,
              borderWidth: 1.5,
              borderColor: color,
              opacity: haloOpacity,
              transform: [{ scale: haloScale }],
            },
          ]}
        />
      ) : null}
      <Animated.View style={{ transform: [{ scale: pop }] }}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          {style === 'stroke' ? null : <Circle cx="12" cy="12" r="11" fill={color} />}
          <AnimatedPath
            d="M5.5 12.6 L9.8 16.6 L18.5 7.6"
            fill="none"
            stroke={strokeColor}
            strokeWidth={style === 'stroke' ? 2.4 : 2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={`${pathLength} ${pathLength}`}
            strokeDashoffset={dashOffset}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});
