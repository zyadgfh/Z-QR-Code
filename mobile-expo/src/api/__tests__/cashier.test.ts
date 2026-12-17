import { ApiClient, ApiError, type FetchLike, type KeyValueStore } from '../client';
import { DEMO_MERCHANT_TOKEN } from '../demo';
import {
  mapInventoryItem,
  mapOrderTicket,
  mapReservation,
  mapShift,
  mapShiftClose,
  mapShopAnalytics,
} from '../types';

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

function fakeFetch(respond: (call: Call) => { status: number; body?: unknown }): {
  fetch: FetchLike;
  calls: Call[];
} {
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

async function realClient(fetch: FetchLike): Promise<ApiClient> {
  const client = makeClient(fetch);
  await client.saveSession({ token: 'real_token', role: 'owner' });
  return client;
}

async function demoClient(fetch: FetchLike): Promise<ApiClient> {
  const client = makeClient(fetch);
  await client.saveSession({ token: DEMO_MERCHANT_TOKEN, role: 'owner' });
  return client;
}

describe('cashier mappers', () => {
  it('maps rating and payment fields off a raw order doc', () => {
    const ticket = mapOrderTicket({
      id: 'ord_1',
      status: 'pending',
      table_number: 3,
      total: 120,
      created_at: 1700000000000,
      note: '',
      items: [{ name: 'Latte', qty: 2 }],
      rating: { stars: 5, comment: 'great', created_at: 1700000005000 },
      payment_status: 'paid',
      payment_method: 'cash',
    });
    expect(ticket.rating).toEqual({ stars: 5, comment: 'great', createdAtMs: 1700000005000 });
    expect(ticket.paymentStatus).toBe('paid');
    expect(ticket.paymentMethod).toBe('cash');
  });

  it('defaults payment to unpaid and rating to null', () => {
    const ticket = mapOrderTicket({ id: 'ord_2', status: 'waiting' });
    expect(ticket.paymentStatus).toBe('unpaid');
    expect(ticket.rating).toBeNull();
  });

  it('maps a shift, a close result and analytics ratings', () => {
    const shift = mapShift({
      id: 'sh_1',
      opened_at: 1000,
      opening_cash: 200,
      totals: { cash: 150, card: 50, instapay: 0, wallet: 25 },
      cash_expenses: 10,
      user_name: 'Cashier One',
    });
    expect(shift).not.toBeNull();
    expect(shift?.openingCash).toBe(200);
    expect(shift?.totals.wallet).toBe(25);

    const closed = mapShiftClose({ ...({} as Record<string, unknown>), id: 'sh_1', expected_cash: 340, counted_cash: 335, difference: -5 });
    expect(closed.expectedCash).toBe(340);
    expect(closed.difference).toBe(-5);

    expect(mapShift(null)).toBeNull();
    expect(mapShift({})).toBeNull();

    const analytics = mapShopAnalytics({
      currency: 'EGP',
      orders_count: 42,
      revenue: 9000,
      avg_basket: 214.28,
      ratings: { count: 7, avg: 4.6, dist: [0, 0, 1, 2, 4] },
      top_items: [{ name: 'Latte', qty: 30, revenue: 1950 }],
    });
    expect(analytics.ratings).toEqual({ count: 7, avg: 4.6, dist: [0, 0, 1, 2, 4] });
    expect(analytics.topItems[0]?.qty).toBe(30);

    const zeroRated = mapShopAnalytics({ ratings: { count: 0, avg: null, dist: [0, 0, 0, 0, 0] } });
    expect(zeroRated.ratings.avg).toBeNull();
  });

  it('maps reservations and inventory rows off the server shape', () => {
    const reservation = mapReservation({
      id: 'rsv_1',
      customer_name: 'Guest',
      date: '2026-12-17',
      time: '20:30',
      party_size: 4,
      status: 'arrived',
      table_number: 5,
      created_at: 1700000000000,
      updated_at: 1700000001000,
    });
    expect(reservation.customerName).toBe('Guest');
    expect(reservation.date).toBe('2026-12-17');
    expect(reservation.time).toBe('20:30');
    expect(reservation.status).toBe('arrived');
    expect(reservation.updatedAtMs).toBe(1700000001000);

    const weird = mapReservation({ id: 'rsv_2', customer_name: 'X', status: 'teleported' });
    expect(weird.status).toBe('booked');

    const item = mapInventoryItem({
      id: 'inv_1',
      name: 'Beans',
      unit: 'kg',
      unit_label: 'كجم',
      stock: 12.5,
      par_level: 5,
      low: false,
      updated_at: 1700000000000,
    });
    expect(item.stock).toBe(12.5);
    expect(item.parLevel).toBe(5);
    expect(item.unitLabel).toBe('كجم');
  });
});

describe('cashier endpoints', () => {
  it('fetchPosMenu reads the menu and the shop currency with one bearer token', async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url.endsWith('/pos/menu')
        ? { status: 200, body: { categories: [{ id: 'c1', name: 'Coffee' }], items: [{ id: 'i1', category_id: 'c1', name: 'Latte', price: 60, groups: [] }] } }
        : { status: 200, body: { shop: { currency: 'SAR' } } },
    );
    const client = await realClient(fetch);
    const menu = await client.fetchPosMenu();
    expect(menu.currency).toBe('SAR');
    expect(menu.items[0]?.price).toBe(60);
    expect(calls.every((c) => c.init?.headers?.authorization === 'Bearer real_token')).toBe(true);
  });

  it('fetchPosMenu falls back to the demo menu for a demo session', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 500, body: {} }));
    const client = await demoClient(fetch);
    const menu = await client.fetchPosMenu();
    expect(menu.items.length).toBeGreaterThan(0);
    expect(calls.length).toBe(0);
  });

  it('submitPosOrder posts the server body shape and maps the created order', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 201,
      body: {
        id: 'ord_live',
        status: 'pending',
        total: 130,
        created_at: 1700000000000,
        items: [{ name: 'Latte', qty: 2 }],
        payment_status: 'paid',
        payment_method: 'cash',
      },
    }));
    const client = await realClient(fetch);
    const ticket = await client.submitPosOrder({
      lines: [{ itemId: 'i1', qty: 2, optionIds: ['o1'], name: 'Latte', unitPrice: 65 }],
      service: 'pos',
      paymentMethod: 'cash',
      note: 'less ice',
    });
    expect(ticket.id).toBe('ord_live');
    expect(ticket.paymentStatus).toBe('paid');
    const call = calls.find((c) => c.url.endsWith('/orders/pos'));
    expect(call?.init?.method).toBe('POST');
    expect(JSON.parse(call?.init?.body ?? '{}')).toEqual({
      service: 'pos',
      payment_method: 'cash',
      note: 'less ice',
      items: [{ item_id: 'i1', qty: 2, option_ids: ['o1'] }],
    });
  });

  it('submitPosOrder surfaces a server 400 instead of faking success', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 400,
      body: { error: { code: 'INVALID_ITEMS', message: 'الطلب فارغ' } },
    }));
    const client = await realClient(fetch);
    await expect(
      client.submitPosOrder({ lines: [], service: 'pos', paymentMethod: 'cash' }),
    ).rejects.toThrow('الطلب فارغ');
  });

  it('submitPosOrder builds a labelled demo ticket for a demo session', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 500 }));
    const client = await demoClient(fetch);
    const ticket = await client.submitPosOrder({
      lines: [{ itemId: 'i1', qty: 2, optionIds: [], name: 'Latte', unitPrice: 65 }],
      service: 'takeaway',
      paymentMethod: 'unpaid',
    });
    expect(calls.length).toBe(0);
    expect(ticket.total).toBe(130);
    expect(ticket.paymentStatus).toBe('unpaid');
    expect(ticket.linesSummary).toEqual(['2 × Latte']);
    const loaded = await client.fetchMerchantOrders();
    expect(loaded.some((o) => o.id === ticket.id)).toBe(true);
  });

  it('shift lifecycle: real endpoints round-trip, demo session keeps its own shift', async () => {
    const { fetch, calls } = fakeFetch((call) => {
      if (call.url.endsWith('/finance/shift') && (!call.init || !call.init.body)) {
        return { status: 200, body: null };
      }
      if (call.url.endsWith('/shift/open')) return { status: 201, body: { id: 'sh_9', opened_at: 1, opening_cash: 100, totals: { cash: 0, card: 0, instapay: 0, wallet: 0 } } };
      if (call.url.endsWith('/shift/close')) return { status: 200, body: { id: 'sh_9', opening_cash: 100, totals: { cash: 40, card: 0, instapay: 0, wallet: 0 }, cash_expenses: 0, expected_cash: 140, counted_cash: 138, difference: -2 } };
      if (call.url.endsWith('/pay')) return { status: 200, body: { ok: true } };
      return { status: 404, body: {} };
    });

    const real = await realClient(fetch);
    expect(await real.fetchShift()).toBeNull();
    const opened = await real.openShift(100);
    expect(opened.id).toBe('sh_9');
    const closed = await real.closeShift(138);
    expect(closed.expectedCash).toBe(140);
    expect(closed.difference).toBe(-2);
    await real.payOrder('ord_1', 'cash');
    const payCall = calls.find((c) => c.url.endsWith('/ord_1/pay'));
    expect(JSON.parse(payCall?.init?.body ?? '{}')).toEqual({ method: 'cash' });

    const demo = await demoClient(fakeFetch(() => ({ status: 500 })));
    expect(await demo.fetchShift()).toBeNull();
    await demo.openShift(50);
    expect((await demo.fetchShift())?.openingCash).toBe(50);
    await expect(demo.openShift(10)).rejects.toThrow();
    const demoClosed = await demo.closeShift(70);
    expect(demoClosed.expectedCash).toBe(50);
    expect(await demo.fetchShift()).toBeNull();
  });

  it('fetchShopAnalytics maps the ratings block; demo returns null', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 200,
      body: { currency: 'EGP', orders_count: 3, ratings: { count: 2, avg: 4.5, dist: [0, 0, 0, 1, 1] } },
    }));
    const real = await realClient(fetch);
    const analytics = await real.fetchShopAnalytics();
    expect(analytics?.ratings.avg).toBe(4.5);

    const demo = await demoClient(fakeFetch(() => ({ status: 500 })));
    expect(await demo.fetchShopAnalytics()).toBeNull();
  });

  it('fetchShopAnalytics surfaces 403 as ApiError, not as an offline error', async () => {
    const { fetch } = fakeFetch(() => ({ status: 403, body: { error: { code: 'PERM_REQUIRED', message: 'لا تملك الصلاحية' } } }));
    const client = await realClient(fetch);
    await expect(client.fetchShopAnalytics()).rejects.toBeInstanceOf(ApiError);
    await expect(client.fetchShopAnalytics()).rejects.toThrow('لا تملك الصلاحية');
  });
});

describe('reservations and inventory contracts', () => {
  it('a missing reservations route is reported as NOT_SUPPORTED', async () => {
    const { fetch } = fakeFetch(() => ({ status: 404, body: { message: 'Cannot GET /api/shop/reservations' } }));
    const client = await realClient(fetch);
    await expect(client.fetchReservations('2026-12-17')).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
  });

  it('a real reservations day maps through with its summary', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: {
        date: '2026-12-17',
        reservations: [
          { id: 'r1', customer_name: 'A', date: '2026-12-17', time: '20:30', party_size: 2, status: 'booked' },
        ],
        summary: { bookings: 1, covers: 2, arrived: 0, no_show: 0 },
        table_count: 9,
      },
    }));
    const client = await realClient(fetch);
    const day = await client.fetchReservations('2026-12-17');
    expect(day.reservations).toHaveLength(1);
    expect(day.reservations[0]?.customerName).toBe('A');
    expect(day.summary.covers).toBe(2);
    expect(day.tableCount).toBe(9);
    expect(calls[0]?.url).toContain('/reservations?date=2026-12-17');
  });

  it('demo reservations survive create and status changes in memory', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const date = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const initial = await client.fetchReservations(date);
    expect(initial.reservations.length).toBeGreaterThan(0);

    const created = await client.createReservation({ customerName: 'زبون جديد', date, time: '22:00', partySize: 3 });
    expect(created.status).toBe('booked');
    const afterCreate = await client.fetchReservations(date);
    expect(afterCreate.reservations.some((r) => r.id === created.id)).toBe(true);

    const updated = await client.setReservationStatus(created.id, 'arrived');
    expect(updated.status).toBe('arrived');
    const afterUpdate = await client.fetchReservations(date);
    expect(afterUpdate.reservations.find((r) => r.id === created.id)?.status).toBe('arrived');
  });

  it('a missing inventory route is reported as NOT_SUPPORTED', async () => {
    const { fetch } = fakeFetch(() => ({ status: 404, body: {} }));
    const client = await realClient(fetch);
    await expect(client.fetchInventory()).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
  });

  it('demo inventory sets an absolute stock locally', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const snapshot = await client.fetchInventory();
    expect(snapshot.items.length).toBeGreaterThan(0);
    const first = snapshot.items[0]!;
    const updated = await client.setInventoryStock(first.id, { stock: 4, reason: 'count' });
    expect(updated.stock).toBe(4);
    expect(updated.low).toBe(first.parLevel > 0 && 4 <= first.parLevel);
    const after = await client.fetchInventory();
    expect(after.items.find((r) => r.id === first.id)?.stock).toBe(4);
  });

  it('setInventoryStock on an unknown id fails loudly even in demo', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    await expect(client.setInventoryStock('missing', { stock: 1, reason: 'manual' })).rejects.toBeInstanceOf(ApiError);
  });
});
