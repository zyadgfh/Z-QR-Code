import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { IconButton } from './buttons';
import { AppText } from './typography';

type ThemeMode = 'system' | 'light' | 'dark';

const themeIconFor = (mode: ThemeMode): 'sunny-outline' | 'moon-outline' | 'contrast-outline' =>
  mode === 'light' ? 'sunny-outline' : mode === 'dark' ? 'moon-outline' : 'contrast-outline';

/** Shared header: back arrow, title, language toggle and the theme cycle. */
export function AppHeader({
  title,
  subtitle,
  showBack = false,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  right?: React.ReactNode;
}): React.ReactElement {
  const { tokens, mode, cycleMode } = useTheme();
  const { strings, lang, toggleLang } = useLang();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: insets.top + 8,
          backgroundColor: tokens.bg,
          borderBottomColor: tokens.separator,
        },
      ]}
    >
      <View style={styles.side}>
        {showBack ? (
          <IconButton
            icon="chevron-back"
            label={lang === 'ar' ? 'رجوع' : 'Back'}
            onPress={onBack ?? (() => navigation.goBack())}
          />
        ) : null}
      </View>
      <View style={styles.center}>
        <AppText weight="bold" size={17} numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText size={11.5} color={tokens.textMuted} numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <View style={[styles.side, styles.endSide]}>
        {right}
        <IconButton
          icon={themeIconFor(mode)}
          label={strings.settings}
          onPress={cycleMode}
          color={tokens.text2}
        />
        <AppText
          weight="bold"
          size={12.5}
          color={tokens.accentText}
          onPress={toggleLang}
          accessibilityRole="button"
          style={styles.langToggle}
        >
          {lang === 'ar' ? 'EN' : 'عربي'}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  side: { flexDirection: 'row', alignItems: 'center', minWidth: 92 },
  endSide: { justifyContent: 'flex-end' },
  center: { flex: 1, alignItems: 'center' },
  langToggle: { paddingHorizontal: 8, paddingVertical: 6 },
});
