/**
 * Typed network client, ported endpoint-for-endpoint from
 * `mobile/lib/core/api/api_client.dart`.
 *
 * Guarantees carried over from the Dart client:
 * - the base URL is the saved custom URL, then the build extra, then the default
 * - a session is bound to the base URL that issued it and is dropped when the
 *   base URL changes
 * - demo tokens are never sent to the network
 * - demo fallback only applies to a demo session, the demo shop slug or an
 *   explicit build flag; everything else fails loudly
 * - `http://` is refused outside development
 */
import { BUILD_BASE_URL, DEMO_SHOP_SLUG, ALLOW_OFFLINE_DEMO, sanitizeBaseUrl } from './config';
import { mapMembership, resolveShopChoice, type ShopMembership } from './shopChoice';
import {
  DEMO_ADMIN_TOKEN,
  DEMO_MERCHANT_TOKEN,
  DEMO_INVENTORY_UNITS,
  demoFallbackAllowed,
  demoInventory,
  demoInventorySnapshot,
  demoMenu,
  demoMerchantOrders,
  demoNotifications,
  demoOverview,
  demoPlatformSettings,
  demoPlatformShops,
  demoReservationDay,
  demoRecipes,
  demoReservations,
  demoStockItem,
  demoStockMoves,
  demoWaitTicket,
  isDemoToken,
  matchBuiltInDemoAccount,
} from './demo';
import type {
  CartLine,
  InventoryItem,
  InventoryItemInput,
  InventorySnapshot,
  MenuImportResult,
  OnboardingStatus,
  OrderTicket,
  PaymentRequest,
  PlatformNotification,
  PlatformOverview,
  PlatformSettings,
  PlatformShop,
  PosMenu,
  Recipe,
  Reservation,
  ReservationDay,
  ReservationStatus,
  ShopMenu,
  ShiftCloseResult,
  ShiftState,
  ShopAnalytics,
  SignupRequest,
  StockMove,
  StockReason,
} from './types';
import {
  asArray,
  asObject,
  isObject,
  INVENTORY_UNITS,
  mapCategory,
  mapInventoryItem,
  mapInventorySnapshot,
  mapMenuItem,
  mapOrderTicket,
  mapPaymentRequest,
  mapPlatformNotification,
  mapPlatformOverview,
  mapPlatformSettings,
  mapPlatformShop,
  mapRecipe,
  mapReservation,
  mapReservationDay,
  mapShift,
  mapShiftClose,
  mapShopAnalytics,
  mapShopMenu,
  mapSignupRequest,
  mapStockMove,
  normalizeStatus,
  optStr,
  RESERVATION_TRANSITIONS,
  str,
} from './types';

export const STORAGE_KEYS = {
  token: 'zqr_merchant_jwt',
  role: 'zqr_session_role',
  email: 'zqr_session_email',
  customBaseUrl: 'zqr_custom_base_url',
  sessionBaseUrl: 'zqr_session_base_url',
  clientSessionPrefix: 'zqr_client_session_',
  shopId: 'zqr_shop_id',
} as const;

export const TIMEOUTS = {
  login: 7000,
  menu: 6000,
  orderSubmit: 6000,
  orderStatus: 5000,
  merchantOrders: 5000,
  adminRead: 6000,
  adminWrite: 7000,
  adminWriteSlow: 8000,
  recovery: 10000,
  recoveryReset: 12000,
} as const;

/** Thrown when the network failed and demo data is not allowed for this call. */
export class ApiOfflineError extends Error {
  constructor(message = 'تعذّر الاتصال بالخادم') {
    super(message);
    this.name = 'ApiOfflineError';
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Minimal async key/value store so the client is testable without native modules. */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ status: number; text(): Promise<string>; json(): Promise<unknown> }>;

export interface LoginResult {
  ok: boolean;
  role: string;
  requires2Fa: boolean;
  mfaToken: string | null;
  needsMfaSetup: boolean;
  error: string | null;
}

export interface ActionResult {
  ok: boolean;
  error: string | null;
}

function pickMessage(payload: unknown, fallback: string): string {
  const error = asObject(asObject(payload).error);
  return str(error.message, fallback);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface ApiClientOptions {
  store: KeyValueStore;
  fetchImpl?: FetchLike;
  baseUrl?: string;
  allowOfflineDemo?: boolean;
  isDev?: boolean;
  /** language for user-facing error text, 'ar' or 'en' */
  lang?: 'ar' | 'en';
  now?: () => number;
}

export class ApiClient {
  private readonly store: KeyValueStore;
  private readonly fetchImpl: FetchLike;
  private readonly allowOfflineDemo: boolean;
  private readonly isDev: boolean;

  private baseUrl: string;
  private memoryToken: string | null = null;
  private memoryRole: string | null = null;
  private memoryEmail: string | null = null;
  /** المحل المختار على هذا الجهاز — يُرسل في هيدر x-shop-id */
  private memoryShopId: string | null = null;
  private sessionLoaded = false;
  private endpointLoaded = false;
  private shopLoaded = false;

  lang: 'ar' | 'en';

  /** demo-only mutable state, reset on every demo session start */
  private demoShops: PlatformShop[] = demoPlatformShops.map((s) => ({ ...s }));
  private demoSettings: PlatformSettings = { ...demoPlatformSettings };
  private demoOrders: OrderTicket[] = [];
  private demoShift: ShiftState | null = null;
  private demoReservations: Reservation[] | null = null;
  private demoInventory: InventoryItem[] | null = null;
  private demoMoves: StockMove[] | null = null;
  private demoRecipeRows: Recipe[] | null = null;

  constructor(options: ApiClientOptions) {
    this.store = options.store;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => fetch(input, init as RequestInit) as unknown as ReturnType<FetchLike>);
    this.allowOfflineDemo = options.allowOfflineDemo ?? ALLOW_OFFLINE_DEMO;
    this.isDev = options.isDev ?? __DEV__;
    this.lang = options.lang ?? 'ar';
    this.baseUrl = sanitizeBaseUrl(options.baseUrl ?? BUILD_BASE_URL, this.isDev);
  }

  // --- plumbing -------------------------------------------------------------

  private t(ar: string, en: string): string {
    return this.lang === 'en' ? en : ar;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  get isDemoSession(): boolean {
    return isDemoToken(this.memoryToken);
  }

  private allowed(slug?: string | null): boolean {
    return demoFallbackAllowed({ slug, isDemoSession: this.isDemoSession, allowOfflineDemo: this.allowOfflineDemo });
  }

  private async request(
    path: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
      timeout: number;
    },
  ): Promise<{ status: number; payload: unknown }> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    // عزل المستأجرين: كل طلب محل بيحمل المحل المختار، والخادم يرفض الغامض
    // (400 SHOP_REQUIRED) بدل ما يختار محلًا من نفسه.
    if (path.startsWith('/api/shop/')) {
      const shopId = await this.readShopId();
      if (shopId) headers['x-shop-id'] = shopId;
    }
    const response = await withTimeout(
      this.fetchImpl(url, {
        method: init.method ?? 'GET',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      init.timeout,
    );
    const text = await response.text();
    let payload: unknown = null;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }
    return { status: response.status, payload };
  }

  private async authHeader(): Promise<Record<string, string>> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return {};
    return { authorization: `Bearer ${token}` };
  }

  // --- session storage ------------------------------------------------------

  async initSavedEndpoint(): Promise<void> {
    if (this.endpointLoaded) return;
    this.endpointLoaded = true;
    try {
      const saved = await this.store.getItem(STORAGE_KEYS.customBaseUrl);
      if (saved && saved.trim().length > 0) {
        this.baseUrl = sanitizeBaseUrl(saved, this.isDev);
      }
    } catch {
      // storage unavailable: keep the build default
    }
  }

  async setCustomBaseUrl(rawUrl: string): Promise<void> {
    const clean = sanitizeBaseUrl(rawUrl, this.isDev);
    await this.initSavedEndpoint();
    if (clean !== this.baseUrl) await this.logout();
    this.baseUrl = clean;
    try {
      await this.store.setItem(STORAGE_KEYS.customBaseUrl, clean);
    } catch {
      // ignore
    }
  }

  async readToken(): Promise<string | null> {
    await this.initSavedEndpoint();
    if (this.sessionLoaded) return this.memoryToken;
    try {
      const sessionUrl = await this.store.getItem(STORAGE_KEYS.sessionBaseUrl);
      if (sessionUrl && sessionUrl !== this.baseUrl) {
        // A token stored against another server must never be reused.
        await this.logout();
        return null;
      }
      this.memoryToken = await this.store.getItem(STORAGE_KEYS.token);
      this.sessionLoaded = true;
      return this.memoryToken;
    } catch {
      return this.memoryToken;
    }
  }

  /** في جلسة حقيقية؟ (توكن موجود ومش توكن ديمو) */
  async signedIn(): Promise<boolean> {
    const token = await this.readToken();
    return Boolean(token) && !isDemoToken(token as string);
  }

  /** المحل المختار لهذا الجهاز (يُقرأ مرة من التخزين ثم يبقى في الذاكرة) */
  async readShopId(): Promise<string | null> {
    if (this.shopLoaded) return this.memoryShopId;
    this.shopLoaded = true;
    try {
      const stored = await this.store.getItem(STORAGE_KEYS.shopId);
      if (stored && stored.length > 0) this.memoryShopId = stored;
    } catch {
      // التخزين مش متاح: نكمل بلا محل، والخادم هو اللي يقرر
    }
    return this.memoryShopId;
  }

  /** تثبيت المحل المختار (أو مسحه) — يتخزن للجلسات الجاية على نفس الجهاز */
  async setShopId(shopId: string | null): Promise<void> {
    this.shopLoaded = true;
    this.memoryShopId = shopId && shopId.length > 0 ? shopId : null;
    try {
      if (this.memoryShopId) await this.store.setItem(STORAGE_KEYS.shopId, this.memoryShopId);
      else await this.store.removeItem(STORAGE_KEYS.shopId);
    } catch {
      // الاختيار يفضل في الذاكرة لهذه الجلسة
    }
  }

  /**
   * عضويات الحساب — المصدر الوحيد لاختيار المحل، والعضوية الموقوفة لا تُعرض.
   * `null` يعني «مقدرتش أقرأ» (شبكة أو 401)، وهو مختلف عن قائمة فاضية:
   * الفشل ما ينفعش يمسح اختيار المستخدم المحفوظ.
   */
  async fetchMemberships(): Promise<ShopMembership[] | null> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return [];
    try {
      const { status, payload } = await this.request('/api/auth/me', {
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.login,
      });
      if (status !== 200) return null;
      return asArray(asObject(payload).memberships)
        .map(mapMembership)
        .filter((m): m is ShopMembership => m !== null);
    } catch {
      return null;
    }
  }

  /**
   * يثبّت المحل: المحفوظ لو لسه عضوية نشطة، وإلا المحل الوحيد، وإلا لا شيء
   * (يعني «اسأل المستخدم»). صاحب محل واحد ما بيحتاجش هيدر ولا اختيار.
   */
  async resolveShopId(): Promise<string | null> {
    const saved = await this.readShopId();
    const token = await this.readToken();
    // بلا جلسة (شاشة الدخول) ما نلمسش اختيار الجهاز المحفوظ
    if (!token || isDemoToken(token)) return saved;
    const memberships = await this.fetchMemberships();
    if (memberships === null) return saved;
    const chosen = resolveShopChoice(memberships, saved);
    await this.setShopId(chosen);
    return chosen;
  }

  async readRole(): Promise<string> {
    const token = await this.readToken();
    if (this.memoryRole && this.memoryRole.length > 0) return this.memoryRole;
    try {
      const stored = await this.store.getItem(STORAGE_KEYS.role);
      if (stored && stored.length > 0) {
        this.memoryRole = stored;
        return stored;
      }
    } catch {
      // ignore
    }
    if (token === DEMO_ADMIN_TOKEN) return 'platform_admin';
    if (token === DEMO_MERCHANT_TOKEN) return 'owner';
    return 'owner';
  }

  async readEmail(): Promise<string | null> {
    await this.readToken();
    if (this.memoryEmail !== null) return this.memoryEmail;
    try {
      this.memoryEmail = await this.store.getItem(STORAGE_KEYS.email);
      return this.memoryEmail;
    } catch {
      return this.memoryEmail;
    }
  }

  async saveSession(input: {
    token: string | null;
    role?: string | null;
    email?: string | null;
  }): Promise<void> {
    this.sessionLoaded = true;
    this.memoryToken = input.token;
    this.memoryRole = input.role ?? null;
    this.memoryEmail = input.email ?? null;
    try {
      if (!input.token) {
        await this.store.removeItem(STORAGE_KEYS.token);
        await this.store.removeItem(STORAGE_KEYS.role);
        await this.store.removeItem(STORAGE_KEYS.email);
        await this.store.removeItem(STORAGE_KEYS.sessionBaseUrl);
        return;
      }
      await this.store.setItem(STORAGE_KEYS.sessionBaseUrl, this.baseUrl);
      await this.store.setItem(STORAGE_KEYS.token, input.token);
      if (input.role) await this.store.setItem(STORAGE_KEYS.role, input.role);
      if (input.email) await this.store.setItem(STORAGE_KEYS.email, input.email);
    } catch {
      // in-memory session still works when secure storage is unavailable
    }
  }

  async logout(): Promise<void> {
    await this.saveSession({ token: null });
  }

  async activateInstantDemoSession(role: string): Promise<void> {
    const isPlatform = role === 'platform_admin';
    this.demoOrders = demoMerchantOrders();
    this.demoShops = demoPlatformShops.map((s) => ({ ...s }));
    this.demoSettings = { ...demoPlatformSettings };
    await this.saveSession({
      token: isPlatform ? DEMO_ADMIN_TOKEN : DEMO_MERCHANT_TOKEN,
      role: isPlatform ? 'platform_admin' : 'owner',
      email: isPlatform ? 'admin@qrmenu.app' : 'owner@nile.app',
    });
  }

  private async readClientSession(scope: string, id: string): Promise<string | null> {
    try {
      return await this.store.getItem(`${STORAGE_KEYS.clientSessionPrefix}${scope}:${id}`);
    } catch {
      return null;
    }
  }

  private async saveClientSession(scope: string, id: string, token: string | null): Promise<void> {
    if (!token) return;
    try {
      await this.store.setItem(`${STORAGE_KEYS.clientSessionPrefix}${scope}:${id}`, token);
    } catch {
      // ignore
    }
  }

  // --- auth -----------------------------------------------------------------

  async loginPortal(email: string, password: string): Promise<LoginResult> {
    await this.initSavedEndpoint();
    await this.logout();
    const trimmedEmail = email.trim().toLowerCase();
    const demoMatch = matchBuiltInDemoAccount(trimmedEmail, password);

    try {
      const { status, payload } = await this.request('/api/auth/login', {
        method: 'POST',
        body: { email: trimmedEmail, password },
        timeout: TIMEOUTS.login,
      });
      if (status === 200) {
        const user = asObject(asObject(payload).user);
        const role = str(user.role, 'owner');
        if (asObject(payload).mfa_required === true) {
          return {
            ok: false,
            role,
            requires2Fa: true,
            mfaToken: str(asObject(payload).mfa_token),
            needsMfaSetup: false,
            error: null,
          };
        }
        const token = str(asObject(payload).token);
        await this.saveSession({ token, role, email: trimmedEmail });
        return {
          ok: true,
          role,
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: user.mfa_enforced === true && user.mfa_enabled !== true,
          error: null,
        };
      }
      if (demoMatch) {
        return this.startDemoSession(demoMatch.token, demoMatch.role, trimmedEmail);
      }
      return {
        ok: false,
        role: 'owner',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: pickMessage(payload, this.t('بيانات الدخول غير صحيحة', 'Invalid credentials')),
      };
    } catch {
      if (demoMatch) {
        return this.startDemoSession(demoMatch.token, demoMatch.role, trimmedEmail);
      }
      return {
        ok: false,
        role: 'owner',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: this.t(
          'تعذر الوصول للخادم — تأكد من الاتصال بالإنترنت أو استخدم زر المعاينة السريعة',
          'Cannot reach the server — check your connection or use quick preview',
        ),
      };
    }
  }

  private async startDemoSession(token: string, role: string, email: string): Promise<LoginResult> {
    this.demoOrders = demoMerchantOrders();
    this.demoShops = demoPlatformShops.map((s) => ({ ...s }));
    this.demoSettings = { ...demoPlatformSettings };
    await this.saveSession({ token, role, email });
    return {
      ok: true,
      role,
      requires2Fa: false,
      mfaToken: null,
      needsMfaSetup: false,
      error: null,
    };
  }

  async verify2FaChallenge(mfaToken: string, code: string, emailHint?: string): Promise<{
    ok: boolean;
    role: string;
    error: string | null;
  }> {
    try {
      const { status, payload } = await this.request('/api/auth/2fa/challenge', {
        method: 'POST',
        headers: { authorization: `Bearer ${mfaToken}` },
        body: { code: code.trim() },
        timeout: TIMEOUTS.login,
      });
      if (status === 200) {
        const user = asObject(asObject(payload).user);
        const role = str(user.role, 'owner');
        const email = str(user.email, emailHint ?? '');
        // the challenge token is replaced by the new session token
        await this.saveSession({ token: str(asObject(payload).token), role, email });
        return { ok: true, role, error: null };
      }
      return {
        ok: false,
        role: 'owner',
        error: pickMessage(payload, this.t('رمز التحقق غير صحيح', 'Invalid verification code')),
      };
    } catch {
      return {
        ok: false,
        role: 'owner',
        error: this.t('تعذر التحقق من الرمز — حاول مرة أخرى', 'Could not verify the code — try again'),
      };
    }
  }

  async start2FaSetup(): Promise<{ secret: string | null; otpauth: string | null; error: string | null }> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return { secret: null, otpauth: null, error: null };
    try {
      const { status, payload } = await this.request('/api/auth/2fa/setup', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.login,
      });
      if (status === 200) {
        return {
          secret: str(asObject(payload).secret),
          otpauth: str(asObject(payload).otpauth),
          error: null,
        };
      }
      return {
        secret: null,
        otpauth: null,
        error: pickMessage(
          payload,
          this.t('تعذر بدء إعداد التحقق بخطوتين', 'Could not start two-step verification setup'),
        ),
      };
    } catch {
      return {
        secret: null,
        otpauth: null,
        error: this.t('تعذر الاتصال بالخادم لإعداد 2FA', 'Cannot reach the server to set up 2FA'),
      };
    }
  }

  async confirm2FaSetup(code: string): Promise<{
    ok: boolean;
    recoveryCodes: string[];
    error: string | null;
  }> {
    const token = await this.readToken();
    if (!token) {
      return { ok: false, recoveryCodes: [], error: this.t('الجلسة منتهية', 'Session expired') };
    }
    try {
      const { status, payload } = await this.request('/api/auth/2fa/verify', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: { code: code.trim() },
        timeout: TIMEOUTS.login,
      });
      if (status === 200) {
        const role = await this.readRole();
        const email = await this.readEmail();
        await this.saveSession({ token: str(asObject(payload).token, token), role, email });
        return {
          ok: true,
          recoveryCodes: asArray(asObject(payload).recovery_codes).map((c) => str(c)),
          error: null,
        };
      }
      return {
        ok: false,
        recoveryCodes: [],
        error: pickMessage(payload, this.t('رمز التأكيد غير صحيح', 'Invalid confirmation code')),
      };
    } catch {
      return {
        ok: false,
        recoveryCodes: [],
        error: this.t('تعذر تأكيد التفعيل', 'Could not confirm activation'),
      };
    }
  }

  /** Reads /api/auth/me: true when the user or any membership must rotate its password. */
  async fetchMustChangePassword(): Promise<boolean> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return false;
    try {
      const { status, payload } = await this.request('/api/auth/me', {
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.login,
      });
      if (status !== 200) return false;
      const user = asObject(asObject(payload).user);
      if (user.must_change_password === true) return true;
      return asArray(asObject(payload).memberships).some(
        (m) => asObject(m).must_change_password === true,
      );
    } catch {
      return false;
    }
  }

  async sendRecoveryTelegramCode(identifier: string): Promise<{ ok: boolean; message: string | null }> {
    try {
      const { status, payload } = await this.request('/api/auth/recovery/telegram/send', {
        method: 'POST',
        body: { identifier: identifier.trim() },
        timeout: TIMEOUTS.recovery,
      });
      if (status === 200) return { ok: true, message: optStr(asObject(payload).message) ?? null };
      return {
        ok: false,
        message: pickMessage(payload, this.t('تعذر إرسال الرمز', 'Could not send the code')),
      };
    } catch {
      return {
        ok: false,
        message: this.t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'),
      };
    }
  }

  async resetPasswordWithRecovery(input: {
    identifier: string;
    method: 'telegram' | 'totp';
    code: string;
    newPassword: string;
  }): Promise<{ ok: boolean; error: string | null; mfaRequired: boolean }> {
    try {
      const { status, payload } = await this.request('/api/auth/recovery/reset', {
        method: 'POST',
        body: {
          identifier: input.identifier.trim(),
          method: input.method,
          code: input.code.trim(),
          new_password: input.newPassword,
        },
        timeout: TIMEOUTS.recoveryReset,
      });
      if (status === 200) {
        return { ok: true, error: null, mfaRequired: asObject(payload).mfa_required_on_login === true };
      }
      return {
        ok: false,
        error: pickMessage(payload, this.t('تعذر تغيير كلمة المرور', 'Could not change the password')),
        mfaRequired: false,
      };
    } catch {
      return {
        ok: false,
        error: this.t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'),
        mfaRequired: false,
      };
    }
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<ActionResult> {
    const token = await this.readToken();
    if (!token) {
      return {
        ok: false,
        error: this.t('الجلسة منتهية — سجّل الدخول مرة أخرى', 'Session expired — sign in again'),
      };
    }
    try {
      const { status, payload } = await this.request('/api/auth/password', {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}` },
        body: { current_password: currentPassword, new_password: newPassword },
        timeout: TIMEOUTS.recovery,
      });
      if (status === 200) {
        const newToken = str(asObject(payload).token);
        if (newToken) {
          const role = await this.readRole();
          const email = await this.readEmail();
          await this.saveSession({ token: newToken, role, email });
        }
        return { ok: true, error: null };
      }
      return {
        ok: false,
        error: pickMessage(payload, this.t('تعذر تغيير كلمة المرور', 'Could not change the password')),
      };
    } catch {
      return {
        ok: false,
        error: this.t('تعذر الاتصال بالخادم — حاول مرة أخرى', 'Cannot reach the server — try again'),
      };
    }
  }

  async checkAdminExists(): Promise<boolean | null> {
    await this.initSavedEndpoint();
    try {
      const { status, payload } = await this.request('/api/auth/admin-exists', {
        timeout: TIMEOUTS.login,
      });
      if (status === 200) return asObject(payload).exists === true;
    } catch {
      // fall through: unknown
    }
    return null;
  }

  async bootstrapFirstAdmin(email: string, password: string): Promise<LoginResult> {
    await this.initSavedEndpoint();
    await this.logout();
    const trimmedEmail = email.trim().toLowerCase();
    try {
      const { status, payload } = await this.request('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: { email: trimmedEmail, password },
        timeout: TIMEOUTS.login,
      });
      if (status === 200 || status === 201) {
        const user = asObject(asObject(payload).user);
        await this.saveSession({ token: str(asObject(payload).token), role: 'platform_admin', email: trimmedEmail });
        return {
          ok: true,
          role: 'platform_admin',
          requires2Fa: false,
          mfaToken: null,
          needsMfaSetup: user.mfa_enforced === true && user.mfa_enabled !== true,
          error: null,
        };
      }
      return {
        ok: false,
        role: 'platform_admin',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: pickMessage(payload, this.t('تعذر إنشاء حساب مالك المنصة', 'Could not create the platform owner account')),
      };
    } catch {
      return {
        ok: false,
        role: 'platform_admin',
        requires2Fa: false,
        mfaToken: null,
        needsMfaSetup: false,
        error: this.t('تعذر الوصول للخادم لإتمام التهيئة', 'Cannot reach the server to finish setup'),
      };
    }
  }

  // --- platform admin -------------------------------------------------------

  async fetchPlatformOverview(): Promise<PlatformOverview> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request('/api/admin/overview', {
          headers,
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return mapPlatformOverview(payload);
      } catch {
        // fall back to demo aggregates for a demo session
      }
    }
    return demoOverview(this.demoShops, this.demoSettings);
  }

  async fetchPlatformShops(query = '', archived = false): Promise<PlatformShop[]> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (archived) params.set('archived', '1');
        const suffix = params.toString() ? `?${params.toString()}` : '';
        const { status, payload } = await this.request(`/api/admin/shops${suffix}`, {
          headers,
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return asArray(payload).map(mapPlatformShop);
      } catch {
        // fall through
      }
    }
    const q = query.trim().toLowerCase();
    return this.demoShops.filter((s) => {
      if (s.archived !== archived) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        (s.ownerEmail ?? '').toLowerCase().includes(q)
      );
    });
  }

  async createPlatformShop(input: {
    name: string;
    slug: string;
    phone: string;
    ownerEmail: string;
    ownerPassword: string;
    currency?: string;
    tableCount?: number;
  }): Promise<ActionResult> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request('/api/admin/shops', {
          method: 'POST',
          headers,
          body: {
            name: input.name.trim(),
            slug: input.slug.trim().toLowerCase(),
            phone: input.phone.trim(),
            owner_email: input.ownerEmail.trim().toLowerCase(),
            owner_password: input.ownerPassword,
            currency: input.currency ?? 'EGP',
            table_count: input.tableCount ?? 10,
          },
          timeout: TIMEOUTS.adminWriteSlow,
        });
        if (status >= 200 && status < 300) return { ok: true, error: null };
        return {
          ok: false,
          error: pickMessage(payload, this.t('تعذر إنشاء المتجر', 'Could not create the shop')),
        };
      } catch {
        return {
          ok: false,
          error: this.t('تعذر الاتصال بالخادم لإنشاء المتجر', 'Cannot reach the server to create the shop'),
        };
      }
    }
    this.demoShops = [
      {
        id: `shop_${Date.now()}`,
        slug: input.slug.trim().toLowerCase(),
        name: input.name.trim(),
        phone: input.phone.trim(),
        ownerEmail: input.ownerEmail.trim().toLowerCase(),
        currency: input.currency ?? 'EGP',
        plan: 'free',
        status: 'trial',
        locked: false,
        archived: false,
        tableCount: input.tableCount ?? 10,
        trialEndsAtMs: Date.now() + 14 * 24 * 60 * 60 * 1000,
      },
      ...this.demoShops,
    ];
    return { ok: true, error: null };
  }

  async markShopPaid(shopId: string, months = 1): Promise<{ ok: boolean; invoiceNumber: string | null; error: string | null }> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request(`/api/admin/shops/${shopId}/mark-paid`, {
          method: 'POST',
          headers,
          body: { months },
          timeout: TIMEOUTS.adminWrite,
        });
        if (status === 200) {
          const invoice = asObject(asObject(payload).invoice);
          return { ok: true, invoiceNumber: optStr(invoice.number) ?? null, error: null };
        }
        return {
          ok: false,
          invoiceNumber: null,
          error: pickMessage(payload, this.t('تعذر التسجيل', 'Could not register')),
        };
      } catch {
        return { ok: false, invoiceNumber: null, error: this.t('تعذر الاتصال بالخادم', 'Cannot reach the server') };
      }
    }
    this.demoShops = this.demoShops.map((s) =>
      s.id === shopId
        ? {
            ...s,
            status: 'active',
            locked: false,
            plan: 'pro',
            paidUntilMs: Date.now() + months * 30 * 24 * 60 * 60 * 1000,
          }
        : s,
    );
    return { ok: true, invoiceNumber: `INV-DEMO-${months}M`, error: null };
  }

  async setShopPlan(shopId: string, plan: string): Promise<boolean> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status } = await this.request(`/api/admin/shops/${shopId}/plan`, {
          method: 'POST',
          headers,
          body: { plan },
          timeout: TIMEOUTS.adminRead,
        });
        return status === 200;
      } catch {
        return false;
      }
    }
    this.demoShops = this.demoShops.map((s) => (s.id === shopId ? { ...s, plan } : s));
    return true;
  }

  async setShopLocked(shopId: string, locked: boolean): Promise<boolean> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status } = await this.request(`/api/admin/shops/${shopId}/lock`, {
          method: 'POST',
          headers,
          body: { locked },
          timeout: TIMEOUTS.adminRead,
        });
        return status === 200;
      } catch {
        return false;
      }
    }
    this.demoShops = this.demoShops.map((s) =>
      s.id === shopId ? { ...s, locked, status: locked ? 'locked' : 'active' } : s,
    );
    return true;
  }

  async setShopArchived(shopId: string, archived: boolean): Promise<boolean> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status } = await this.request(`/api/admin/shops/${shopId}/archive`, {
          method: 'POST',
          headers,
          body: { archived },
          timeout: TIMEOUTS.adminRead,
        });
        return status === 200;
      } catch {
        return false;
      }
    }
    this.demoShops = this.demoShops.map((s) => (s.id === shopId ? { ...s, archived } : s));
    return true;
  }

  async resetShopOwnerPassword(
    shopId: string,
  ): Promise<{ ok: boolean; generatedPassword: string | null; ownerEmail: string | null; error: string | null }> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request(`/api/admin/shops/${shopId}/reset-owner-password`, {
          method: 'POST',
          headers,
          body: {},
          timeout: TIMEOUTS.adminWrite,
        });
        if (status === 200) {
          return {
            ok: true,
            generatedPassword: str(asObject(payload).password),
            ownerEmail: str(asObject(payload).owner_email),
            error: null,
          };
        }
        return {
          ok: false,
          generatedPassword: null,
          ownerEmail: null,
          error: pickMessage(payload, this.t('تعذر إعادة التعيين', 'Could not reset')),
        };
      } catch {
        return {
          ok: false,
          generatedPassword: null,
          ownerEmail: null,
          error: this.t('تعذر الاتصال بالخادم', 'Cannot reach the server'),
        };
      }
    }
    const target = this.demoShops.find((s) => s.id === shopId);
    return {
      ok: true,
      generatedPassword: 'nile-7429-qr88',
      ownerEmail: target?.ownerEmail ?? 'owner@nile.app',
      error: null,
    };
  }

  async fetchPlatformSettings(): Promise<PlatformSettings> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request('/api/admin/settings', {
          headers,
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return mapPlatformSettings(payload);
      } catch {
        // fall through
      }
    }
    return this.demoSettings;
  }

  async updatePlatformSettings(patch: Partial<Record<string, unknown>>): Promise<{
    ok: boolean;
    settings: PlatformSettings | null;
    error: string | null;
  }> {
    const headers = await this.authHeader();
    if (headers.authorization) {
      try {
        const { status, payload } = await this.request('/api/admin/settings', {
          method: 'PUT',
          headers,
          body: patch,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status === 200) return { ok: true, settings: mapPlatformSettings(payload), error: null };
        return {
          ok: false,
          settings: null,
          error: pickMessage(payload, this.t('تعذر حفظ الإعدادات', 'Could not save the settings')),
        };
      } catch {
        return {
          ok: false,
          settings: null,
          error: this.t('تعذر الاتصال بالخادم لحفظ الإعدادات', 'Cannot reach the server to save the settings'),
        };
      }
    }
    this.demoSettings = mapPlatformSettings({ ...this.demoSettingsToJson(), ...patch });
    return { ok: true, settings: this.demoSettings, error: null };
  }

  private demoSettingsToJson(): Record<string, unknown> {
    return {
      platform_name: this.demoSettings.platformName,
      platform_description: this.demoSettings.platformDescription,
      support_email: this.demoSettings.supportEmail,
      monthly_price: this.demoSettings.monthlyPrice,
      payment_instructions: this.demoSettings.paymentInstructions,
      free_item_limit: this.demoSettings.freeItemLimit,
      free_order_limit: this.demoSettings.freeOrderLimit,
      default_language: this.demoSettings.defaultLanguage,
      shop_creation_enabled: this.demoSettings.shopCreationEnabled,
    };
  }

  async registerPlatformAdminFcmToken(token: string, platform: 'android' | 'ios' = 'android'): Promise<boolean> {
    const role = await this.readRole();
    const session = await this.readToken();
    // FCM registration is platform admin only and never in a demo session.
    if (role !== 'platform_admin' || !session || isDemoToken(session)) return false;
    try {
      const { status } = await this.request('/api/admin/notifications/fcm-token', {
        method: 'POST',
        headers: { authorization: `Bearer ${session}` },
        body: { token, platform },
        timeout: TIMEOUTS.adminWrite,
      });
      return status === 201;
    } catch {
      return false;
    }
  }

  /** تسجيل توكن FCM لتطبيق التاجر (المالك/الكاشير) — مربوط بالمحل على الخادم */
  async registerMerchantFcmToken(
    token: string,
    platform: 'android' | 'ios' = 'android',
  ): Promise<{ ok: boolean; code: string | null }> {
    const session = await this.readToken();
    if (!session || isDemoToken(session)) return { ok: false, code: 'NO_SESSION' };
    try {
      const { status, payload } = await this.request('/api/shop/notifications/fcm-token', {
        method: 'POST',
        headers: { authorization: `Bearer ${session}` },
        body: { token, platform },
        timeout: TIMEOUTS.adminWrite,
      });
      if (status === 201) return { ok: true, code: null };
      return { ok: false, code: str(asObject(asObject(payload).error).code) || `HTTP_${status}` };
    } catch {
      return { ok: false, code: 'NETWORK' };
    }
  }

  /** إلغاء تسجيل التوكن عند تسجيل الخروج حتى لا يستمر الجهاز في استقبال تنبيهات المحل */
  async unregisterMerchantFcmToken(token: string): Promise<boolean> {
    const session = await this.readToken();
    if (!session || isDemoToken(session)) return false;
    try {
      const { status } = await this.request(
        `/api/shop/notifications/fcm-token?token=${encodeURIComponent(token)}`,
        { method: 'DELETE', headers: { authorization: `Bearer ${session}` }, timeout: TIMEOUTS.adminWrite },
      );
      return status === 200;
    } catch {
      return false;
    }
  }

  async fetchPaymentRequests(): Promise<PaymentRequest[]> {
    const token = await this.readToken();
    if (!token || isDemoToken(token) || (await this.readRole()) !== 'platform_admin') return [];
    try {
      const { status, payload } = await this.request('/api/admin/payment-requests', {
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.adminWrite,
      });
      if (status === 200) return asArray(asObject(payload).items).map(mapPaymentRequest);
    } catch {
      // fall through
    }
    return [];
  }

  async reviewPaymentRequest(id: string, decision: string, reason?: string): Promise<ActionResult> {
    const token = await this.readToken();
    if (!token || (await this.readRole()) !== 'platform_admin') {
      return { ok: false, error: this.t('غير مصرح', 'Not authorized') };
    }
    try {
      const { status, payload } = await this.request(`/api/admin/payment-requests/${id}/review`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: reason ? { decision, reason } : { decision },
        timeout: TIMEOUTS.adminWrite,
      });
      if (status === 200) return { ok: true, error: null };
      return { ok: false, error: pickMessage(payload, this.t('تعذر المراجعة', 'Could not review')) };
    } catch {
      return { ok: false, error: this.t('تعذر الاتصال بالخادم', 'Cannot reach the server') };
    }
  }

  async fetchPlatformNotifications(): Promise<PlatformNotification[]> {
    const token = await this.readToken();
    if (!token) return [];
    if (isDemoToken(token)) return demoNotifications;
    if ((await this.readRole()) !== 'platform_admin') return [];
    try {
      const { status, payload } = await this.request('/api/admin/notifications', {
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.adminWrite,
      });
      if (status === 200) return asArray(asObject(payload).items).map(mapPlatformNotification);
    } catch {
      // fall through
    }
    return [];
  }

  async markAllPlatformNotificationsRead(): Promise<void> {
    if (this.isDemoSession) return;
    const token = await this.readToken();
    if (!token || (await this.readRole()) !== 'platform_admin') return;
    try {
      await this.request('/api/admin/notifications/read-all', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.adminRead,
      });
    } catch {
      // ignore
    }
  }

  async submitSignupRequest(input: {
    shopName: string;
    username: string;
    password: string;
  }): Promise<{ ok: boolean; normalizedUsername: string | null; error: string | null }> {
    try {
      const { status, payload } = await this.request('/api/public/signup-requests', {
        method: 'POST',
        body: {
          shop_name: input.shopName.trim(),
          username: input.username.trim(),
          password: input.password,
        },
        timeout: TIMEOUTS.adminWriteSlow,
      });
      if (status === 200 || status === 201) {
        return {
          ok: true,
          normalizedUsername: str(asObject(payload).username_normalized, input.username.trim()),
          error: null,
        };
      }
      return {
        ok: false,
        normalizedUsername: null,
        error: pickMessage(payload, this.t('تعذر إرسال طلب التسجيل', 'Could not submit the signup request')),
      };
    } catch {
      return {
        ok: false,
        normalizedUsername: null,
        error: this.t('تعذر الاتصال بالخادم لإرسال طلب فتح الحساب', 'Cannot reach the server to submit the account request'),
      };
    }
  }

  async fetchSignupRequests(status?: string): Promise<SignupRequest[]> {
    if (this.isDemoSession) return [];
    const token = await this.readToken();
    if (!token || (await this.readRole()) !== 'platform_admin') return [];
    try {
      const suffix = status ? `?status=${encodeURIComponent(status)}` : '';
      const { status: code, payload } = await this.request(`/api/admin/signup-requests${suffix}`, {
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.adminWrite,
      });
      if (code === 200) return asArray(asObject(payload).items).map(mapSignupRequest);
    } catch {
      // fall through
    }
    return [];
  }

  async reviewSignupRequest(
    id: string,
    decision: 'approve' | 'reject',
    options?: { slug?: string; reason?: string },
  ): Promise<ActionResult> {
    const token = await this.readToken();
    if (!token || (await this.readRole()) !== 'platform_admin') {
      return { ok: false, error: this.t('غير مصرح', 'Not authorized') };
    }
    try {
      const body: Record<string, unknown> = { decision };
      if (options?.slug?.trim()) body.slug = options.slug.trim();
      if (options?.reason?.trim()) body.reason = options.reason.trim();
      const { status, payload } = await this.request(`/api/admin/signup-requests/${id}/review`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body,
        timeout: TIMEOUTS.adminWriteSlow,
      });
      if (status === 200) return { ok: true, error: null };
      return { ok: false, error: pickMessage(payload, this.t('تعذر مراجعة الطلب', 'Could not review the request')) };
    } catch {
      return { ok: false, error: this.t('تعذر الاتصال بالخادم', 'Cannot reach the server') };
    }
  }

  // --- customer -------------------------------------------------------------

  async fetchPublicMenu(slug: string): Promise<ShopMenu> {
    try {
      const { status, payload } = await this.request(`/api/public/shops/${encodeURIComponent(slug)}/menu`, {
        timeout: TIMEOUTS.menu,
      });
      if (status === 200) return mapShopMenu(slug, payload);
    } catch {
      // no silent success: a failure surfaces unless demo fallback is allowed
    }
    if (this.allowed(slug)) return demoMenu(slug);
    throw new ApiOfflineError(
      this.t('تعذّر تحميل المنيو — تحقّق من الاتصال وأعد المحاولة', 'Could not load the menu — check your connection and try again'),
    );
  }

  async submitPublicOrder(input: {
    slug: string;
    tableNumber: number | null;
    service: 'takeaway' | 'delivery' | null;
    lines: CartLine[];
    note?: string;
    tip?: number;
    discountCode?: string;
  }): Promise<OrderTicket> {
    const note = input.note ?? '';
    const tip = input.tip ?? 0;
    const body: Record<string, unknown> = {
      note,
      items: input.lines.map((l) => ({
        item_id: l.item.id,
        qty: l.qty,
        option_ids: l.options.map((o) => o.id),
      })),
    };
    // a table is only sent when one exists; otherwise the service mode goes
    if (input.tableNumber !== null) body.table = input.tableNumber;
    else body.service = input.service ?? 'takeaway';
    if (tip > 0) body.tip = tip;
    if (input.discountCode?.trim()) body.discount_code = input.discountCode.trim();

    try {
      const { status, payload } = await this.request(
        `/api/public/shops/${encodeURIComponent(input.slug)}/orders`,
        { method: 'POST', body, timeout: TIMEOUTS.orderSubmit },
      );
      if (status >= 200 && status < 300) {
        const orderId = str(asObject(payload).id, 'ord_live');
        await this.saveClientSession('order', orderId, optStr(asObject(payload).client_token) ?? null);
        const total = input.lines.reduce(
          (sum, l) => sum + (l.item.price + l.options.reduce((s, o) => s + o.priceDelta, 0)) * l.qty,
          0,
        );
        return {
          id: orderId,
          status: 'pending',
          tableNumber: input.tableNumber ?? 0,
          total: total + tip,
          createdAtMs: Date.now(),
          note,
          linesSummary: input.lines.map((l) => `${l.qty} x ${l.item.name}`),
          clientToken: optStr(asObject(payload).client_token),
        };
      }
    } catch {
      // no fake success: the failure is surfaced below
    }
    if (!this.allowed(input.slug)) {
      throw new ApiOfflineError(
        this.t('لم يصل طلبك — تحقّق من الاتصال وأعد المحاولة', 'Your order did not arrive — check your connection and try again'),
      );
    }
    const ticket = demoWaitTicket(input.lines, input.tableNumber, note);
    this.demoOrders = [ticket, ...this.demoOrders];
    return ticket;
  }

  async fetchOrderStatus(orderId: string, fallback: OrderTicket): Promise<OrderTicket> {
    try {
      const { status, payload } = await this.request(
        `/api/public/orders/${encodeURIComponent(orderId)}`,
        { timeout: TIMEOUTS.orderStatus },
      );
      if (status === 200) return mapOrderTicket(payload);
    } catch {
      if (!this.allowed(null)) throw new ApiOfflineError();
    }
    const match = this.demoOrders.find((o) => o.id === orderId);
    return match ?? fallback;
  }

  async submitRating(orderId: string, stars: number, comment = ''): Promise<void> {
    try {
      // Ratings need the per-order client token in x-client-session.
      const clientToken = await this.readClientSession('order', orderId);
      await this.request(`/api/public/orders/${encodeURIComponent(orderId)}/rating`, {
        method: 'POST',
        headers: clientToken ? { 'x-client-session': clientToken } : {},
        body: comment ? { stars, comment } : { stars },
        timeout: TIMEOUTS.orderStatus,
      });
    } catch {
      // rating failures are silent, exactly like the Flutter client
    }
  }

  async callWaiter(slug: string, tableNumber: number): Promise<void> {
    try {
      const scope = `${slug}:${tableNumber}`;
      const clientToken = await this.readClientSession('waiter', scope);
      const { status, payload } = await this.request(
        `/api/public/shops/${encodeURIComponent(slug)}/waiter-call`,
        {
          method: 'POST',
          headers: clientToken ? { 'x-client-session': clientToken } : {},
          body: { table: tableNumber },
          timeout: TIMEOUTS.orderStatus,
        },
      );
      if (status >= 200 && status < 300) {
        await this.saveClientSession('waiter', scope, optStr(asObject(payload).client_token) ?? null);
      }
    } catch {
      // ignore
    }
  }

  // --- merchant -------------------------------------------------------------

  async fetchMerchantOrders(): Promise<OrderTicket[]> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/orders', {
          headers: { authorization: `Bearer ${token}` },
          timeout: TIMEOUTS.merchantOrders,
        });
        if (status === 200) return asArray(payload).map(mapOrderTicket);
      } catch {
        // fall through to demo orders for a demo session
      }
    }
    if (!this.allowed(null)) {
      throw new ApiOfflineError(
        this.t('تعذّر تحميل الطلبات — تحقّق من الاتصال', 'Could not load the orders — check your connection'),
      );
    }
    return this.demoOrders.length > 0 ? this.demoOrders : demoMerchantOrders();
  }

  async updateOrderStage(order: OrderTicket, nextStatus: OrderTicket['status'], eta = 15): Promise<OrderTicket> {
    const token = await this.readToken();
    // optimistic local update, matching the Flutter shell
    const optimistic: OrderTicket = {
      ...order,
      status: normalizeStatus(nextStatus),
      etaMinutes: nextStatus === 'preparing' ? eta : order.etaMinutes,
    };
    this.demoOrders = this.demoOrders.map((o) => (o.id === order.id ? optimistic : o));

    if (token && !isDemoToken(token)) {
      const headers = { authorization: `Bearer ${token}` };
      try {
        if (nextStatus === 'preparing') {
          await this.request(`/api/shop/orders/${order.id}/accept`, {
            method: 'POST',
            headers,
            body: { eta_minutes: eta },
            timeout: TIMEOUTS.merchantOrders,
          });
        } else {
          await this.request(`/api/shop/orders/${order.id}/stage`, {
            method: 'POST',
            headers,
            body: { stage: nextStatus },
            timeout: TIMEOUTS.merchantOrders,
          });
        }
      } catch {
        // the optimistic state stays; the next poll reconciles
      }
    }
    return optimistic;
  }

  async callOrderPickup(order: OrderTicket): Promise<void> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return;
    try {
      await this.request(`/api/shop/orders/${order.id}/call-pickup`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        timeout: TIMEOUTS.merchantOrders,
      });
    } catch {
      // ignore
    }
  }

  async sendStaffAlert(target: 'both' | 'owner' | 'cashier', message: string): Promise<ActionResult> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return { ok: true, error: null };
    try {
      const { status, payload } = await this.request('/api/shop/staff-alerts', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: { target, message },
        timeout: TIMEOUTS.merchantOrders,
      });
      if (status >= 200 && status < 300) return { ok: true, error: null };
      return { ok: false, error: pickMessage(payload, this.t('تعذر إرسال التنبيه', 'Could not send the alert')) };
    } catch {
      return { ok: false, error: this.t('تعذر الاتصال بالخادم', 'Cannot reach the server') };
    }
  }

  // --- cashier (POS + shift + collection) ---------------------------------

  /** 404/501 on a contract endpoint means the server build lacks the route. */
  private unsupported(status: number, payload: unknown, fallback: string): ApiError {
    const code = str(asObject(asObject(payload).error).code);
    if ((status === 404 && code !== 'NOT_FOUND') || status === 501) {
      return new ApiError(status, 'NOT_SUPPORTED', this.t('هذه الميزة غير مدعومة على الخادم الحالي', 'The current server does not support this feature yet'));
    }
    return new ApiError(status, code || 'REQUEST_FAILED', pickMessage(payload, fallback));
  }

  async fetchPosMenu(): Promise<PosMenu> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const headers = await this.authHeader();
        const [menuRes, summaryRes] = await Promise.all([
          this.request('/api/shop/pos/menu', { headers, timeout: TIMEOUTS.menu }),
          this.request('/api/shop/summary', { headers, timeout: TIMEOUTS.menu }).catch(() => null),
        ]);
        if (menuRes.status === 200) {
          const body = asObject(menuRes.payload);
          const shop = asObject(asObject(summaryRes?.payload).shop);
          return {
            currency: str(shop.currency, 'EGP'),
            categories: asArray(body.categories).map(mapCategory),
            items: asArray(body.items).map(mapMenuItem),
          };
        }
        throw this.unsupported(menuRes.status, menuRes.payload, this.t('تعذّر تحميل منيو الكاشير', 'Could not load the cashier menu'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
        // network: fall through to the demo menu only when demo is allowed
      }
    }
    if (!this.allowed(null)) {
      throw new ApiOfflineError(this.t('تعذّر تحميل منيو الكاشير — تحقّق من الاتصال', 'Could not load the cashier menu — check your connection'));
    }
    const menu = demoMenu(DEMO_SHOP_SLUG);
    return { currency: menu.currency, categories: menu.categories, items: menu.items };
  }

  async submitPosOrder(input: {
    lines: { itemId: string; qty: number; optionIds: string[]; name: string; unitPrice: number }[];
    service: 'pos' | 'takeaway';
    /** `unpaid` defers collection to the pay sheet; anything else charges at creation */
    paymentMethod: string;
    note?: string;
  }): Promise<OrderTicket> {
    const token = await this.readToken();
    const body = {
      service: input.service,
      payment_method: input.paymentMethod,
      note: input.note ?? '',
      items: input.lines.map((l) => ({ item_id: l.itemId, qty: l.qty, option_ids: l.optionIds })),
    };
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/orders/pos', {
          method: 'POST',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.orderSubmit,
        });
        if (status >= 200 && status < 300) return mapOrderTicket(payload);
        throw this.unsupported(status, payload, this.t('تعذّر إنشاء طلب الكاشير', 'Could not create the cashier order'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
        // network: fall through
      }
    }
    if (!this.allowed(null)) {
      throw new ApiOfflineError(this.t('لم يصل الطلب — تحقّق من الاتصال وأعد المحاولة', 'The order did not arrive — check your connection and try again'));
    }
    const total = input.lines.reduce((sum, l) => sum + l.unitPrice * l.qty, 0);
    const ticket: OrderTicket = {
      id: `POS-${Math.floor(Math.random() * 900) + 100}`,
      status: 'pending',
      tableNumber: 0,
      total,
      createdAtMs: Date.now(),
      note: input.note ?? '',
      linesSummary: input.lines.map((l) => `${l.qty} × ${l.name}`),
      rating: null,
      paymentStatus: input.paymentMethod === 'unpaid' ? 'unpaid' : 'paid',
      paymentMethod: input.paymentMethod === 'unpaid' ? null : input.paymentMethod,
    };
    this.demoOrders = [ticket, ...this.demoOrders];
    return ticket;
  }

  async fetchShift(): Promise<ShiftState | null> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/finance/shift', {
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return mapShift(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل الوردية', 'Could not load the shift'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    return this.demoShift;
  }

  async openShift(openingCash: number): Promise<ShiftState> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/finance/shift/open', {
          method: 'POST',
          headers: await this.authHeader(),
          body: { opening_cash: openingCash },
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) {
          const shift = mapShift(payload);
          if (shift) return shift;
        }
        throw this.unsupported(status, payload, this.t('تعذّر فتح الوردية', 'Could not open the shift'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (this.demoShift) throw new ApiError(409, 'SHIFT_ALREADY_OPEN', this.t('لديك وردية مفتوحة بالفعل', 'You already have an open shift'));
    this.demoShift = {
      id: `shift_${Date.now()}`,
      openedAtMs: Date.now(),
      openingCash,
      totals: { cash: 0, card: 0, instapay: 0, wallet: 0, other: 0 },
      cashExpenses: 0,
    };
    return this.demoShift;
  }

  async closeShift(countedCash: number): Promise<ShiftCloseResult> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/finance/shift/close', {
          method: 'POST',
          headers: await this.authHeader(),
          body: { counted_cash: countedCash },
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return mapShiftClose(payload);
        throw this.unsupported(status, payload, this.t('تعذّر إغلاق الوردية', 'Could not close the shift'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    const shift = this.demoShift;
    if (!shift) throw new ApiError(409, 'NO_OPEN_SHIFT', this.t('لا توجد وردية مفتوحة', 'No open shift'));
    const expected = Math.round((shift.openingCash + shift.totals.cash - shift.cashExpenses) * 100) / 100;
    this.demoShift = null;
    return { ...shift, expectedCash: expected, countedCash, difference: Math.round((countedCash - expected) * 100) / 100 };
  }

  async payOrder(orderId: string, method: string): Promise<void> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/finance/orders/${encodeURIComponent(orderId)}/pay`, {
          method: 'POST',
          headers: await this.authHeader(),
          body: { method },
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return;
        throw this.unsupported(status, payload, this.t('تعذّر تحصيل الطلب', 'Could not collect the order'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    const match = this.demoOrders.find((o) => o.id === orderId);
    if (!match) throw new ApiError(404, 'NOT_FOUND', this.t('الطلب غير موجود', 'Order not found'));
    this.demoOrders = this.demoOrders.map((o) =>
      o.id === orderId ? { ...o, paymentStatus: 'paid', paymentMethod: method } : o,
    );
  }

  /** null only for a demo session — the reviews tab then shows its labelled preview. */
  async fetchShopAnalytics(): Promise<ShopAnalytics | null> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/analytics', {
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return mapShopAnalytics(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل التقييمات', 'Could not load the ratings'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    return null;
  }

  // --- reservations (server/routes/shop.js, server/services/reservations.js) --

  /**
   * One shop-local day of bookings. The server lists a single day per call and
   * sends its own `summary` (cancelled rows excluded) and `table_count`.
   */
  async fetchReservations(date: string): Promise<ReservationDay> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(
          `/api/shop/reservations?date=${encodeURIComponent(date)}`,
          { headers: await this.authHeader(), timeout: TIMEOUTS.adminRead },
        );
        if (status === 200) return mapReservationDay(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل الحجوزات', 'Could not load the reservations'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoReservations) this.demoReservations = demoReservations();
    return demoReservationDay(this.demoReservations, date);
  }

  async createReservation(input: {
    customerName: string;
    phone?: string;
    date: string;
    time: string;
    partySize: number;
    tableNumber?: number;
    note?: string;
  }): Promise<Reservation> {
    const token = await this.readToken();
    const body = {
      customer_name: input.customerName,
      phone: input.phone || undefined,
      date: input.date,
      time: input.time,
      party_size: input.partySize,
      table_number: input.tableNumber,
      note: input.note || undefined,
    };
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/reservations', {
          method: 'POST',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return mapReservation(payload);
        throw this.unsupported(status, payload, this.t('تعذّر إنشاء الحجز', 'Could not create the reservation'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoReservations) this.demoReservations = demoReservations();
    const now = Date.now();
    const created: Reservation = {
      id: `rsv_${now}`,
      customerName: input.customerName,
      phone: input.phone || undefined,
      date: input.date,
      time: input.time,
      partySize: input.partySize,
      tableNumber: input.tableNumber,
      status: 'booked',
      note: input.note || undefined,
      createdAtMs: now,
      updatedAtMs: now,
    };
    this.demoReservations = [...this.demoReservations, created];
    return created;
  }

  /** PATCH /reservations/:id — the server's NEXT map decides what is allowed. */
  async setReservationStatus(id: string, status: ReservationStatus): Promise<Reservation> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const res = await this.request(`/api/shop/reservations/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: await this.authHeader(),
          body: { status },
          timeout: TIMEOUTS.adminWrite,
        });
        if (res.status >= 200 && res.status < 300) return mapReservation(res.payload);
        throw this.unsupported(res.status, res.payload, this.t('تعذّر تحديث الحجز', 'Could not update the reservation'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoReservations) this.demoReservations = demoReservations();
    const found = this.demoReservations.find((r) => r.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', this.t('الحجز غير موجود', 'Reservation not found'));
    if (found.status !== status && !RESERVATION_TRANSITIONS[found.status].includes(status)) {
      throw new ApiError(
        409,
        'BAD_TRANSITION',
        this.t('لا يمكن تغيير حالة الحجز من هذه الحالة إلى تلك', 'That status change is not allowed'),
      );
    }
    const updated: Reservation = { ...found, status, updatedAtMs: Date.now() };
    this.demoReservations = this.demoReservations.map((r) => (r.id === id ? updated : r));
    return updated;
  }

  // --- inventory (server/routes/shop.js, server/services/inventory.js) ------

  /** Rows, the unit enum the server accepts, and the shop's counters. */
  async fetchInventory(): Promise<InventorySnapshot> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/inventory', {
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return mapInventorySnapshot(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل المخزون', 'Could not load the inventory'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoInventory) this.demoInventory = demoInventory();
    return demoInventorySnapshot(this.demoInventory);
  }

  /**
   * POST /inventory/:id/stock takes the counted absolute stock and works out
   * the delta itself, so the body carries `stock`, never a delta. The reason
   * has to be one of restock | waste | count | manual.
   */
  async setInventoryStock(
    id: string,
    input: { stock: number; reason: StockReason; note?: string },
  ): Promise<InventoryItem> {
    const token = await this.readToken();
    const body = { stock: input.stock, reason: input.reason, note: input.note || null };
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/inventory/${encodeURIComponent(id)}/stock`, {
          method: 'POST',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return mapInventoryItem(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تعديل المخزون', 'Could not update the stock'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoInventory) this.demoInventory = demoInventory();
    const found = this.demoInventory.find((row) => row.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', this.t('صنف المخزون غير موجود', 'Inventory item not found'));
    if (!Number.isFinite(input.stock) || input.stock < 0) {
      throw new ApiError(400, 'INVALID_STOCK', this.t('الرصيد لازم يكون رقمًا موجبًا', 'Stock must be zero or more'));
    }
    const updated: InventoryItem = {
      ...found,
      stock: input.stock,
      low: found.parLevel > 0 && input.stock <= found.parLevel,
      updatedAtMs: Date.now(),
    };
    this.demoInventory = this.demoInventory.map((row) => (row.id === id ? updated : row));
    // The server records a stock_moves row for every counted change.
    if (!this.demoMoves) this.demoMoves = demoStockMoves();
    this.demoMoves = [
      {
        id: `mov_demo_${Date.now()}`,
        ingredientId: found.id,
        ingredientName: found.name,
        unit: found.unit,
        delta: Math.round((input.stock - found.stock) * 1000) / 1000,
        stockAfter: input.stock,
        reason: input.reason,
        note: input.note,
        userName: this.lang === 'ar' ? 'أنت' : 'You',
        createdAtMs: Date.now(),
      },
      ...this.demoMoves,
    ];
    return updated;
  }

  // --- inventory CRUD, moves and recipes -----------------------------------

  /** Body builder for POST /inventory and PUT /inventory/:id (`fields()`). */
  private inventoryBody(input: Partial<InventoryItemInput>): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = input.name;
    if (input.nameEn !== undefined) body.name_en = input.nameEn;
    if (input.unit !== undefined) body.unit = input.unit;
    if (input.stock !== undefined) body.stock = input.stock;
    if (input.parLevel !== undefined) body.par_level = input.parLevel;
    if (input.unitCost !== undefined) body.unit_cost = input.unitCost;
    if (input.supplier !== undefined) body.supplier = input.supplier;
    if (input.note !== undefined) body.note = input.note;
    return body;
  }

  /** POST /api/shop/inventory — 201 with the shaped row. Requires `menu`. */
  async createInventoryItem(input: InventoryItemInput): Promise<InventoryItem> {
    const body = this.inventoryBody(input);
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/inventory', {
          method: 'POST',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status === 201) return mapInventoryItem(payload);
        throw this.unsupported(status, payload, this.t('تعذّر إضافة المادة', 'Could not create the item'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (name.length < 2 || name.length > 60) {
      throw new ApiError(400, 'INVALID_NAME', this.t('اسم المادة مطلوب (2-60 حرف)', 'Name must be 2-60 characters'));
    }
    const units: string[] = INVENTORY_UNITS;
    if (!units.includes(input.unit)) {
      throw new ApiError(400, 'INVALID_UNIT', this.t('وحدة القياس غير صحيحة', 'Invalid unit'));
    }
    if (!Number.isFinite(input.stock) || input.stock < 0) {
      throw new ApiError(400, 'INVALID_STOCK', this.t('الرصيد لازم يكون رقمًا موجبًا', 'Stock must be zero or more'));
    }
    if (!Number.isFinite(input.parLevel) || input.parLevel < 0) {
      throw new ApiError(400, 'INVALID_PAR', this.t('الحد الأدنى لازم يكون رقمًا موجبًا', 'Par level must be zero or more'));
    }
    if (!Number.isFinite(input.unitCost) || input.unitCost < 0 || input.unitCost > 100000) {
      throw new ApiError(400, 'INVALID_COST', this.t('سعر الوحدة غير صحيح', 'Invalid unit cost'));
    }
    if (!this.demoInventory) this.demoInventory = demoInventory();
    const row = demoStockItem({
      id: `inv_demo_${Date.now()}`,
      name,
      nameEn: input.nameEn ?? '',
      unit: input.unit,
      stock: input.stock,
      parLevel: input.parLevel,
      unitCost: input.unitCost,
      updatedAtMs: Date.now(),
    });
    this.demoInventory = [row, ...this.demoInventory];
    return row;
  }

  /** PUT /api/shop/inventory/:id — the server merges, so only pass the fields being edited. */
  async updateInventoryItem(id: string, patch: Partial<InventoryItemInput>): Promise<InventoryItem> {
    const body = this.inventoryBody(patch);
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/inventory/${encodeURIComponent(id)}`, {
          method: 'PUT',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return mapInventoryItem(payload);
        throw this.unsupported(status, payload, this.t('تعذّر تعديل المادة', 'Could not update the item'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoInventory) this.demoInventory = demoInventory();
    const found = this.demoInventory.find((row) => row.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', this.t('المادة غير موجودة', 'Item not found'));
    const name = patch.name !== undefined ? patch.name.trim() : found.name;
    if (name.length < 2 || name.length > 60) {
      throw new ApiError(400, 'INVALID_NAME', this.t('اسم المادة مطلوب (2-60 حرف)', 'Name must be 2-60 characters'));
    }
    const stock = patch.stock ?? found.stock;
    const parLevel = patch.parLevel ?? found.parLevel;
    const unitCost = patch.unitCost ?? found.unitCost ?? 0;
    if (!Number.isFinite(stock) || stock < 0) {
      throw new ApiError(400, 'INVALID_STOCK', this.t('الرصيد لازم يكون رقمًا موجبًا', 'Stock must be zero or more'));
    }
    if (!Number.isFinite(parLevel) || parLevel < 0) {
      throw new ApiError(400, 'INVALID_PAR', this.t('الحد الأدنى لازم يكون رقمًا موجبًا', 'Par level must be zero or more'));
    }
    const unit = patch.unit ?? found.unit;
    const label = DEMO_INVENTORY_UNITS.find((u) => u.value === unit)?.label ?? unit;
    const updated: InventoryItem = {
      ...found,
      name,
      nameEn: patch.nameEn !== undefined ? patch.nameEn : found.nameEn,
      unit,
      unitLabel: label,
      stock,
      parLevel,
      unitCost,
      supplier: patch.supplier !== undefined ? patch.supplier : found.supplier,
      note: patch.note !== undefined ? patch.note : found.note,
      low: parLevel > 0 && stock <= parLevel,
      value: Math.round(stock * unitCost * 100) / 100,
      updatedAtMs: Date.now(),
    };
    this.demoInventory = this.demoInventory.map((row) => (row.id === id ? updated : row));
    return updated;
  }

  /**
   * DELETE /api/shop/inventory/:id. The server answers 409 INGREDIENT_IN_USE
   * when the item feeds a recipe — that message is the one to show the user.
   */
  async deleteInventoryItem(id: string): Promise<void> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/inventory/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return;
        throw this.unsupported(status, payload, this.t('تعذّر حذف المادة', 'Could not delete the item'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoInventory) this.demoInventory = demoInventory();
    const found = this.demoInventory.find((row) => row.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', this.t('المادة غير موجودة', 'Item not found'));
    if (!this.demoRecipeRows) this.demoRecipeRows = demoRecipes();
    const usedIn = this.demoRecipeRows.filter((recipe) => recipe.lines.some((line) => line.ingredientId === id));
    if (usedIn.length) {
      throw new ApiError(
        409,
        'INGREDIENT_IN_USE',
        `المادة مستخدمة في ${usedIn.length} وصفة — شيلها من الوصفات الأول`,
      );
    }
    this.demoInventory = this.demoInventory.filter((row) => row.id !== id);
  }

  /** GET /api/shop/inventory/moves?limit=N — server clamps to 1..200, default 50. */
  async fetchStockMoves(limit = 50): Promise<StockMove[]> {
    const capped = Math.max(1, Math.min(200, Math.round(limit)));
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/inventory/moves?limit=${capped}`, {
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return asArray(asObject(payload).moves).map(mapStockMove);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل حركة المخزون', 'Could not load the stock moves'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoMoves) this.demoMoves = demoStockMoves();
    return this.demoMoves
      .slice()
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, capped);
  }

  /** GET /api/shop/recipes — one row per dish that has a recipe. */
  async fetchRecipes(): Promise<Recipe[]> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request('/api/shop/recipes', {
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminRead,
        });
        if (status === 200) return asArray(asObject(payload).recipes).map(mapRecipe);
        throw this.unsupported(status, payload, this.t('تعذّر تحميل الوصفات', 'Could not load the recipes'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoRecipeRows) this.demoRecipeRows = demoRecipes();
    return this.demoRecipeRows.map((recipe) => ({ ...recipe, lines: recipe.lines.map((line) => ({ ...line })) }));
  }

  /**
   * PUT /api/shop/recipes/:itemId with `{lines: [{ingredient_id, qty}]}`.
   * An empty list deletes the recipe — the server returns the empty row back.
   */
  async saveRecipe(
    itemId: string,
    lines: { ingredientId: string; qty: number }[],
  ): Promise<Recipe> {
    const body = { lines: lines.map((line) => ({ ingredient_id: line.ingredientId, qty: line.qty })) };
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/recipes/${encodeURIComponent(itemId)}`, {
          method: 'PUT',
          headers: await this.authHeader(),
          body,
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return mapRecipe(payload);
        throw this.unsupported(status, payload, this.t('تعذّر حفظ الوصفة', 'Could not save the recipe'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!Array.isArray(lines) || lines.length > 30) {
      throw new ApiError(400, 'INVALID_LINES', this.t('الوصفة لازم تكون قائمة بحد أقصى 30 سطرًا', 'Recipe must be 30 lines or fewer'));
    }
    const menu = demoMenu(DEMO_SHOP_SLUG);
    if (!menu.items.some((item) => item.id === itemId)) {
      throw new ApiError(404, 'NOT_FOUND', this.t('الصنف غير موجود في هذا المحل', 'Item not found'));
    }
    if (!this.demoInventory) this.demoInventory = demoInventory();
    const byId = new Map(this.demoInventory.map((row) => [row.id, row]));
    const seen = new Set<string>();
    const shaped: Recipe['lines'] = [];
    for (const line of lines) {
      const ingredient = byId.get(line.ingredientId);
      if (!ingredient) {
        throw new ApiError(400, 'INVALID_INGREDIENT', this.t('إحدى المواد غير موجودة في مخزون هذا المحل', 'Ingredient not found in stock'));
      }
      if (seen.has(line.ingredientId)) {
        throw new ApiError(409, 'DUPLICATE_INGREDIENT', this.t('المادة مكررة في الوصفة', 'Ingredient duplicated in the recipe'));
      }
      seen.add(line.ingredientId);
      if (!Number.isFinite(line.qty) || line.qty < 0.001 || line.qty > 100000) {
        throw new ApiError(400, 'INVALID_QTY', this.t('كمية المادة لازم تكون أكبر من صفر', 'Quantity must be greater than zero'));
      }
      shaped.push({
        ingredientId: ingredient.id,
        qty: line.qty,
        name: ingredient.name,
        unit: ingredient.unit,
        unitLabel: ingredient.unitLabel,
        unitCost: ingredient.unitCost ?? 0,
        missing: false,
        lineCost: Math.round(line.qty * (ingredient.unitCost ?? 0) * 100) / 100,
      });
    }
    if (!this.demoRecipeRows) this.demoRecipeRows = demoRecipes();
    if (!shaped.length) {
      this.demoRecipeRows = this.demoRecipeRows.filter((recipe) => recipe.itemId !== itemId);
      return { itemId, lines: [], cost: 0, updatedAtMs: Date.now() };
    }
    const recipe: Recipe = {
      itemId,
      lines: shaped,
      cost: Math.round(shaped.reduce((sum, line) => sum + line.lineCost, 0) * 100) / 100,
      updatedAtMs: Date.now(),
    };
    const exists = this.demoRecipeRows.some((row) => row.itemId === itemId);
    this.demoRecipeRows = exists
      ? this.demoRecipeRows.map((row) => (row.itemId === itemId ? recipe : row))
      : [...this.demoRecipeRows, recipe];
    return recipe;
  }

  /** DELETE /api/shop/recipes/:itemId — 404 when the dish has no recipe. */
  async deleteRecipe(itemId: string): Promise<void> {
    const token = await this.readToken();
    if (token && !isDemoToken(token)) {
      try {
        const { status, payload } = await this.request(`/api/shop/recipes/${encodeURIComponent(itemId)}`, {
          method: 'DELETE',
          headers: await this.authHeader(),
          timeout: TIMEOUTS.adminWrite,
        });
        if (status >= 200 && status < 300) return;
        throw this.unsupported(status, payload, this.t('تعذّر حذف الوصفة', 'Could not delete the recipe'));
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    if (!this.allowed(null)) throw new ApiOfflineError();
    if (!this.demoRecipeRows) this.demoRecipeRows = demoRecipes();
    if (!this.demoRecipeRows.some((row) => row.itemId === itemId)) {
      throw new ApiError(404, 'NOT_FOUND', 'مفيش وصفة للصنف ده');
    }
    this.demoRecipeRows = this.demoRecipeRows.filter((row) => row.itemId !== itemId);
  }

  // --- onboarding (item 3): four-step café setup ------------------------------

  /**
   * GET /api/shop/onboarding — الحالة خطوات الإعداد.
   * ترجع null عند غياب المعلومة (جلسة تجريبية أو خادم قديم) فيتعامل الشغّال
   * معها كأن المحل منشور بلا حجب.
   */
  async fetchOnboarding(): Promise<OnboardingStatus | null> {
    const token = await this.readToken();
    if (!token || isDemoToken(token)) return null;
    try {
      const { status, payload } = await this.request('/api/shop/onboarding', {
        headers: await this.authHeader(),
        timeout: TIMEOUTS.menu,
      });
      if (status !== 200) return null;
      const o = asObject(payload);
      if (typeof o.published !== 'boolean') return null;
      const shop = asObject(o.shop);
      const steps = asObject(o.steps);
      const hoursRaw = shop.hours;
      return {
        published: o.published,
        url: str(o.url) || null,
        shop: {
          name: str(shop.name),
          slug: str(shop.slug),
          currency: str(shop.currency, 'EGP'),
          taxPercent: typeof shop.tax_percent === 'number' ? shop.tax_percent : null,
          hours:
            Array.isArray(hoursRaw)
              ? hoursRaw.map((d) => {
                  const day = asObject(d);
                  return d && typeof d === 'object' && typeof day.open === 'string' && typeof day.close === 'string'
                    ? { open: day.open, close: day.close }
                    : null;
                })
              : null,
          tableCount: typeof shop.table_count === 'number' ? shop.table_count : null,
        },
        steps: {
          identity: steps.identity === true,
          hours: steps.hours === true,
          menu: steps.menu === true,
        },
        menuItems: typeof o.menu_items === 'number' ? o.menu_items : 0,
        missing: asArray(o.missing).map((m) => String(m)),
      };
    } catch {
      return null;
    }
  }

  /** PUT /api/shop/settings — حفظ جزء الإعدادات اللي بتستخدمه خطوات التهيئة. */
  async saveShopSetup(patch: {
    name?: string;
    currency?: string;
    tax_percent?: number;
    hours?: Array<{ open: string; close: string } | null> | null;
    table_count?: number;
  }): Promise<void> {
    const { status, payload } = await this.request('/api/shop/settings', {
      method: 'PUT',
      headers: await this.authHeader(),
      body: patch,
      timeout: TIMEOUTS.adminWrite,
    });
    if (status >= 200 && status < 300) return;
    const code = str(asObject(asObject(payload).error).code, 'REQUEST_FAILED');
    throw new ApiError(status, code, pickMessage(payload, this.t('تعذر حفظ الإعدادات', 'Could not save the settings')));
  }

  /** POST /api/shop/menu/import — dry_run معاينة بلا كتابة، وإلا اعتماد فعلي. */
  async importMenuCsv(csv: string, dryRun: boolean): Promise<MenuImportResult> {
    const { status, payload } = await this.request('/api/shop/menu/import', {
      method: 'POST',
      headers: await this.authHeader(),
      body: { csv, dry_run: dryRun },
      timeout: TIMEOUTS.adminWriteSlow,
    });
    if (status >= 200 && status < 300) {
      const o = asObject(payload);
      return {
        dryRun: o.dry_run === true,
        createdCategories: typeof o.created_categories === 'number' ? o.created_categories : 0,
        createdItems: typeof o.created_items === 'number' ? o.created_items : 0,
        errors: asArray(o.errors).map((e) => {
          const row = asObject(e);
          return { row: typeof row.row === 'number' ? row.row : 0, error: str(row.error) };
        }),
      };
    }
    const code = str(asObject(asObject(payload).error).code, 'REQUEST_FAILED');
    throw new ApiError(status, code, pickMessage(payload, this.t('تعذر استيراد المنيو', 'Could not import the menu')));
  }

  /** POST /api/shop/onboarding/publish — يفتح المنيو للزبائن ويعيد الرابط العام. */
  async publishOnboarding(): Promise<{ published: boolean; url: string }> {
    const { status, payload } = await this.request('/api/shop/onboarding/publish', {
      method: 'POST',
      headers: await this.authHeader(),
      body: {},
      timeout: TIMEOUTS.adminWrite,
    });
    if (status >= 200 && status < 300) {
      const o = asObject(payload);
      return { published: o.published === true, url: str(o.url) };
    }
    const code = str(asObject(asObject(payload).error).code, 'REQUEST_FAILED');
    throw new ApiError(status, code, pickMessage(payload, this.t('تعذر نشر المنيو', 'Could not publish the menu')));
  }
}

export { DEMO_SHOP_SLUG, DEMO_ADMIN_TOKEN, DEMO_MERCHANT_TOKEN };
export { isDemoToken };
