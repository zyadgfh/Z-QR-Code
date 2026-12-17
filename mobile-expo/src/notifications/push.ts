import { Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * FCM registration for `platform_admin` only.
 *
 * Requirements a human must supply (nothing here is committed):
 * - an Android Firebase app with package `com.zqrmenu.app` and `com.zqrmenu.admin`
 * - `google-services.json` placed in `mobile-expo/` (gitignored)
 * - FIREBASE_* environment variables for the JS extras
 * - a development build: `expo-notifications` has no push support in Expo Go
 *
 * The endpoint returns 201 on success; anything else is treated as unregistered.
 * It is never called in a demo session and never from the subscriber edition.
 */
export async function registerForPush(api: {
  readRole: () => Promise<string>;
  readToken: () => Promise<string | null>;
  registerPlatformAdminFcmToken: (token: string, platform?: 'android' | 'ios') => Promise<boolean>;
}): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const firebase = (Constants.expoConfig?.extra as { firebase?: { projectId?: string } } | undefined)?.firebase;
  if (!firebase?.projectId) return false;

  try {
    const Notifications = await import('expo-notifications');
    const Device = await import('expo-device');

    if (!Device.isDevice) return false;
    const role = await api.readRole();
    if (role !== 'platform_admin') return false;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('zqr_admin_alerts', {
        name: 'Platform alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#007aff',
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return false;

    const token = await Notifications.getDevicePushTokenAsync();
    if (!token?.data) return false;
    return api.registerPlatformAdminFcmToken(String(token.data), Platform.OS === 'ios' ? 'ios' : 'android');
  } catch {
    // missing native module or Firebase configuration
    return false;
  }
}

/** الأدوار التي تستقبل تنبيهات الطلبات على الموبايل — نفس قائمة الخادم (المالك والكاشير فقط) */
export const MERCHANT_PUSH_ROLES = ['owner', 'cashier'];

/**
 * تسجيل توكن FCM لتطبيق التاجر (المالك والكاشير).
 *
 * يعيد التوكن المسجَّل حتى تلغيه الشاشة عند تسجيل الخروج، أو null إن لم يكن
 * الدور مؤهلًا أو رُفض الإذن أو غاب إعداد Firebase.
 */
export async function registerMerchantPush(
  api: {
    registerMerchantFcmToken: (token: string, platform?: 'android' | 'ios') => Promise<boolean>;
  },
  role: string,
): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  if (!MERCHANT_PUSH_ROLES.includes(role)) return null;
  const firebase = (Constants.expoConfig?.extra as { firebase?: { projectId?: string } } | undefined)?.firebase;
  if (!firebase?.projectId) return null;

  try {
    const Notifications = await import('expo-notifications');
    const Device = await import('expo-device');

    if (!Device.isDevice) return null;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('zqr_merchant_alerts', {
        name: 'Order alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#007aff',
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return null;

    const token = await Notifications.getDevicePushTokenAsync();
    if (!token?.data) return null;
    const value = String(token.data);
    const ok = await api.registerMerchantFcmToken(value, Platform.OS === 'ios' ? 'ios' : 'android');
    return ok ? value : null;
  } catch {
    // missing native module or Firebase configuration
    return null;
  }
}

export function listenForForegroundPush(
  onAlert: (title: string, body: string) => void,
): { remove: () => void } | null {
  if (Platform.OS === 'web') return null;
  try {
    // required lazily so the web bundle never touches the native module
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
      const title = notification.request.content.title ?? '';
      const body = notification.request.content.body ?? '';
      onAlert(title, body);
    });
    return subscription;
  } catch {
    return null;
  }
}
