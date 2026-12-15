import React, { useCallback, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useTheme } from '../theme/ThemeProvider';
import { useLang } from '../i18n/LangProvider';
import { parseQrUrl, type ParsedQr } from '../navigation/linking';
import { Sheet } from './Sheet';
import { BtnTint, BtnPlain } from './buttons';
import { AppText, Muted } from './typography';

/**
 * Camera sheet with a live preview. A detected code goes through `parseQrUrl`,
 * the same parser the deep-link handler uses, so both land on the same screen
 * with the same slug and table.
 *
 * Camera permission is requested on first use. Denial shows an explanatory
 * state instead of a blank preview. Barcode scanning is unreliable inside Expo
 * Go on Android; a development build is the supported path.
 */
export function QrScannerSheet({
  visible,
  onClose,
  onScanned,
}: {
  visible: boolean;
  onClose: () => void;
  onScanned: (result: ParsedQr) => void;
}): React.ReactElement {
  const { tokens } = useTheme();
  const { strings, lang } = useLang();
  const [permission, requestPermission] = useCameraPermissions();
  const [handled, setHandled] = useState(false);
  const [manual, setManual] = useState<ParsedQr | null>(null);

  const handleBarcode = useCallback(
    (result: BarcodeScanningResult) => {
      if (handled) return;
      const parsed = parseQrUrl(result.data ?? '');
      if (!parsed) return;
      setHandled(true);
      onScanned(parsed);
      setTimeout(() => setHandled(false), 1200);
    },
    [handled, onScanned],
  );

  const close = (): void => {
    setManual(null);
    onClose();
  };

  const body = (): React.ReactElement => {
    if (Platform.OS === 'web') {
      return (
        <View style={styles.notice}>
          <AppText weight="bold" size={15}>
            {lang === 'ar' ? 'الماسح يعمل على الأندرويد فقط' : 'The scanner runs on Android only'}
          </AppText>
          <Muted style={styles.center}>
            {lang === 'ar'
              ? 'افتح رابط الطاولة مباشرة على الويب، أو استخدم شاشة الدخول بالمعرّف.'
              : 'Open the table URL directly on the web, or type the shop slug on the home screen.'}
          </Muted>
        </View>
      );
    }
    if (!permission) {
      return (
        <View style={styles.notice}>
          <Muted style={styles.center}>{strings.loading}</Muted>
        </View>
      );
    }
    if (!permission.granted) {
      return (
        <View style={styles.notice}>
          <AppText weight="bold" size={15} style={styles.center}>
            {lang === 'ar' ? 'يحتاج الماسح إذن الكاميرا' : 'The scanner needs camera access'}
          </AppText>
          <Muted style={styles.center}>
            {lang === 'ar'
              ? 'يُطلب الإذن فقط عند فتح الماسح، ولا يُستخدم في أي مكان آخر في التطبيق.'
              : 'Permission is requested only when the scanner opens and is never used elsewhere.'}
          </Muted>
          <BtnTint
            label={lang === 'ar' ? 'السماح بالكاميرا' : 'Allow camera'}
            onPress={() => void requestPermission()}
          />
          <BtnPlain
            label={lang === 'ar' ? 'فتح منيو كافيه النيل' : 'Open the Nile Cafe menu'}
            onPress={() => onScanned({ slug: 'nile-cafe', table: null })}
          />
        </View>
      );
    }
    return (
      <View style={styles.cameraWrap}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handled ? undefined : handleBarcode}
        />
        <View style={[styles.reticle, { borderColor: tokens.tint }]} />
        <AppText weight="semibold" size={12.5} color="#ffffff" style={styles.cameraHint}>
          {lang === 'ar'
            ? 'وجّه الكاميرا نحو رمز QR المطبوع على طاولة المطعم'
            : 'Point your camera at the printed table QR code'}
        </AppText>
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={close}
      title={strings.scanQr}
      closeLabel={strings.close}
      maxHeightRatio={0.82}
    >
      {manual ? null : body()}
      {manual ? (
        <View style={styles.notice}>
          <Muted style={styles.center}>
            {lang === 'ar' ? 'تمت قراءة رمز الطاولة' : 'Table code read'}
          </Muted>
          <BtnTint label={strings.openMenu} onPress={() => onScanned(manual)} />
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  cameraWrap: { height: 380, borderRadius: 24, overflow: 'hidden', backgroundColor: '#000000' },
  reticle: {
    position: 'absolute',
    top: '22%',
    left: '18%',
    right: '18%',
    bottom: '22%',
    borderWidth: 3,
    borderRadius: 24,
  },
  cameraHint: {
    position: 'absolute',
    bottom: 14,
    left: 16,
    right: 16,
    textAlign: 'center',
  },
  notice: { paddingVertical: 18, gap: 12, alignItems: 'stretch' },
  center: { textAlign: 'center' },
});
