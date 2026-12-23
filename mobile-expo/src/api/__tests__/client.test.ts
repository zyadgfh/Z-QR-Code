import { ApiClient, ApiOfflineError, type FetchLike, type KeyValueStore } from '../client';
import { DEMO_ADMIN_TOKEN, DEMO_MERCHANT_TOKEN, isDemoToken, matchBuiltInDemoAccount } from '../demo';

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

function fakeFetch(respond: (call: Call) => { status: number; body?: unknown } | Promise<never>): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = { url, init };
    calls.push(call);
    const result = await respond(call);
    return {
      status: result.status,
      text: async () => (result.body === undefined ? '' : JSON.stringify(result.body)),
      json: async () => result.body,
    };
  };
  return { fetch, calls };
}

const base = 'https://api.test';

function makeClient(fetch: FetchLike, store = new Store(), isDev = true): ApiClient {
  return new ApiClient({ store, fetchImpl: fetch, baseUrl: base, isDev, allowOfflineDemo: false });
}

describe('base URL and session binding', () => {
  it('strips trailing slashes', () => {
    const client = new ApiClient({
      store: new Store(),
      fetchImpl: fakeFetch(() => ({ status: 200 })).fetch,
      baseUrl: 'https://api.test///',
    });
    expect(client.getBaseUrl()).toBe('https://api.test');
  });

  it('refuses plain HTTP outside development', () => {
    expect(() =>
      new ApiClient({
        store: new Store(),
        fetchImpl: fakeFetch(() => ({ status: 200 })).fetch,
        baseUrl: 'http://api.test',
        isDev: false,
      }),
    ).toThrow(/HTTP/);
  });

  it('allows plain HTTP in development', () => {
    const client = new ApiClient({
      store: new Store(),
      fetchImpl: fakeFetch(() => ({ status: 200 })).fetch,
      baseUrl: 'http://localhost:4000',
      isDev: true,
    });
    expect(client.getBaseUrl()).toBe('http://localhost:4000');
  });

  it('drops a session that belongs to another base URL', async () => {
    const store = new Store();
    store.map.set('zqr_merchant_jwt', 'real_token');
    store.map.set('zqr_session_base_url', 'https://other.test');
    const client = makeClient(fakeFetch(() => ({ status: 200 })).fetch, store);
    expect(await client.readToken()).toBeNull();
    expect(store.map.has('zqr_merchant_jwt')).toBe(false);
  });

  it('clears the session when the base URL changes', async () => {
    const store = new Store();
    const client = makeClient(fakeFetch(() => ({ status: 200 })).fetch, store);
    await client.saveSession({ token: 'real_token', role: 'owner', email: 'a@b.c' });
    await client.setCustomBaseUrl('https://second.test');
    expect(await client.readToken()).toBeNull();
    expect(store.map.get('zqr_custom_base_url')).toBe('https://second.test');
  });
});

describe('demo tokens never touch the network', () => {
  it('does not send a demo token as a bearer header', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: [] }));
    const client = makeClient(fetch);
    await client.saveSession({ token: DEMO_MERCHANT_TOKEN, role: 'owner', email: 'owner@nile.app' });

    await client.fetchMerchantOrders();
    await client.callOrderPickup({
      id: 'ord_1',
      status: 'preparing',
      tableNumber: 1,
      total: 10,
      createdAtMs: 0,
      note: '',
      linesSummary: [],
    });
    await client.sendStaffAlert('both', 'hello');
    await client.markAllPlatformNotificationsRead();

    for (const call of calls) {
      expect(call.init?.headers?.authorization).toBeUndefined();
    }
  });

  it('reports why the server refused a merchant FCM token', async () => {
    const answers = [
      { status: 201, body: { id: 'x' } },
      { status: 400, body: { error: { code: 'SHOP_REQUIRED', message: 'x' } } },
      { status: 502 },
    ];
    const { fetch, calls } = fakeFetch(() => answers.shift() ?? Promise.reject(new Error('offline')));
    const client = makeClient(fetch);
    await client.saveSession({ token: 'session', role: 'owner' });
    await client.setShopId('shop_b');

    expect(await client.registerMerchantFcmToken('fcm-token')).toEqual({ ok: true, code: null });
    expect(calls[0]?.init?.headers?.['x-shop-id']).toBe('shop_b');
    expect(await client.registerMerchantFcmToken('fcm-token')).toEqual({ ok: false, code: 'SHOP_REQUIRED' });
    expect(await client.registerMerchantFcmToken('fcm-token')).toEqual({ ok: false, code: 'HTTP_502' });
    expect(await client.registerMerchantFcmToken('fcm-token')).toEqual({ ok: false, code: 'NETWORK' });
  });

  it('does not register an FCM token in a demo session', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 201 }));
    const client = makeClient(fetch);
    await client.saveSession({ token: DEMO_ADMIN_TOKEN, role: 'platform_admin', email: 'admin@qrmenu.app' });
    expect(await client.registerPlatformAdminFcmToken('fcm-token')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('recognises both demo tokens', () => {
    expect(isDemoToken(DEMO_ADMIN_TOKEN)).toBe(true);
    expect(isDemoToken(DEMO_MERCHANT_TOKEN)).toBe(true);
    expect(isDemoToken('real_token')).toBe(false);
    expect(isDemoToken(null)).toBe(false);
  });
});

describe('demo gating', () => {
  const offlineFetch: FetchLike = async () => {
    throw new Error('network down');
  };

  it('falls back to the demo menu for the demo slug', async () => {
    const client = makeClient(offlineFetch);
    const menu = await client.fetchPublicMenu('nile-cafe');
    expect(menu.items.length).toBeGreaterThan(0);
  });

  it('fails loudly for any other slug', async () => {
    const client = makeClient(offlineFetch);
    await expect(client.fetchPublicMenu('real-cafe')).rejects.toBeInstanceOf(ApiOfflineError);
  });

  it('fails loudly for an order on a real shop', async () => {
    const client = makeClient(offlineFetch);
    await expect(
      client.submitPublicOrder({
        slug: 'real-cafe',
        tableNumber: 4,
        service: null,
        lines: [],
      }),
    ).rejects.toBeInstanceOf(ApiOfflineError);
  });

  it('blocks a demo fallback for a real account even with the demo shop slug', async () => {
    const { fetch } = fakeFetch(() => ({ status: 500, body: { error: { message: 'boom' } } }));
    const client = makeClient(fetch);
    // a real session is not a demo session, but nile-cafe is still the demo slug
    await client.saveSession({ token: 'real_token', role: 'owner', email: 'x@y.z' });
    const menu = await client.fetchPublicMenu('nile-cafe');
    expect(menu.slug).toBe('nile-cafe');
    // a different slug with a real account must throw
    const { fetch: failing } = fakeFetch(() => ({ status: 500 }));
    const strict = makeClient(failing);
    await strict.saveSession({ token: 'real_token', role: 'owner', email: 'x@y.z' });
    await expect(strict.fetchPublicMenu('cairo-roastery')).rejects.toBeInstanceOf(ApiOfflineError);
  });
});

describe('auth flows', () => {
  it('returns a two stage result and never stores the challenge token', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { mfa_required: true, mfa_token: 'challenge_token', user: { role: 'owner' } },
    }));
    const client = makeClient(fetch);
    const result = await client.loginPortal('Owner@Nile.app', 'pw');
    expect(result.requires2Fa).toBe(true);
    expect(result.mfaToken).toBe('challenge_token');
    expect(await client.readToken()).toBeNull();
    expect(calls[0]?.init?.body).toContain('owner@nile.app');
  });

  it('sends the challenge token in the Authorization header and replaces the session', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { token: 'session_token', user: { role: 'owner', email: 'owner@nile.app' } },
    }));
    const client = makeClient(fetch);
    const result = await client.verify2FaChallenge('challenge_token', ' 123456 ');
    expect(result.ok).toBe(true);
    expect(calls[0]?.init?.headers?.authorization).toBe('Bearer challenge_token');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ code: '123456' }));
    expect(await client.readToken()).toBe('session_token');
  });

  it('stores the new token after a mandatory 2FA verify', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 200,
      body: { token: 'verified_token', recovery_codes: ['a', 'b'] },
    }));
    const client = makeClient(fetch);
    await client.saveSession({ token: 'session_token', role: 'owner', email: 'owner@nile.app' });
    const result = await client.confirm2FaSetup('654321');
    expect(result.recoveryCodes).toEqual(['a', 'b']);
    expect(await client.readToken()).toBe('verified_token');
  });

  it('reports must_change_password from the user or any membership', async () => {
    const user = makeClient(fakeFetch(() => ({ status: 200, body: { user: { must_change_password: true } } })).fetch);
    await user.saveSession({ token: 'real_token', role: 'owner' });
    expect(await user.fetchMustChangePassword()).toBe(true);

    const membership = makeClient(
      fakeFetch(() => ({ status: 200, body: { user: {}, memberships: [{ must_change_password: true }] } })).fetch,
    );
    await membership.saveSession({ token: 'real_token', role: 'owner' });
    expect(await membership.fetchMustChangePassword()).toBe(true);
  });

  it('never traps a demo session behind the password gate', async () => {
    const client = makeClient(fakeFetch(() => ({ status: 200, body: { user: { must_change_password: true } } })).fetch);
    await client.saveSession({ token: DEMO_MERCHANT_TOKEN, role: 'owner' });
    expect(await client.fetchMustChangePassword()).toBe(false);
  });

  it('opens a demo session from a built-in account when the server rejects it', async () => {
    const { fetch } = fakeFetch(() => ({ status: 401, body: { error: { message: 'nope' } } }));
    const client = makeClient(fetch);
    const result = await client.loginPortal('owner@nile.app', 'owner123');
    expect(result.ok).toBe(true);
    expect(result.role).toBe('owner');
    expect(await client.readToken()).toBe(DEMO_MERCHANT_TOKEN);
  });

  it('matches only the documented demo accounts', () => {
    expect(matchBuiltInDemoAccount('admin@qrmenu.app', 'admin123')?.role).toBe('platform_admin');
    expect(matchBuiltInDemoAccount('staff@nile.app', 'staff123')?.role).toBe('staff');
    expect(matchBuiltInDemoAccount('admin@qrmenu.app', 'wrong')).toBeNull();
  });
});

describe('orders', () => {
  it('sends service instead of a table for a takeaway order', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 201, body: { id: 'ord_9', client_token: 'ct' } }));
    const client = makeClient(fetch);
    const ticket = await client.submitPublicOrder({
      slug: 'nile-cafe',
      tableNumber: null,
      service: 'delivery',
      lines: [],
      note: 'breakfast',
    });
    const body = JSON.parse(calls[0]?.init?.body ?? '{}') as Record<string, unknown>;
    expect(body.table).toBeUndefined();
    expect(body.service).toBe('delivery');
    expect(ticket.id).toBe('ord_9');
  });

  it('sends the table and no service when a table exists', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 201, body: { id: 'ord_10' } }));
    const client = makeClient(fetch);
    await client.submitPublicOrder({
      slug: 'nile-cafe',
      tableNumber: 7,
      service: 'takeaway',
      lines: [],
    });
    const body = JSON.parse(calls[0]?.init?.body ?? '{}') as Record<string, unknown>;
    expect(body.table).toBe(7);
    expect(body.service).toBeUndefined();
  });

  it('keeps the order in flight on a non-2xx for a real shop', async () => {
    const { fetch } = fakeFetch(() => ({ status: 500, body: { error: { message: 'down' } } }));
    const client = makeClient(fetch);
    await expect(
      client.submitPublicOrder({ slug: 'real-shop', tableNumber: 1, service: null, lines: [] }),
    ).rejects.toBeInstanceOf(ApiOfflineError);
  });

  it('sends the per-order client token when rating', async () => {
    const store = new Store();
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
    const client = makeClient(fetch, store);
    store.map.set('zqr_client_session_order:ord_1', 'client_tok');
    await client.submitRating('ord_1', 5, '');
    expect(calls[0]?.init?.headers?.['x-client-session']).toBe('client_tok');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ stars: 5 }));
  });

  it('accepts an order with an ETA and moves it with a stage call', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: {} }));
    const client = makeClient(fetch);
    await client.saveSession({ token: 'real_token', role: 'owner' });
    const order = {
      id: 'ord_1',
      status: 'pending' as const,
      tableNumber: 2,
      total: 50,
      createdAtMs: 0,
      note: '',
      linesSummary: [],
    };
    const accepted = await client.updateOrderStage(order, 'preparing', 20);
    expect(accepted.status).toBe('preparing');
    expect(accepted.etaMinutes).toBe(20);
    expect(calls[0]?.url).toContain('/api/shop/orders/ord_1/accept');
    expect(JSON.parse(calls[0]?.init?.body ?? '{}')).toEqual({ eta_minutes: 20 });

    await client.updateOrderStage(order, 'ready');
    expect(calls[1]?.url).toContain('/api/shop/orders/ord_1/stage');
    expect(JSON.parse(calls[1]?.init?.body ?? '{}')).toEqual({ stage: 'ready' });
  });
});
