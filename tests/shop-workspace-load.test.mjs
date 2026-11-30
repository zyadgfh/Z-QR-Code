import { test } from 'node:test';
import assert from 'node:assert/strict';

const loaderModule = await import('../client/src/pages/admin/shopWorkspaceLoad.mjs').catch(() => null);

function requiredExport(name) {
  assert.equal(typeof loaderModule?.[name], 'function', `${name} should be exported`);
  return loaderModule[name];
}

function resourceState() {
  return {
    loading: false,
    error: null,
    data: null,
    setLoading(value) { this.loading = value; },
    setError(value) { this.error = value; },
    setData(value) { this.data = value; },
  };
}

function handlers(state, label) {
  return {
    label,
    setLoading: (value) => state.setLoading(value),
    setError: (value) => state.setError(value),
    onSuccess: (value) => state.setData(value),
  };
}

test('one failed workspace resource settles its error without suppressing successful siblings', async () => {
  assert.equal(typeof loaderModule?.loadShopWorkspaceResource, 'function', 'resource loader should be exported');
  const { loadShopWorkspaceResource } = loaderModule;
  const details = resourceState();
  const staff = resourceState();
  const orders = resourceState();

  await Promise.all([
    loadShopWorkspaceResource(async () => ({ id: 'shop-1' }), handlers(details, 'Shop details')),
    loadShopWorkspaceResource(async () => { throw new Error('HTTP 500'); }, handlers(staff, 'Team')),
    loadShopWorkspaceResource(async () => ({ items: [{ id: 'order-1' }], total: 1 }), handlers(orders, 'Orders')),
  ]);

  assert.deepEqual(details.data, { id: 'shop-1' });
  assert.equal(details.loading, false);
  assert.equal(details.error, null);
  assert.equal(staff.data, null);
  assert.equal(staff.loading, false);
  assert.equal(staff.error, 'Team: HTTP 500');
  assert.deepEqual(orders.data, { items: [{ id: 'order-1' }], total: 1 });
  assert.equal(orders.loading, false);
  assert.equal(orders.error, null);
});

test('a failed workspace resource can be retried and clears its error on success', async () => {
  assert.equal(typeof loaderModule?.loadShopWorkspaceResource, 'function', 'resource loader should be exported');
  const { loadShopWorkspaceResource } = loaderModule;
  const staff = resourceState();
  let attempts = 0;
  const request = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('temporary failure');
    return [{ id: 'staff-1' }];
  };

  await loadShopWorkspaceResource(request, handlers(staff, 'Team'));
  assert.equal(staff.loading, false);
  assert.equal(staff.error, 'Team: temporary failure');
  assert.equal(staff.data, null);

  await loadShopWorkspaceResource(request, handlers(staff, 'Team'));
  assert.equal(staff.loading, false);
  assert.equal(staff.error, null);
  assert.deepEqual(staff.data, [{ id: 'staff-1' }]);
  assert.equal(attempts, 2);
});

test('details failure exposes retry while successful staff and orders remain available', () => {
  const resolveView = requiredExport('resolveShopWorkspaceView');
  const state = {
    details: null,
    detailsLoading: false,
    detailsError: 'Shop details: HTTP 500',
    staffLoading: false,
    staffError: null,
    ordersLoading: false,
    ordersError: null,
  };
  const fallbacks = { details: 'Could not load shop details', staff: 'Could not load team', orders: 'Could not load orders' };

  assert.deepEqual(resolveView('details', state, fallbacks), {
    kind: 'retry', resource: 'details', error: 'Shop details: HTTP 500',
  });
  assert.deepEqual(resolveView('staff', state, fallbacks), { kind: 'content', resource: 'staff' });
  assert.deepEqual(resolveView('orders', state, fallbacks), { kind: 'content', resource: 'orders' });
});

test('each selected resource has its own loading, retry, and content view', () => {
  const resolveView = requiredExport('resolveShopWorkspaceView');
  const fallbacks = { details: 'Details unavailable', staff: 'Team unavailable', orders: 'Orders unavailable' };
  const state = {
    details: null,
    detailsLoading: true,
    detailsError: null,
    staffLoading: false,
    staffError: 'Team: HTTP 500',
    ordersLoading: false,
    ordersError: 'Orders: HTTP 503',
  };

  assert.deepEqual(resolveView('details', state, fallbacks), { kind: 'loading', resource: 'details' });
  assert.deepEqual(resolveView('staff', state, fallbacks), { kind: 'retry', resource: 'staff', error: 'Team: HTTP 500' });
  assert.deepEqual(resolveView('orders', state, fallbacks), { kind: 'retry', resource: 'orders', error: 'Orders: HTTP 503' });

  state.details = { id: 'shop-1' };
  state.detailsLoading = true;
  state.detailsError = 'Shop details: stale response failed';
  assert.deepEqual(resolveView('details', state, fallbacks), {
    kind: 'content', resource: 'details', error: 'Shop details: stale response failed',
  });
});

test('retry dispatch invokes only the selected resource loader', async () => {
  const retryResource = requiredExport('retryShopWorkspaceResource');
  const calls = [];
  const loaders = {
    details: async () => { calls.push('details'); },
    staff: async () => { calls.push('staff'); },
    orders: async () => { calls.push('orders'); },
  };

  await retryResource('staff', loaders);
  assert.deepEqual(calls, ['staff']);
  await retryResource('orders', loaders);
  assert.deepEqual(calls, ['staff', 'orders']);
});

test('order pagination computes offsets and enforces first/last-page boundaries', () => {
  const getOffset = requiredExport('getOrdersPageOffset');
  const nextPage = requiredExport('getNextOrdersPage');
  const previousPage = requiredExport('getPreviousOrdersPage');
  const canNext = requiredExport('canGoToNextOrdersPage');
  const canPrevious = requiredExport('canGoToPreviousOrdersPage');

  assert.equal(getOffset(0), 0);
  assert.equal(nextPage(0, 120), 1);
  assert.equal(getOffset(nextPage(0, 120)), 50);
  assert.equal(nextPage(1, 120), 2);
  assert.equal(getOffset(nextPage(1, 120)), 100);
  assert.equal(canNext(2, 120), false);
  assert.equal(nextPage(2, 120), 2);
  assert.equal(canPrevious(0), false);
  assert.equal(previousPage(0), 0);
  assert.equal(previousPage(2), 1);
});
