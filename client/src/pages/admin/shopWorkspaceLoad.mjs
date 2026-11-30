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
