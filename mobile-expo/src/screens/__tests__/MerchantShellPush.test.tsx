import React, { act } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { createRoot } from 'test-renderer';
import { ApiClient, type FetchLike } from '../../api/client';
import { LangProvider } from '../../i18n/LangProvider';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { ShopProvider } from '../../state/ShopContext';
import MerchantShellScreen from '../MerchantShellScreen';

/**
 * The real shell, shop context and API client; only the network and the native
 * module are fake. The fake server applies `server/lib/shopContext.js`: 400 for
 * an ambiguous shop, 403 for a shop the account does not belong to.
 */
let mockClient: ApiClient;
jest.mock('../../api/ApiProvider', () => ({ useApi: () => mockClient }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ canGoBack: () => false }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-notifications', () => {
  const subscription = () => ({ remove: jest.fn() });
  return {
    AndroidImportance: { HIGH: 6 },
    setNotificationChannelAsync: jest.fn(async () => null),
    getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
    requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
    getDevicePushTokenAsync: jest.fn(async () => ({ type: 'android', data: 'native-fcm-token' })),
    addNotificationReceivedListener: jest.fn(subscription),
    addPushTokenListener: jest.fn(subscription),
  };
});

const PUSH_PATH = '/api/shop/notifications/fcm-token';
const originalOs = Platform.OS;
/** what the server ended up storing: token -> shop */
let stored: Map<string, string>;
let refused: number[];

function fakeServer(shops: string[]): FetchLike {
  const reply = (status: number, body: unknown) => ({
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  });
  return async (url, init) => {
    const path = url.replace('https://api.test', '');
    if (path.startsWith('/api/auth/me')) {
      return reply(200, {
        user: {},
        memberships: shops.map((id) => ({ shop_id: id, role: 'owner', active: true, shop: { id, name: id, slug: id } })),
      });
    }
    const wanted = init?.headers?.['x-shop-id'];
    const failure = wanted ? (shops.includes(wanted) ? 0 : 403) : shops.length > 1 ? 400 : 0;
    if (failure) {
      if (path.startsWith(PUSH_PATH)) refused.push(failure);
      return reply(failure, { error: { code: failure === 400 ? 'SHOP_REQUIRED' : 'NO_MEMBERSHIP', message: 'x' } });
    }
    const shop = wanted ?? shops[0]!;
    if (path.startsWith(PUSH_PATH)) {
      if (init?.method === 'DELETE') stored.delete('native-fcm-token');
      else stored.set((JSON.parse(String(init?.body)) as { token: string }).token, shop);
      return reply(init?.method === 'DELETE' ? 200 : 201, {});
    }
    if (path.startsWith('/api/shop/orders')) {
      return reply(200, ['first', 'second'].map((n) => ({
        id: `${shop}_${n}`, status: 'pending', table_number: 1, total: 10, created_at: 1, items: [],
      })));
    }
    return reply(200, {});
  };
}

const navigation = { goBack: jest.fn(), reset: jest.fn(), navigate: jest.fn() };

async function open(shops: string[], { savedShop = null as string | null, push = undefined as unknown } = {}) {
  const data = new Map<string, string>();
  mockClient = new ApiClient({
    store: {
      getItem: async (key) => data.get(key) ?? null,
      setItem: async (key, value) => void data.set(key, value),
      removeItem: async (key) => void data.delete(key),
    },
    fetchImpl: fakeServer(shops),
    baseUrl: 'https://api.test',
    isDev: true,
    allowOfflineDemo: false,
  });
  await mockClient.saveSession({ token: 'session', role: 'owner' });
  if (savedShop) await mockClient.setShopId(savedShop);
  const root = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
  const render = () =>
    act(async () => {
      root.render(
        <LangProvider initialLang="en">
          <ThemeProvider initialMode="light">
            <ShopProvider>
              <MerchantShellScreen
                navigation={navigation as never}
                route={{ key: 'k', name: 'MerchantShell', params: { role: 'owner', push } } as never}
              />
            </ShopProvider>
          </ThemeProvider>
        </LangProvider>,
      );
    });
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
  await render();
  await settle();
  const text = () => {
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === 'string') texts.push(node);
      else (node as { children?: unknown[] | null } | null)?.children?.forEach(walk);
    };
    walk(root.container.toJSON());
    return texts.join('\n');
  };
  const press = async (label: string) => {
    const [button] = root.container.queryAll((node) => node.props.accessibilityLabel === label);
    await act(async () => (button!.props.onClick as (e: unknown) => void)({ stopPropagation: () => {} }));
    await settle();
  };
  return { text, press, unmount: () => act(async () => root.unmount()) };
}

beforeEach(() => {
  jest.clearAllMocks();
  stored = new Map();
  refused = [];
  Platform.OS = 'android';
  Constants.expoConfig!.extra!.firebase = { projectId: 'project' };
});
afterAll(() => {
  Platform.OS = originalOs;
});

it('registers the owner of one shop, even with a shop left over from another account', async () => {
  const view = await open(['shop_a'], { savedShop: 'someone_elses_shop' });
  expect(refused).toEqual([]);
  expect([...stored]).toEqual([['native-fcm-token', 'shop_a']]);
  await view.unmount();
});

it('waits for the owner of two shops to choose, instead of failing once and for all', async () => {
  const view = await open(['shop_a', 'shop_b']);
  expect(refused).toEqual([]);
  expect(stored.size).toBe(0);
  expect(Notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  await view.unmount();
});

it('opens a tapped order: right shop, order first, token moved to that shop', async () => {
  const push = { id: 'n1', orderId: 'shop_b_second', shopId: 'shop_b' };
  const view = await open(['shop_a', 'shop_b'], { savedShop: 'shop_a', push });
  expect(stored.get('native-fcm-token')).toBe('shop_b');
  const shown = view.text();
  expect(shown.indexOf('#shop_b_second')).toBeGreaterThan(-1);
  expect(shown.indexOf('#shop_b_second')).toBeLessThan(shown.indexOf('#shop_b_first'));
  await view.unmount();
});

it('stops the alerts of this device on logout', async () => {
  const view = await open(['shop_a']);
  expect(stored.size).toBe(1);
  await view.press('logout');
  expect(stored.size).toBe(0);
  expect(navigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Home' }] });
  await view.unmount();
});
