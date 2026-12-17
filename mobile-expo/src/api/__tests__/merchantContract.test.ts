/**
 * The reservations and stock tabs speak the contract in server/routes/shop.js
 * and server/services/{reservations,inventory}.js — not the invented one the
 * first mobile pass shipped. These tests pin the mapping and the request shapes.
 */
import { ApiClient, ApiError, type FetchLike, type KeyValueStore } from '../client';
import { DEMO_MERCHANT_TOKEN } from '../demo';
import {
  mapInventoryItem,
  mapInventorySnapshot,
  mapReservation,
  mapReservationDay,
  RESERVATION_TRANSITIONS,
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

async function realClient(fetch: FetchLike): Promise<ApiClient> {
  const client = new ApiClient({
    store: new Store(),
    fetchImpl: fetch,
    baseUrl: base,
    isDev: true,
    allowOfflineDemo: false,
  });
  await client.saveSession({ token: 'real_token', role: 'owner' });
  return client;
}

async function demoClient(fetch: FetchLike): Promise<ApiClient> {
  const client = new ApiClient({
    store: new Store(),
    fetchImpl: fetch,
    baseUrl: base,
    isDev: true,
    allowOfflineDemo: false,
  });
  await client.saveSession({ token: DEMO_MERCHANT_TOKEN, role: 'owner' });
  return client;
}

/** Exactly what `GET /api/shop/reservations?date=` returns for a day. */
const dayBody = {
  date: '2026-12-17',
  reservations: [
    {
      id: 'rsv_a',
      shop_id: 'shop_1',
      branch_id: null,
      customer_name: 'محمود عبدالعزيز',
      phone: '01001234567',
      party_size: 4,
      date: '2026-12-17',
      time: '20:30',
      table_number: 5,
      note: 'طاولة قرب الشباك',
      status: 'booked',
      created_at: 1766000000000,
      created_by: 'usr_1',
      updated_at: 1766000000500,
    },
    {
      id: 'rsv_b',
      customer_name: 'سارة فؤاد',
      phone: null,
      party_size: 2,
      date: '2026-12-17',
      time: '21:15',
      table_number: null,
      note: null,
      status: 'arrived',
      created_at: 1766000100000,
      updated_at: 1766000200000,
      arrived_at: 1766000200000,
    },
    {
      id: 'rsv_c',
      customer_name: 'كريم منصور',
      party_size: 3,
      date: '2026-12-17',
      time: '18:00',
      table_number: 2,
      status: 'cancelled',
      created_at: 1766000300000,
      updated_at: 1766000400000,
      cancelled_at: 1766000400000,
    },
  ],
  summary: { bookings: 2, covers: 6, arrived: 1, no_show: 0 },
  table_count: 12,
};

/** Exactly what `GET /api/shop/inventory` returns for an owner. */
const inventoryBody = {
  items: [
    {
      id: 'inv_beans',
      name: 'بن إثيوبي محمص',
      name_en: 'Ethiopian roasted beans',
      unit: 'kg',
      unit_label: 'كجم',
      stock: 12.5,
      par_level: 5,
      supplier: 'محمصة القاهرة',
      note: null,
      active: true,
      low: false,
      updated_at: 1766000000000,
      unit_cost: 420,
      value: 5250,
    },
    {
      id: 'inv_milk',
      name: 'حليب طازج',
      name_en: 'Fresh milk',
      unit: 'l',
      unit_label: 'لتر',
      stock: -1.5,
      par_level: 10,
      supplier: null,
      note: null,
      active: true,
      low: true,
      updated_at: 1766000000000,
      unit_cost: 32,
      value: -48,
    },
  ],
  units: [
    { value: 'kg', label: 'كجم' },
    { value: 'g', label: 'جم' },
    { value: 'l', label: 'لتر' },
    { value: 'ml', label: 'مل' },
    { value: 'piece', label: 'قطعة' },
    { value: 'box', label: 'علبة' },
    { value: 'pack', label: 'باكت' },
    { value: 'bottle', label: 'إزازة' },
  ],
  summary: { items: 2, low: 1, out: 1, value: 5202, low_names: ['حليب طازج'] },
};

describe('reservation mapping', () => {
  it('maps the server day payload, including its own summary and table_count', () => {
    const day = mapReservationDay(dayBody);
    expect(day.date).toBe('2026-12-17');
    expect(day.reservations).toHaveLength(3);
    expect(day.summary).toEqual({ bookings: 2, covers: 6, arrived: 1, no_show: 0 });
    expect(day.tableCount).toBe(12);
  });

  it('keeps the shop-local date and time strings and epoch-ms stamps', () => {
    const [first] = mapReservationDay(dayBody).reservations;
    expect(first?.customerName).toBe('محمود عبدالعزيز');
    expect(first?.date).toBe('2026-12-17');
    expect(first?.time).toBe('20:30');
    expect(first?.partySize).toBe(4);
    expect(first?.tableNumber).toBe(5);
    expect(first?.createdAtMs).toBe(1766000000000);
    expect(first?.updatedAtMs).toBe(1766000000500);
  });

  it('reads the four server statuses and falls back to booked', () => {
    const statuses = mapReservationDay(dayBody).reservations.map((r) => r.status);
    expect(statuses).toEqual(['booked', 'arrived', 'cancelled']);
    expect(mapReservation({ id: 'x', status: 'no_show' }).status).toBe('no_show');
    expect(mapReservation({ id: 'y', status: 'seated' }).status).toBe('booked');
    expect(mapReservation({ id: 'z' }).status).toBe('booked');
  });

  it('offers only the transitions the server NEXT map allows', () => {
    expect(RESERVATION_TRANSITIONS.booked).toEqual(['arrived', 'no_show', 'cancelled']);
    expect(RESERVATION_TRANSITIONS.arrived).toEqual(['cancelled']);
    expect(RESERVATION_TRANSITIONS.no_show).toEqual([]);
    expect(RESERVATION_TRANSITIONS.cancelled).toEqual([]);
  });
});

describe('inventory mapping', () => {
  it('maps absolute stock, par_level and the server-computed low flag', () => {
    const [beans, milk] = mapInventorySnapshot(inventoryBody).items;
    expect(beans?.stock).toBe(12.5);
    expect(beans?.parLevel).toBe(5);
    expect(beans?.low).toBe(false);
    expect(beans?.unit).toBe('kg');
    expect(beans?.unitLabel).toBe('كجم');
    expect(beans?.unitCost).toBe(420);
    expect(milk?.low).toBe(true);
  });

  it('keeps negative stock negative instead of clamping it', () => {
    const milk = mapInventorySnapshot(inventoryBody).items[1];
    expect(milk?.stock).toBe(-1.5);
    expect(milk?.stock).toBeLessThan(0);
  });

  it('carries the unit enum and the shop counters', () => {
    const snapshot = mapInventorySnapshot(inventoryBody);
    expect(snapshot.units.map((u) => u.value)).toEqual(['kg', 'g', 'l', 'ml', 'piece', 'box', 'pack', 'bottle']);
    expect(snapshot.summary).toMatchObject({ items: 2, low: 1, out: 1, value: 5202 });
    expect(snapshot.summary.lowNames).toEqual(['حليب طازج']);
  });

  it('leaves cost fields off when the member may not see them', () => {
    const item = mapInventoryItem({
      id: 'inv_1',
      name: 'Beans',
      unit: 'kg',
      unit_label: 'كجم',
      stock: 3,
      par_level: 4,
      low: true,
      updated_at: 1766000000000,
    });
    expect(item.unitCost).toBeUndefined();
    expect(item.value).toBeUndefined();
    expect(item.low).toBe(true);
  });

  it('falls back to piece for a unit outside the enum', () => {
    expect(mapInventoryItem({ id: 'i', name: 'X', unit: 'kilo' }).unit).toBe('piece');
  });
});

describe('reservation requests', () => {
  it('reads one day with the date query and the bearer token', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: dayBody }));
    const client = await realClient(fetch);
    const day = await client.fetchReservations('2026-12-17');
    expect(day.reservations).toHaveLength(3);
    const call = calls[0];
    expect(call?.url).toBe('https://api.test/api/shop/reservations?date=2026-12-17');
    expect(call?.init?.headers?.authorization).toBe('Bearer real_token');
  });

  it('creates with the server field names, not the invented ones', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 201,
      body: {
        id: 'rsv_new',
        customer_name: 'زبون',
        phone: '01000000000',
        party_size: 3,
        date: '2026-12-18',
        time: '20:00',
        table_number: 4,
        note: 'نافذة',
        status: 'booked',
        created_at: 1766000000000,
        updated_at: 1766000000000,
      },
    }));
    const client = await realClient(fetch);
    const created = await client.createReservation({
      customerName: 'زبون',
      phone: '01000000000',
      date: '2026-12-18',
      time: '20:00',
      partySize: 3,
      tableNumber: 4,
      note: 'نافذة',
    });
    expect(created.id).toBe('rsv_new');
    expect(created.status).toBe('booked');
    const call = calls.find((c) => c.init?.method === 'POST');
    const body = JSON.parse(call?.init?.body ?? '{}');
    expect(body).toEqual({
      customer_name: 'زبون',
      phone: '01000000000',
      date: '2026-12-18',
      time: '20:00',
      party_size: 3,
      table_number: 4,
      note: 'نافذة',
    });
    expect(body.date_ms).toBeUndefined();
    expect(body.guest_name).toBeUndefined();
  });

  it('PATCHes the reservation itself with a status body', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { id: 'rsv_a', customer_name: 'A', party_size: 4, date: '2026-12-17', time: '20:30', status: 'arrived' },
    }));
    const client = await realClient(fetch);
    const updated = await client.setReservationStatus('rsv_a', 'arrived');
    expect(updated.status).toBe('arrived');
    const call = calls[0];
    expect(call?.init?.method).toBe('PATCH');
    expect(call?.url).toBe('https://api.test/api/shop/reservations/rsv_a');
    expect(call?.url).not.toContain('/status');
    expect(JSON.parse(call?.init?.body ?? '{}')).toEqual({ status: 'arrived' });
  });

  it('surfaces a server 409 BAD_TRANSITION instead of faking the move', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 409,
      body: { error: { code: 'BAD_TRANSITION', message: 'لا يمكن تغيير حالة الحجز من هذه الحالة إلى تلك' } },
    }));
    const client = await realClient(fetch);
    await expect(client.setReservationStatus('rsv_a', 'arrived')).rejects.toMatchObject({
      status: 409,
      code: 'BAD_TRANSITION',
    });
  });

  it('keeps a 404 NOT_FOUND as NOT_FOUND, so only a missing route reads as unsupported', async () => {
    const { fetch } = fakeFetch(() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'الحجز غير موجود' } } }));
    const client = await realClient(fetch);
    const error = await client.setReservationStatus('missing', 'cancelled').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('NOT_FOUND');
  });

  it('refuses a transition the demo server would refuse', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const date = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const day = await client.fetchReservations(today);
    const arrived = day.reservations.find((r) => r.status === 'arrived');
    expect(arrived).toBeDefined();
    await expect(client.setReservationStatus(arrived!.id, 'booked')).rejects.toMatchObject({
      code: 'BAD_TRANSITION',
    });
  });
});

describe('inventory requests', () => {
  it('reads the snapshot with the bearer token', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: inventoryBody }));
    const client = await realClient(fetch);
    const snapshot = await client.fetchInventory();
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.units).toHaveLength(8);
    expect(calls[0]?.url).toBe('https://api.test/api/shop/inventory');
    expect(calls[0]?.init?.headers?.authorization).toBe('Bearer real_token');
  });

  it('posts the absolute stock to /inventory/:id/stock, never a delta', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: {
        id: 'inv_beans',
        name: 'بن إثيوبي محمص',
        unit: 'kg',
        unit_label: 'كجم',
        stock: 20,
        par_level: 5,
        low: false,
        updated_at: 1766000500000,
      },
    }));
    const client = await realClient(fetch);
    const updated = await client.setInventoryStock('inv_beans', { stock: 20, reason: 'restock', note: 'توريد الصبح' });
    expect(updated.stock).toBe(20);
    const call = calls[0];
    expect(call?.init?.method).toBe('POST');
    expect(call?.url).toBe('https://api.test/api/shop/inventory/inv_beans/stock');
    const body = JSON.parse(call?.init?.body ?? '{}');
    expect(body).toEqual({ stock: 20, reason: 'restock', note: 'توريد الصبح' });
    expect(body.delta).toBeUndefined();
  });

  it('surfaces a server 400 INVALID_STOCK instead of faking success', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 400,
      body: { error: { code: 'INVALID_STOCK', message: 'الرصيد لازم يكون رقمًا موجبًا' } },
    }));
    const client = await realClient(fetch);
    await expect(client.setInventoryStock('inv_beans', { stock: -2, reason: 'count' })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_STOCK',
    });
  });

  it('refuses a negative counted stock in a demo session, like the server does', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const snapshot = await client.fetchInventory();
    const first = snapshot.items[0]!;
    await expect(client.setInventoryStock(first.id, { stock: -1, reason: 'count' })).rejects.toMatchObject({
      code: 'INVALID_STOCK',
    });
  });
});

describe('inventory item CRUD', () => {
  it('POSTs /inventory with the server field names and maps the 201 row', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 201,
      body: {
        id: 'inv_sugar',
        name: 'سكر',
        name_en: null,
        unit: 'kg',
        unit_label: 'كجم',
        stock: 10,
        par_level: 2,
        supplier: null,
        note: null,
        active: true,
        low: false,
        updated_at: 1766000500000,
        unit_cost: 25,
        value: 250,
      },
    }));
    const client = await realClient(fetch);
    const created = await client.createInventoryItem({
      name: 'سكر',
      unit: 'kg',
      stock: 10,
      parLevel: 2,
      unitCost: 25,
      supplier: 'بنك الترعة',
    });
    expect(created.id).toBe('inv_sugar');
    expect(created.low).toBe(false);
    expect(created.unitLabel).toBe('كجم');
    const call = calls[0];
    expect(call?.init?.method).toBe('POST');
    expect(call?.url).toBe('https://api.test/api/shop/inventory');
    const body = JSON.parse(call?.init?.body ?? '{}');
    expect(body).toEqual({
      name: 'سكر',
      unit: 'kg',
      stock: 10,
      par_level: 2,
      unit_cost: 25,
      supplier: 'بنك الترعة',
    });
  });

  it('PUTs only the edited fields to /inventory/:id — the server merges', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: {
        id: 'inv_sugar',
        name: 'سكر أبيض',
        unit: 'kg',
        unit_label: 'كجم',
        stock: 10,
        par_level: 6,
        active: true,
        low: false,
        updated_at: 1766000600000,
        unit_cost: 25,
        value: 250,
      },
    }));
    const client = await realClient(fetch);
    const updated = await client.updateInventoryItem('inv_sugar', { name: 'سكر أبيض', parLevel: 6 });
    expect(updated.parLevel).toBe(6);
    const call = calls[0];
    expect(call?.init?.method).toBe('PUT');
    expect(call?.url).toBe('https://api.test/api/shop/inventory/inv_sugar');
    const body = JSON.parse(call?.init?.body ?? '{}');
    expect(body).toEqual({ name: 'سكر أبيض', par_level: 6 });
    expect(body.stock).toBeUndefined();
  });

  it('DELETEs the item and keeps a 409 INGREDIENT_IN_USE as its own message', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 409,
      body: {
        error: {
          code: 'INGREDIENT_IN_USE',
          message: 'المادة مستخدمة في 2 وصفة — شيلها من الوصفات الأول',
        },
      },
    }));
    const client = await realClient(fetch);
    await expect(client.deleteInventoryItem('inv_beans')).rejects.toMatchObject({
      status: 409,
      code: 'INGREDIENT_IN_USE',
      message: 'المادة مستخدمة في 2 وصفة — شيلها من الوصفات الأول',
    });
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(calls[0]?.url).toBe('https://api.test/api/shop/inventory/inv_beans');
  });

  it('demo create applies the server field checks before writing', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    await expect(
      client.createInventoryItem({ name: 'س', unit: 'kg', stock: 1, parLevel: 0, unitCost: 5 }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_NAME' });
    await expect(
      client.createInventoryItem({ name: 'سكر', unit: 'cup' as never, stock: 1, parLevel: 0, unitCost: 5 }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_UNIT' });
    const created = await client.createInventoryItem({
      name: 'سكر',
      unit: 'kg',
      stock: 4,
      parLevel: 6,
      unitCost: 25,
    });
    expect(created.low).toBe(true);
    const snapshot = await client.fetchInventory();
    expect(snapshot.items.some((row) => row.id === created.id)).toBe(true);
  });

  it('demo delete refuses an ingredient a recipe still uses, with the server message', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    await expect(client.deleteInventoryItem('inv_beans')).rejects.toMatchObject({
      status: 409,
      code: 'INGREDIENT_IN_USE',
    });
    await expect(client.deleteInventoryItem('inv_beans')).rejects.toThrow('وصفة');
    // an item no recipe touches deletes cleanly
    const snapshot = await client.fetchInventory();
    const spare = snapshot.items.find((row) => !['inv_beans', 'inv_milk', 'inv_matcha'].includes(row.id));
    if (spare) {
      await expect(client.deleteInventoryItem(spare.id)).resolves.toBeUndefined();
      const after = await client.fetchInventory();
      expect(after.items.some((row) => row.id === spare.id)).toBe(false);
    }
  });
});

describe('stock moves', () => {
  const moveRow = {
    id: 'mov_1',
    ingredient_id: 'inv_beans',
    ingredient_name: 'بن إثيوبي محمص',
    unit: 'kg',
    delta: -0.25,
    stock_after: 12.5,
    reason: 'order',
    order_id: 'ORD-4091',
    note: null,
    user_id: 'usr_1',
    user_name: 'كاشير',
    created_at: 1766000000000,
  };

  it('GETs /inventory/moves?limit= and maps delta, stock_after and stamps', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { moves: [moveRow] } }));
    const client = await realClient(fetch);
    const moves = await client.fetchStockMoves(50);
    expect(calls[0]?.url).toBe('https://api.test/api/shop/inventory/moves?limit=50');
    expect(calls[0]?.init?.headers?.authorization).toBe('Bearer real_token');
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      ingredientId: 'inv_beans',
      delta: -0.25,
      stockAfter: 12.5,
      reason: 'order',
      orderId: 'ORD-4091',
      userName: 'كاشير',
      createdAtMs: 1766000000000,
    });
  });

  it('caps the limit at the server maximum of 200', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { moves: [] } }));
    const client = await realClient(fetch);
    await client.fetchStockMoves(500);
    expect(calls[0]?.url).toBe('https://api.test/api/shop/inventory/moves?limit=200');
  });

  it('demo moves come back newest first, with the order flow reasons', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const moves = await client.fetchStockMoves();
    expect(moves.length).toBeGreaterThan(0);
    const stamps = moves.map((move) => move.createdAtMs);
    expect([...stamps].sort((a, b) => b - a)).toEqual(stamps);
    expect(moves.some((move) => move.reason === 'order')).toBe(true);
  });
});

describe('recipes', () => {
  const recipeRow = {
    item_id: 'it_latte',
    lines: [
      {
        ingredient_id: 'inv_beans',
        qty: 0.018,
        name: 'بن إثيوبي محمص',
        unit: 'kg',
        unit_label: 'كجم',
        unit_cost: 420,
        missing: false,
        line_cost: 7.56,
      },
    ],
    cost: 7.56,
    updated_at: 1766000000000,
  };

  it('GETs /recipes and maps lines plus the server cost', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { recipes: [recipeRow] } }));
    const client = await realClient(fetch);
    const recipes = await client.fetchRecipes();
    expect(calls[0]?.url).toBe('https://api.test/api/shop/recipes');
    expect(recipes).toHaveLength(1);
    expect(recipes[0]).toMatchObject({ itemId: 'it_latte', cost: 7.56 });
    expect(recipes[0]?.lines[0]).toMatchObject({
      ingredientId: 'inv_beans',
      qty: 0.018,
      unitLabel: 'كجم',
      lineCost: 7.56,
      missing: false,
    });
  });

  it('PUTs {lines:[{ingredient_id, qty}]} to /recipes/:itemId', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: recipeRow }));
    const client = await realClient(fetch);
    const saved = await client.saveRecipe('it_latte', [{ ingredientId: 'inv_beans', qty: 0.018 }]);
    expect(saved.cost).toBe(7.56);
    const call = calls[0];
    expect(call?.init?.method).toBe('PUT');
    expect(call?.url).toBe('https://api.test/api/shop/recipes/it_latte');
    expect(JSON.parse(call?.init?.body ?? '{}')).toEqual({
      lines: [{ ingredient_id: 'inv_beans', qty: 0.018 }],
    });
  });

  it('an empty PUT comes back as the deleted recipe the server returns', async () => {
    const { fetch } = fakeFetch(() => ({
      status: 200,
      body: { item_id: 'it_latte', lines: [], cost: 0, updated_at: 1766000700000 },
    }));
    const client = await realClient(fetch);
    const saved = await client.saveRecipe('it_latte', []);
    expect(saved.lines).toEqual([]);
    expect(saved.cost).toBe(0);
  });

  it('DELETEs /recipes/:itemId', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { item_id: 'it_latte', deleted: true },
    }));
    const client = await realClient(fetch);
    await expect(client.deleteRecipe('it_latte')).resolves.toBeUndefined();
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(calls[0]?.url).toBe('https://api.test/api/shop/recipes/it_latte');
  });

  it('demo save validates ingredient, duplicate and qty like the server', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    await expect(
      client.saveRecipe('it_latte', [{ ingredientId: 'inv_ghost', qty: 1 }]),
    ).rejects.toMatchObject({ code: 'INVALID_INGREDIENT' });
    await expect(
      client.saveRecipe('it_latte', [
        { ingredientId: 'inv_beans', qty: 1 },
        { ingredientId: 'inv_beans', qty: 2 },
      ]),
    ).rejects.toMatchObject({ code: 'DUPLICATE_INGREDIENT' });
    await expect(
      client.saveRecipe('it_latte', [{ ingredientId: 'inv_beans', qty: 0 }]),
    ).rejects.toMatchObject({ code: 'INVALID_QTY' });
    const saved = await client.saveRecipe('it_latte', [{ ingredientId: 'inv_beans', qty: 0.02 }]);
    expect(saved.lines).toHaveLength(1);
    expect(saved.lines[0]?.lineCost).toBe(8.4);
    expect(saved.cost).toBe(8.4);
  });

  it('demo empty lines delete the recipe; deleting a missing one is 404', async () => {
    const client = await demoClient(fakeFetch(() => ({ status: 500 })));
    const before = await client.fetchRecipes();
    expect(before.some((row) => row.itemId === 'it_latte')).toBe(true);
    const cleared = await client.saveRecipe('it_latte', []);
    expect(cleared.lines).toEqual([]);
    const after = await client.fetchRecipes();
    expect(after.some((row) => row.itemId === 'it_latte')).toBe(false);
    await expect(client.deleteRecipe('it_latte')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    await expect(client.deleteRecipe('it_matcha')).resolves.toBeUndefined();
  });
});
