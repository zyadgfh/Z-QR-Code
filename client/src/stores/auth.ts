import { create } from 'zustand';
// لا نستورد من lib/api (يستورد هذا المخزن) لتفادي الاستيراد الدائري
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '';

export type Shop = {
  id: string;
  slug: string;
  name: string;
  phone: string;
  menu_language: 'ar' | 'en';
  table_count: number;
  currency: string;
  logo_url: string | null;
  theme?: string | null;
  brand_color?: string | null;
  hours?: Array<{ open: string; close: string } | null> | null;
  status: 'trial' | 'active' | 'grace' | 'suspended';
  trial_ends_at: number;
  paid_until: number | null;
  days_left: number;
  grace_until?: number | null;
  grace_days_left?: number;
};

export type StaffRole = 'owner' | 'cashier' | 'barista' | 'waiter' | 'staff';

export type Membership = {
  shop_id: string;
  role: StaffRole;
  display_name?: string | null;
  branch_id?: string | null;
  perms?: {
    orders?: boolean;
    menu?: boolean;
    settings?: boolean;
    prices?: boolean;
    payments?: boolean;
    finance_read?: boolean;
    finance_manage?: boolean;
  };
  phone?: string | null;
  active?: boolean;
  /** كلمة مرور مؤقتة (أعادها المالك/الأدمن) — يجب تغييرها قبل استخدام اللوحة */
  must_change_password?: boolean;
  shop: Shop;
};

export type MeUser = {
  id: string;
  email: string;
  role: 'platform_admin' | StaffRole;
  must_change_password?: boolean;
  mfa_enabled: boolean;
  mfa_enforced: boolean;
  telegram_recovery_linked?: boolean;
};

export type Me = { user: MeUser; memberships: Membership[] };

/** العضويات النشطة بس: العضوية الموقوفة ما بتفتحش أي محل */
export function activeMemberships(me: Me | null): Membership[] {
  return (me?.memberships || []).filter((m) => m && m.active !== false);
}

/**
 * العضوية اللي اللوحة بتشتغل عليها. الخادم بيعتمد على هيدر x-shop-id،
 * فاختيار المحل هنا هو اللي بيحدد أي محل بيتقرا أو بيتكتب.
 */
export function currentMembership(me: Me | null, shopId: string | null): Membership | undefined {
  const list = activeMemberships(me);
  if (!list.length) return undefined;
  return (shopId && list.find((m) => m.shop_id === shopId)) || (list.length === 1 ? list[0] : undefined);
}

/** جلسة دعم منتحلة: التوكن بيخص محل واحد وللقراءة فقط، وبيتعامل كتوكن مؤقت في التاب */
export type Impersonation = { id: string; shop_id: string; shop_name?: string; admin_email: string; started_at: number; expires_at: number };

type AuthState = {
  /**
   * علامة «فيه جلسة» بلا أي سر: التوكن نفسه في كوكي HttpOnly والصفحة ماتقدرش تقراه.
   * القيمة بتتغير مع كل دخول، فأي كاش مربوط بيها بيتجدد.
   */
  session: string | null;
  /** توكن جلسة الدعم المنتحلة بس (تاب واحد، قراءة فقط) — بيتبعت في Authorization */
  impToken: string | null;
  impersonating: Impersonation | null;
  mfaToken: string | null; // توكن التحدي المؤقت بين خطوتي الدخول (SEC-03)
  me: Me | null;
  /** المحل المختار — بيتبعت مع كل طلب في هيدر x-shop-id */
  shopId: string | null;
  /** بعد دخول ناجح: الخادم حط الكوكي، وهنا بنسجل العلامة */
  signIn: () => void;
  setMfaToken: (t: string | null) => void;
  setShop: (id: string | null) => void;
  loadMe: () => Promise<Me | null>;
  logout: () => void;
};

const KEY = 'qm-session';
const LOGOUT_PENDING = 'qm-logout-pending';
// إصدار قديم كان بيحفظ توكن الجلسة هنا: بنمسحه من أي جهاز لسه عنده نسخة
localStorage.removeItem('qm-token');
const MFA_KEY = 'qm-mfa-token';
const SHOP_KEY = 'qm-shop-id';
// توكن الدعم في sessionStorage مش localStorage: التاب اللي بيتفتح للمساعدة
// مايلمسش جلسة الأدمن في نفس المتصفح، وبيقفل مع قفل التاب.
const IMP_KEY = 'qm-imp-token';
const IMP_META = 'qm-imp-meta';

function readImpMeta(): Impersonation | null {
  try {
    return JSON.parse(sessionStorage.getItem(IMP_META) || 'null');
  } catch {
    return null;
  }
}

/** اختيار المحل المحفوظ لو لسه من ضمن العضويات النشطة، وإلا المحل الوحيد، وإلا مفيش اختيار */
function resolveShop(me: Me | null, saved: string | null): string | null {
  const list = activeMemberships(me);
  if (!list.length) return null;
  if (saved && list.some((m) => m.shop_id === saved)) return saved;
  return list.length === 1 ? list[0].shop_id : null;
}

let logoutCall: Promise<void> = Promise.resolve();

/**
 * الكوكي HttpOnly فالخادم بس هو اللي يقدر يمسحه. لو النت فاصل وقت الخروج بنسيب
 * علامة، ونعيد المحاولة أول ما الصفحة تفتح أو النت يرجع.
 */
function endServerSession() {
  localStorage.setItem(LOGOUT_PENDING, '1');
  logoutCall = fetch(`${API_BASE}/api/auth/logout`, { method: 'POST', credentials: 'include', keepalive: true })
    .then((r) => {
      if (r.ok) localStorage.removeItem(LOGOUT_PENDING);
    })
    .catch(() => {});
}

const retryLogout = () => {
  if (localStorage.getItem(LOGOUT_PENDING)) endServerSession();
};
retryLogout();
window.addEventListener('online', retryLogout);

/** الدخول بيستنى أي خروج شغال، عشان رد الخروج مايمسحش كوكي الجلسة الجديدة */
export const logoutSettled = () => logoutCall;

export const useAuth = create<AuthState>((set, get) => ({
  session: sessionStorage.getItem(IMP_KEY) ? 'support' : localStorage.getItem(KEY),
  impToken: sessionStorage.getItem(IMP_KEY),
  impersonating: sessionStorage.getItem(IMP_KEY) ? readImpMeta() : null,
  mfaToken: sessionStorage.getItem(MFA_KEY),
  me: null,
  shopId: localStorage.getItem(SHOP_KEY),
  setShop: (id) => {
    // جلسة الدعم مربوطة بمحل واحد: مفيش تبديل محل ولا كتابة في اختيار الأدمن
    if (!get().impersonating) {
      if (id) localStorage.setItem(SHOP_KEY, id);
      else localStorage.removeItem(SHOP_KEY);
    }
    set({ shopId: id });
  },
  signIn: () => {
    const session = `web-${Date.now()}`;
    localStorage.setItem(KEY, session);
    localStorage.removeItem(LOGOUT_PENDING);
    set({ session });
  },
  setMfaToken: (t) => {
    if (t) sessionStorage.setItem(MFA_KEY, t);
    else sessionStorage.removeItem(MFA_KEY);
    set({ mfaToken: t });
  },
  loadMe: async () => {
    const { session, impToken } = get();
    if (!session) return null;
    try {
      const res = await fetch(`${API_BASE}/api/auth/me`, {
        credentials: 'include',
        headers: impToken ? { authorization: `Bearer ${impToken}` } : {},
      });
      if (!res.ok) {
        if (res.status === 401) get().logout();
        return null;
      }
      const me: Me & { impersonation?: Impersonation } = await res.json();
      // جلسة دعم: المحل الوحيد اللي في التوكن، والبانر بيعتمد على الحقل ده
      if (me.impersonation) {
        sessionStorage.setItem(IMP_META, JSON.stringify(me.impersonation));
        set({ me, impersonating: me.impersonation, shopId: me.impersonation.shop_id });
        return me;
      }
      // المحل بيتحدد من العضويات النشطة: المحفوظ لو لسه صالح، أو الوحيد
      const shopId = resolveShop(me, get().shopId);
      if (shopId) localStorage.setItem(SHOP_KEY, shopId);
      else localStorage.removeItem(SHOP_KEY);
      set({ me, shopId });
      return me;
    } catch {
      return null;
    }
  },
  logout: () => {
    const { session, impToken } = get();
    sessionStorage.removeItem(IMP_KEY);
    sessionStorage.removeItem(IMP_META);
    sessionStorage.removeItem(MFA_KEY);
    // قفل تاب الدعم مايخرّجش الأدمن من جلسته في نفس المتصفح
    if (!impToken) {
      localStorage.removeItem(KEY);
      localStorage.removeItem(SHOP_KEY);
      if (session) endServerSession();
    }
    set({ session: null, impToken: null, mfaToken: null, me: null, shopId: null, impersonating: null });
  },
}));
