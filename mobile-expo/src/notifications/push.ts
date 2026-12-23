import { Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * Native FCM registration and notification events.
 *
 * The server sends through firebase-admin, so what it needs is the *native* FCM
 * registration token from `getDevicePushTokenAsync()`. An Expo push token
 * (`ExponentPushToken[...]`) would be refused by it, and the FCM service account
 * key that EAS can store is only for sending through Expo's own push service.
 *
 * What a build needs:
 * - `google-services.json` (committed) holding the edition's package name
 * - a real build: `expo-notifications` has no remote push in Expo Go
 *
 * iOS returns an APNs token here, which firebase-admin cannot send to, so iOS
 * reports `unsupported` instead of storing a token that can never be reached.
 */

/** Must match the channel ids in the server's two notification services. */
export const MERCHANT_CHANNEL = 'zqr_merchant_alerts';
export const ADMIN_CHANNEL = 'zqr_admin_alerts';

/** الأدوار التي تستقبل تنبيهات الطلبات على الموبايل — نفس قائمة الخادم (المالك والكاشير فقط) */
export const MERCHANT_PUSH_ROLES = ['owner', 'cashier'];

export type PushFailureReason =
  /** web, iOS or an emulator */
  | 'unsupported'
  /** demo session, signed out, or a role the server does not alert */
  | 'not_eligible'
  /** the build carries no Firebase project */
  | 'not_configured'
  | 'permission_denied'
  /** Firebase refused or could not produce a device token */
  | 'no_token'
  /** the token exists but our server did not store it */
  | 'rejected';

export type PushResult =
  | { ok: true; token: string }
  | { ok: false; reason: PushFailureReason; detail?: string };

export interface RegisterOutcome {
  ok: boolean;
  /** server error code, or `HTTP_<status>` / `NETWORK` */
  code: string | null;
}

type DeviceToken = { ok: true; token: string } | Extract<PushResult, { ok: false }>;

function firebaseProjectId(): string {
  const extra = Constants.expoConfig?.extra as { firebase?: { projectId?: string } } | undefined;
  return extra?.firebase?.projectId ?? '';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Required lazily so the web bundle never touches the native module. */
function nativeNotifications(): typeof import('expo-notifications') | null {
  if (Platform.OS === 'web') return null;
  try {
    return require('expo-notifications') as typeof import('expo-notifications');
  } catch {
    return null;
  }
}

async function obtainDeviceToken(
  channel: { id: string; name: string },
  prompt: boolean,
): Promise<DeviceToken> {
  if (Platform.OS !== 'android') return { ok: false, reason: 'unsupported' };
  if (!firebaseProjectId()) return { ok: false, reason: 'not_configured' };
  try {
    const Notifications = nativeNotifications();
    const Device = require('expo-device') as typeof import('expo-device');
    if (!Notifications || !Device.isDevice) return { ok: false, reason: 'unsupported' };

    // The channel comes first: Android 13 shows no permission prompt without one,
    // and a push for a missing channel lands in a silent fallback channel.
    await Notifications.setNotificationChannelAsync(channel.id, {
      name: channel.name,
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#007aff',
    });

    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && prompt) {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== 'granted') return { ok: false, reason: 'permission_denied' };

    const token = await Notifications.getDevicePushTokenAsync();
    if (!token?.data) return { ok: false, reason: 'no_token' };
    return { ok: true, token: String(token.data) };
  } catch (error) {
    // e.g. FIS_AUTH_ERROR, SERVICE_NOT_AVAILABLE, missing Play services
    return { ok: false, reason: 'no_token', detail: messageOf(error) };
  }
}

/** Platform admin registration. Never from a demo session. */
export async function registerForPush(api: {
  readRole: () => Promise<string>;
  registerPlatformAdminFcmToken: (token: string, platform?: 'android' | 'ios') => Promise<boolean>;
}): Promise<boolean> {
  if ((await api.readRole()) !== 'platform_admin') return false;
  const device = await obtainDeviceToken({ id: ADMIN_CHANNEL, name: 'Platform alerts' }, true);
  if (!device.ok) return false;
  return api.registerPlatformAdminFcmToken(device.token, 'android');
}

export interface MerchantPushApi {
  signedIn: () => Promise<boolean>;
  registerMerchantFcmToken: (token: string, platform?: 'android' | 'ios') => Promise<RegisterOutcome>;
  unregisterMerchantFcmToken: (token: string) => Promise<boolean>;
}

/** Sends a token we already hold to the server (first registration and rotation). */
export async function submitMerchantToken(api: MerchantPushApi, token: string): Promise<PushResult> {
  const saved = await api.registerMerchantFcmToken(token, 'android');
  if (saved.ok) return { ok: true, token };
  return { ok: false, reason: 'rejected', ...(saved.code ? { detail: saved.code } : {}) };
}

/**
 * تسجيل توكن FCM لتطبيق التاجر (المالك والكاشير)، أو سبب واضح لعدم التسجيل.
 *
 * `prompt: false` for a silent retry: asking again on every return to the app
 * would reopen the permission dialog each time the user dismisses it.
 */
export async function registerMerchantPush(
  api: MerchantPushApi,
  role: string,
  { prompt = true }: { prompt?: boolean } = {},
): Promise<PushResult> {
  if (!MERCHANT_PUSH_ROLES.includes(role) || !(await api.signedIn())) {
    return { ok: false, reason: 'not_eligible' };
  }
  const device = await obtainDeviceToken({ id: MERCHANT_CHANNEL, name: 'Order alerts' }, prompt);
  if (!device.ok) return device;
  return submitMerchantToken(api, device.token);
}

type Subscription = { remove: () => void };

/** Shows a push that arrives while the app is open. Installed once, at app start. */
export function installNotificationHandler(): void {
  nativeNotifications()?.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export function listenForForegroundPush(onAlert: (title: string, body: string) => void): Subscription | null {
  return (
    nativeNotifications()?.addNotificationReceivedListener((notification) => {
      onAlert(notification.request.content.title ?? '', notification.request.content.body ?? '');
    }) ?? null
  );
}

/**
 * FCM can replace the token at any time. Do not call `getDevicePushTokenAsync()`
 * from the callback: that call emits this same event.
 */
export function listenForTokenRotation(onToken: (token: string) => void): Subscription | null {
  return (
    nativeNotifications()?.addPushTokenListener((token) => {
      if (token?.data) onToken(String(token.data));
    }) ?? null
  );
}

/**
 * Taps, including the one that started the app. Android can report that one both
 * as the stored last response and as an event, so taps are deduplicated by id.
 */
export function listenForPushTaps(onTap: (data: unknown, id: string) => void): Subscription | null {
  const Notifications = nativeNotifications();
  if (!Notifications) return null;
  const seen = new Set<string>();
  const deliver = (response: import('expo-notifications').NotificationResponse): void => {
    const { identifier, content } = response.notification.request;
    if (identifier && seen.has(identifier)) return;
    if (identifier) seen.add(identifier);
    // Consumed: otherwise the next launch would replay an old tap.
    Notifications.clearLastNotificationResponse();
    onTap(content.data, identifier || String(Date.now()));
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(deliver);
  const initial = Notifications.getLastNotificationResponse();
  if (initial) deliver(initial);
  return subscription;
}
