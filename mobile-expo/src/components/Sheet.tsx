import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './typography';
import { IconButton } from './buttons';

/**
 * `Sheet` — bottom sheet, 28 top radius, drag handle, safe-area aware.
 * Animates with a slide because RN's Modal gives us `animationType`.
 */
export function Sheet({
  visible,
  onClose,
  title,
  children,
  closeLabel = 'Close',
  maxHeightRatio = 0.85,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  closeLabel?: string;
  maxHeightRatio?: number;
}): React.ReactElement {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdropWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={onClose}
          style={styles.backdrop}
        />
        <View
          style={{
            backgroundColor: tokens.bg,
            borderTopLeftRadius: tokens.radiusSheet,
            borderTopRightRadius: tokens.radiusSheet,
            paddingBottom: Math.max(insets.bottom, 12),
            maxHeight: height * maxHeightRatio,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.border,
          }}
        >
          <View style={styles.handleRow}>
            <View style={[styles.handle, { backgroundColor: tokens.surface3 }]} />
          </View>
          {title ? (
            <View style={styles.titleRow}>
              <AppText weight="bold" size={17} style={styles.title}>
                {title}
              </AppText>
              <IconButton icon="close" onPress={onClose} label={closeLabel} />
            </View>
          ) : null}
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdropWrap: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.35)' },
  handleRow: { alignItems: 'center', paddingTop: 10 },
  handle: { width: 44, height: 5, borderRadius: 999 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  title: { flex: 1 },
  content: { padding: 18, paddingBottom: 28 },
});
