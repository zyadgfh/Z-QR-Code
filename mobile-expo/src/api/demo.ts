/**
 * Local demo data, ported from `api_client.dart`.
 *
 * It is only ever used when `demoFallbackAllowed` returns true for the slug, the
 * session or the explicit build flag. Everywhere else the failure is surfaced.
 * A fake success is worse than a visible failure.
 */
import type {
  CartLine,
  OrderTicket,
  PlatformNotification,
  PlatformOverview,
  PlatformSettings,
  PlatformShop,
  ShopMenu,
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
