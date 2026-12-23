import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { installNotificationHandler, listenForPushTaps, registerMerchantPush } from '../push';

jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 6 },
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: 'android', data: 'native-fcm-token' })),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));

const native = jest.mocked(Notifications);
const originalOs = Platform.OS;

function api(outcome: { ok: boolean; code: string | null } = { ok: true, code: null }, signedIn = true) {
  return {
    signedIn: jest.fn(async () => signedIn),
    registerMerchantFcmToken: jest.fn(async () => outcome),
    unregisterMerchantFcmToken: jest.fn(async () => true),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
  Constants.expoConfig!.extra!.firebase = { projectId: 'project' };
});
afterAll(() => {
  Platform.OS = originalOs;
});

describe('registerMerchantPush', () => {
  it('sends the native FCM token, after creating the channel the server targets', async () => {
    const client = api();
    expect(await registerMerchantPush(client, 'owner')).toEqual({ ok: true, token: 'native-fcm-token' });
    expect(client.registerMerchantFcmToken).toHaveBeenCalledWith('native-fcm-token', 'android');
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(native.setNotificationChannelAsync.mock.calls[0]?.[0]).toBe('zqr_merchant_alerts');
    expect(native.setNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(
      native.getPermissionsAsync.mock.invocationCallOrder[0]!,
    );
  });

  it('does not touch permissions for a demo session or a role that is not alerted', async () => {
    expect(await registerMerchantPush(api(undefined, false), 'owner')).toMatchObject({ reason: 'not_eligible' });
    expect(await registerMerchantPush(api(), 'waiter')).toMatchObject({ reason: 'not_eligible' });
    expect(native.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('names each failure', async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: 'denied' } as never);
    native.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' } as never);
    expect(await registerMerchantPush(api(), 'owner')).toEqual({ ok: false, reason: 'permission_denied' });
    expect(await registerMerchantPush(api(), 'owner', { prompt: false })).toMatchObject({ reason: 'permission_denied' });
    expect(native.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    native.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);

    native.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('FIS_AUTH_ERROR'));
    expect(await registerMerchantPush(api(), 'owner')).toEqual({ ok: false, reason: 'no_token', detail: 'FIS_AUTH_ERROR' });
    expect(await registerMerchantPush(api({ ok: false, code: 'SHOP_REQUIRED' }), 'owner')).toEqual({
      ok: false,
      reason: 'rejected',
      detail: 'SHOP_REQUIRED',
    });

    Constants.expoConfig!.extra!.firebase = { projectId: '' };
    expect(await registerMerchantPush(api(), 'owner')).toEqual({ ok: false, reason: 'not_configured' });
    Platform.OS = 'ios';
    expect(await registerMerchantPush(api(), 'owner')).toEqual({ ok: false, reason: 'unsupported' });
  });
});

describe('display and taps', () => {
  const response = (identifier: string) =>
    ({ notification: { request: { identifier, content: { data: { type: 'order_new', order_id: identifier } } } } }) as never;

  it('shows a push that arrives while the app is open', async () => {
    installNotificationHandler();
    const handler = native.setNotificationHandler.mock.calls[0]?.[0];
    await expect(handler?.handleNotification({} as never)).resolves.toMatchObject({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
    });
  });

  it('delivers the tap that started the app once, even when it is also an event', () => {
    native.getLastNotificationResponse.mockReturnValueOnce(response('n1'));
    const onTap = jest.fn();
    listenForPushTaps(onTap);
    const emit = native.addNotificationResponseReceivedListener.mock.calls[0]![0];
    emit(response('n1'));
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith({ type: 'order_new', order_id: 'n1' }, 'n1');
    expect(native.clearLastNotificationResponse).toHaveBeenCalled();

    emit(response('n2'));
    expect(onTap).toHaveBeenCalledTimes(2);
  });
});
