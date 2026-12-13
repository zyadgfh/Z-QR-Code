import {
  cartLineKey,
  cartTotal,
  missingRequiredGroups,
  normalizeStatus,
  isTerminal,
  mapOrderTicket,
  mapShopMenu,
  selectedOptions,
  threeStepStatus,
  visibleOrdersForRole,
  nextTransition,
  hasTable,
  lineTotal,
  mapPlatformOverview,
  mapPlatformSettings,
  mapPaymentRequest,
  mapSignupRequest,
  mapPlatformNotification,
  unread,
  type MenuItem,
  type OrderTicket,
} from '../types';

const flatWhite: MenuItem = {
  id: 'it_1',
  categoryId: 'cat_1',
  name: 'فلات وايت',
  nameEn: 'Flat White',
  price: 50,
  soldOut: false,
  allergens: [],
  groups: [
    {
      id: 'g_milk',
      name: 'الحليب',
      single: true,
      required: true,
      options: [
        { id: 'o_full', name: 'كامل', priceDelta: 0 },
        { id: 'o_oat', name: 'شوفان', priceDelta: 20 },
      ],
    },
    {
      id: 'g_extra',
      name: 'إضافات',
      single: false,
      required: false,
      options: [{ id: 'o_shot', name: 'شوت إضافي', priceDelta: 10 }],
    },
  ],
};

describe('menu parsing', () => {
  it('parses a menu payload and defaults missing fields instead of throwing', () => {
    const menu = mapShopMenu('nile-cafe', {
      open: true,
      shop: { name: 'كافيه النيل', currency: 'EGP', loyalty: { enabled: true } },
      categories: [{ id: 'cat_1', name: 'قهوة', name_en: 'Coffee' }],
      items: [
        { id: 'it_1', category_id: 'cat_1', name: 'فلات وايت', price: 50 },
        { id: 'it_2', category_id: 'cat_1', name: 'ناقص' },
      ],
    });
    expect(menu.shopName).toBe('كافيه النيل');
    expect(menu.slug).toBe('nile-cafe');
    expect(menu.defaultEtaMinutes).toBe(15);
    expect(menu.loyaltyEnabled).toBe(true);
    expect(menu.categories[0]?.nameEn).toBe('Coffee');
    expect(menu.items).toHaveLength(2);
    expect(menu.items[1]?.price).toBe(0);
    expect(menu.items[1]?.soldOut).toBe(false);
  });

  it('treats available=false as sold out and selection!=multi as single', () => {
    const menu = mapShopMenu('x', {
      items: [
        {
          id: 'a',
          available: false,
          groups: [
            { id: 'g', name: 'g', selection: 'single', required: true, options: [{ id: 'o', name: 'o' }] },
            { id: 'h', name: 'h', selection: 'multi', options: [] },
          ],
        },
      ],
    });
    expect(menu.items[0]?.soldOut).toBe(true);
    expect(menu.items[0]?.groups[0]?.single).toBe(true);
    expect(menu.items[0]?.groups[1]?.single).toBe(false);
  });

  it('survives a completely malformed payload', () => {
    const menu = mapShopMenu('fallback', null);
    expect(menu.slug).toBe('fallback');
    expect(menu.shopName).toBe('fallback');
    expect(menu.currency).toBe('EGP');
    expect(menu.items).toEqual([]);
  });
});

describe('order status mapping', () => {
  it('maps waiting to pending', () => {
    expect(normalizeStatus('waiting')).toBe('pending');
    expect(normalizeStatus('preparing')).toBe('preparing');
    expect(normalizeStatus('something-else')).toBe('pending');
    expect(normalizeStatus(undefined)).toBe('pending');
  });

  it('treats done and cancelled as terminal', () => {
    expect(isTerminal('done')).toBe(true);
    expect(isTerminal('cancelled')).toBe(true);
    expect(isTerminal('ready')).toBe(false);
    expect(isTerminal('preparing')).toBe(false);
  });

  it('accepts status or state and reads table_number 0 as no table', () => {
    const ticket = mapOrderTicket({
      id: 'ord_1',
      state: 'waiting',
      table_number: 0,
      total: 95,
      created_at: 1,
      items: [{ qty: 2, name: 'لاتيه' }],
    });
    expect(ticket.status).toBe('pending');
    expect(ticket.tableNumber).toBe(0);
    expect(hasTable(ticket.tableNumber)).toBe(false);
    expect(ticket.linesSummary).toEqual(['2x لاتيه']);
  });

  it('maps the three step track', () => {
    expect(threeStepStatus('pending')).toBe(0);
    expect(threeStepStatus('accepted')).toBe(1);
    expect(threeStepStatus('preparing')).toBe(1);
    expect(threeStepStatus('ready')).toBe(2);
    expect(threeStepStatus('done')).toBe(2);
  });
});

describe('cart maths', () => {
  it('keys a line by item and sorted option ids', () => {
    const options = selectedOptions(flatWhite, { g_milk: ['o_oat'], g_extra: ['o_shot'] });
    // the key is item id plus the sorted option ids, exactly like the Flutter client
    expect(cartLineKey(flatWhite, options)).toBe('it_1:o_oat,o_shot');
    expect(cartLineKey(flatWhite, selectedOptions(flatWhite, { g_milk: ['o_oat'] }))).toBe('it_1:o_oat');
  });

  it('adds price deltas to the unit price and multiplies by quantity', () => {
    const options = selectedOptions(flatWhite, { g_milk: ['o_oat'] });
    const line = { key: 'k', item: flatWhite, options, qty: 3 };
    expect(lineTotal(line)).toBe((50 + 20) * 3);
  });

  it('sums lines plus a tip', () => {
    const line = {
      key: 'k',
      item: flatWhite,
      options: selectedOptions(flatWhite, { g_milk: ['o_full'] }),
      qty: 2,
    };
    expect(cartTotal([line])).toBe(100);
    expect(cartTotal([line], 10)).toBe(110);
    expect(cartTotal([])).toBe(0);
  });

  it('blocks adding until required groups are satisfied', () => {
    expect(missingRequiredGroups(flatWhite, {})).toHaveLength(1);
    expect(missingRequiredGroups(flatWhite, { g_milk: ['o_full'] })).toHaveLength(0);
    // an optional group never blocks
    expect(missingRequiredGroups(flatWhite, { g_milk: ['o_full'], g_extra: [] })).toHaveLength(0);
  });
});

describe('merchant role filtering', () => {
  const ticket = (status: string): OrderTicket => ({
    id: status,
    status: status as OrderTicket['status'],
    tableNumber: 1,
    total: 0,
    createdAtMs: 0,
    note: '',
    linesSummary: [],
  });
  const orders = ['pending', 'preparing', 'ready', 'done', 'cancelled'].map(ticket);

  it('shows everything to the owner', () => {
    expect(visibleOrdersForRole(orders, 'owner')).toHaveLength(5);
  });

  it('hides finished orders from the cashier', () => {
    expect(visibleOrdersForRole(orders, 'cashier').map((o) => o.id)).toEqual([
      'pending',
      'preparing',
      'ready',
    ]);
    expect(visibleOrdersForRole(orders, 'staff')).toHaveLength(3);
  });

  it('shows only preparing orders to the barista', () => {
    expect(visibleOrdersForRole(orders, 'barista').map((o) => o.id)).toEqual(['preparing']);
  });

  it('shows preparing and ready to the waiter', () => {
    expect(visibleOrdersForRole(orders, 'waiter').map((o) => o.id)).toEqual(['preparing', 'ready']);
  });

  it('shows nothing to an unknown role', () => {
    expect(visibleOrdersForRole(orders, 'intruder')).toHaveLength(0);
  });

  it('picks the next transition per role', () => {
    expect(nextTransition(ticket('pending'), 'cashier')?.kind).toBe('accept');
    expect(nextTransition(ticket('pending'), 'barista')).toBeNull();
    expect(nextTransition(ticket('preparing'), 'waiter')?.kind).toBe('ready');
    expect(nextTransition(ticket('ready'), 'waiter')?.kind).toBe('done');
    expect(nextTransition(ticket('done'), 'owner')).toBeNull();
  });
});

describe('platform admin mappers', () => {
  it('maps the overview with defaults', () => {
    const overview = mapPlatformOverview({ shops_total: 4, mrr_estimate: 1200 });
    expect(overview.shopsTotal).toBe(4);
    expect(overview.mrrEstimate).toBe(1200);
    expect(overview.monthlyPrice).toBe(399);
  });

  it('maps settings with defaults', () => {
    const settings = mapPlatformSettings({ platform_name: 'ميزان' });
    expect(settings.platformName).toBe('ميزان');
    expect(settings.freeItemLimit).toBe(50);
    expect(settings.shopCreationEnabled).toBe(true);
    expect(mapPlatformSettings({ shop_creation_enabled: false }).shopCreationEnabled).toBe(false);
  });

  it('maps payment, signup and notification records', () => {
    const payment = mapPaymentRequest({ id: 'p1', shop_id: 's1', amount: 300 });
    expect(payment.status).toBe('pending');
    expect(payment.amount).toBe(300);
    const signup = mapSignupRequest({ id: 'r1', shop_name: 'كافيه' });
    expect(signup.usernameNormalized).toBe('');
    const notification = mapPlatformNotification({ id: 'n1', title: 't' });
    expect(unread(notification)).toBe(true);
    expect(unread({ ...notification, readAtMs: 5 })).toBe(false);
  });
});
