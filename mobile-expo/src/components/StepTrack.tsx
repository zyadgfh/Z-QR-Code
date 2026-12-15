import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { AppText } from './typography';

/** `StepTrack` — three step order progress, RTL aware through flex order. */
export function StepTrack({ activeStep }: { activeStep: 0 | 1 | 2 }): React.ReactElement {
  const { tokens } = useTheme();
  const { strings } = useLang();
  return (
    <View style={styles.wrap}>
      <View style={styles.trackRow}>
        {strings.orderSteps.map((label, index) => {
          const done = index <= activeStep;
          return (
            <React.Fragment key={label}>
              {index > 0 ? (
                <View
                  style={[
                    styles.connector,
                    { backgroundColor: index <= activeStep ? tokens.tint : tokens.border },
                  ]}
                />
              ) : null}
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: done ? tokens.tint : tokens.surface2,
                    borderColor: done ? tokens.tint : tokens.border,
                  },
                ]}
              >
                <AppText weight="bold" size={11} color={done ? tokens.onTint : tokens.textMuted}>
                  {index + 1}
                </AppText>
              </View>
            </React.Fragment>
          );
        })}
      </View>
      <View style={styles.labelRow}>
        {strings.orderSteps.map((label, index) => (
          <AppText
            key={label}
            weight={index === activeStep ? 'bold' : 'medium'}
            size={11.5}
            color={index <= activeStep ? tokens.accentText : tokens.textMuted}
            style={styles.label}
            numberOfLines={1}
          >
            {label}
          </AppText>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  trackRow: { flexDirection: 'row', alignItems: 'center' },
  dot: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connector: { flex: 1, height: 2, marginHorizontal: 6 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { flex: 1, textAlign: 'center' },
});
