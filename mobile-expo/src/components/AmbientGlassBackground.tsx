import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';

/**
 * `AmbientGlassBackground` — the Flutter `AmbientGlassBackground`.
 *
 * A flat base colour with two static radial glow orbs. The orbs are rendered as
 * gradients (not blurred shapes) so nothing repaints while the user scrolls,
 * which is exactly the trade-off the Dart implementation documents.
 */
export function AmbientGlassBackground({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { tokens, isDark } = useTheme();

  return (
    <View style={[styles.fill, { backgroundColor: tokens.bg }, style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <GlowOrb
          size={300}
          style={styles.orbTopRight}
          color="#60a5fa"
          strength={isDark ? 0.16 : 0.24}
        />
        <GlowOrb
          size={260}
          style={styles.orbBottomLeft}
          color="#93c5fd"
          strength={isDark ? 0.12 : 0.28}
        />
      </View>
      {children}
    </View>
  );
}

function GlowOrb({
  size,
  color,
  strength,
  style,
}: {
  size: number;
  color: string;
  strength: number;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const id = `glow-${color.replace('#', '')}`;
  return (
    <View style={[styles.orb, { width: size, height: size }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          {/* Radial, not linear: a soft orb fades out in every direction. */}
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={strength} />
            <Stop offset="0.65" stopColor={color} stopOpacity={strength * 0.35} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  orb: { position: 'absolute', overflow: 'hidden' },
  orbTopRight: { top: -72, end: -70 },
  orbBottomLeft: { bottom: -98, start: -60 },
});
