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
export function canGoToPreviousOrdersPage(page: number): boolean;
export function getPreviousOrdersPage(page: number): number;
export function canGoToNextOrdersPage(page: number, total: number): boolean;
export function getNextOrdersPage(page: number, total: number): number;
