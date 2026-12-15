import React from 'react';
import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';
import { fonts } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';

type Weight = 'regular' | 'medium' | 'semibold' | 'bold';

interface AppTextProps extends TextProps {
  weight?: Weight;
  /** display headings use Noto Naskh Arabic 700 */
  display?: boolean;
  color?: string;
  size?: number;
}

export function AppText({
  weight = 'regular',
  display = false,
  color,
  size,
  style,
  ...rest
}: AppTextProps): React.ReactElement {
  const { tokens } = useTheme();
  const family = display ? fonts.display : fonts[weight];
  const base: TextStyle = {
    fontFamily: family,
    color: color ?? tokens.text,
    fontSize: size ?? 15,
  };
  return <Text {...rest} style={[base, style]} />;
}

export function Title({ children, style, ...rest }: AppTextProps): React.ReactElement {
  return (
    <AppText weight="bold" display size={24} style={[styles.title, style]} {...rest}>
      {children}
    </AppText>
  );
}

export function Heading({ children, style, ...rest }: AppTextProps): React.ReactElement {
  return (
    <AppText weight="bold" size={18} style={style} {...rest}>
      {children}
    </AppText>
  );
}

export function Muted({ children, style, ...rest }: AppTextProps): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <AppText size={13} color={tokens.textMuted} style={style} {...rest}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  title: { letterSpacing: 0 },
});
