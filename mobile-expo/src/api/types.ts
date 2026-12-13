/**
 * Models ported from `mobile/lib/core/models/models.dart` and
 * `payment_models.dart`. Every mapper is defensive: missing fields default
 * instead of throwing, exactly like the Dart `fromJson` maps.
 */

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'done' | 'cancelled' | 'accepted';

export interface OptionChoice {
  id: string;
  name: string;
  nameEn?: string;
  priceDelta: number;
}

export interface OptionGroup {
  id: string;
  name: string;
  nameEn?: string;
  /** `selection` is "single" unless the server says "multi" */
  single: boolean;
  required: boolean;
  options: OptionChoice[];
}

export interface MenuCategory {
  id: string;
  name: string;
  nameEn?: string;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  price: number;
  soldOut: boolean;
  calories?: number;
  allergens: string[];
  groups: OptionGroup[];
}

export interface ShopMenu {
  open: boolean;
  slug: string;
  shopName: string;
  currency: string;
  tagline?: string;
  phone?: string;
  defaultEtaMinutes: number;
  loyaltyEnabled: boolean;
  /** the shop's own brand colour, when the API provides one */
  brandColor?: string;
  categories: MenuCategory[];
  items: MenuItem[];
}

export interface CartLine {
  key: string;
  item: MenuItem;
  options: OptionChoice[];
  qty: number;
}

export interface OrderTicket {
  id: string;
  status: OrderStatus;
  tableNumber: number;
  total: number;
  createdAtMs: number;
  etaMinutes?: number;
  note: string;
  linesSummary: string[];
  clientToken?: string;
}

export interface PlatformOverview {
  shopsTotal: number;
  shopsFree: number;
  shopsPro: number;
  shopsTrial: number;
  shopsActive: number;
  shopsLocked: number;
  shopsArchived: number;
  ordersToday: number;
  ordersMonth: number;
  itemsTotal: number;
  mrrEstimate: number;
  monthlyPrice: number;
}

export interface PlatformShop {
  id: string;
  slug: string;
  name: string;
  phone: string;
  ownerEmail?: string;
  currency: string;
  plan: string;
  status: string;
  locked: boolean;
  archived: boolean;
  tableCount: number;
  paidUntilMs?: number;
  trialEndsAtMs?: number;
}

export interface PlatformSettings {
  platformName: string;
  platformDescription: string;
  supportEmail: string;
  monthlyPrice: number;
  paymentInstructions: string;
  freeItemLimit: number;
  freeOrderLimit: number;
  defaultLanguage: string;
  shopCreationEnabled: boolean;
}

export interface PaymentRequest {
  id: string;
  shopId: string;
  status: string;
  amount: number;
  currency: string;
  proofFilename: string;
  proofMime: string;
  createdAtMs: number;
  rejectionReason?: string;
}

export interface SignupRequest {
  id: string;
  shopName: string;
  suggestedSlug: string;
  usernameNormalized: string;
  identifierKind: string;
  status: string;
  createdAtMs: number;
  createdSlug?: string;
  rejectionReason?: string;
}

export interface PlatformNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  createdAtMs: number;
  readAtMs?: number;
}

// --- helpers ---------------------------------------------------------------

export type Json = Record<string, unknown>;

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asObject(value: unknown): Json {
  return isObject(value) ? value : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

export function num(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function optNum(value: unknown): number | undefined {
  const parsed = num(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function optStr(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// --- mappers ---------------------------------------------------------------

export function mapOptionChoice(json: unknown): OptionChoice {
  const j = asObject(json);
  return {
    id: str(j.id),
    name: str(j.name),
    nameEn: optStr(j.name_en),
    priceDelta: num(j.price_delta, 0),
  };
}

export function mapOptionGroup(json: unknown): OptionGroup {
  const j = asObject(json);
  return {
    id: str(j.id),
    name: str(j.name),
    nameEn: optStr(j.name_en),
    single: j.selection !== 'multi',
    required: j.required === true,
    options: asArray(j.options).map(mapOptionChoice),
  };
}

export function mapCategory(json: unknown): MenuCategory {
  const j = asObject(json);
  return { id: str(j.id), name: str(j.name), nameEn: optStr(j.name_en) };
}

export function mapMenuItem(json: unknown): MenuItem {
  const j = asObject(json);
  return {
    id: str(j.id),
    categoryId: str(j.category_id),
    name: str(j.name),
    nameEn: optStr(j.name_en),
    description: optStr(j.description),
    descriptionEn: optStr(j.description_en),
    price: num(j.price, 0),
    soldOut: j.sold_out === true || j.available === false,
    calories: optNum(j.calories),
    allergens: asArray(j.allergens).map((a) => str(a)),
    groups: asArray(j.groups).map(mapOptionGroup),
  };
}

export function mapShopMenu(fallbackSlug: string, json: unknown): ShopMenu {
  const j = asObject(json);
  const shop = asObject(j.shop);
  const loyalty = isObject(shop.loyalty) ? shop.loyalty : undefined;
  return {
    open: j.open !== false,
    slug: str(shop.slug, fallbackSlug),
    shopName: str(shop.name, fallbackSlug),
    currency: str(shop.currency, 'EGP'),
    tagline: optStr(shop.tagline),
    phone: optStr(shop.phone),
    defaultEtaMinutes: num(shop.default_eta_minutes, 15),
    loyaltyEnabled: loyalty !== undefined && loyalty.enabled !== false,
    brandColor: optStr(shop.color) ?? optStr(shop.brand_color) ?? optStr(shop.tint),
    categories: asArray(j.categories).map(mapCategory),
    items: asArray(j.items).map(mapMenuItem),
  };
}

/** `waiting` arrives from the server and means `pending`. */
export function normalizeStatus(raw: unknown): OrderStatus {
  const value = str(raw, 'pending');
  if (value === 'waiting') return 'pending';
  if (
    value === 'pending' ||
    value === 'preparing' ||
    value === 'ready' ||
    value === 'done' ||
    value === 'cancelled' ||
    value === 'accepted'
  ) {
    return value;
  }
  return 'pending';
}

/** Terminal states stop the order-status polling. */
export function isTerminal(status: OrderStatus): boolean {
  return status === 'done' || status === 'cancelled';
}

export function mapOrderTicket(json: unknown): OrderTicket {
  const j = asObject(json);
  const summary = asArray(j.items).map((it) => {
    const item = asObject(it);
    return `${num(item.qty, 1)}x ${str(item.name)}`;
  });
  return {
    id: str(j.id),
    status: normalizeStatus(j.status ?? j.state),
    tableNumber: num(j.table_number, 0),
    total: num(j.total, 0),
    createdAtMs: num(j.created_at, Date.now()),
    etaMinutes: optNum(j.eta_minutes),
    note: str(j.note),
    linesSummary: summary,
    clientToken: optStr(j.client_token),
  };
}

export function mapPlatformOverview(json: unknown): PlatformOverview {
  const j = asObject(json);
  return {
    shopsTotal: num(j.shops_total, 0),
    shopsFree: num(j.shops_free, 0),
    shopsPro: num(j.shops_pro, 0),
    shopsTrial: num(j.shops_trial, 0),
    shopsActive: num(j.shops_active, 0),
    shopsLocked: num(j.shops_locked, 0),
    shopsArchived: num(j.shops_archived, 0),
    ordersToday: num(j.orders_today, 0),
    ordersMonth: num(j.orders_month, 0),
    itemsTotal: num(j.items_total, 0),
    mrrEstimate: num(j.mrr_estimate, 0),
    monthlyPrice: num(j.monthly_price, 399),
  };
}

export function mapPlatformShop(json: unknown): PlatformShop {
  const j = asObject(json);
  return {
    id: str(j.id),
    slug: str(j.slug),
    name: str(j.name),
    phone: str(j.phone),
    ownerEmail: optStr(j.owner_email),
    currency: str(j.currency, 'EGP'),
    plan: str(j.plan, 'free'),
    status: str(j.status, 'trial'),
    locked: j.locked === true,
    archived: j.archived === true,
    tableCount: num(j.table_count, 8),
    paidUntilMs: optNum(j.paid_until),
    trialEndsAtMs: optNum(j.trial_ends_at),
  };
}

export function mapPlatformSettings(json: unknown): PlatformSettings {
  const j = asObject(json);
  return {
    platformName: str(j.platform_name, 'QR Menu'),
    platformDescription: str(j.platform_description),
    supportEmail: str(j.support_email),
    monthlyPrice: num(j.monthly_price, 399),
    paymentInstructions: str(j.payment_instructions),
    freeItemLimit: num(j.free_item_limit, 50),
    freeOrderLimit: num(j.free_order_limit, 200),
    defaultLanguage: str(j.default_language, 'ar'),
    shopCreationEnabled: j.shop_creation_enabled !== false,
  };
}

export function mapPaymentRequest(json: unknown): PaymentRequest {
  const j = asObject(json);
  return {
    id: str(j.id),
    shopId: str(j.shop_id),
    status: str(j.status, 'pending'),
    amount: num(j.amount, 399),
    currency: str(j.currency, 'EGP'),
    proofFilename: str(j.proof_filename, 'proof'),
    proofMime: str(j.proof_mime, 'application/octet-stream'),
    createdAtMs: num(j.created_at, 0),
    rejectionReason: optStr(j.rejection_reason),
  };
}

export function mapSignupRequest(json: unknown): SignupRequest {
  const j = asObject(json);
  return {
    id: str(j.id),
    shopName: str(j.shop_name),
    suggestedSlug: str(j.suggested_slug),
    usernameNormalized: str(j.username_normalized),
    identifierKind: str(j.identifier_kind, 'email'),
    status: str(j.status, 'pending'),
    createdAtMs: num(j.created_at, 0),
    createdSlug: optStr(j.created_slug),
    rejectionReason: optStr(j.rejection_reason),
  };
}

export function mapPlatformNotification(json: unknown): PlatformNotification {
  const j = asObject(json);
  return {
    id: str(j.id),
    type: str(j.type, 'info'),
    title: str(j.title),
    body: str(j.body),
    createdAtMs: num(j.created_at, 0),
    readAtMs: optNum(j.read_at),
  };
}

export function unread(notification: PlatformNotification): boolean {
  return !notification.readAtMs;
}

// --- cart helpers ----------------------------------------------------------

export function cartLineKey(item: MenuItem, options: OptionChoice[]): string {
  const ids = options
    .map((o) => o.id)
    .slice()
    .sort()
    .join(',');
  return `${item.id}:${ids}`;
}

export function lineUnitPrice(line: Pick<CartLine, 'item' | 'options'>): number {
  return line.item.price + line.options.reduce((sum, o) => sum + o.priceDelta, 0);
}

export function lineTotal(line: CartLine): number {
  return lineUnitPrice(line) * line.qty;
}

export function cartTotal(lines: CartLine[], tip = 0): number {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0) + tip;
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

/** Required option groups must be satisfied before an item can be added. */
export function missingRequiredGroups(item: MenuItem, chosen: Record<string, string[]>): OptionGroup[] {
  return item.groups.filter((group) => {
    if (!group.required) return false;
    const picked = chosen[group.id] ?? [];
    return picked.length === 0;
  });
}

export function selectedOptions(item: MenuItem, chosen: Record<string, string[]>): OptionChoice[] {
  const out: OptionChoice[] = [];
  for (const group of item.groups) {
    const ids = chosen[group.id] ?? [];
    for (const option of group.options) {
      if (ids.includes(option.id)) out.push(option);
    }
  }
  return out;
}

/** Merchant role filtering, exactly as the Flutter shell does it. */
export function visibleOrdersForRole(orders: OrderTicket[], role: string): OrderTicket[] {
  if (role === 'owner') return orders;
  if (role === 'cashier' || role === 'staff') {
    return orders.filter((o) => o.status !== 'done' && o.status !== 'cancelled');
  }
  if (role === 'barista') return orders.filter((o) => o.status === 'preparing');
  if (role === 'waiter') {
    return orders.filter((o) => o.status === 'preparing' || o.status === 'ready');
  }
  return [];
}

/** Next transition for an order card, per role. */
export function nextTransition(
  order: OrderTicket,
  role: string,
): { kind: 'accept' | 'ready' | 'done'; label: 'accept' | 'ready' | 'done' } | null {
  const isOwner = role === 'owner';
  const isCashier = role === 'cashier' || role === 'staff';
  const isWaiter = role === 'waiter';
  if (order.status === 'pending' && (isOwner || isCashier)) {
    return { kind: 'accept', label: 'accept' };
  }
  if (order.status === 'preparing' && (isOwner || isWaiter || isCashier)) {
    return { kind: 'ready', label: 'ready' };
  }
  if (order.status === 'ready' && (isOwner || isWaiter || isCashier)) {
    return { kind: 'done', label: 'done' };
  }
  return null;
}

export function threeStepStatus(status: OrderStatus): 0 | 1 | 2 {
  if (status === 'pending') return 0;
  if (status === 'accepted' || status === 'preparing') return 1;
  return 2;
}

/** `table_number: 0` means there is no table; never render "Table 0". */
export function hasTable(tableNumber: number): boolean {
  return Number.isFinite(tableNumber) && tableNumber > 0;
}
