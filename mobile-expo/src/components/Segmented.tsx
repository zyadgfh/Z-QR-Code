import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { AppText } from './typography';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export interface SegmentItem<T extends string | number> {
  value: T;
  label: string;
  icon?: IconName;
}

/**
 * `Segmented` — the Flutter `LiquidSegmented`: a pill track with a sliding
 * selected thumb. Selection is keyboard and screen-reader reachable through the
 * button role and selected state.
 */
export function Segmented<T extends string | number>({
  value,
  items,
  onChanged,
  style,
  stretch = false,
  scroll = false,
}: {
  value: T;
  items: SegmentItem<T>[];
  onChanged: (value: T) => void;
  style?: StyleProp<ViewStyle>;
  stretch?: boolean;
  /** render the track inside a horizontal scroller (long tab bars) */
  scroll?: boolean;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { isRtl } = useLang();
  const [trackWidth, setTrackWidth] = useState(0);

  const index = useMemo(
    () => Math.max(0, items.findIndex((item) => item.value === value)),
    [items, value],
  );
  const padding = 4;
  const usable = Math.max(0, trackWidth - padding * 2);
  const itemWidth = items.length > 0 ? usable / items.length : 0;

  const track = (
    <View
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      style={[
        styles.track,
        {
          backgroundColor: tokens.surface2,
          borderColor: tokens.border,
          // In Arabic the first segment is the rightmost one, exactly like the
          // Flutter row under a RTL `Directionality`.
          flexDirection: isRtl ? 'row-reverse' : 'row',
        },
        stretch && styles.stretch,
        style,
      ]}
    >
      {itemWidth > 0 ? (
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              backgroundColor: tokens.surface,
              shadowColor: tokens.shadow.color,
              width: itemWidth,
              // Physical placement, mirroring the Flutter `offsetLeft`: the
              // logical `start` property is not honoured by react-native-web, so
              // the thumb is positioned from left/right explicitly.
              left: isRtl ? padding + usable - itemWidth * (index + 1) : padding + itemWidth * index,
            },
          ]}
        />
      ) : null}
      {items.map((item) => {
        const active = item.value === value;
        return (
          <Pressable
            key={String(item.value)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChanged(item.value)}
            style={[styles.item, stretch && styles.itemStretch]}
          >
            {item.icon ? (
              <Ionicons
                name={item.icon}
                size={14}
                color={active ? tokens.accentText : tokens.textMuted}
                style={styles.itemIcon}
              />
            ) : null}
            <AppText
              weight="bold"
              size={12.5}
              color={active ? tokens.accentText : tokens.textMuted}
              numberOfLines={1}
            >
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );

  // A segmented control is a single row of pills; inside a horizontal
  // `ScrollView` it has to be allowed to grow past the viewport width instead of
  // being squeezed into it.
  if (scroll) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {track}
      </ScrollView>
    );
  }
  return track;
}

const styles = StyleSheet.create({
  scrollContent: { flexGrow: 1 },
  track: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    position: 'relative',
  },
  stretch: { alignSelf: 'stretch' },
  thumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    borderRadius: 999,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    // The Flutter `LiquidSegmented` allocates the full cell width to the label,
    // so the tab titles stay readable on a 5-tab bar.
    paddingHorizontal: 2,
    paddingVertical: 7,
    zIndex: 1,
    flex: 1,
    // CSS flex items default to `min-width: auto`, which stops the cell from
    // shrinking below its label and pushes the track wider than the screen.
    minWidth: 0,
  },
  itemStretch: { flex: 1 },
  itemIcon: { marginHorizontal: 3 },
});
