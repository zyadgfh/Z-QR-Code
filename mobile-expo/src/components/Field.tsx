import React from 'react';
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type ViewStyle, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { fonts } from '../theme/tokens';
import { useLang } from '../i18n/LangProvider';
import { AppText } from './typography';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Field({
  label,
  hint,
  value,
  onChangeText,
  secure = false,
  onToggleSecure,
  secureHidden,
  icon,
  keyboardType,
  autoCapitalize,
  ltr = false,
  multiline = false,
  maxLength,
  style,
  onSubmitEditing,
  accessibilityLabel,
  editable = true,
}: {
  label: string;
  hint?: string;
  value: string;
  onChangeText: (value: string) => void;
  secure?: boolean;
  onToggleSecure?: () => void;
  secureHidden?: boolean;
  icon?: IconName;
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  ltr?: boolean;
  multiline?: boolean;
  maxLength?: number;
  style?: StyleProp<ViewStyle>;
  onSubmitEditing?: () => void;
  accessibilityLabel?: string;
  editable?: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { isRtl } = useLang();
  const textDirection: 'ltr' | 'rtl' = ltr ? 'ltr' : isRtl ? 'rtl' : 'ltr';

  return (
    <View style={style}>
      <AppText weight="semibold" size={12.5} color={tokens.textMuted} style={styles.label}>
        {label}
      </AppText>
      <View
        style={[
          styles.box,
          {
            backgroundColor: tokens.surface2,
            borderColor: tokens.border,
            borderRadius: tokens.radiusControl,
            minHeight: multiline ? 92 : 48,
            alignItems: multiline ? 'flex-start' : 'center',
          },
        ]}
      >
        {icon ? (
          <Ionicons name={icon} size={18} color={tokens.textMuted} style={styles.leadingIcon} />
        ) : null}
        <TextInput
          accessibilityLabel={accessibilityLabel ?? label}
          value={value}
          onChangeText={onChangeText}
          placeholder={hint}
          placeholderTextColor={tokens.textMuted}
          secureTextEntry={secure && secureHidden}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize ?? 'none'}
          autoCorrect={false}
          multiline={multiline}
          maxLength={maxLength}
          editable={editable}
          onSubmitEditing={onSubmitEditing}
          textAlign={textDirection === 'rtl' ? 'right' : 'left'}
          style={[
            styles.input,
            {
              color: tokens.text,
              fontFamily: fonts.regular,
              writingDirection: textDirection,
              textAlign: textDirection === 'rtl' ? 'right' : 'left',
              minHeight: multiline ? 80 : 22,
              paddingTop: multiline ? 10 : 0,
            },
          ]}
        />
        {secure && onToggleSecure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={secureHidden ? 'show password' : 'hide password'}
            onPress={onToggleSecure}
            hitSlop={8}
            style={styles.trailingIcon}
          >
            <Ionicons
              name={secureHidden ? 'eye-outline' : 'eye-off-outline'}
              size={18}
              color={tokens.textMuted}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function ErrorBanner({ message }: { message: string | null }): React.ReactElement | null {
  const { tokens } = useTheme();
  if (!message) return null;
  return (
    <View style={[styles.errorBanner, { backgroundColor: tokens.dangerSoft }]}>
      <AppText weight="semibold" size={13} color={tokens.danger} style={styles.center}>
        {message}
      </AppText>
    </View>
  );
}

export function InfoBanner({
  message,
  tone = 'tint',
}: {
  message: string | null;
  tone?: 'tint' | 'amber' | 'danger';
}): React.ReactElement | null {
  const { tokens } = useTheme();
  if (!message) return null;
  const bg = tone === 'amber' ? tokens.warningSoft : tone === 'danger' ? tokens.dangerSoft : tokens.accentSoft;
  const fg = tone === 'amber' ? (tokens.isDark ? '#fbbf24' : '#92400e') : tone === 'danger' ? tokens.danger : tokens.accentText;
  return (
    <View style={[styles.errorBanner, { backgroundColor: bg }]}>
      <AppText weight="semibold" size={12.5} color={fg} style={styles.center}>
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { paddingHorizontal: 4, paddingBottom: 5 },
  box: {
    flexDirection: 'row',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 0 },
  leadingIcon: { marginHorizontal: 6 },
  trailingIcon: { marginHorizontal: 4 },
  errorBanner: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    marginBottom: 10,
  },
  center: { textAlign: 'center' },
});
