import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './typography';

/**
 * `GroupCard` — surface background, 20 radius, soft warm shadow, rows
 * separated by hairlines (never a full border on every cell).
 */
export function GroupCard({
  children,
  style,
  padded = false,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: tokens.surface,
          borderRadius: tokens.radiusCard,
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
  card: { overflow: 'hidden' },
  padded: { padding: 16 },
  row: { paddingHorizontal: 16, paddingVertical: 12 },
  sectionLabel: { paddingHorizontal: 4, paddingBottom: 6, paddingTop: 12 },
});
