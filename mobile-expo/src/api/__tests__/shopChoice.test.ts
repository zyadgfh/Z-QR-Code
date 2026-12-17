import { ApiClient, STORAGE_KEYS, type FetchLike, type KeyValueStore } from '../client';
import {
  activeMemberships,
  mapMembership,
  needsShopPicker,
  resolveShopChoice,
  type ShopMembership,
} from '../shopChoice';

class Store implements KeyValueStore {
  readonly map = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }
}

interface Call {
  url: string;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
}

function fakeFetch(
  respond: (call: Call) => { status: number; body?: unknown },
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = { url, init };
    calls.push(call);
    const result = respond(call);
    return {
      status: result.status,
      text: async () => (result.body === undefined ? '' : JSON.stringify(result.body)),
      json: async () => result.body,
    };
  };
  return { fetch, calls };
}

const base = 'https://api.test';

function makeClient(fetch: FetchLike, store = new Store()): ApiClient {
  return new ApiClient({ store, fetchImpl: fetch, baseUrl: base, isDev: true, allowOfflineDemo: false });
}

const membership = (
  shopId: string,
  name: string,
  active = true,
): ShopMembership => ({
  shop_id: shopId,
  role: 'owner',
  active,
  branch_id: null,
  display_name: null,
  shop: { id: shopId, slug: name, name, currency: 'EGP' },
});

const twoShops = [membership('shop_a', 'nile'), membership('shop_b', 'burger')];

describe('membership mapping', () => {
  it('keeps the fields the picker needs and drops entries without a shop', () => {
    const mapped = mapMembership({
      shop_id: 'shop_a',
      role: 'cashier',
      active: true,
      branch_id: 'br_1',
      shop: { id: 'shop_a', slug: 'nile', name: 'Nile', currency: 'EGP' },
    });
    expect(mapped).toMatchObject({ shop_id: 'shop_a', role: 'cashier', branch_id: 'br_1' });
    expect(mapped?.shop?.name).toBe('Nile');
    expect(mapMembership({ role: 'owner' })).toBeNull();
    expect(mapMembership(null)).toBeNull();
  });

  it('treats a missing active flag as active and keeps a suspended one out', () => {
    expect(mapMembership({ shop_id: 's1' })?.active).toBe(true);
    expect(mapMembership({ shop_id: 's1', active: false })?.active).toBe(false);
    expect(activeMemberships([membership('a', 'a'), membership('b', 'b', false)])).toHaveLength(1);
  });
});

describe('shop choice rules', () => {
  it('never invents a choice for a multi-shop account', () => {
    expect(resolveShopChoice(twoShops, null)).toBeNull();
    expect(needsShopPicker(twoShops, null)).toBe(true);
  });

  it('keeps a saved choice that is still an active membership', () => {
    expect(resolveShopChoice(twoShops, 'shop_b')).toBe('shop_b');
    expect(needsShopPicker(twoShops, 'shop_b')).toBe(false);
  });

  it('drops a saved choice that is no longer active', () => {
    const list = [membership('shop_a', 'nile'), membership('shop_b', 'burger', false)];
    expect(resolveShopChoice(list, 'shop_b')).toBe('shop_a');
  });

  it('auto-selects the only shop and never asks for it', () => {
    const one = [membership('shop_a', 'nile')];
    expect(resolveShopChoice(one, null)).toBe('shop_a');
    expect(needsShopPicker(one, null)).toBe(false);
  });

  it('returns nothing when every membership is suspended', () => {
    expect(resolveShopChoice([membership('shop_a', 'nile', false)], 'shop_a')).toBeNull();
    expect(needsShopPicker([membership('shop_a', 'nile', false)], null)).toBe(false);
  });
});

describe('x-shop-id header', () => {
  it('is sent on shop-scoped requests once a shop is chosen', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: [] }));
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    const client = makeClient(fetch, store);
    await client.setShopId('shop_b');

    await client.fetchMerchantOrders();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${base}/api/shop/orders`);
    expect(calls[0]?.init?.headers?.['x-shop-id']).toBe('shop_b');
  });

  it('is not sent when no shop is chosen, so a single-shop owner keeps working', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: [] }));
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    const client = makeClient(fetch, store);

    await client.fetchMerchantOrders();

    expect(calls[0]?.init?.headers?.['x-shop-id']).toBeUndefined();
  });

  it('never rides on an account-level call like /api/auth/me', async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url.endsWith('/api/auth/me')
        ? { status: 200, body: { memberships: [] } }
        : { status: 200, body: {} },
    );
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    const client = makeClient(fetch, store);
    await client.setShopId('shop_b');

    await client.fetchMemberships();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${base}/api/auth/me`);
    expect(calls[0]?.init?.headers?.['x-shop-id']).toBeUndefined();
  });
});

describe('resolving the shop after sign-in', () => {
  const meBody = (memberships: unknown[]) => ({ status: 200, body: { user: { id: 'u1' }, memberships } });

  it('stores the only membership without asking', async () => {
    const { fetch } = fakeFetch(() => meBody([{ shop_id: 'shop_a', role: 'owner', shop: { id: 'shop_a', name: 'Nile', slug: 'nile' } }]));
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    const client = makeClient(fetch, store);

    expect(await client.resolveShopId()).toBe('shop_a');
    expect(await store.getItem(STORAGE_KEYS.shopId)).toBe('shop_a');
  });

  it('asks instead of guessing when the account has two shops', async () => {
    const { fetch } = fakeFetch(() =>
      meBody([
        { shop_id: 'shop_a', role: 'owner', shop: { id: 'shop_a', name: 'Nile', slug: 'nile' } },
        { shop_id: 'shop_b', role: 'owner', shop: { id: 'shop_b', name: 'Burger', slug: 'burger' } },
      ]),
    );
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    await store.setItem(STORAGE_KEYS.shopId, 'shop_a');
    const client = makeClient(fetch, store);

    // a saved choice is honoured, not overwritten by "the first membership"
    expect(await client.resolveShopId()).toBe('shop_a');

    const fresh = new Store();
    await fresh.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    const noChoice = makeClient(fetch, fresh);
    expect(await noChoice.resolveShopId()).toBeNull();
    expect(await fresh.getItem(STORAGE_KEYS.shopId)).toBeNull();
  });

  it('keeps the device choice when the membership read fails', async () => {
    const { fetch } = fakeFetch(() => ({ status: 500, body: { error: { code: 'SERVER_ERROR' } } }));
    const store = new Store();
    await store.setItem(STORAGE_KEYS.token, 'jwt-real-token');
    await store.setItem(STORAGE_KEYS.shopId, 'shop_a');
    const client = makeClient(fetch, store);

    expect(await client.resolveShopId()).toBe('shop_a');
    expect(await store.getItem(STORAGE_KEYS.shopId)).toBe('shop_a');
  });

  it('does not touch the saved choice before sign-in', async () => {
    const { fetch, calls } = fakeFetch(() => meBody([]));
    const store = new Store();
    await store.setItem(STORAGE_KEYS.shopId, 'shop_a');
    const client = makeClient(fetch, store);

    expect(await client.resolveShopId()).toBe('shop_a');
    expect(calls).toHaveLength(0);
    expect(await store.getItem(STORAGE_KEYS.shopId)).toBe('shop_a');
  });
});
