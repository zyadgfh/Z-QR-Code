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
  /** raw order docs carry the customer rating; the public status shape does not */
  rating?: { stars: number; comment: string; createdAtMs: number } | null;
  paymentStatus?: 'unpaid' | 'paid' | 'refunded';
  paymentMethod?: string | null;
}

/** Open cashier shift (`GET /api/shop/finance/shift`), or null when none is open. */
export interface ShiftState {
  id: string;
  openedAtMs: number;
  openingCash: number;
  totals: { cash: number; card: number; instapay: number; wallet: number; other?: number };
  cashExpenses: number;
  userName?: string;
}

export interface ShiftCloseResult extends ShiftState {
  expectedCash: number;
  countedCash: number;
  difference: number;
}

/** Aggregates from `GET /api/shop/analytics` — only the fields the mobile tabs use. */
export interface ShopAnalytics {
  currency: string;
  ordersCount: number;
  revenue: number;
  avgBasket: number;
  ratings: { count: number; avg: number | null; dist: number[] };
  topItems: { name: string; qty: number; revenue: number }[];
}

/** Internal POS menu (`GET /api/shop/pos/menu`): no shop wrapper, currency defaults to EGP. */
export interface PosMenu {
  currency: string;
  categories: MenuCategory[];
  items: MenuItem[];
}

/**
 * `reservations` rows — server/services/reservations.js. The day and the time
 * stay shop-local strings (`YYYY-MM-DD`, `HH:MM`); the server stores them that
 * way and compares `time` as minutes since midnight.
 */
export type ReservationStatus = 'booked' | 'arrived' | 'no_show' | 'cancelled';

export const RESERVATION_STATUSES: ReservationStatus[] = ['booked', 'arrived', 'no_show', 'cancelled'];

/** The server's NEXT map: the only moves PATCH /reservations/:id accepts. */
export const RESERVATION_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  booked: ['arrived', 'no_show', 'cancelled'],
  arrived: ['cancelled'],
  no_show: [],
  cancelled: [],
};

export interface Reservation {
  id: string;
  customerName: string;
  phone?: string;
  /** Shop-local day, `YYYY-MM-DD`. */
  date: string;
  /** Shop-local time, `HH:MM`. */
  time: string;
  partySize: number;
  tableNumber?: number;
  status: ReservationStatus;
  note?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

/** `summary` on GET /api/shop/reservations — cancelled bookings are left out. */
export interface ReservationSummary {
  bookings: number;
  covers: number;
  arrived: number;
  no_show: number;
}

export interface ReservationDay {
  date: string;
  reservations: Reservation[];
  summary: ReservationSummary;
  tableCount: number;
}

/** server/services/inventory.js UNITS — the server rejects any other value. */
export type InventoryUnit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'box' | 'pack' | 'bottle';

export const INVENTORY_UNITS: InventoryUnit[] = ['kg', 'g', 'l', 'ml', 'piece', 'box', 'pack', 'bottle'];

/** The reasons POST /inventory/:id/stock accepts; `order`/`cancel` belong to the order flow. */
export type StockReason = 'restock' | 'waste' | 'count' | 'manual';

export const STOCK_REASONS: StockReason[] = ['restock', 'waste', 'count', 'manual'];

export interface InventoryItem {
  id: string;
  name: string;
  nameEn?: string;
  unit: InventoryUnit;
  /** Localised unit name from the server (`unit_label`). */
  unitLabel: string;
  /** Absolute on-hand quantity. Can be negative: order deductions are not clamped. */
  stock: number;
  /** `par_level` — the reorder floor. `low` is true at or below it. */
  parLevel: number;
  supplier?: string;
  note?: string;
  active: boolean;
  /** Server-computed: par_level > 0 && stock <= par_level. */
  low: boolean;
  updatedAtMs: number;
  /** Only present when the member may see cost (menu or prices permission). */
  unitCost?: number;
  value?: number;
}

export interface InventoryUnitOption {
  value: InventoryUnit;
  label: string;
}

export interface InventorySummary {
  items: number;
  low: number;
  out: number;
  value?: number;
  lowNames?: string[];
}

/** `GET /api/shop/inventory` body: rows, the unit enum, and the shop's counters. */
export interface InventorySnapshot {
  items: InventoryItem[];
  units: InventoryUnitOption[];
  summary: InventorySummary;
}

/** POST /inventory and PUT /inventory/:id accept this field set (server `fields()`). */
export interface InventoryItemInput {
  name: string;
  nameEn?: string;
  unit: InventoryUnit;
  stock: number;
  parLevel: number;
  unitCost: number;
  supplier?: string;
  note?: string;
}

/** One row of `GET /api/shop/inventory/moves` — stock_moves docs, newest first. */
export interface StockMove {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: InventoryUnit;
  /** signed change; order deductions are negative */
  delta: number;
  stockAfter: number;
  /** restock | waste | count | manual | order | cancel */
  reason: string;
  orderId?: string;
  note?: string;
  userName?: string;
  createdAtMs: number;
}

/** One ingredient row inside a recipe as `GET /api/shop/recipes` shapes it. */
export interface RecipeLine {
  ingredientId: string;
  qty: number;
  name?: string;
  unit?: InventoryUnit | null;
  unitLabel?: string | null;
  unitCost: number;
  /** true when the ingredient no longer exists in stock */
  missing: boolean;
  lineCost: number;
}

/** `GET /api/shop/recipes` row; cost comes from the server, never recomputed here. */
export interface Recipe {
  itemId: string;
  lines: RecipeLine[];
  cost: number;
  updatedAtMs?: number;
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
  const rawRating = isObject(j.rating) ? j.rating : null;
  const paymentStatus = str(j.payment_status, 'unpaid');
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
    rating: rawRating
      ? {
          stars: num(rawRating.stars, 0),
          comment: str(rawRating.comment),
          createdAtMs: num(rawRating.created_at, 0),
        }
      : null,
    paymentStatus: paymentStatus === 'paid' || paymentStatus === 'refunded' ? paymentStatus : 'unpaid',
    paymentMethod: optStr(j.payment_method),
  };
}

export function mapShift(json: unknown): ShiftState | null {
  if (!isObject(json)) return null;
  const j = json;
  const id = str(j.id);
  if (!id) return null;
  const totalsRaw = asObject(j.totals);
  return {
    id,
    openedAtMs: num(j.opened_at, 0),
    openingCash: num(j.opening_cash, 0),
    totals: {
      cash: num(totalsRaw.cash, 0),
      card: num(totalsRaw.card, 0),
      instapay: num(totalsRaw.instapay, 0),
      wallet: num(totalsRaw.wallet, 0),
      other: num(totalsRaw.other, 0),
    },
    cashExpenses: num(j.cash_expenses, 0),
    userName: optStr(j.user_name),
  };
}

export function mapShiftClose(json: unknown): ShiftCloseResult {
  const base = mapShift(json) ?? { id: '', openedAtMs: 0, openingCash: 0, totals: { cash: 0, card: 0, instapay: 0, wallet: 0 }, cashExpenses: 0 };
  const j = asObject(json);
  return {
    ...base,
    expectedCash: num(j.expected_cash, 0),
    countedCash: num(j.counted_cash, 0),
    difference: num(j.difference, 0),
  };
}

export function mapShopAnalytics(json: unknown): ShopAnalytics {
  const j = asObject(json);
  const ratings = asObject(j.ratings);
  return {
    currency: str(j.currency, 'EGP'),
    ordersCount: num(j.orders_count, 0),
    revenue: num(j.revenue, 0),
    avgBasket: num(j.avg_basket, 0),
    ratings: {
      count: num(ratings.count, 0),
      avg: typeof ratings.avg === 'number' && Number.isFinite(ratings.avg) ? ratings.avg : null,
      dist: asArray(ratings.dist).map((d) => num(d, 0)),
    },
    topItems: asArray(j.top_items).map((raw) => {
      const item = asObject(raw);
      return { name: str(item.name), qty: num(item.qty, 0), revenue: num(item.revenue, 0) };
    }),
  };
}

function asReservationStatus(value: string): ReservationStatus {
  return (RESERVATION_STATUSES as string[]).includes(value) ? (value as ReservationStatus) : 'booked';
}

export function mapReservation(json: unknown): Reservation {
  const j = asObject(json);
  const createdAtMs = num(j.created_at, 0);
  return {
    id: str(j.id),
    customerName: str(j.customer_name),
    phone: optStr(j.phone),
    date: str(j.date),
    time: str(j.time),
    partySize: num(j.party_size, 1),
    tableNumber: optNum(j.table_number),
    status: asReservationStatus(str(j.status, 'booked')),
    note: optStr(j.note),
    createdAtMs,
    updatedAtMs: num(j.updated_at, createdAtMs),
  };
}

export function mapReservationDay(json: unknown): ReservationDay {
  const j = asObject(json);
  const summary = asObject(j.summary);
  return {
    date: str(j.date),
    reservations: asArray(j.reservations).map(mapReservation),
    summary: {
      bookings: num(summary.bookings, 0),
      covers: num(summary.covers, 0),
      arrived: num(summary.arrived, 0),
      no_show: num(summary.no_show, 0),
    },
    tableCount: num(j.table_count, 0),
  };
}

function asUnit(value: unknown): InventoryUnit {
  const raw = str(value);
  return (INVENTORY_UNITS as string[]).includes(raw) ? (raw as InventoryUnit) : 'piece';
}

export function mapInventoryItem(json: unknown): InventoryItem {
  const j = asObject(json);
  const unit = asUnit(j.unit);
  const stock = num(j.stock, 0);
  const parLevel = num(j.par_level, 0);
  const unitCost = optNum(j.unit_cost);
  const value = optNum(j.value);
  return {
    id: str(j.id),
    name: str(j.name),
    nameEn: optStr(j.name_en),
    unit,
    unitLabel: str(j.unit_label, unit),
    stock,
    parLevel,
    supplier: optStr(j.supplier),
    note: optStr(j.note),
    active: j.active !== false,
    low: typeof j.low === 'boolean' ? j.low : parLevel > 0 && stock <= parLevel,
    updatedAtMs: num(j.updated_at, 0),
    ...(unitCost === undefined ? {} : { unitCost }),
    ...(value === undefined ? {} : { value }),
  };
}

export function mapInventorySnapshot(json: unknown): InventorySnapshot {
  const j = asObject(json);
  const summary = asObject(j.summary);
  const value = optNum(summary.value);
  return {
    items: asArray(j.items).map(mapInventoryItem),
    units: asArray(j.units).map((raw) => {
      const option = asObject(raw);
      return { value: asUnit(option.value), label: str(option.label, str(option.value)) };
    }),
    summary: {
      items: num(summary.items, 0),
      low: num(summary.low, 0),
      out: num(summary.out, 0),
      ...(value === undefined ? {} : { value }),
      ...(Array.isArray(summary.low_names)
        ? { lowNames: asArray(summary.low_names).map((name) => str(name)) }
        : {}),
    },
  };
}

export function mapStockMove(json: unknown): StockMove {
  const j = asObject(json);
  return {
    id: str(j.id),
    ingredientId: str(j.ingredient_id),
    ingredientName: str(j.ingredient_name),
    unit: asUnit(j.unit),
    delta: num(j.delta, 0),
    stockAfter: num(j.stock_after, 0),
    reason: str(j.reason, 'manual'),
    orderId: optStr(j.order_id),
    note: optStr(j.note),
    userName: optStr(j.user_name),
    createdAtMs: num(j.created_at, 0),
  };
}

export function mapRecipe(json: unknown): Recipe {
  const j = asObject(json);
  return {
    itemId: str(j.item_id),
    lines: asArray(j.lines).map((raw) => {
      const line = asObject(raw);
      return {
        ingredientId: str(line.ingredient_id),
        qty: num(line.qty, 0),
        name: optStr(line.name),
        unit: line.unit === null ? null : asUnit(line.unit),
        unitLabel: optStr(line.unit_label) ?? (line.unit === null ? null : asUnit(line.unit)),
        unitCost: num(line.unit_cost, 0),
        missing: line.missing === true,
        lineCost: num(line.line_cost, 0),
      };
    }),
    cost: num(j.cost, 0),
    updatedAtMs: optNum(j.updated_at),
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

/** إعداد المقهى في4 خطوات (البند 3) — مرآة رد /api/shop/onboarding */
export interface OnboardingStatus {
  published: boolean;
  url: string | null;
  shop: {
    name: string;
    slug: string;
    currency: string;
    taxPercent: number | null;
    hours: Array<{ open: string; close: string } | null> | null;
    tableCount: number | null;
  };
  steps: { identity: boolean; hours: boolean; menu: boolean };
  menuItems: number;
  missing: string[];
}

/** نتيجة استيراد منيو CSV (معاينة أو اعتماد) */
export interface MenuImportResult {
  dryRun: boolean;
  createdCategories: number;
  createdItems: number;
  errors: Array<{ row: number; error: string }>;
}
