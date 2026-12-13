import React from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './typography';

export type ChipTone = 'neutral' | 'tint' | 'amber' | 'red' | 'green' | 'sky';

export function Chip({
  label,
  tone = 'neutral',
  selected = false,
  onPress,
  style,
}: {
  label: string;
  tone?: ChipTone;
  selected?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { tokens } = useTheme();
  const toneMap: Record<ChipTone, { bg: string; fg: string }> = {
    neutral: { bg: tokens.surface2, fg: tokens.text2 },
    tint: { bg: tokens.accentSoft, fg: tokens.accentText },
    amber: { bg: tokens.warningSoft, fg: tokens.isDark ? '#fbbf24' : '#92400e' },
    red: { bg: tokens.dangerSoft, fg: tokens.isDark ? '#fca5a5' : tokens.danger },
    green: { bg: tokens.successSoft, fg: tokens.isDark ? '#86efac' : '#15803d' },
    sky: { bg: tokens.skySoft, fg: tokens.isDark ? '#7dd3fc' : '#0369a1' },
  };
  const colors = selected ? { bg: tokens.tint, fg: tokens.onTint } : toneMap[tone];
  const body = (
    <View style={[styles.chip, { backgroundColor: colors.bg }, style]}>
      <AppText weight="semibold" size={12.5} color={colors.fg} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
});
