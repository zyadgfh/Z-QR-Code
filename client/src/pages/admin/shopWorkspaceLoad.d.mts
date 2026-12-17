export type ShopWorkspaceResource = 'details' | 'staff' | 'orders';

export interface ShopWorkspaceLoadHandlers<T> {
  label: string;
  setLoading: (loading: boolean) => void;
  setError: (message: string | null) => void;
  onSuccess: (value: T) => void;
}

export interface ShopWorkspaceViewState {
  details: unknown | null;
  detailsLoading: boolean;
  detailsError: string | null;
  staffLoading: boolean;
  staffError: string | null;
  ordersLoading: boolean;
  ordersError: string | null;
}

export type ShopWorkspaceView =
  | { kind: 'loading'; resource: ShopWorkspaceResource }
  | { kind: 'retry'; resource: ShopWorkspaceResource; error: string }
  | { kind: 'content'; resource: ShopWorkspaceResource; error?: string };

export function loadShopWorkspaceResource<T>(
  request: () => Promise<T>,
  handlers: ShopWorkspaceLoadHandlers<T>,
): Promise<void>;

export function resolveShopWorkspaceView(
  section: ShopWorkspaceResource,
  state: ShopWorkspaceViewState,
  fallbackErrors: Record<ShopWorkspaceResource, string>,
): ShopWorkspaceView;

export function retryShopWorkspaceResource(
  resource: ShopWorkspaceResource,
  loaders: Record<ShopWorkspaceResource, () => Promise<void>>,
): Promise<void>;

export function getOrdersPageOffset(page: number): number;
export function ordersPageCursor(cursors: (string | null | undefined)[], page: number): string | null;
export function withNextOrdersCursor(cursors: (string | null | undefined)[], page: number, nextCursor: string | null | undefined): (string | null)[];
export function ordersQueryForPage(page: number, cursors: (string | null | undefined)[], size?: number): string;
export function canGoToPreviousOrdersPage(page: number): boolean;
export function getPreviousOrdersPage(page: number): number;
export function canGoToNextOrdersPage(page: number, total: number): boolean;
export function getNextOrdersPage(page: number, total: number): number;
