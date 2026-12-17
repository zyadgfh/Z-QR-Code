/**
 * Local demo data, ported from `api_client.dart`.
 *
 * It is only ever used when `demoFallbackAllowed` returns true for the slug, the
 * session or the explicit build flag. Everywhere else the failure is surfaced.
 * A fake success is worse than a visible failure.
 */
import type {
  CartLine,
  InventoryItem,
  InventorySnapshot,
  InventoryUnit,
  InventoryUnitOption,
  OrderTicket,
  PlatformNotification,
  PlatformOverview,
  PlatformSettings,
  PlatformShop,
  Recipe,
  Reservation,
  ReservationDay,
  ShopMenu,
  StockMove,
} from './types';

export const DEMO_ADMIN_TOKEN = 'demo_platform_admin_session';
export const DEMO_MERCHANT_TOKEN = 'demo_verified_session';

export function isDemoToken(token: string | null | undefined): boolean {
  return token === DEMO_ADMIN_TOKEN || token === DEMO_MERCHANT_TOKEN;
}

export interface DemoAccount {
  token: string;
  role: string;
}

/**
 * Built-in demo accounts that survive a server that was never seeded.
 * Demo entry only applies when the real login fails or the server is
 * unreachable, and it stores a demo token, never a real one.
 */
export function matchBuiltInDemoAccount(email: string, password: string): DemoAccount | null {
  const normalized = email.trim().toLowerCase();
  if (normalized === 'admin@qrmenu.app' && password === 'admin123') {
    return { token: DEMO_ADMIN_TOKEN, role: 'platform_admin' };
  }
  if (normalized === 'owner@nile.app' && (password === 'owner123' || password === 'demo1234')) {
    return { token: DEMO_MERCHANT_TOKEN, role: 'owner' };
  }
  if (normalized === 'staff@nile.app' && password === 'staff123') {
    return { token: DEMO_MERCHANT_TOKEN, role: 'staff' };
  }
  return null;
}

/**
 * Demo fallback is narrow on purpose: a demo session, the demo shop slug, or an
 * explicit build flag. Nothing else.
 */
export function demoFallbackAllowed(input: {
  slug?: string | null;
  isDemoSession: boolean;
  allowOfflineDemo: boolean;
}): boolean {
  if (input.isDemoSession) return true;
  if (input.allowOfflineDemo) return true;
  return input.slug === 'nile-cafe';
}

export const demoPlatformSettings: PlatformSettings = {
  platformName: 'Z QR Code',
  platformDescription: 'منصة قوائم QR والطلبات اللحظية للمطاعم والكافيهات',
  supportEmail: 'support@qrmenu.app',
  monthlyPrice: 300,
  paymentInstructions: 'التحويل عبر InstaPay أو فودافون كاش ثم الضغط على تفعيل الدفع',
  freeItemLimit: 50,
  freeOrderLimit: 200,
  defaultLanguage: 'ar',
  shopCreationEnabled: true,
};

const now = Date.now();

export const demoPlatformShops: PlatformShop[] = [
  {
    id: 'shop_nile',
    slug: 'nile-cafe',
    name: 'كافيه النيل المختص',
    phone: '01000000000',
    ownerEmail: 'owner@nile.app',
    currency: 'EGP',
    plan: 'pro',
    status: 'active',
    locked: false,
    archived: false,
    tableCount: 12,
    paidUntilMs: now + 26 * 24 * 60 * 60 * 1000,
  },
  {
    id: 'shop_roast',
    slug: 'cairo-roastery',
    name: 'محمصة القاهرة المختصة',
    phone: '01012345678',
    ownerEmail: 'owner@roastery.app',
    currency: 'EGP',
    plan: 'free',
    status: 'trial',
    locked: false,
    archived: false,
    tableCount: 8,
    trialEndsAtMs: now + 9 * 24 * 60 * 60 * 1000,
  },
  {
    id: 'shop_bistro',
    slug: 'zamalek-bistro',
    name: 'بيسترو الزمالك',
    phone: '01122334455',
    ownerEmail: 'hello@zamalekbistro.eg',
    currency: 'EGP',
    plan: 'pro',
    status: 'active',
    locked: false,
    archived: false,
    tableCount: 18,
    paidUntilMs: now + 54 * 24 * 60 * 60 * 1000,
  },
];

export function demoOverview(shops: PlatformShop[], settings: PlatformSettings): PlatformOverview {
  const activeShops = shops.filter((s) => !s.archived);
  const proCount = activeShops.filter((s) => s.plan === 'pro').length;
  return {
    shopsTotal: activeShops.length,
    shopsFree: activeShops.filter((s) => s.plan !== 'pro').length,
    shopsPro: proCount,
    shopsTrial: activeShops.filter((s) => s.status === 'trial').length,
    shopsActive: activeShops.filter((s) => s.status === 'active').length,
    shopsLocked: activeShops.filter((s) => s.locked).length,
    shopsArchived: shops.filter((s) => s.archived).length,
    ordersToday: 28,
    ordersMonth: 642,
    itemsTotal: 94,
    mrrEstimate: proCount * settings.monthlyPrice,
    monthlyPrice: settings.monthlyPrice,
  };
}

export const demoNotifications: PlatformNotification[] = [
  {
    id: 'ntf_1',
    type: 'signup',
    title: 'طلب تسجيل جديد',
    body: 'محمصة القاهرة المختصة بانتظار المراجعة',
    createdAtMs: now - 1000 * 60 * 12,
  },
];

export function demoMerchantOrders(): OrderTicket[] {
  const t = Date.now();
  return [
    {
      id: 'ORD-4091',
      status: 'pending',
      tableNumber: 4,
      total: 245,
      createdAtMs: t - 2 * 60 * 1000,
      note: '',
      linesSummary: ['2 × برجر واجيو مشوي', '1 × لاتيه مثلج كراميل'],
    },
    {
      id: 'ORD-4090',
      status: 'preparing',
      tableNumber: 7,
      etaMinutes: 15,
      total: 195,
      createdAtMs: t - 9 * 60 * 1000,
      note: '',
      linesSummary: ['1 × بيتزا مارغريتا نابولي', '1 × تشيز كيك التوت'],
    },
  ];
}

export function demoMenu(slug: string): ShopMenu {
  return {
    open: true,
    slug,
    shopName: slug === 'nile-cafe' ? 'كافيه النيل المختص' : slug,
    currency: 'EGP',
    tagline: 'قهوة مختصة محضّرة بشغف ومخبوزات طازجة يوميًا — اطلب من طاولتك مباشرة',
    phone: '01001234567',
    defaultEtaMinutes: 12,
    loyaltyEnabled: true,
    categories: [
      { id: 'cat_coffee', name: 'القهوة المختصة', nameEn: 'Specialty Coffee' },
      { id: 'cat_iced', name: 'مشروبات باردة', nameEn: 'Iced Drinks' },
      { id: 'cat_bakery', name: 'مخبوزات وحلويات', nameEn: 'Bakery & Desserts' },
    ],
    items: [
      {
        id: 'it_v60',
        categoryId: 'cat_coffee',
        name: 'قهوة مقطرة V60 إثيوبي',
        nameEn: 'Ethiopian V60 Pour Over',
        description: 'إيحاءات الياسمين والخوخ الأبيض، تحميص فاتح متوازن',
        descriptionEn: 'Jasmine & white peach notes, balanced light roast',
        price: 75,
        soldOut: false,
        calories: 5,
        allergens: [],
        groups: [
          {
            id: 'grp_temp',
            name: 'طريقة التقديم',
            nameEn: 'Serving Style',
            single: true,
            required: true,
            options: [
              { id: 'opt_hot', name: 'ساخن', nameEn: 'Hot', priceDelta: 0 },
              { id: 'opt_ice', name: 'مقطر على الثلج', nameEn: 'Iced Pour Over', priceDelta: 5 },
            ],
          },
        ],
      },
      {
        id: 'it_latte',
        categoryId: 'cat_iced',
        name: 'لاتيه مثلج كراميل مملح',
        nameEn: 'Iced Salted Caramel Latte',
        description: 'إسبريسو مزدوج مع حليب مخملي وصوص كراميل طبيعي',
        descriptionEn: 'Double espresso with velvety milk & house salted caramel',
        price: 65,
        soldOut: false,
        calories: 210,
        allergens: ['حليب'],
        groups: [
          {
            id: 'grp_milk',
            name: 'نوع الحليب',
            nameEn: 'Milk Choice',
            single: true,
            required: true,
            options: [
              { id: 'opt_full', name: 'حليب كامل الدسم', nameEn: 'Whole Milk', priceDelta: 0 },
              { id: 'opt_oat', name: 'حليب شوفان', nameEn: 'Oat Milk', priceDelta: 20 },
            ],
          },
        ],
      },
      {
        id: 'it_matcha',
        categoryId: 'cat_iced',
        name: 'ماتشا لاتيه احتفالية',
        nameEn: 'Ceremonial Matcha Latte',
        description: 'ماتشا يابانية أصلية من أوجي مخفوقة يدويًا',
        descriptionEn: 'Authentic Uji ceremonial grade matcha whisked to order',
        price: 95,
        soldOut: false,
        calories: 160,
        allergens: ['حليب'],
        groups: [],
      },
      {
        id: 'it_croissant',
        categoryId: 'cat_bakery',
        name: 'كرواسون زبدة فرنسية طازج',
        nameEn: 'Artisan Butter Croissant',
        description: 'مورّق ومخبوز يوميًا بزبدة طبيعية 100%',
        descriptionEn: 'Flaky layers baked fresh daily with 100% pure butter',
        price: 55,
        soldOut: false,
        calories: 310,
        allergens: ['جلوتين', 'حليب'],
        groups: [],
      },
      {
        id: 'it_cheesecake',
        categoryId: 'cat_bakery',
        name: 'سان سيباستيان تشيز كيك',
        nameEn: 'San Sebastian Cheesecake',
        description: 'قوام كريمي غني يقدم مع صوص الشوكولاتة البلجيكية',
        descriptionEn: 'Creamy Basque cheesecake served with Belgian chocolate',
        price: 85,
        soldOut: false,
        calories: 420,
        allergens: ['حليب', 'بيض'],
        groups: [],
      },
    ],
  };
}

/** Shop-local day string (`YYYY-MM-DD`), the format the reservations routes use. */
function isoDay(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Preview reservations for a demo session — clearly labelled in the UI, never
 * sent anywhere. Same shape as a `reservations` row: shop-local `date`/`time`
 * strings, the server's four statuses, epoch-ms stamps.
 */
export function demoReservations(): Reservation[] {
  const t = Date.now();
  return [
    {
      id: 'rsv_1',
      customerName: 'محمود عبدالعزيز',
      phone: '01001234567',
      date: isoDay(0),
      time: '20:30',
      partySize: 4,
      tableNumber: 5,
      status: 'booked',
      note: 'طاولة قرب الشباك',
      createdAtMs: t - 3 * 60 * 60 * 1000,
      updatedAtMs: t - 3 * 60 * 60 * 1000,
    },
    {
      id: 'rsv_2',
      customerName: 'سارة فؤاد',
      phone: '01122334455',
      date: isoDay(0),
      time: '21:15',
      partySize: 2,
      status: 'booked',
      createdAtMs: t - 40 * 60 * 1000,
      updatedAtMs: t - 40 * 60 * 1000,
    },
    {
      id: 'rsv_3',
      customerName: 'فريق العمل — اجتماع شهري',
      date: isoDay(0),
      time: '18:00',
      partySize: 8,
      status: 'arrived',
      note: 'عرض على الشاشة',
      createdAtMs: t - 26 * 60 * 60 * 1000,
      updatedAtMs: t - 2 * 60 * 60 * 1000,
    },
    {
      id: 'rsv_4',
      customerName: 'كريم منصور',
      phone: '01098765432',
      date: isoDay(1),
      time: '19:00',
      partySize: 3,
      status: 'booked',
      createdAtMs: t - 20 * 60 * 60 * 1000,
      updatedAtMs: t - 20 * 60 * 60 * 1000,
    },
  ];
}

/** One day of preview bookings, summarised the way `GET /reservations` does. */
export function demoReservationDay(rows: Reservation[], date: string): ReservationDay {
  const day = rows.filter((row) => row.date === date);
  const live = day.filter((row) => row.status !== 'cancelled');
  return {
    date,
    reservations: [...day].sort((a, b) => a.time.localeCompare(b.time) || a.createdAtMs - b.createdAtMs),
    summary: {
      bookings: live.length,
      covers: live.reduce((sum, row) => sum + row.partySize, 0),
      arrived: day.filter((row) => row.status === 'arrived').length,
      no_show: day.filter((row) => row.status === 'no_show').length,
    },
    tableCount: 12,
  };
}

/** The unit enum `GET /api/shop/inventory` sends, with the server's Arabic labels. */
export const DEMO_INVENTORY_UNITS: InventoryUnitOption[] = [
  { value: 'kg', label: 'كجم' },
  { value: 'g', label: 'جم' },
  { value: 'l', label: 'لتر' },
  { value: 'ml', label: 'مل' },
  { value: 'piece', label: 'قطعة' },
  { value: 'box', label: 'علبة' },
  { value: 'pack', label: 'باكت' },
  { value: 'bottle', label: 'إزازة' },
];

export function demoStockItem(input: {
  id: string;
  name: string;
  nameEn: string;
  unit: InventoryUnit;
  stock: number;
  parLevel: number;
  unitCost: number;
  updatedAtMs: number;
}): InventoryItem {
  const label = DEMO_INVENTORY_UNITS.find((u) => u.value === input.unit)?.label ?? input.unit;
  return {
    id: input.id,
    name: input.name,
    nameEn: input.nameEn,
    unit: input.unit,
    unitLabel: label,
    stock: input.stock,
    parLevel: input.parLevel,
    active: true,
    low: input.parLevel > 0 && input.stock <= input.parLevel,
    updatedAtMs: input.updatedAtMs,
    unitCost: input.unitCost,
    value: Math.round(input.stock * input.unitCost * 100) / 100,
  };
}

/** Preview stock rows for a demo session — labelled as preview in the UI. */
export function demoInventory(): InventoryItem[] {
  const t = Date.now();
  return [
    demoStockItem({ id: 'inv_beans', name: 'بن إثيوبي محمص', nameEn: 'Ethiopian roasted beans', unit: 'kg', stock: 12.5, parLevel: 5, unitCost: 420, updatedAtMs: t - 2 * 60 * 60 * 1000 }),
    demoStockItem({ id: 'inv_milk', name: 'حليب طازج', nameEn: 'Fresh milk', unit: 'l', stock: 8, parLevel: 10, unitCost: 32, updatedAtMs: t - 5 * 60 * 60 * 1000 }),
    demoStockItem({ id: 'inv_cups', name: 'أكواب ورقية 12 أونص', nameEn: '12oz paper cups', unit: 'box', stock: 3, parLevel: 4, unitCost: 180, updatedAtMs: t - 26 * 60 * 60 * 1000 }),
    demoStockItem({ id: 'inv_choc', name: 'صوص شوكولاتة', nameEn: 'Chocolate sauce', unit: 'bottle', stock: 15, parLevel: 4, unitCost: 95, updatedAtMs: t - 3 * 24 * 60 * 60 * 1000 }),
    demoStockItem({ id: 'inv_matcha', name: 'ماتشا يابانية', nameEn: 'Japanese matcha', unit: 'pack', stock: 6, parLevel: 2, unitCost: 640, updatedAtMs: t - 4 * 24 * 60 * 60 * 1000 }),
  ];
}

/** The snapshot shape `GET /api/shop/inventory` returns, built from preview rows. */
export function demoInventorySnapshot(items: InventoryItem[]): InventorySnapshot {
  const low = items.filter((item) => item.low);
  return {
    items: [...items].sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name, 'ar')),
    units: DEMO_INVENTORY_UNITS,
    summary: {
      items: items.length,
      low: low.length,
      out: items.filter((item) => item.stock <= 0).length,
      value: Math.round(items.reduce((sum, item) => sum + item.stock * (item.unitCost ?? 0), 0) * 100) / 100,
      lowNames: low.slice(0, 5).map((item) => item.name),
    },
  };
}

/** Preview `GET /inventory/moves` rows — newest first, reasons the server writes. */
export function demoStockMoves(): StockMove[] {
  const t = Date.now();
  return [
    { id: 'mov_1', ingredientId: 'inv_beans', ingredientName: 'بن إثيوبي محمص', unit: 'kg', delta: -0.25, stockAfter: 12.5, reason: 'order', orderId: 'ORD-4091', userName: 'كاشير', createdAtMs: t - 8 * 60 * 1000 },
    { id: 'mov_2', ingredientId: 'inv_milk', ingredientName: 'حليب طازج', unit: 'l', delta: -1, stockAfter: 8, reason: 'order', orderId: 'ORD-4090', userName: 'كاشير', createdAtMs: t - 24 * 60 * 1000 },
    { id: 'mov_3', ingredientId: 'inv_cups', ingredientName: 'أكواب ورقية 12 أونص', unit: 'box', delta: -2, stockAfter: 3, reason: 'restock', note: 'توريد الصبح', userName: 'المالك', createdAtMs: t - 3 * 60 * 60 * 1000 },
    { id: 'mov_4', ingredientId: 'inv_milk', ingredientName: 'حليب طازج', unit: 'l', delta: 2, stockAfter: 9, reason: 'count', note: 'جرد نهاية الوردية', userName: 'المالك', createdAtMs: t - 26 * 60 * 60 * 1000 },
    { id: 'mov_5', ingredientId: 'inv_choc', ingredientName: 'صوص شوكولاتة', unit: 'bottle', delta: -1, stockAfter: 15, reason: 'waste', note: 'انسكب', userName: 'المالك', createdAtMs: t - 2 * 24 * 60 * 60 * 1000 },
  ];
}

/** Preview `GET /recipes` rows — shaped exactly like `listRecipes()` output. */
export function demoRecipes(): Recipe[] {
  return [
    {
      itemId: 'it_latte',
      lines: [
        { ingredientId: 'inv_beans', qty: 0.018, name: 'بن إثيوبي محمص', unit: 'kg', unitLabel: 'كجم', unitCost: 420, missing: false, lineCost: 7.56 },
        { ingredientId: 'inv_milk', qty: 0.2, name: 'حليب طازج', unit: 'l', unitLabel: 'لتر', unitCost: 32, missing: false, lineCost: 6.4 },
      ],
      cost: 13.96,
      updatedAtMs: Date.now() - 5 * 60 * 60 * 1000,
    },
    {
      itemId: 'it_matcha',
      lines: [
        { ingredientId: 'inv_matcha', qty: 0.005, name: 'ماتشا يابانية', unit: 'pack', unitLabel: 'باكت', unitCost: 640, missing: false, lineCost: 3.2 },
        { ingredientId: 'inv_milk', qty: 0.25, name: 'حليب طازج', unit: 'l', unitLabel: 'لتر', unitCost: 32, missing: false, lineCost: 8 },
      ],
      cost: 11.2,
      updatedAtMs: Date.now() - 2 * 24 * 60 * 60 * 1000,
    },
  ];
}

/** Preview rated orders for the reviews tab in a demo session. */
export function demoReviews(): OrderTicket[] {
  const t = Date.now();
  return [
    {
      id: 'ORD-4087',
      status: 'done',
      tableNumber: 3,
      total: 160,
      createdAtMs: t - 50 * 60 * 1000,
      note: '',
      linesSummary: ['1 × لاتيه مثلج كراميل'],
      rating: { stars: 5, comment: 'اللاتيه ممتاز والخدمة سريعة', createdAtMs: t - 45 * 60 * 1000 },
      paymentStatus: 'paid',
      paymentMethod: 'cash',
    },
    {
      id: 'ORD-4085',
      status: 'done',
      tableNumber: 7,
      total: 95,
      createdAtMs: t - 3 * 60 * 60 * 1000,
      note: '',
      linesSummary: ['1 × ماتشا لاتيه'],
      rating: { stars: 4, comment: 'كويس جدًا بس استنينا شوية', createdAtMs: t - 2.7 * 60 * 60 * 1000 },
      paymentStatus: 'paid',
      paymentMethod: 'wallet',
    },
    {
      id: 'ORD-4080',
      status: 'done',
      tableNumber: 0,
      total: 140,
      createdAtMs: t - 26 * 60 * 60 * 1000,
      note: '',
      linesSummary: ['2 × كرواسون زبدة'],
      rating: { stars: 5, comment: '', createdAtMs: t - 25.5 * 60 * 60 * 1000 },
      paymentStatus: 'paid',
      paymentMethod: 'card',
    },
  ];
}

export function demoWaitTicket(lines: CartLine[], tableNumber: number | null, note = ''): OrderTicket {
  const total = lines.reduce((sum, line) => {
    const unit = line.item.price + line.options.reduce((s, o) => s + o.priceDelta, 0);
    return sum + unit * line.qty;
  }, 0);
  return {
    id: `ord_${Date.now().toString().slice(-6)}`,
    status: 'pending',
    // never invent a table: 0 means "no table"
    tableNumber: tableNumber ?? 0,
    total,
    createdAtMs: Date.now(),
    note,
    linesSummary: lines.map((l) => `${l.qty}x ${l.item.name}`),
    clientToken: 'demo_client_token',
  };
}
