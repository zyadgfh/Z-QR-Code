const ORDERS_PAGE_SIZE = 50;

export async function loadShopWorkspaceResource(request, { label, setLoading, setError, onSuccess }) {
  setLoading(true);
  setError(null);
  try {
    onSuccess(await request());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setError(`${label}: ${message}`);
  } finally {
    setLoading(false);
  }
}

export function resolveShopWorkspaceView(section, state, fallbackErrors) {
  const resource = section;
  const loading = state[`${resource}Loading`];
  const error = state[`${resource}Error`];

  if (resource === 'details' && state.details !== null) {
    return error
      ? { kind: 'content', resource, error }
      : { kind: 'content', resource };
  }

  if (loading) return { kind: 'loading', resource };
  if (error) return { kind: 'retry', resource, error };
  if (resource === 'details') return { kind: 'retry', resource, error: fallbackErrors.details };
  return { kind: 'content', resource };
}

export function retryShopWorkspaceResource(resource, loaders) {
  return loaders[resource]();
}

export function getOrdersPageOffset(page) {
  return Math.max(0, page) * ORDERS_PAGE_SIZE;
}

/**
 * ترقيم الطلبات بمؤشرات بدل offset: كل صفحة مخزّنة كـcursor، فالصفحة بتقرا
 * صفحتها بس على السيرفر (offset في Firestore بيتحسب قراءات لكل وثيقة متخطّاة).
 */
export function ordersPageCursor(cursors, page) {
  const list = Array.isArray(cursors) ? cursors : [];
  const at = Math.max(0, page);
  return typeof list[at] === 'string' && list[at] ? list[at] : null;
}

export function withNextOrdersCursor(cursors, page, nextCursor) {
  const at = Math.max(0, page);
  const out = (Array.isArray(cursors) ? cursors : [])
    .slice(0, at + 1)
    .map((c) => (typeof c === 'string' && c ? c : null));
  if (typeof nextCursor === 'string' && nextCursor) out[at + 1] = nextCursor;
  return out;
}

export function ordersQueryForPage(page, cursors, size = ORDERS_PAGE_SIZE) {
  const cursor = ordersPageCursor(cursors, page);
  return `limit=${size}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
}

export function canGoToPreviousOrdersPage(page) {
  return page > 0;
}

export function getPreviousOrdersPage(page) {
  return Math.max(0, page - 1);
}

export function canGoToNextOrdersPage(page, total) {
  return (page + 1) * ORDERS_PAGE_SIZE < total;
}

export function getNextOrdersPage(page, total) {
  return canGoToNextOrdersPage(page, total) ? page + 1 : page;
}
