import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { useTheme } from '../theme/ThemeProvider';
import { alpha } from '../theme/tokens';
import { AppText } from './typography';

/**
 * `GroupCard` — the Flutter `LiquidGlassSurface` on its default (non-floating)
 * setting: a translucent surface over the ambient background, a hairline
 * border, and no shadow, with rows separated by hairlines.
 *
 * `floating` opts into the lifted variant (translucent + shadow) that the Dart
 * surface uses for the cart bar and the admin MRR card.
 */
export function GroupCard({
  children,
  style,
  padded = false,
  floating = false,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  floating?: boolean;
}): React.ReactElement {
  const { tokens, isDark } = useTheme();
  // The Dart surface uses 0xB8 white/0xB8 #1C1C1E for the resting state and
  // 0xD1 for the floating one; `alpha()` keeps the same values here.
  const fill = isDark
    ? alpha('#1c1c1e', floating ? 0.82 : 0.72)
    : alpha('#ffffff', floating ? 0.82 : 0.72);
  const border = isDark ? alpha('#ffffff', 0.09) : alpha('#000000', 0.08);
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: fill,
          borderRadius: tokens.radiusCard,
          borderColor: border,
        },
        floating && {
          shadowColor: tokens.shadow.color,
          shadowOpacity: tokens.shadow.opacity,
          shadowRadius: tokens.shadow.radius,
          shadowOffset: { width: tokens.shadow.offsetX, height: tokens.shadow.offsetY },
          elevation: tokens.shadow.elevation,
        },
        padded && styles.padded,
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * `GlassSurface` — a real backdrop blur for the few surfaces that sit on top of
 * scrolling content (the cart bar). Blurring every card would cost a full-screen
 * backdrop pass per card, which the Dart implementation deliberately avoids.
 */
export function GlassSurface({
  children,
  style,
  padded = false,
  radius,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  radius?: number;
}): React.ReactElement {
  const { tokens, isDark } = useTheme();
  const corner = radius ?? 22;
  return (
    <View
      style={[
        styles.card,
        {
          borderRadius: corner,
          borderColor: isDark ? alpha('#ffffff', 0.1) : alpha('#000000', 0.08),
          shadowColor: tokens.shadow.color,
          shadowOpacity: tokens.shadow.opacity,
          shadowRadius: tokens.shadow.radius,
          shadowOffset: { width: tokens.shadow.offsetX, height: tokens.shadow.offsetY },
          elevation: tokens.shadow.elevation,
        },
        padded && styles.padded,
        style,
      ]}
    >
      <BlurView
        intensity={isDark ? 40 : 60}
        tint={isDark ? 'dark' : 'light'}
        experimentalBlurMethod="dimezisBlurView"
        style={[StyleSheet.absoluteFill, { borderRadius: corner }]}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: corner, backgroundColor: isDark ? alpha('#1c1c1e', 0.55) : alpha('#ffffff', 0.55) },
        ]}
      />
      {children}
    </View>
  );
}

/** A hairline-separated row inside a GroupCard. */
export function CardRow({
  children,
  style,
  first = false,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  first?: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.row,
        !first && { borderTopWidth: tokens.hairline, borderTopColor: tokens.separator },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionLabel({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View style={[styles.sectionLabel, style]}>
      <AppText weight="semibold" size={13} color={tokens.textMuted}>
        {children}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  padded: { padding: 16 },
  row: { paddingHorizontal: 16, paddingVertical: 12 },
  sectionLabel: { paddingHorizontal: 4, paddingBottom: 6, paddingTop: 12 },
});
