import { ApiClient, ApiError, DEMO_MERCHANT_TOKEN, type FetchLike } from '../client';

/**
 * البند 3 — عقد تدفق الإعداد الأربعي على تطبيق Expo:
 * قراءة الحالة، حفظ الإعدادات، استيراد CSV، والنشر — نفس مسارات الويب.
 */

class Store {
  readonly map = new Map<string, string>();
  async getItem(key: string): string | null {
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

function fakeFetch(respond: (call: Call) => { status: number; body?: unknown }): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, init };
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

const ONBOARDING_BODY = {
  published: false,
  url: null,
  shop: {
    name: 'كافيه الخطوة',
    slug: 'onb-cafe',
    currency: 'SAR',
    tax_percent: 14,
    hours: [{ open: '09:00', close: '23:00' }, null],
    table_count: 12,
  },
  steps: { identity: true, hours: true, menu: false },
  menu_items: 0,
  missing: ['menu'],
};

async function signedInClient(fetch: FetchLike): Promise<ApiClient> {
  const client = new ApiClient({ store: new Store(), fetchImpl: fetch, baseUrl: 'https://api.test', isDev: true });
  await client.saveSession({ token: 'real_token', role: 'owner', email: 'owner@cafe.test' });
  return client;
}

describe('fetchOnboarding', () => {
  it('maps the server status to the wizard shape', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: ONBOARDING_BODY }));
    const client = await signedInClient(fetch);
    const status = await client.fetchOnboarding();
    expect(calls[0].url).toBe('https://api.test/api/shop/onboarding');
    expect(status).not.toBeNull();
    expect(status!.published).toBe(false);
    expect(status!.shop).toEqual({
      name: 'كافيه الخطوة',
      slug: 'onb-cafe',
      currency: 'SAR',
      taxPercent: 14,
      hours: [{ open: '09:00', close: '23:00' }, null],
      tableCount: 12,
    });
    expect(status!.steps).toEqual({ identity: true, hours: true, menu: false });
    expect(status!.missing).toEqual(['menu']);
  });

  it('returns null when the server refuses (no wizard, no crash)', async () => {
    const { fetch } = fakeFetch(() => ({ status: 403, body: { error: { code: 'PERM_REQUIRED', message: 'no' } } }));
    const client = await signedInClient(fetch);
    expect(await client.fetchOnboarding()).toBeNull();
  });

  it('never calls the network for a demo session', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: ONBOARDING_BODY }));
    const client = new ApiClient({ store: new Store(), fetchImpl: fetch, baseUrl: 'https://api.test', isDev: true });
    await client.saveSession({ token: DEMO_MERCHANT_TOKEN, role: 'owner', email: 'owner@nile.app' });
    expect(await client.fetchOnboarding()).toBeNull();
    expect(calls.length).toBe(0);
  });
});

describe('saveShopSetup', () => {
  it('PUTs the patch to /api/shop/settings with the bearer token', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { name: 'كافيه الخطوة' } }));
    const client = await signedInClient(fetch);
    await client.saveShopSetup({ name: 'كافيه الخطوة', currency: 'EGP', tax_percent: 14 });
    expect(calls[0].url).toBe('https://api.test/api/shop/settings');
    expect(calls[0].init?.method).toBe('PUT');
    expect(calls[0].init?.headers?.authorization).toBe('Bearer real_token');
    expect(JSON.parse(calls[0].init!.body!)).toEqual({ name: 'كافيه الخطوة', currency: 'EGP', tax_percent: 14 });
  });

  it('throws the server message on validation failure', async () => {
    const { fetch } = fakeFetch(() => ({ status: 400, body: { error: { code: 'INVALID_TAX', message: 'نسبة الضريبة بين 0 و30' } } }));
    const client = await signedInClient(fetch);
    await expect(client.saveShopSetup({ tax_percent: 45 })).rejects.toThrow('نسبة الضريبة بين 0 و30');
  });
});

describe('importMenuCsv', () => {
  it('sends csv + dry_run and maps the preview result', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, dry_run: true, created_categories: 0, created_items: 0, errors: [{ row: 2, error: 'سيُنشأ تصنيف جديد: مشروبات' }] },
    }));
    const client = await signedInClient(fetch);
    const res = await client.importMenuCsv('name,price,category\nشاي,12,مشروبات', true);
    expect(calls[0].url).toBe('https://api.test/api/shop/menu/import');
    expect(JSON.parse(calls[0].init!.body!)).toEqual({
      csv: 'name,price,category\nشاي,12,مشروبات',
      dry_run: true,
    });
    expect(res).toEqual({
      dryRun: true,
      createdCategories: 0,
      createdItems: 0,
      errors: [{ row: 2, error: 'سيُنشأ تصنيف جديد: مشروبات' }],
    });
  });

  it('maps a real import with counts', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 200,
      body: { ok: true, dry_run: false, created_categories: 2, created_items: 2, errors: [] },
    }));
    const client = await signedInClient(fetch);
    const res = await client.importMenuCsv('name,price,category\nA,10,X\nB,20,Y', false);
    expect(res.dryRun).toBe(false);
    expect(res.createdItems).toBe(2);
    expect(res.createdCategories).toBe(2);
  });
});

describe('publishOnboarding', () => {
  it('POSTs publish and returns the public url', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { published: true, url: '/onb-cafe' } }));
    const client = await signedInClient(fetch);
    const res = await client.publishOnboarding();
    expect(calls[0].url).toBe('https://api.test/api/shop/onboarding/publish');
    expect(calls[0].init?.method).toBe('POST');
    expect(res).toEqual({ published: true, url: '/onb-cafe' });
  });

  it('surfaces ONBOARDING_INCOMPLETE with the server message', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 409,
      body: { error: { code: 'ONBOARDING_INCOMPLETE', message: 'أنجز باقي الخطوات قبل نشر المنيو' } },
    }));
    const client = await signedInClient(fetch);
    const err = await client.publishOnboarding().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('ONBOARDING_INCOMPLETE');
    expect((err as ApiError).message).toContain('أنجز باقي الخطوات');
  });
});
