import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

/**
 * `Rating` — the Flutter `PebbleRating`: five pebbles that fill to the chosen
 * value. Drawn shapes, no star glyph characters.
 */
export function Rating({
  value,
  onChanged,
  size = 30,
  readOnly = false,
}: {
  value: number;
  onChanged?: (value: number) => void;
  size?: number;
  readOnly?: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <View style={styles.row}>
      {[1, 2, 3, 4, 5].map((slot) => {
        const filled = slot <= value;
        const pebble = (
          <View
            style={[
              styles.pebble,
              {
                width: size,
                height: size * 0.82,
                backgroundColor: filled ? tokens.tint : tokens.surface3,
                borderColor: filled ? tokens.tint : tokens.border,
                borderTopLeftRadius: size,
                borderTopRightRadius: size * 0.6,
                borderBottomLeftRadius: size * 0.6,
                borderBottomRightRadius: size,
              },
            ]}
          />
        );
        if (readOnly || !onChanged) return <View key={slot}>{pebble}</View>;
        return (
          <Pressable
            key={slot}
            accessibilityRole="button"
            accessibilityLabel={`${slot}`}
            accessibilityState={{ selected: filled }}
            onPress={() => onChanged(slot)}
            hitSlop={4}
          >
            {pebble}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  pebble: { borderWidth: 1 },
});
