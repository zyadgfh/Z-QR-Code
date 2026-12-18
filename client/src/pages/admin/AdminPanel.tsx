import { useCallback, useEffect, useRef, useState } from 'react';
import { api, API_BASE } from '../../lib/api';
import { dashT, fmtDate } from '../../lib/i18n';
import { playAlertIfEnabled } from '../../lib/sound';
import { useAuth, Me } from '../../stores/auth';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import {
  AnimIcon,
  AnimatedStar,
  Btn,
  Card,
  CardHead,
  DataTable,
  type Col,
  Err,
  Field,
  Input,
  LiquidSegmented,
  Modal,
  Ok,
  Select,
  Spinner,
  StatusChip,
  Textarea,
  type AnimIconName,
} from '../../components/ui';
import ShopSubscriptionPanel from './ShopSubscriptionPanel';
import { useTheme, type Theme } from '../../lib/theme';
import ChangePasswordCard from '../../components/ChangePassword';
import { useDialogFocus } from '../../lib/dialogFocus';
import SecurityCard from '../../components/SecurityCard';
import RecoveryTelegramCard from '../../components/RecoveryTelegramCard';
import MfaGate from '../../components/MfaGate';
import { useIdleLogout } from '../../components/useIdleLogout';
import { sheetIn, staggerCards } from '../../lib/anim';
import { AreaLineChart, BarChart, DonutChart } from '../../components/charts';
import {
  canGoToNextOrdersPage,
  canGoToPreviousOrdersPage,
  getNextOrdersPage,
  getPreviousOrdersPage,
  loadShopWorkspaceResource,
  ordersQueryForPage,
  withNextOrdersCursor,
  resolveShopWorkspaceView,
  retryShopWorkspaceResource,
  type ShopWorkspaceResource,
} from './shopWorkspaceLoad.mjs';
import { tierLabel } from '../../lib/branchPlan';
import PlanCatalogEditor from './PlanCatalogEditor';
import SupportQueue from './SupportQueue';
import HealthPanel from '../../components/HealthAndWebhooks';
import { visibleInterval } from '../../lib/visiblePoll';

type AdminShop = {
  id: string;
  slug: string;
  name: string;
  phone: string;
  owner_email: string | null;
  created_at: number;
  trial_ends_at: number;
  paid_until: number | null;
  status: 'trial' | 'active' | 'grace' | 'suspended';
  table_count: number;
  plan?: 'free' | 'starter' | 'growth' | 'pro';
  plan_id?: 'free' | 'starter' | 'growth' | 'pro';
  plan_name_ar?: string;
  plan_name_en?: string;
  trial_days_left?: number;
  read_only?: boolean;
  branch_limit?: number;
  custom_price?: number | null;
  archived?: boolean;
  logo_url?: string | null;
};

type PayMethod = {
  id: string;
  kind: string;
  label_ar: string;
  label_en?: string;
  values?: string[];
  note_ar?: string;
  note_en?: string;
  enabled?: boolean;
  sort?: number;
};

type Plan = { branches: number; price: number };

type PlatformSettings = { monthly_price: number | null; price_2_branches?: number | null; price_3_branches?: number | null;
  plans?: Plan[];
  payment_methods?: PayMethod[];
  settings_rev?: number;
  support_whatsapp?: string;
  payment_instructions_en?: string;
  google_oauth_client_id?: string;
  google_oauth_client_secret_set?: boolean;
  backup_enabled?: boolean;
  backup_cron_limit?: number;
  payment_instructions: string; free_item_limit?: number; free_order_limit?: number; platform_name?: string;
  platform_description?: string;
  support_email?: string;
  default_language?: 'ar' | 'en';
  shop_creation_enabled?: boolean;
  admin_telegram_chat_id?: string;
};


/** سعر باقة: فاضي = مش محدد، والواجهة بتقول «تواصل مع الدعم» بدل ما تفترض رقم */
function PlanPriceField({ label, branches, plans, onChange }: { label: string; branches: number; plans: Plan[]; onChange: (list: Plan[]) => void }) {
  const current = plans.find((p) => Number(p.branches) === branches)?.price ?? '';
  return (
    <Field label={label}>
      <Input
        type="number"
        min={1}
        dir="ltr"
        placeholder="غير محدد"
        value={current}
        onChange={(e) => {
          const v = Number(e.target.value);
          const rest = plans.filter((p) => Number(p.branches) !== branches);
          const next = e.target.value === '' || !(v > 0) ? rest : [...rest, { branches, price: Math.round(v) }];
          onChange(next.sort((a, b) => a.branches - b.branches));
        }}
      />
    </Field>
  );
}

/** محرر طرق الدفع: كل طريقة ليها أكتر من رقم، والتعديل بيتسجل قبل/بعد في الأوديت */
function MethodsEditor({ methods, onChange, lang }: { methods: PayMethod[]; onChange: (m: PayMethod[]) => void; lang: 'ar' | 'en' }) {
  const patch = (i: number, p: Partial<PayMethod>) => onChange(methods.map((m, j) => (j === i ? { ...m, ...p } : m)));
  return (
    <div className="space-y-2">
      {methods.length === 0 && (
        <p className="rounded-2xl bg-[#f5f5f7] px-3.5 py-2.5 text-xs font-bold text-stone-500">
          {lang === 'ar' ? 'مفيش طرق دفع — أصحاب الكافيهات مش هيقدروا يطلبوا تفعيل.' : 'No payment methods yet.'}
        </p>
      )}
      {methods.map((m, i) => (
        <div key={i} className="grid gap-2 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-2">
          <Field label={lang === 'ar' ? 'الاسم بالعربي' : 'Arabic label'}>
            <Input value={m.label_ar} onChange={(e) => patch(i, { label_ar: e.target.value })} />
          </Field>
          <Field label="Name (English)">
            <Input dir="ltr" value={m.label_en ?? ''} onChange={(e) => patch(i, { label_en: e.target.value })} />
          </Field>
          <Field label={lang === 'ar' ? 'النوع' : 'Kind'}>
            <Select value={m.kind} onChange={(e) => patch(i, { kind: e.target.value })}>
              <option value="instapay">InstaPay</option>
              <option value="wallet">Wallet</option>
              <option value="card">Card</option>
              <option value="cash">Cash</option>
              <option value="other">Other</option>
            </Select>
          </Field>
          <Field label={lang === 'ar' ? 'الأرقام / الحسابات (بفاصلة)' : 'Numbers / accounts (comma)'}>
            <Input
              dir="ltr"
              value={(m.values ?? []).join(', ')}
              onChange={(e) => patch(i, { values: e.target.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean) })}
            />
          </Field>
          <div className="flex items-center justify-between sm:col-span-2">
            <label className="flex items-center gap-2 text-xs font-bold">
              <input type="checkbox" checked={m.enabled !== false} onChange={(e) => patch(i, { enabled: e.target.checked })} />
              {lang === 'ar' ? 'مفعّلة' : 'Enabled'}
            </label>
            <button type="button" onClick={() => onChange(methods.filter((_, j) => j !== i))} className="text-xs font-extrabold text-red-600">
              {lang === 'ar' ? 'حذف' : 'Remove'}
            </button>
          </div>
        </div>
      ))}
      <Btn type="button" onClick={() => onChange([...methods, { id: '', kind: 'instapay', label_ar: '', label_en: '', values: [], enabled: true }])}>
        {lang === 'ar' ? '+ إضافة طريقة دفع' : '+ Add payment method'}
      </Btn>
    </div>
  );
}


/**
 * اعتماديات النسخ الاحتياطي على Google Drive.
 * السر مكتوب مرة واحدة، بيتخزن مشفّر، وعمره ما بيرجع في أي رد — عشان كده الحقل
 * بيفضل فاضي وبيقول «متسجل» بدل ما يعرضه.
 */
function DriveCredsCard({ settings, lang, onSaved }: { settings: PlatformSettings; lang: 'ar' | 'en'; onSaved: (s: PlatformSettings) => void }) {
  const ar = lang === 'ar';
  const [clientId, setClientId] = useState(settings.google_oauth_client_id ?? '');
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(settings.backup_enabled === true);
  const [limit, setLimit] = useState(String(settings.backup_cron_limit ?? 5));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const body: Record<string, unknown> = { google_oauth_client_id: clientId, backup_enabled: enabled, backup_cron_limit: Number(limit) };
      if (secret.trim()) body.google_oauth_client_secret = secret.trim();
      const out = await api<PlatformSettings>('/api/admin/settings', { method: 'PUT', body });
      onSaved(out);
      setSecret('');
      setMsg(ar ? 'تم الحفظ' : 'Saved');
    } catch (e: any) {
      setMsg(e.message || (ar ? 'ماحصلش حفظ' : 'Could not save'));
    }
    setBusy(false);
  };

  return (
    <Card data-card>
      <CardHead
        icon="cloud"
        title={ar ? 'النسخ الاحتياطي على Google Drive' : 'Google Drive backup'}
        desc={ar ? 'المعرّف والسر بيتسجلوا هنا مرة واحدة. مفيش أي إعداد في الاستضافة.' : 'Enter the OAuth client once. No hosting configuration needed.'}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={ar ? 'معرّف OAuth (Client ID)' : 'OAuth Client ID'}>
          <Input dir="ltr" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="xxxx.apps.googleusercontent.com" />
        </Field>
        <Field label={ar ? 'السر (Client Secret)' : 'Client Secret'}>
          <Input
            dir="ltr"
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={settings.google_oauth_client_secret_set ? (ar ? 'متسجل — اكتب قيمة جديدة للتغيير' : 'Saved — type to replace') : (ar ? 'اكتب السر هنا مرة واحدة' : 'Enter the secret once')}
          />
        </Field>
        <Field label={ar ? 'أقصى عدد كافيهات في النسخة اليومية' : 'Max cafés per daily run'}>
          <Input type="number" min={1} max={20} dir="ltr" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <Field label={ar ? 'النسخ التلقائي اليومي' : 'Daily automatic backup'}>
          <label className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-bold">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            {enabled ? (ar ? 'مفعّل' : 'On') : (ar ? 'مقفول' : 'Off')}
          </label>
        </Field>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Btn type="button" onClick={save} disabled={busy}>
          {busy ? '…' : ar ? 'حفظ إعدادات النسخ' : 'Save backup settings'}
        </Btn>
        {settings.google_oauth_client_secret_set && !msg && (
          <span className="text-xs font-bold text-stone-500">{ar ? 'السر متسجل ومشفّر' : 'Secret saved (encrypted)'}</span>
        )}
        {msg && <span className="text-xs font-bold text-stone-500">{msg}</span>}
      </div>
    </Card>
  );
}

type Overview = {
  shops_total: number;
  shops_free: number;
  shops_pro: number;
  shops_trial: number;
  shops_active: number;
  shops_locked: number;
  shops_archived: number;
  orders_today: number;
  orders_month: number;
  items_total: number;
  mrr_estimate: number;
  monthly_price: number;
};

type PlatformAnalytics = {
  days: number;
  shops: { total: number; active: number; trial: number; locked: number };
  estimated_mrr: number;
  monthly_price: number;
  shops_created_series: { date: string; ts: number; shops: number }[];
  orders: { count: number; revenue: number; series: { date: string; ts: number; orders: number; revenue: number }[] };
  payments: { pending: number; stale_24h: number; approved: number; rejected: number };
};

type AdminShopDetails = AdminShop & {
  menu_language: 'ar' | 'en';
  currency: string;
  settings: {
    default_eta_minutes: number | null;
    delivery_fee: number;
    hours: Array<{ open: string; close: string } | null> | null;
    theme: string | null;
    receipt_note: string;
    social: Record<string, string> | null;
    tax_percent: number;
    brand_color: string | null;
    loyalty: Record<string, unknown> | null;
  };
};

type AdminStaff = { id: string; email: string; created_at: number; perms: Record<'orders' | 'menu' | 'settings' | 'prices' | 'finance_read' | 'finance_manage', boolean> };
type AdminOrder = { id: string; status: 'pending' | 'preparing' | 'ready' | 'done' | 'cancelled'; total: number; created_at: number; table_number?: number; customer_phone?: string; items?: unknown[] };
type PaymentRequest = { id: string; shop_id: string; status: 'pending' | 'approved' | 'rejected'; amount: number; currency: string; proof_filename: string; proof_mime: string; branch_limit?: number; created_at: number; rejection_reason?: string | null };
type SignupRequest = {
  id: string;
  shop_name: string;
  suggested_slug: string;
  username_raw: string;
  username_normalized: string;
  identifier_kind: 'email' | 'phone';
  phone_e164?: string | null;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
  reviewed_at?: number | null;
  rejection_reason?: string | null;
  created_shop_id?: string | null;
  created_slug?: string | null;
};
type PlatformNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  read_at: number | null;
  created_at: number;
  signup_request_id?: string | null;
  payment_request_id?: string | null;
};

const fmtEGP = (n: number) => `${n.toLocaleString('en-US')} EGP`;

export default function AdminPanel() {
  const { token, me, loadMe } = useAuth();
  const { lang, set: setLang } = useDashLang();
  const { theme, setTheme } = useTheme();
  const t = dashT(lang);
  useDocDir(lang);

  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<'overview' | 'signups' | 'shops' | 'payments' | 'support' | 'settings' | 'shop'>('overview');
  const [shops, setShops] = useState<AdminShop[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [q, setQ] = useState('');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [plat, setPlat] = useState<PlatformAnalytics | null>(null);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [signupRequests, setSignupRequests] = useState<SignupRequest[]>([]);
  const [supportOpen, setSupportOpen] = useState(0);
  const [notifications, setNotifications] = useState<PlatformNotification[]>([]);
  const [slugOverrides, setSlugOverrides] = useState<Record<string, string>>({});
  const [tgLinkInfo, setTgLinkInfo] = useState<{ code: string; deep_link: string | null } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported'
  );
  const [creating, setCreating] = useState(false);
  const [secBusy, setSecBusy] = useState<string | null>(null);
  const [secSaved, setSecSaved] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState<AdminShop | null>(null);
  const [shopWorkspace, setShopWorkspace] = useState<AdminShop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialogFocus(menuOpen, () => setMenuOpen(false), sheetRef);
  const sheetMM = useRef<{ revert: () => void } | null>(null);

  // دخول الدرج الجوال بنعومة زنبركية — تنظيف حتمي عند الإغلاق (gsap.matchMedia)
  useEffect(() => {
    if (!menuOpen) return;
    const timer = setTimeout(() => {
      const mm = sheetIn(sheetRef.current);
      sheetMM.current = mm;
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
      sheetMM.current?.revert();
      sheetMM.current = null;
    };
  }, [menuOpen]);

  // دخول متدرج للبطاقات وصفوف الجدول عند كل تحديث
  useEffect(() => {
    const mm1 = tab === 'overview' && overview ? staggerCards(cardsRef.current) : null;
    const mm2 = tab === 'shops' && shops ? staggerCards(tableRef.current) : null;
    return () => {
      mm1?.revert();
      mm2?.revert();
    };
  }, [tab, shops, overview]);

  const isAdmin = me?.user.role === 'platform_admin';

  // خمول 30 دقيقة → خروج تلقائي (SEC-02)
  useIdleLogout(() => {
    useAuth.getState().logout();
    window.location.assign('/admin?idle=1');
  }, 30);

  const seenPendingPayRef = useRef<Set<string> | null>(null);
  const seenNotifRef = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, st, ov, payments, analytics, signups, notifs] = await Promise.all([
        api<AdminShop[]>(`/api/admin/shops${showArchived ? '?archived=1' : ''}${q.trim() ? `${showArchived ? '&' : '?'}q=${encodeURIComponent(q.trim())}` : ''}`),
        api<PlatformSettings>('/api/admin/settings'),
        api<Overview>('/api/admin/overview'),
        api<{ items: PaymentRequest[] }>('/api/admin/payment-requests'),
        api<PlatformAnalytics>('/api/admin/analytics/summary?days=30'),
        api<{ items: SignupRequest[] }>('/api/admin/signup-requests').catch(() => ({ items: [] })),
        api<{ items: PlatformNotification[] }>('/api/admin/notifications?limit=30').catch(() => ({ items: [] })),
      ]);
      // شارة تذاكر الدعم المفتوحة — قراءة واحدة، وبلا استطلاع إضافي
      api<{ open: number; awaiting_platform: number }>('/api/admin/support/summary')
        .then((c) => setSupportOpen(Number(c.open) || 0))
        .catch(() => {});
      const items = payments.items || [];
      const signupItems = signups.items || [];
      const notifItems = notifs.items || [];

      const pendingIds = new Set([
        ...items.filter((p) => p.status === 'pending').map((p) => `pay:${p.id}`),
        ...signupItems.filter((r) => r.status === 'pending').map((r) => `sig:${r.id}`),
      ]);
      let hasNewPending = false;
      if (seenPendingPayRef.current) {
        for (const id of pendingIds) {
          if (!seenPendingPayRef.current.has(id)) hasNewPending = true;
        }
      }
      seenPendingPayRef.current = pendingIds;

      const unreadIds = new Set(notifItems.filter((n) => !n.read_at).map((n) => n.id));
      if (seenNotifRef.current && typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
        for (const n of notifItems) {
          if (!n.read_at && !seenNotifRef.current.has(n.id)) {
            hasNewPending = true;
            try {
              new window.Notification(n.title, { body: n.body, tag: n.id });
            } catch { /* ignore */ }
          }
        }
      }
      seenNotifRef.current = unreadIds;
      if (hasNewPending) playAlertIfEnabled();

      setShops(s);
      setSettings(st);
      setOverview(ov);
      setPaymentRequests(items);
      setSignupRequests(signupItems);
      setNotifications(notifItems);
      setPlat(analytics);
    } catch (e: any) {
      setError(e.message);
    }
  }, [showArchived, q]);

  const enableSystemNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await window.Notification.requestPermission();
      setNotifPerm(perm);
      if (perm === 'granted' && 'serviceWorker' in navigator) {
        const vapid = await api<{ public_key: string | null }>('/api/admin/push/vapid-key').catch(() => ({ public_key: null }));
        if (vapid.public_key) {
          const reg = await navigator.serviceWorker.ready;
          const rawKey = Uint8Array.from(atob(vapid.public_key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: rawKey });
          await api('/api/admin/push/subscribe', { method: 'POST', body: sub.toJSON() });
        }
      }
    } catch { /* ignore */ }
  };

  const markAllNotificationsRead = async () => {
    try {
      await api('/api/admin/notifications/read-all', { method: 'POST' });
      setNotifications((list) => list.map((n) => ({ ...n, read_at: n.read_at || Date.now() })));
    } catch (e: any) { setError(e.message); }
  };

  const reviewSignup = async (reqItem: SignupRequest, decision: 'approved' | 'rejected') => {
    const reason = decision === 'rejected' ? window.prompt(lang === 'ar' ? 'سبب الرفض (اختياري):' : 'Rejection reason (optional):') : undefined;
    if (decision === 'rejected' && reason === null) return;
    // طلب بلا هاتف (بريد فقط): الخادم يرفض الاعتماد بلا رقم حقيقي للمحل (FUNC-06)
    let phone: string | undefined;
    if (decision === 'approved' && !reqItem.phone_e164 && reqItem.identifier_kind !== 'phone') {
      const v = window.prompt(lang === 'ar' ? 'رقم هاتف المحل (مطلوب للاعتماد):' : 'Shop phone number (required to approve):');
      if (v === null || !v.trim()) return;
      phone = v.trim();
    }
    setError(null);
    try {
      const customSlug = (slugOverrides[reqItem.id] ?? reqItem.suggested_slug).trim().toLowerCase();
      await api(`/api/admin/signup-requests/${reqItem.id}/review`, {
        method: 'POST',
        body: {
          decision,
          slug: decision === 'approved' && customSlug ? customSlug : undefined,
          phone,
          reason,
        },
      });
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const issueTelegramLink = async () => {
    setError(null);
    try {
      const out = await api<{ code: string; deep_link: string | null }>('/api/admin/telegram/link', { method: 'POST' });
      setTgLinkInfo(out);
    } catch (e: any) { setError(e.message); }
  };

  const reviewPayment = async (request: PaymentRequest, decision: 'approved' | 'rejected') => {
    const reason = decision === 'rejected' ? window.prompt(lang === 'ar' ? 'سبب الرفض (اختياري):' : 'Rejection reason (optional):') : undefined;
    if (decision === 'rejected' && reason === null) return;
    try {
      const updated = await api<PaymentRequest>(`/api/admin/payment-requests/${request.id}/review`, { method: 'POST', body: { decision, reason } });
      setPaymentRequests((items) => items.map((item) => item.id === updated.id ? updated : item));
    } catch (e: any) { setError(e.message); }
  };

  const openProof = async (request: PaymentRequest) => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/payment-requests/${request.id}/proof`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(lang === 'ar' ? 'الإثبات ما اتفتحش.' : 'Could not open proof.');
      const url = URL.createObjectURL(await res.blob());
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) { setError(e.message); }
  };

  useEffect(() => {
    if (!token) {
      setReady(true);
      return;
    }
    loadMe().then(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!isAdmin) return;
    load();
    return visibleInterval(load, 20000);
  }, [isAdmin, load]);

  // بحث بتهدئة 350ms
  useEffect(() => {
    const id = setTimeout(() => {
      if (isAdmin) load();
    }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  if (!ready) return <Spinner label={t('loading')} />;
  if (!isAdmin) return <AdminLogin idle={new URLSearchParams(window.location.search).get('idle') === '1'} />;

  // بوابة التحقق بخطوتين الإلزامية لأدمن المنصة (SEC-03)
  if (me && me.user.mfa_enforced && !me.user.mfa_enabled) {
    return (
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-dvh bg-[#f5f5f7]">
        <MfaGate />
      </div>
    );
  }

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  // branch package: 1/2/3 at the platform prices, more than 3 needs an agreed monthly price
  const setBranchPlan = (shop: AdminShop, value: string) => {
    if (value !== 'custom') {
      act(() => api(`/api/admin/shops/${shop.id}/branch-plan`, { method: 'POST', body: { branch_limit: Number(value) } }));
      return;
    }
    const n = Number(window.prompt(lang === 'ar' ? 'عدد الفروع (أكتر من 3):' : 'Number of branches (more than 3):', String(Math.max(4, shop.branch_limit || 4))));
    if (!Number.isInteger(n) || n < 4) return;
    const price = Number(window.prompt(lang === 'ar' ? 'السعر الشهري المتفق عليه (ج.م):' : 'Agreed monthly price (EGP):', String(shop.custom_price || '')));
    if (!(price > 0)) return;
    act(() => api(`/api/admin/shops/${shop.id}/branch-plan`, { method: 'POST', body: { branch_limit: n, custom_price: price } }));
  };

  const saveSection = async (key: string, patch: Record<string, unknown>) => {
    setError(null);
    setSecBusy(key);
    try {
      const out = await api<PlatformSettings>('/api/admin/settings', { method: 'PUT', body: patch });
      setSettings((cur) => (cur ? { ...cur, ...out } : out));
      setSecSaved(key);
      setTimeout(() => setSecSaved((k) => (k === key ? null : k)), 2500);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
    setSecBusy(null);
  };

  const exportCsv = async (s: AdminShop) => {
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/admin/shops/${s.id}/orders/export`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `orders-${s.slug}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) {
      setError(e.message);
    }
  };

  // أعمدة جدول المحلات (D8) — كل الأزرار الحالية كما هي
  const shopCols: Col<AdminShop>[] = [
    {
      key: 'name',
      label: t('shopName'),
      sortVal: (r) => r.name,
      render: (r) => (
        <>
          <div className="flex items-center gap-2">
            {r.logo_url ? <img src={r.logo_url} alt={`${r.name} logo`} className="h-8 w-8 rounded-xl object-cover ring-1 ring-black/5" /> : <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-100 text-xs font-black">{r.name.trim().charAt(0)}</span>}
            <p className="font-extrabold text-stone-800">
            {r.name}
            {r.archived && (
              <span className="ms-1 inline-flex items-center gap-1 rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-black text-stone-500">
                <AnimIcon name="archive" size={11} />
                <span>{t('archivedShop')}</span>
              </span>
            )}
          </p></div>
          <p className="text-[11px] text-stone-400" dir="ltr">/{r.slug} · <a className="text-teal-700 hover:underline" href={`/${r.slug}`} target="_blank" rel="noreferrer">{lang === 'ar' ? 'فتح المنيو' : 'Open menu'}</a></p>
        </>
      ),
    },
    { key: 'owner', label: t('owner'), sortVal: (r) => r.owner_email || '', render: (r) => <span className="text-xs text-stone-500" dir="ltr">{r.owner_email}</span> },
    { key: 'tables', label: t('tableCount'), sortVal: (r) => r.table_count, defaultHidden: true, render: (r) => r.table_count },
    {
      key: 'plan',
      label: lang === 'ar' ? 'الخطة' : 'Plan',
      sortVal: (r) => r.plan_id || r.plan || 'free',
      render: (r) => (
        <span className="text-xs font-extrabold text-stone-700">
          {lang === 'ar' ? r.plan_name_ar || r.plan : r.plan_name_en || r.plan}
          <span className="ms-1 text-[10px] font-bold text-label-3" dir="ltr">({r.plan_id || r.plan})</span>
        </span>
      ),
    },
    {
      key: 'trial',
      label: lang === 'ar' ? 'فاضل تجربة' : 'Trial days left',
      sortVal: (r) => r.trial_ends_at,
      render: (r) => <span className="text-xs">{r.trial_days_left ?? Math.max(0, Math.ceil((r.trial_ends_at - Date.now()) / 86400000))} {lang === 'ar' ? 'يوم' : 'd'}</span>,
    },
    { key: 'paid', label: t('paidUntilAt'), sortVal: (r) => r.paid_until ?? 0, render: (r) => <span className="text-xs">{fmtDate(lang, r.paid_until)}</span> },
    {
      key: 'status',
      label: t('status'),
      sortVal: (r) => (r.status || '') + (r.archived ? 'z' : ''),
      render: (r) =>
        r.archived ? (
          <span className="inline-flex items-center text-xs font-black text-stone-400">
            <AnimIcon name="archive" size={14} />
          </span>
        ) : (
          <StatusChip status={r.status} t={t} />
        ),
    },
    {
      key: 'actions',
      label: t('actions'),
      render: (r) => (
        <div className="flex flex-wrap gap-1.5">
          {!r.archived && (
            <>
              <Btn variant="soft" onClick={() => { setShopWorkspace(r); setTab('shop'); }}>
                <AnimIcon name="shield" size={14} />
                <span>{lang === 'ar' ? 'إدارة' : 'Manage'}</span>
              </Btn>
              <select
                value={r.plan || 'free'}
                onChange={(e) => act(() => api(`/api/admin/shops/${r.id}/plan`, { method: 'POST', body: { plan: e.target.value } }))}
                className="rounded-xl border border-stone-300 px-2 py-1.5 text-xs font-extrabold text-stone-600"
              >
                <option value="free">{t('planFree')}</option>
                <option value="pro">{t('planPro')}</option>
              </select>
              <select
                value={(r.branch_limit || 1) > 3 ? 'custom' : String(r.branch_limit || 1)}
                onChange={(e) => setBranchPlan(r, e.target.value)}
                aria-label={lang === 'ar' ? 'باقة الفروع' : 'Branch package'}
                className="rounded-xl border border-stone-300 px-2 py-1.5 text-xs font-extrabold text-stone-600"
              >
                <option value="1">{tierLabel(1, lang)}</option>
                <option value="2">{tierLabel(2, lang)}</option>
                <option value="3">{tierLabel(3, lang)}</option>
                <option value="custom">
                  {(r.branch_limit || 1) > 3
                    ? `${tierLabel(r.branch_limit || 4, lang)} · ${r.custom_price ?? '?'}`
                    : lang === 'ar' ? 'أكتر من 3…' : 'More than 3…'}
                </option>
              </select>
              <Btn variant="soft" onClick={() => act(() => api(`/api/admin/shops/${r.id}/mark-paid`, { method: 'POST', body: { months: 1 } }))}>
                <AnimIcon name="credit-card" size={14} />
                <span>{t('markPaid')}</span>
              </Btn>
              {r.status === 'suspended' ? (
                <Btn onClick={() => act(() => api(`/api/admin/shops/${r.id}/lock`, { method: 'POST', body: { locked: false } }))}>
                  <AnimIcon name="unlock" size={14} />
                  <span>{t('unlock')}</span>
                </Btn>
              ) : (
                <Btn variant="danger" onClick={() => act(() => api(`/api/admin/shops/${r.id}/lock`, { method: 'POST', body: { locked: true } }))}>
                  <AnimIcon name="lock" size={14} />
                  <span>{t('lock')}</span>
                </Btn>
              )}
              <Btn variant="ghost" onClick={() => setResetPw(r)} aria-label={t('resetOwnerPassword')}>
                <AnimIcon name="key" size={15} />
              </Btn>
              <Btn variant="ghost" onClick={() => exportCsv(r)}>
                <AnimIcon name="download" size={14} />
                <span>CSV</span>
              </Btn>
              <Btn
                variant="ghost"
                onClick={() => {
                  if (window.confirm(t('archiveWarn'))) act(() => api(`/api/admin/shops/${r.id}/archive`, { method: 'POST', body: { archived: true } }));
                }}
              >
                <AnimIcon name="archive" size={14} />
                <span>{t('archive')}</span>
              </Btn>
            </>
          )}
          {r.archived && (
            <Btn onClick={() => act(() => api(`/api/admin/shops/${r.id}/archive`, { method: 'POST', body: { archived: false } }))}>
              <AnimIcon name="restore" size={14} />
              <span>{t('restore')}</span>
            </Btn>
          )}
        </div>
      ),
    },
  ];

  const pendingSignupsCount = signupRequests.filter((r) => r.status === 'pending').length;
  const pendingPaymentsCount = paymentRequests.filter((r) => r.status === 'pending').length;
  const unreadNotifications = notifications.filter((n) => !n.read_at);

  const tabs: Array<{ id: typeof tab; label: string; icon: AnimIconName }> = [
    { id: 'overview', label: t('tabOverview'), icon: 'chart' },
    {
      id: 'signups',
      label: `${lang === 'ar' ? 'طلبات الحسابات' : 'Account Requests'}${pendingSignupsCount > 0 ? ` (${pendingSignupsCount})` : ''}`,
      icon: 'users',
    },
    { id: 'shops', label: t('tabShops'), icon: 'store' },
    {
      id: 'payments',
      label: `${lang === 'ar' ? 'طلبات الدفع' : 'Payments'}${pendingPaymentsCount > 0 ? ` (${pendingPaymentsCount})` : ''}`,
      icon: 'credit-card',
    },
    {
      id: 'support',
      label: `${lang === 'ar' ? 'الدعم' : 'Support'}${supportOpen > 0 ? ` (${supportOpen})` : ''}`,
      icon: 'chat',
    },
    { id: 'settings', label: t('tabSettings'), icon: 'settings' },
    ...(shopWorkspace ? [{ id: 'shop' as const, label: lang === 'ar' ? `إدارة: ${shopWorkspace.name}` : `Manage: ${shopWorkspace.name}`, icon: 'shield' as AnimIconName }] : []),
  ];

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="admin-shell min-h-dvh bg-[#f5f5f7]">
      <header className="glass sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
          <h1 className="inline-flex items-center gap-2 text-lg font-extrabold text-stone-800 sm:text-xl">
            <AnimIcon name="shield" size={19} className="text-teal-700" />
            <span>{t('adminTitle')}</span>
          </h1>
          <span className="hidden text-xs text-stone-400 sm:inline" dir="ltr">{me?.user.email}</span>
          <div className="ms-auto flex items-center gap-2">
            <LiquidSegmented<Theme>
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'light', label: <AnimIcon name="sun" size={14} />, title: lang === 'ar' ? 'فاتح' : 'Light' },
                { value: 'dark', label: <AnimIcon name="moon" size={14} />, title: lang === 'ar' ? 'داكن' : 'Dark' },
                { value: 'system', label: <AnimIcon name="monitor" size={14} />, title: lang === 'ar' ? 'النظام' : 'System' },
              ]}
            />
            <button onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} className="rounded-full bg-white/80 px-3 py-1.5 text-xs font-extrabold text-stone-600 shadow-sm backdrop-blur transition active:scale-95">
              {lang === 'ar' ? 'EN' : 'ع'}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-4 p-4">
        {/* شريط الإشعارات الفوري للسوبر أدمن: طلبات الحسابات الجديدة + طلبات الدفع + تفعيل شريط إشعارات النظام */}
        {(unreadNotifications.length > 0 || pendingSignupsCount > 0 || pendingPaymentsCount > 0 || notifPerm === 'default') && (
          <div className="rounded-2xl border border-teal-200/80 bg-white/95 p-3.5 shadow-sm backdrop-blur">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                <AnimIcon name="bell" size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold text-stone-800">
                  {lang === 'ar' ? 'شريط إشعارات المنصة' : 'Platform Notification Bar'}
                  {unreadNotifications.length > 0 && (
                    <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-black text-amber-800">
                      {unreadNotifications.length} {lang === 'ar' ? 'جديد' : 'new'}
                    </span>
                  )}
                </p>
                {unreadNotifications[0] ? (
                  <p className="truncate text-xs font-semibold text-stone-500">
                    {unreadNotifications[0].title}: {unreadNotifications[0].body}
                  </p>
                ) : (
                  <p className="text-xs font-semibold text-stone-500">
                    {lang === 'ar'
                      ? `طلبات الحسابات المعلقة: ${pendingSignupsCount} · طلبات الدفع المعلقة: ${pendingPaymentsCount}`
                      : `Pending accounts: ${pendingSignupsCount} · Pending payments: ${pendingPaymentsCount}`}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {pendingSignupsCount > 0 && (
                  <Btn variant="soft" onClick={() => setTab('signups')}>
                    <AnimIcon name="users" size={14} />
                    <span>{lang === 'ar' ? `مراجعة الحسابات (${pendingSignupsCount})` : `Signups (${pendingSignupsCount})`}</span>
                  </Btn>
                )}
                {pendingPaymentsCount > 0 && (
                  <Btn variant="soft" onClick={() => setTab('payments')}>
                    <AnimIcon name="credit-card" size={14} />
                    <span>{lang === 'ar' ? `الدفع (${pendingPaymentsCount})` : `Payments (${pendingPaymentsCount})`}</span>
                  </Btn>
                )}
                {notifPerm === 'default' && (
                  <Btn variant="ghost" onClick={enableSystemNotifications}>
                    <AnimIcon name="bell" size={14} />
                    <span>{lang === 'ar' ? 'تفعيل شريط إشعارات النظام' : 'Enable OS alerts'}</span>
                  </Btn>
                )}
                {unreadNotifications.length > 0 && (
                  <Btn variant="ghost" onClick={markAllNotificationsRead}>
                    {lang === 'ar' ? 'تمت القراءة' : 'Mark read'}
                  </Btn>
                )}
              </div>
            </div>
          </div>
        )}

        {/* التبويبات: كبسولة زجاجية منزلقة على الواسع، ودرج سفلي زجاجي على الجوال */}
        <div className="hidden justify-center sm:flex sm:justify-start">
          <LiquidSegmented<typeof tab>
            value={tab}
            onChange={setTab}
            size="md"
            options={tabs.map((x) => ({
              value: x.id,
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <AnimIcon name={x.icon} size={14} />
                  <span>{x.label}</span>
                </span>
              ),
            }))}
          />
        </div>
        <div className="flex sm:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="inline-flex w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-extrabold text-stone-700 shadow-sm"
            aria-expanded={menuOpen}
          >
            <span className="inline-flex items-center gap-2">
              <AnimIcon name={tabs.find((x) => x.id === tab)?.icon ?? 'chart'} size={15} />
              <span>{tabs.find((x) => x.id === tab)?.label ?? t('tabOverview')}</span>
            </span>
            <AnimIcon name="layers" size={16} />
          </button>
        </div>
        {menuOpen && (
          <div className="fixed inset-0 z-50 sm:hidden" role="dialog" aria-modal="true" aria-label={t('adminTitle')}>
            <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
            <div ref={sheetRef} className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-apple">
              <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-stone-200" />
              <ul className="space-y-1">
                {tabs.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setTab(x.id);
                        setMenuOpen(false);
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-sm font-extrabold transition ${tab === x.id ? 'bg-teal-50 text-teal-800' : 'text-stone-600 hover:bg-stone-50'}`}
                    >
                      <AnimIcon name={x.icon} size={16} />
                      <span>{x.label}</span>
                      {tab === x.id ? <span className="ms-auto h-2 w-2 rounded-full" style={{ background: 'var(--accent)' }} /> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {error && <Err error={error} />}

        {/* ---------- نظرة عامة ---------- */}
        {tab === 'overview' && overview && (
          <div ref={cardsRef} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <MetricCard icon="store" label={t('metricShops')} value={String(overview.shops_total)} sub={`${t('metricTrial')}: ${overview.shops_trial}`} />
            <MetricCard icon={<AnimatedStar size={14} />} label={t('metricPro')} value={String(overview.shops_pro)} sub={`${t('planFree')}: ${overview.shops_free}`} accent />
            <MetricCard icon="lock" label={t('metricLocked')} value={String(overview.shops_locked)} sub={`${t('metricArchived')}: ${overview.shops_archived}`} />
            <MetricCard icon="coins" label={t('metricMrr')} value={fmtEGP(overview.mrr_estimate)} sub={`${t('monthlyPrice')}: ${fmtEGP(overview.monthly_price)}`} accent />
            <MetricCard icon="receipt" label={t('metricOrdersToday')} value={String(overview.orders_today)} />
            <MetricCard icon="calendar" label={t('metricOrdersMonth')} value={String(overview.orders_month)} />
            <MetricCard icon="utensils" label={t('metricItems')} value={String(overview.items_total)} />
            <button data-card onClick={() => setTab('settings')} className="rounded-3xl bg-white p-5 text-start shadow-sm transition hover:shadow-md">
              <p className="inline-flex items-center gap-1.5 text-xs font-black text-stone-400">
                <AnimIcon name="shield" size={14} />
                <span>{t('security')}</span>
              </p>
              <p className="mt-1 text-sm font-extrabold text-stone-700">{t('changePassword')} · 2FA</p>
              <p className="mt-2 text-xs font-bold text-teal-700">→ {t('tabSettings')}</p>
            </button>
          </div>
        )}

        {/* ---------- مخططات المنصة (تحليلات خادمية — جولة لوحات القيادة) ---------- */}
        {tab === 'overview' && plat && (
          <div className="grid gap-3 lg:grid-cols-2">
            <PanelShell icon="coins" title={t('platOrdersTrend')} sub={`${t('platWindow')} · ${fmtEGP(plat.orders.revenue)}`}>
              <AreaLineChart
                data={plat.orders.series.map((s) => ({ label: dayLabel(s.date), value: s.revenue }))}
                formatValue={fmtEGP}
                ariaLabel={t('platOrdersTrend')}
              />
            </PanelShell>
            <PanelShell icon="rocket" title={t('platNewShops')} sub={`${t('platWindow')}`}>
              <BarChart
                data={plat.shops_created_series.map((s) => ({ label: dayLabel(s.date), value: s.shops }))}
                formatValue={(n) => String(Math.round(n))}
                height={200}
                color="var(--chart-2)"
                ariaLabel={t('platNewShops')}
              />
            </PanelShell>
            <PanelShell icon="store" title={t('platShopsStatus')}>
              <DonutChart
                data={[
                  { label: t('shopStatusActive'), value: plat.shops.active },
                  { label: t('metricTrial'), value: plat.shops.trial },
                  { label: t('metricLocked'), value: plat.shops.locked },
                ].filter((d) => d.value > 0)}
                centerValue={String(plat.shops.total)}
                centerTitle={t('metricShops')}
                formatValue={(n) => String(Math.round(n))}
                ariaLabel={t('platShopsStatus')}
              />
            </PanelShell>
            <PanelShell icon="wallet" title={t('platPayments')} sub={`${t('metricMrr')}: ${fmtEGP(plat.estimated_mrr)}`}>
              <div className="grid grid-cols-2 gap-3">
                <AdminStat label={t('payPending')} value={plat.payments.pending} tone={plat.payments.pending > 0 ? 'amber' : 'neutral'} />
                <AdminStat label={t('payStale24')} value={plat.payments.stale_24h} tone={plat.payments.stale_24h > 0 ? 'red' : 'neutral'} />
                <AdminStat label={t('payApproved')} value={plat.payments.approved} tone="green" />
                <AdminStat label={t('payRejected')} value={plat.payments.rejected} tone="neutral" />
              </div>
            </PanelShell>
          </div>
        )}

        {/* ---------- طلبات الحسابات الجديدة من الصفحة الرئيسية ---------- */}
        {tab === 'signups' && (
          <Card data-card>
            <CardHead
              icon="users"
              title={lang === 'ar' ? 'طلبات الحسابات الجديدة' : 'New Account Requests'}
              desc={
                lang === 'ar'
                  ? 'طلبات التسجيل المرسلة من الزوار ببريد إلكتروني أو رقم هاتف. عند القبول يتفعّل الحساب والمحل فورًا بنفس بيانات العميل المشفرة.'
                  : 'Visitor signup requests using email or phone. Approving activates the shop and owner account immediately.'
              }
            />
            {signupRequests.length === 0 ? (
              <p className="py-8 text-center text-sm font-bold text-stone-400">
                {lang === 'ar' ? 'لا توجد طلبات تسجيل حسابات حاليًا.' : 'No account signup requests yet.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {signupRequests.map((reqItem) => {
                  const pending = reqItem.status === 'pending';
                  const statusLabel =
                    reqItem.status === 'pending'
                      ? lang === 'ar' ? 'بانتظار المراجعة' : 'Pending'
                      : reqItem.status === 'approved'
                        ? lang === 'ar' ? 'تم التفعيل' : 'Approved'
                        : lang === 'ar' ? 'مرفوض' : 'Rejected';
                  return (
                    <div
                      key={reqItem.id}
                      className="grid gap-3 rounded-2xl border border-stone-100 p-3.5 sm:grid-cols-[1fr_auto_auto] sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-extrabold text-stone-800">{reqItem.shop_name}</p>
                          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-600">
                            {reqItem.identifier_kind === 'phone'
                              ? lang === 'ar' ? 'هاتف' : 'Phone'
                              : lang === 'ar' ? 'بريد' : 'Email'}
                          </span>
                          <span className="font-mono text-xs font-bold text-teal-700" dir="ltr">
                            {reqItem.username_normalized}
                          </span>
                        </div>
                        <p className="text-xs text-stone-400">
                          {new Date(reqItem.created_at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB')}
                          {reqItem.created_slug && (
                            <span className="ms-2 font-mono text-emerald-700" dir="ltr">/{reqItem.created_slug}</span>
                          )}
                        </p>
                        {pending && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <span className="text-[11px] font-bold text-stone-500">
                              {lang === 'ar' ? 'الرابط المختصر:' : 'Slug:'}
                            </span>
                            <Input
                              dir="ltr"
                              value={slugOverrides[reqItem.id] ?? reqItem.suggested_slug}
                              onChange={(e) =>
                                setSlugOverrides((cur) => ({
                                  ...cur,
                                  [reqItem.id]: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
                                }))
                              }
                              className="!w-48 !py-1 font-mono text-xs"
                            />
                          </div>
                        )}
                        {reqItem.rejection_reason && (
                          <p className="text-xs font-bold text-red-600">{reqItem.rejection_reason}</p>
                        )}
                      </div>
                      <span
                        className={`justify-self-start rounded-full px-3 py-1 text-xs font-black ${
                          reqItem.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700'
                            : reqItem.status === 'rejected'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {statusLabel}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {pending && (
                          <>
                            <Btn onClick={() => reviewSignup(reqItem, 'approved')}>
                              <AnimIcon name="rocket" size={14} />
                              <span>{lang === 'ar' ? 'قبول وتفعيل الحساب' : 'Approve & Activate'}</span>
                            </Btn>
                            <Btn variant="danger" onClick={() => reviewSignup(reqItem, 'rejected')}>
                              {lang === 'ar' ? 'رفض' : 'Reject'}
                            </Btn>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {/* ---------- المحلات ---------- */}
        {tab === 'shops' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 group-card p-3">
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('searchShops')}
                className="!w-full sm:!w-72"
                dir="auto"
              />
              <Btn variant="soft" onClick={() => setShowArchived((v) => !v)}>
                <AnimIcon name="archive" size={14} />
                <span>{showArchived ? t('tabShops') : t('metricArchived')}</span>
              </Btn>
              <Btn className="ms-auto" onClick={() => setCreating(true)}>
                <AnimIcon name="plus" size={14} />
                <span>{t('createShop')}</span>
              </Btn>
            </div>

            <div className="group-card p-5">
              {!shops ? (
                <Spinner label={t('loading')} />
              ) : shops.length === 0 ? (
                <p className="py-6 text-center text-sm font-bold text-stone-400">{q ? t('searchShops') : t('noShops')}</p>
              ) : (
              <DataTable<AdminShop>
                rows={shops}
                pageSize={8}
                emptyText={q ? t('searchShops') : t('noShops')}
                cols={shopCols}
              />
              )}
            </div>
          </div>
        )}

        {tab === 'payments' && (
          <Card data-card>
            <CardHead icon="credit-card" title={lang === 'ar' ? 'طلبات الدفع' : 'Payment requests'} desc={lang === 'ar' ? 'الإثباتات خاصة ولا تظهر إلا لأدمن المنصة.' : 'Proofs are private and visible only to platform admins.'} />
            {paymentRequests.length === 0 ? (
              <p className="py-8 text-center text-sm font-bold text-stone-400">{lang === 'ar' ? 'مفيش طلبات دفع.' : 'No payment requests.'}</p>
            ) : (
              <div className="space-y-2">
                {paymentRequests.map((request) => {
                  const pending = request.status === 'pending';
                  const label = request.status === 'pending' ? (lang === 'ar' ? 'بنراجعه' : 'Pending') : request.status === 'approved' ? (lang === 'ar' ? 'مقبول' : 'Approved') : (lang === 'ar' ? 'مرفوض' : 'Rejected');
                  return (
                    <div key={request.id} className="grid gap-3 rounded-2xl border border-stone-100 p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center">
                      <div>
                        <p className="font-extrabold text-stone-700">{request.shop_id} · {request.amount} {request.currency}{request.branch_limit ? ` · ${tierLabel(request.branch_limit, lang)}` : ''}</p>
                        <p className="text-xs text-stone-400">{request.proof_filename} · {new Date(request.created_at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB')}</p>
                        {request.rejection_reason && <p className="mt-1 text-xs font-bold text-red-600">{request.rejection_reason}</p>}
                      </div>
                      <span className={`justify-self-start rounded-full px-3 py-1 text-xs font-black ${request.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : request.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{label}</span>
                      <div className="flex flex-wrap gap-2">
                        <Btn variant="soft" onClick={() => openProof(request)}>{lang === 'ar' ? 'فتح الإثبات' : 'Open proof'}</Btn>
                        {pending && <>
                          <Btn onClick={() => reviewPayment(request, 'approved')}>{lang === 'ar' ? 'قبول وتفعيل' : 'Approve & activate'}</Btn>
                          <Btn variant="danger" onClick={() => reviewPayment(request, 'rejected')}>{lang === 'ar' ? 'رفض' : 'Reject'}</Btn>
                        </>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {tab === 'shop' && shopWorkspace && (
          <ShopAdminWorkspace shop={shopWorkspace} lang={lang} onBack={() => setTab('shops')} />
        )}

        {/* ---------- الإعدادات ---------- */}
        {tab === 'support' && <SupportQueue lang={lang} />}

        {tab === 'settings' && (
          <div className="space-y-4">
            {settings && (
              <>
                <Card data-card>
                  <CardHead icon="globe" title={t('platformGeneral')} desc={t('platformGeneralDesc')} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('platformName')}>
                      <Input value={settings.platform_name ?? ''} onChange={(e) => setSettings({ ...settings, platform_name: e.target.value })} />
                    </Field>
                    <Field label={t('supportEmail')}>
                      <Input dir="ltr" type="email" value={settings.support_email ?? ''} onChange={(e) => setSettings({ ...settings, support_email: e.target.value })} />
                    </Field>
                    <Field label={t('platformDesc')}>
                      <Textarea value={settings.platform_description ?? ''} onChange={(e) => setSettings({ ...settings, platform_description: e.target.value.slice(0, 300) })} rows={2} />
                    </Field>
                    <Field label={t('defaultLanguage')}>
                      <Select value={settings.default_language ?? 'ar'} onChange={(e) => setSettings({ ...settings, default_language: e.target.value as 'ar' | 'en' })}>
                        <option value="ar">العربية</option>
                        <option value="en">English</option>
                      </Select>
                    </Field>
                    <Field label={lang === 'ar' ? 'إنشاء متاجر جديدة' : 'New shop creation'}>
                      <label className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-bold">
                        <input type="checkbox" checked={settings.shop_creation_enabled !== false} onChange={(e) => setSettings({ ...settings, shop_creation_enabled: e.target.checked })} />
                        {settings.shop_creation_enabled !== false ? (lang === 'ar' ? 'مفعّل' : 'Enabled') : (lang === 'ar' ? 'متوقف مؤقتًا' : 'Paused')}
                      </label>
                    </Field>
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <Btn
                      onClick={() => saveSection('general', { platform_name: settings.platform_name ?? '', platform_description: settings.platform_description ?? '', support_email: settings.support_email ?? '', default_language: settings.default_language ?? 'ar', shop_creation_enabled: settings.shop_creation_enabled !== false })}
                      disabled={secBusy === 'general'}
                    >
                      {secBusy === 'general' ? '…' : t('saveThisSection')}
                    </Btn>
                    {secSaved === 'general' && <Ok>{t('saved')}</Ok>}
                  </div>
                </Card>

                <Card data-card>
                  <CardHead icon="credit-card" title={t('settingsBilling')} desc={t('settingsBillingDesc')} />
                  <div className="grid gap-4 sm:grid-cols-3">
                    <PlanPriceField label={lang === 'ar' ? 'باقة فرع واحد (ج.م/شهر)' : '1 branch (EGP/mo)'} branches={1} plans={settings.plans ?? []} onChange={(plans) => setSettings({ ...settings, plans })} />
                    <PlanPriceField label={lang === 'ar' ? 'باقة فرعين (ج.م/شهر)' : '2 branches (EGP/mo)'} branches={2} plans={settings.plans ?? []} onChange={(plans) => setSettings({ ...settings, plans })} />
                    <PlanPriceField label={lang === 'ar' ? 'باقة 3 فروع (ج.م/شهر)' : '3 branches (EGP/mo)'} branches={3} plans={settings.plans ?? []} onChange={(plans) => setSettings({ ...settings, plans })} />
                    <Field label={lang === 'ar' ? 'رقم واتساب الدعم' : 'Support WhatsApp'}>
                      <Input dir="ltr" placeholder="2010xxxxxxxx" value={settings.support_whatsapp ?? ''} onChange={(e) => setSettings({ ...settings, support_whatsapp: e.target.value })} />
                    </Field>
                    <div className="sm:col-span-3">
                      <Field label={t('paymentInstructions')}>
                        <Textarea rows={3} value={settings.payment_instructions} onChange={(e) => setSettings({ ...settings, payment_instructions: e.target.value })} />
                      </Field>
                    </div>
                    <div className="sm:col-span-3">
                      <Field label={lang === 'ar' ? 'نفس التعليمات بالإنجليزي' : 'Instructions (English)'}>
                        <Textarea dir="ltr" rows={2} value={settings.payment_instructions_en ?? ''} onChange={(e) => setSettings({ ...settings, payment_instructions_en: e.target.value })} />
                      </Field>
                    </div>
                  </div>
                  <div className="mt-5">
                    <p className="mb-1 text-sm font-extrabold">{lang === 'ar' ? 'طرق دفع الاشتراك' : 'Subscription payment methods'}</p>
                    <p className="mb-3 text-xs font-bold text-stone-500">
                      {lang === 'ar'
                        ? 'الأرقام دي بتظهر لصاحب الكافيه في بطاقة الاشتراك بس — مش في الصفحة العامة، وكل طلب دفع بياخد لقطة منها.'
                        : 'Shown to the café owner in the subscription card only, and each payment request keeps a snapshot.'}
                    </p>
                    <MethodsEditor lang={lang} methods={settings.payment_methods ?? []} onChange={(payment_methods) => setSettings({ ...settings, payment_methods })} />
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <Btn
                      onClick={() => saveSection('billing', {
                        plans: settings.plans ?? [],
                        payment_methods: settings.payment_methods ?? [],
                        payment_instructions: settings.payment_instructions,
                        payment_instructions_en: settings.payment_instructions_en ?? '',
                        support_whatsapp: settings.support_whatsapp ?? '',
                      })}
                      disabled={secBusy === 'billing'}
                    >
                      {secBusy === 'billing' ? '…' : t('saveThisSection')}
                    </Btn>
                    {secSaved === 'billing' && <Ok>{t('saved')}</Ok>}
                  </div>
                </Card>

                <DriveCredsCard lang={lang} settings={settings} onSaved={(out) => setSettings((cur) => ({ ...(cur || out), ...out }))} />

                <Card data-card>
                  <CardHead icon="layers" title={t('settingsLimits')} desc={t('settingsLimitsDesc')} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('metricItems')}>
                      <Input type="number" min={1} dir="ltr" value={settings.free_item_limit ?? 50} onChange={(e) => setSettings({ ...settings, free_item_limit: Number(e.target.value) })} />
                    </Field>
                    <Field label={t('metricOrdersMonth')}>
                      <Input type="number" min={1} dir="ltr" value={settings.free_order_limit ?? 200} onChange={(e) => setSettings({ ...settings, free_order_limit: Number(e.target.value) })} />
                    </Field>
                  </div>
                  {overview && (
                    <p className="mt-3 inline-flex flex-wrap items-center gap-1.5 rounded-2xl bg-[#f5f5f7] px-3.5 py-2.5 text-xs font-bold text-stone-500">
                      <AnimIcon name="radio" size={14} className="text-teal-700" />
                      <span>{t('usedNow')}: {t('metricItems')} <b dir="ltr">{overview.items_total}</b> · {t('metricOrdersMonth')} <b dir="ltr">{overview.orders_month}</b> · {t('metricMrr')} <b dir="ltr">{fmtEGP(overview.mrr_estimate)}</b></span>
                    </p>
                  )}
                  <div className="mt-4 flex items-center gap-2">
                    <Btn
                      onClick={() => saveSection('limits', { free_item_limit: settings.free_item_limit ?? 50, free_order_limit: settings.free_order_limit ?? 200 })}
                      disabled={secBusy === 'limits'}
                    >
                      {secBusy === 'limits' ? '…' : t('saveThisSection')}
                    </Btn>
                    {secSaved === 'limits' && <Ok>{t('saved')}</Ok>}
                  </div>
                </Card>

                <PlanCatalogEditor lang={lang} />

                <Card data-card>
                  <CardHead
                    icon="bell"
                    title={lang === 'ar' ? 'إشعارات السوبر أدمن (تيليجرام وشريط الإشعارات)' : 'Super Admin Alerts (Telegram & Notification Bar)'}
                    desc={
                      lang === 'ar'
                        ? 'تصل طلبات تسجيل الكافيهات الجديدة وطلبات الدفع فورًا عبر تيليجرام، وتطبيق السوبر أدمن (FCM)، وشريط إشعارات المتصفح.'
                        : 'Receive new cafe signup requests and payment proofs via Telegram, Super Admin APK (FCM), and browser notification bar.'
                    }
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={lang === 'ar' ? 'معرّف محادثة تيليجرام للسوبر أدمن (Chat ID)' : 'Admin Telegram Chat ID'}>
                      <Input
                        dir="ltr"
                        placeholder="123456789"
                        value={settings.admin_telegram_chat_id ?? ''}
                        onChange={(e) => setSettings({ ...settings, admin_telegram_chat_id: e.target.value })}
                      />
                    </Field>
                    <div className="flex flex-col justify-end gap-2">
                      <div className="flex flex-wrap gap-2">
                        <Btn variant="soft" onClick={issueTelegramLink}>
                          <AnimIcon name="send" size={14} />
                          <span>{lang === 'ar' ? 'ربط تيليجرام بنقرة واحدة' : '1-Click Telegram Link'}</span>
                        </Btn>
                        {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                          <Btn variant="soft" onClick={enableSystemNotifications}>
                            <AnimIcon name="bell" size={14} />
                            <span>{lang === 'ar' ? 'تفعيل شريط إشعارات النظام' : 'Enable OS Notifications'}</span>
                          </Btn>
                        )}
                      </div>
                    </div>
                  </div>
                  {tgLinkInfo && (
                    <div className="mt-3 rounded-2xl border border-teal-200 bg-teal-50/70 p-3 text-xs font-bold text-teal-900">
                      {tgLinkInfo.deep_link ? (
                        <a href={tgLinkInfo.deep_link} target="_blank" rel="noreferrer" className="underline">
                          {lang === 'ar' ? 'افتح البوت في تيليجرام واضغط Start لإتمام الربط' : 'Open Telegram Bot and press Start'}
                        </a>
                      ) : (
                        <span dir="ltr">/start {tgLinkInfo.code}</span>
                      )}
                    </div>
                  )}
                  <div className="mt-4 flex items-center gap-2">
                    <Btn
                      onClick={() => saveSection('admin_alerts', { admin_telegram_chat_id: settings.admin_telegram_chat_id ?? '' })}
                      disabled={secBusy === 'admin_alerts'}
                    >
                      {secBusy === 'admin_alerts' ? '…' : t('saveThisSection')}
                    </Btn>
                    {secSaved === 'admin_alerts' && <Ok>{t('saved')}</Ok>}
                  </div>
                </Card>
              </>
            )}
            <ChangePasswordCard />
            <RecoveryTelegramCard />
            <SecurityCard />
          </div>
        )}
      </div>

      {creating && (
        <CreateShopModal
          onClose={() => setCreating(false)}
          onCreated={async () => {
            setCreating(false);
            setTab('shops');
            await load();
          }}
        />
      )}

      {resetPw && (
        <ResetOwnerPasswordModal
          shop={resetPw}
          onClose={() => setResetPw(null)}
          onDone={async () => {
            setResetPw(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function ShopAdminWorkspace({ shop, lang, onBack }: { shop: AdminShop; lang: 'ar' | 'en'; onBack: () => void }) {
  const ar = lang === 'ar';
  const [section, setSection] = useState<'details' | 'staff' | 'orders' | 'subscription' | 'support' | 'health'>('details');
  const [details, setDetails] = useState<AdminShopDetails | null>(null);
  const [staff, setStaff] = useState<AdminStaff[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [ordersPage, setOrdersPage] = useState(0);
  const [ordersCursors, setOrdersCursors] = useState<(string | null)[]>([null]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [detailsLoading, setDetailsLoading] = useState(true);
  const [staffLoading, setStaffLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newStaff, setNewStaff] = useState({ email: '', password: '' });

  const loadDetails = useCallback(() => loadShopWorkspaceResource(
    () => api<AdminShopDetails>(`/api/admin/shops/${shop.id}`),
    {
      label: ar ? 'تفاصيل الكافيه' : 'Café details',
      setLoading: setDetailsLoading,
      setError: setDetailsError,
      onSuccess: setDetails,
    },
  ), [ar, shop.id]);

  const loadStaff = useCallback(() => loadShopWorkspaceResource(
    () => api<AdminStaff[]>(`/api/admin/shops/${shop.id}/staff`),
    {
      label: ar ? 'الفريق' : 'Team',
      setLoading: setStaffLoading,
      setError: setStaffError,
      onSuccess: setStaff,
    },
  ), [ar, shop.id]);

  const loadOrders = useCallback(() => loadShopWorkspaceResource(
    () => api<{ items: AdminOrder[]; total: number; next_cursor?: string | null }>(
      `/api/admin/shops/${shop.id}/orders?${ordersQueryForPage(ordersPage, ordersCursors)}`,
    ),
    {
      label: ar ? 'الطلبات' : 'Orders',
      setLoading: setOrdersLoading,
      setError: setOrdersError,
      onSuccess: (page) => {
        setOrders(page.items);
        setOrdersTotal(page.total);
        setOrdersCursors((prev) => withNextOrdersCursor(prev, ordersPage, page.next_cursor));
      },
    },
  ), [ar, ordersPage, ordersCursors, shop.id]);

  useEffect(() => { void loadDetails(); }, [loadDetails]);
  useEffect(() => { void loadStaff(); }, [loadStaff]);
  useEffect(() => { void loadOrders(); }, [loadOrders]);

  const saveDetails = async () => {
    if (!details) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api<AdminShopDetails>(`/api/admin/shops/${shop.id}`, {
        method: 'PATCH',
        body: {
          name: details.name,
          phone: details.phone,
          menu_language: details.menu_language,
          table_count: details.table_count,
          currency: details.currency,
          brand_color: details.settings.brand_color,
          tax_percent: details.settings.tax_percent,
          delivery_fee: details.settings.delivery_fee,
          default_eta_minutes: details.settings.default_eta_minutes,
        },
      });
      setDetails(out);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };

  const addStaff = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/admin/shops/${shop.id}/staff`, { method: 'POST', body: newStaff });
      setNewStaff({ email: '', password: '' });
      await loadStaff();
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };

  const updatePerm = async (member: AdminStaff, key: keyof AdminStaff['perms'], value: boolean) => {
    try {
      const out = await api<AdminStaff>(`/api/admin/shops/${shop.id}/staff/${member.id}/perms`, { method: 'PATCH', body: { [key]: value } });
      setStaff((rows) => rows.map((row) => row.id === member.id ? { ...row, perms: out.perms } : row));
    } catch (e: any) { setError(e.message); }
  };

  const removeStaff = async (member: AdminStaff) => {
    if (!window.confirm(ar ? `حذف الموظف ${member.email}؟` : `Remove ${member.email}?`)) return;
    try {
      await api(`/api/admin/shops/${shop.id}/staff/${member.id}`, { method: 'DELETE' });
      setStaff((rows) => rows.filter((row) => row.id !== member.id));
    } catch (e: any) { setError(e.message); }
  };

  const updateOrder = async (order: AdminOrder, action: 'accept' | 'ready' | 'done') => {
    try {
      const path = action === 'accept' ? 'accept' : 'stage';
      const body = action === 'accept' ? { eta_minutes: 15 } : { stage: action };
      const out = await api<AdminOrder>(`/api/admin/shops/${shop.id}/orders/${order.id}/${path}`, { method: 'POST', body });
      setOrders((rows) => rows.map((row) => row.id === order.id ? { ...row, ...out } : row));
    } catch (e: any) { setError(e.message); }
  };

  const orderStage = (status: AdminOrder['status']) => ({
    pending: { label: ar ? 'جديد' : 'New', color: 'bg-amber-50 text-amber-700 border-amber-200' },
    preparing: { label: ar ? 'قيد التحضير' : 'Preparing', color: 'bg-blue-50 text-blue-700 border-blue-200' },
    ready: { label: ar ? 'جاهز' : 'Ready', color: 'bg-teal-50 text-teal-700 border-teal-200' },
    done: { label: ar ? 'مكتمل' : 'Done', color: 'bg-stone-100 text-stone-600 border-stone-200' },
    cancelled: { label: ar ? 'ملغى' : 'Cancelled', color: 'bg-rose-50 text-rose-700 border-rose-200' },
  }[status] ?? { label: String(status), color: 'bg-stone-100 text-stone-600 border-stone-200' });

  const sectionTabs = [
    { id: 'details' as const, label: ar ? 'تفاصيل الكافيه' : 'Details', icon: 'settings' as AnimIconName },
    { id: 'staff' as const, label: ar ? 'الفريق والصلاحيات' : 'Team & permissions', icon: 'users' as AnimIconName },
    { id: 'orders' as const, label: ar ? 'الطلبات' : 'Orders', icon: 'receipt' as AnimIconName },
    { id: 'subscription' as const, label: ar ? 'الاشتراك والدفع' : 'Subscription & billing', icon: 'credit-card' as AnimIconName },
    { id: 'health' as const, label: ar ? 'الصحة' : 'Health', icon: 'chart' as AnimIconName },
    { id: 'support' as const, label: ar ? 'دخول الدعم' : 'Support access', icon: 'shield' as AnimIconName },
  ];

  const workspaceState = { details, detailsLoading, detailsError, staffLoading, staffError, ordersLoading, ordersError };
  const fallbackErrors = {
    details: ar ? 'تفاصيل الكافيه ما حمّلتش' : 'Could not load shop details',
    staff: ar ? 'الفريق ما حمّلش' : 'Could not load team',
    orders: ar ? 'الطلبات ما حمّلتش' : 'Could not load orders',
  };
  const detailsView = resolveShopWorkspaceView('details', workspaceState, fallbackErrors);
  const staffView = resolveShopWorkspaceView('staff', workspaceState, fallbackErrors);
  const ordersView = resolveShopWorkspaceView('orders', workspaceState, fallbackErrors);
  const retryResource = (resource: ShopWorkspaceResource) => retryShopWorkspaceResource(resource, {
    details: loadDetails,
    staff: loadStaff,
    orders: loadOrders,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Btn variant="ghost" onClick={onBack}><AnimIcon name="arrow-right" size={15} /><span>{ar ? 'المتاجر' : 'Shops'}</span></Btn>
        <div className="min-w-0"><h2 className="truncate text-xl font-black text-stone-800">{shop.name}</h2><p className="text-xs font-bold text-stone-400" dir="ltr">/{shop.slug}</p></div>
      </div>
      <LiquidSegmented<typeof section>
        value={section}
        onChange={setSection}
        options={sectionTabs.map((x) => ({ value: x.id, label: <span className="inline-flex items-center gap-1.5"><AnimIcon name={x.icon} size={14} /><span>{x.label}</span></span> }))}
      />
      {error && <Err error={error} />}
      {section === 'health' ? (
        <HealthPanel shopId={shop.id} lang={lang} />
      ) : section === 'support' ? (
        <ImpersonationPanel shop={shop} lang={lang} />
      ) : section === 'details' ? (
        detailsView.kind === 'loading' ? (
          <Spinner label={ar ? 'بنحمّل الكافيه' : 'Loading café'} />
        ) : detailsView.kind === 'retry' ? (
          <WorkspaceRetry
            error={detailsView.error}
            retryLabel={ar ? 'إعادة المحاولة' : 'Retry'}
            onRetry={() => void retryResource('details')}
          />
        ) : (
          details ? <div className="space-y-3">
            {detailsView.error && (
              <WorkspaceRetry
                error={detailsView.error}
                retryLabel={ar ? 'إعادة المحاولة' : 'Retry'}
                onRetry={() => void retryResource('details')}
              />
            )}
            <AdminFinanceReport shopId={shop.id} lang={lang} />
            <Card>
              <CardHead icon="store" title={ar ? 'بيانات الكافيه' : 'Café details'} desc={ar ? 'عدّل بيانات الكافيه وشكله، واللينك هيفضل زي ما هو.' : 'Update operating details and identity without changing the slug.'} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={ar ? 'اسم الكافيه' : 'Café name'}><Input value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} /></Field>
                <Field label={ar ? 'الهاتف' : 'Phone'}><Input dir="ltr" value={details.phone} onChange={(e) => setDetails({ ...details, phone: e.target.value })} /></Field>
                <Field label={ar ? 'عدد الطاولات' : 'Tables'}><Input type="number" min={1} max={100} value={details.table_count} onChange={(e) => setDetails({ ...details, table_count: Number(e.target.value) })} /></Field>
                <Field label={ar ? 'العملة' : 'Currency'}><Input dir="ltr" value={details.currency} onChange={(e) => setDetails({ ...details, currency: e.target.value.toUpperCase() })} /></Field>
                <Field label={ar ? 'لون الهوية' : 'Brand color'}><Input dir="ltr" type="color" value={details.settings.brand_color || '#007aff'} onChange={(e) => setDetails({ ...details, settings: { ...details.settings, brand_color: e.target.value } })} /></Field>
                <Field label={ar ? 'الضريبة %' : 'Tax %'}><Input type="number" min={0} max={30} step="0.01" value={details.settings.tax_percent} onChange={(e) => setDetails({ ...details, settings: { ...details.settings, tax_percent: Number(e.target.value) } })} /></Field>
                <Field label={ar ? 'رسوم التوصيل' : 'Delivery fee'}><Input type="number" min={0} max={1000} step="0.01" value={details.settings.delivery_fee} onChange={(e) => setDetails({ ...details, settings: { ...details.settings, delivery_fee: Number(e.target.value) } })} /></Field>
                <Field label={ar ? 'ETA الافتراضي بالدقائق' : 'Default ETA minutes'}><Input type="number" min={1} max={300} value={details.settings.default_eta_minutes || 15} onChange={(e) => setDetails({ ...details, settings: { ...details.settings, default_eta_minutes: Number(e.target.value) } })} /></Field>
              </div>
              <div className="mt-4"><Btn onClick={saveDetails} disabled={busy}>{busy ? '…' : ar ? 'حفظ التفاصيل' : 'Save details'}</Btn></div>
            </Card>
          </div> : null
        )
      ) : section === 'staff' ? (
        <div className="space-y-4">
          <Card>
            <CardHead icon="plus" title={ar ? 'إضافة موظف' : 'Add staff'} desc={ar ? 'أنشئ حسابًا بصلاحيات افتراضية للطلبات فقط.' : 'Create an account with orders-only defaults.'} />
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]"><Input dir="ltr" type="email" placeholder={ar ? 'البريد' : 'Email'} value={newStaff.email} onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })} /><Input dir="ltr" type="password" placeholder={ar ? 'كلمة المرور' : 'Password'} value={newStaff.password} onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })} /><Btn onClick={addStaff} disabled={busy || !newStaff.email || !newStaff.password}>{ar ? 'إضافة' : 'Add'}</Btn></div>
          </Card>
          <Card><CardHead icon="users" title={ar ? 'الموظفون' : 'Staff members'} />
            {staffView.kind === 'loading' ? <Spinner label={ar ? 'تحميل الفريق' : 'Loading team'} /> : staffView.kind === 'retry' ? (
              <WorkspaceRetry error={staffView.error} retryLabel={ar ? 'إعادة المحاولة' : 'Retry'} onRetry={() => void retryResource('staff')} />
            ) : (
              <div className="space-y-3">{staff.map((member) => <div key={member.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-100 p-3"><span className="min-w-48 flex-1 text-sm font-extrabold" dir="ltr">{member.email}</span>{(['orders', 'menu', 'settings', 'prices', 'finance_read', 'finance_manage'] as const).map((key) => <label key={key} className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-500"><input type="checkbox" checked={member.perms[key] === true} onChange={(e) => updatePerm(member, key, e.target.checked)} />{key}</label>)}<Btn variant="danger" onClick={() => removeStaff(member)}>{ar ? 'حذف' : 'Remove'}</Btn></div>)}</div>
            )}
          </Card>
        </div>
      ) : section === 'subscription' ? (
        <ShopSubscriptionPanel shopId={shop.id} lang={lang} onChanged={() => { void loadDetails(); }} />
      ) : (
        <Card><CardHead icon="receipt" title={ar ? 'طلبات الكافيه' : 'Café orders'} desc={ar ? `${ordersTotal} طلب، 50 في كل صفحة.` : `${ordersTotal} orders, 50 per page.`} />
          {ordersView.kind === 'loading' ? <Spinner label={ar ? 'تحميل الطلبات' : 'Loading orders'} /> : ordersView.kind === 'retry' ? (
            <WorkspaceRetry error={ordersView.error} retryLabel={ar ? 'إعادة المحاولة' : 'Retry'} onRetry={() => void retryResource('orders')} />
          ) : (
            <>
              <div className="space-y-2">{orders.map((order) => { const stage = orderStage(order.status); return <div key={order.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-stone-100 p-3"><span className="font-mono text-xs" dir="ltr">{order.id.slice(0, 12)}</span><span className={`rounded-full border px-2 py-1 text-[11px] font-black ${stage.color}`}>{stage.label}</span><span className="text-sm font-black" dir="ltr">{order.total ?? 0}</span><span className="text-xs text-stone-400">{ar ? `ترابيزة ${order.table_number ?? '-'}` : `Table ${order.table_number ?? '-'}`}</span><span className="ms-auto flex gap-1.5">{order.status === 'pending' && <Btn onClick={() => updateOrder(order, 'accept')}>{ar ? 'قبول' : 'Accept'}</Btn>}{order.status === 'preparing' && <Btn onClick={() => updateOrder(order, 'ready')}>{ar ? 'جاهز' : 'Ready'}</Btn>}{order.status === 'ready' && <Btn onClick={() => updateOrder(order, 'done')}>{ar ? 'تم' : 'Done'}</Btn>}</span></div>; })}{!orders.length && <p className="py-5 text-center text-sm font-bold text-stone-400">{ar ? 'مفيش طلبات' : 'No orders'}</p>}</div>
              {ordersTotal > 50 && <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3"><Btn variant="ghost" disabled={!canGoToPreviousOrdersPage(ordersPage)} onClick={() => setOrdersPage((p) => getPreviousOrdersPage(p))}>{ar ? 'السابق' : 'Previous'}</Btn><span className="text-xs font-bold text-stone-400" dir="ltr">{ordersPage + 1} / {Math.ceil(ordersTotal / 50)}</span><Btn variant="ghost" disabled={!canGoToNextOrdersPage(ordersPage, ordersTotal)} onClick={() => setOrdersPage((p) => getNextOrdersPage(p, ordersTotal))}>{ar ? 'التالي' : 'Next'}</Btn></div>}
            </>
          )}
        </Card>
      )}
    </div>
  );
}

function WorkspaceRetry({ error, retryLabel, onRetry }: { error: string; retryLabel: string; onRetry: () => void }) {
  return (
    <div className="space-y-2">
      <Err error={error} />
      <Btn variant="soft" onClick={onRetry}>{retryLabel}</Btn>
    </div>
  );
}

function MetricCard({ icon, label, value, sub, accent = false }: { icon: AnimIconName | React.ReactNode; label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div data-card className={`rounded-3xl p-5 shadow-sm ${accent ? 'bg-teal-800 text-white' : 'bg-white'}`}>
      <p className="inline-flex items-center gap-1.5 text-xs font-black opacity-70">
        {typeof icon === 'string' ? <AnimIcon name={icon as AnimIconName} size={14} /> : icon}
        <span>{label}</span>
      </p>
      <p className={`mt-1 text-2xl font-black ${accent ? 'text-white' : 'text-stone-800'}`} dir="ltr">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] font-bold opacity-50" dir="auto">{sub}</p>}
    </div>
  );
}

function ResetOwnerPasswordModal({ shop, onClose, onDone }: { shop: AdminShop; onClose: () => void; onDone: () => void }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [result, setResult] = useState<{ email: string; password: string; generated: boolean } | null>(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ email: string; password: string; generated: boolean }>(`/api/admin/shops/${shop.id}/reset-owner-password`, {
        method: 'POST',
        body: custom.trim() ? { password: custom.trim() } : {},
      });
      setResult(r);
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(`${result.email} / ${result.password}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* النسخ اليدوي متاح */ }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <AnimIcon name="key" size={17} className="text-teal-700" />
          <span>{t('resetOwnerPassword')} — {shop.name}</span>
        </span>
      }
    >
      {!result ? (
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-stone-500" dir="ltr">{shop.owner_email}</p>
          <Field label={`${t('ownerPassword')} (${t('generated')}؟)`}>
            <Input dir="ltr" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="••••••••" autoComplete="new-password" />
          </Field>
          <p className="text-xs font-bold text-stone-400">{t('newPasswordOneTime')}</p>
          {error && <Err error={error} />}
          <Btn className="w-full py-2.5" onClick={run} disabled={busy}>{busy ? '…' : t('resetOwnerPassword')}</Btn>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-bold text-stone-600" dir="ltr">{result.email}</p>
          <div className="rounded-2xl bg-[#f5f5f7] p-4 text-center">
            <code className="font-mono text-xl font-black text-teal-800" dir="ltr">{result.password}</code>
            {result.generated && (
              <p className="mt-1 inline-flex items-center justify-center gap-1 text-[11px] font-bold text-stone-400">
                <AnimIcon name="sparkles" size={12} />
                <span>{t('generated')}</span>
              </p>
            )}
          </div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold leading-relaxed text-amber-700">
            <AnimIcon name="warning" size={14} />
            <span>{t('newPasswordOneTime')}</span>
          </p>
          {copied && <Ok>{t('copied')}</Ok>}
          <div className="flex gap-2">
            <Btn variant="soft" onClick={copy} aria-label={lang === 'ar' ? 'نسخ' : 'Copy'}>
              <AnimIcon name="copy" size={15} />
            </Btn>
            <Btn className="flex-1" onClick={onDone}>{t('save')}</Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}

function CreateShopModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [form, setForm] = useState({ name: '', slug: '', phone: '', table_count: 5, menu_language: 'ar', owner_email: '', owner_password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/admin/shops', { method: 'POST', body: form });
      onCreated();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <AnimIcon name="plus" size={17} className="text-teal-700" />
          <span>{t('createShop')}</span>
        </span>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('shopName')}><Input value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label={t('slug')}><Input dir="ltr" value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/\s+/g, '-'))} placeholder="nile-cafe" /></Field>
          <Field label={t('phone')}><Input dir="ltr" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label={t('tablesCount')}><Input type="number" min={1} max={100} value={form.table_count} onChange={(e) => set('table_count', Number(e.target.value))} /></Field>
          <Field label={t('menuLanguage')}>
            <Select value={form.menu_language} onChange={(e) => set('menu_language', e.target.value)}>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </Select>
          </Field>
          <Field label={lang === 'ar' ? 'بريد المالك أو رقم هاتفه' : 'Owner email or phone'}>
            <Input dir="ltr" type="text" placeholder="owner@cafe.com / 01012345678" value={form.owner_email} onChange={(e) => set('owner_email', e.target.value)} />
          </Field>
          <Field label={t('ownerPassword')}><Input dir="ltr" type="text" value={form.owner_password} onChange={(e) => set('owner_password', e.target.value)} /></Field>
        </div>
        {error && <Err error={error} />}
        <Btn className="w-full py-2.5" onClick={submit} disabled={busy}>{busy ? '…' : t('createShop')}</Btn>
      </div>
    </Modal>
  );
}

function AdminLogin({ idle = false }: { idle?: boolean }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const setToken = useAuth((s) => s.setToken);
  const loadMe = useAuth((s) => s.loadMe);
  const [phase, setPhase] = useState<'checking' | 'bootstrap' | 'login' | 'mfa'>('checking');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(idle ? t('idleNotice') : null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    fetch(`${API_BASE}/api/auth/admin-exists`)
      .then((r) => r.json())
      .then((d) => setPhase(d?.exists ? 'login' : 'bootstrap'))
      .catch(() => setPhase('login'));
  }, []);

  const afterAuth = async (token: string) => {
    setToken(token);
    await loadMe();
  };

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'خطأ');
      // حساب مفعّل بـ 2FA → خطوة تحدٍّ ثانية بلا توكن كامل (SEC-03)
      if (json.mfa_required && json.mfa_token) {
        setMfaToken(json.mfa_token);
        setPhase('mfa');
        setBusy(false);
        return;
      }
      await afterAuth(json.token);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const submitChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/auth/2fa/challenge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${mfaToken}` },
        body: JSON.stringify({ code }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'خطأ');
      await afterAuth(json.token);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const submitBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) return setError(t('passwordMismatch'));
    if (password.length < 10) return setError(lang === 'ar' ? 'كلمة المرور 10 أحرف على الأقل' : 'Password must be at least 10 characters');
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/bootstrap-admin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'خطأ');
      await afterAuth(json.token);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={phase === 'bootstrap' ? submitBootstrap : phase === 'mfa' ? submitChallenge : submitLogin}
      className="mx-auto mt-10 w-full max-w-sm rounded-3xl bg-white p-6 shadow-xl"
    >
      <h2 className="mb-1 flex items-center justify-center gap-2 text-center text-lg font-extrabold text-stone-800">
        <AnimIcon name="shield" size={18} className="text-teal-700" />
        <span>{phase === 'bootstrap' ? t('setupTitle') : phase === 'mfa' ? t('mfaChallenge') : t('adminExistsTitle')}</span>
      </h2>
      {notice && <p className="mb-3 rounded-xl bg-teal-50 px-3 py-2 text-xs font-bold text-teal-800">{notice}</p>}
      {phase === 'bootstrap' && (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold leading-relaxed text-amber-800">
          {t('setupHint')}
        </p>
      )}
      {phase === 'checking' ? (
        <p className="py-6 text-center text-sm text-stone-400">…</p>
      ) : phase === 'mfa' ? (
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-stone-500">{t('mfaChallengeDesc')}</p>
          <Field label={t('mfaChallenge')}>
            <Input dir="ltr" inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" autoComplete="one-time-code" />
          </Field>
          {error && <Err error={error} />}
          <Btn type="submit" disabled={busy || !code} className="w-full py-2.5">
            {busy ? '…' : t('signin')}
          </Btn>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label={t('email')}>
            <Input type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          </Field>
          <Field label={t('password')}>
            <Input type="password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={phase === 'bootstrap' ? 'new-password' : 'current-password'} />
          </Field>
          {phase === 'bootstrap' && (
            <Field label={t('confirmNewPassword')}>
              <Input type="password" dir="ltr" required value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
            </Field>
          )}
          {error && <Err error={error} />}
          <Btn type="submit" disabled={busy} className="w-full py-2.5">
            {busy ? (
              '…'
            ) : phase === 'bootstrap' ? (
              <>
                <AnimIcon name="shield" size={15} />
                <span>{t('createAdmin')}</span>
              </>
            ) : (
              t('signin')
            )}
          </Btn>
        </div>
      )}
    </form>
  );
}

/** تسمية يوم قصيرة (شهر/يوم) لمحاور المخططات — محايدة الاتجاه */
function dayLabel(iso: string) {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

/** بطاقة مخطط زجاجية داخل لوحة المنصة (نمط موحّد مع لوحة المالك) */
function PanelShell({ icon, title, sub, children }: { icon: React.ReactNode; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section data-card className="dash-card p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {typeof icon === 'string' ? <AnimIcon name={icon as AnimIconName} size={15} /> : icon}
        </span>
        <h3 className="text-sm font-black text-stone-900">{title}</h3>
        {sub ? <span className="ms-auto text-xs font-bold text-stone-400">{sub}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** خلية إحصاء ملونة لطابور الاشتراكات اليدوية */
function AdminStat({ label, value, tone }: { label: string; value: number; tone: 'amber' | 'red' | 'green' | 'neutral' }) {
  const colors: Record<string, string> = {
    amber: '#f59e0b',
    red: '#ff453a',
    green: '#34c759',
    neutral: 'var(--text-2)',
  };
  return (
    <div className="rounded-2xl px-3 py-3" style={{ background: 'var(--surface-2)' }}>
      <p className="text-[11px] font-bold text-stone-400">{label}</p>
      <p className="mt-0.5 text-xl font-black tabular-nums" style={{ color: colors[tone] }}>{value}</p>
    </div>
  );
}

function AdminFinanceReport({ shopId, lang }: { shopId: string; lang: 'ar' | 'en' }) {
  const [data, setData] = useState<{ currency: string; totals: Record<string, number>; shifts: { id: string; user_name: string; status: string; difference?: number }[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [days, setDays] = useState(30);
  useEffect(() => {
    setError(null); setData(null);
    api<typeof data>(`/api/admin/shops/${shopId}/finance/report?days=${days}`).then(setData).catch(setError);
  }, [shopId, days]);
  const ar = lang === 'ar';
  return <Card><CardHead icon="coins" title={ar ? 'التقرير المالي للكافيه' : 'Café financial report'} desc={ar ? 'التحصيلات المسجلة في السجل الجديد فقط. النتيجة بعد المصروفات المسجلة وليست ربحًا محاسبيًا معتمدًا.' : 'New ledger payments only. Result uses recorded expenses and is not audited accounting profit.'} />
    <Select value={String(days)} onChange={e => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map(n => <option key={n} value={n}>{n} {ar ? 'يوم' : 'days'}</option>)}</Select>
    {error != null && <Err error={error} />}
    {data && <><div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">{[['payments', ar ? 'التحصيل' : 'Payments'], ['refunds', ar ? 'الاسترداد' : 'Refunds'], ['expenses', ar ? 'المصروفات' : 'Expenses'], ['operating_result', ar ? 'النتيجة' : 'Result'], ['tax', ar ? 'الضريبة' : 'Tax'], ['tips', ar ? 'الإكرامية' : 'Tips'], ['unassigned_payments', ar ? 'بلا وردية' : 'No shift']].map(([key, label]) => <div key={key} className="rounded-xl bg-stone-50 p-3"><p className="text-xs">{label}</p><strong>{data.totals[key]} {data.currency}</strong></div>)}</div><h3 className="mt-4 font-bold">{ar ? 'الورديات' : 'Shifts'}</h3>{data.shifts.map(s => <p key={s.id} className="text-sm">{s.user_name} · {s.status === 'open' ? (ar ? 'مفتوحة' : 'Open') : `${ar ? 'فرق الإغلاق' : 'Difference'}: ${s.difference ?? 0} ${data.currency}`}</p>)}</>}
  </Card>;
}

type ImpersonationRow = {
  id: string;
  admin_email: string;
  reason: string;
  started_at: number;
  expires_at: number;
  ended_at: number | null;
  active: boolean;
  duration_ms: number;
};

/**
 * جلسة دعم مسجَّلة (المرحلة 3): بتفتح لوحة الكافيه في تاب جديد للقراءة فقط،
 * والبداية والنهاية بيتسجلوا في سجل تدقيق المحل نفسه، فالمالك بيشوف مين دخل.
 */
function ImpersonationPanel({ shop, lang }: { shop: AdminShop; lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const [minutes, setMinutes] = useState(20);
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<ImpersonationRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api<ImpersonationRow[]>(`/api/admin/impersonation?shop_id=${shop.id}`)
      .then(setRows)
      .catch((e) => setError(e.message));
  };
  useEffect(load, [shop.id]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api<{ token: string; session: ImpersonationRow }>(`/api/admin/shops/${shop.id}/impersonate`, {
        method: 'POST',
        body: { minutes, reason },
      });
      // التوكن بيسافر للتاب الجديد في sessionStorage (نسخة بتتاخد لحظة الفتح)،
      // وبعدها بنمسحه من التاب الحالي عشان جلسة الأدمن تفضل زي ما هي.
      sessionStorage.setItem('qm-imp-token', out.token);
      sessionStorage.setItem(
        'qm-imp-meta',
        JSON.stringify({ id: out.session.id, shop_id: shop.id, shop_name: shop.name, admin_email: 'support', started_at: Date.now(), expires_at: Date.now() + minutes * 60000 })
      );
      const tab = window.open('/dash', '_blank');
      sessionStorage.removeItem('qm-imp-token');
      sessionStorage.removeItem('qm-imp-meta');
      if (!tab) setError(ar ? 'المتصفح منع فتح التاب — اسمح بالنوافذ المنبثقة وجرب تاني' : 'Popup blocked — allow popups and retry');
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const end = async (id: string) => {
    setBusy(true);
    try {
      await api(`/api/admin/impersonation/${id}/end`, { method: 'POST', body: {} });
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  return (
    <Card>
      <CardHead
        icon="shield"
        title={ar ? 'الدخول للوحة الكافيه كدعم' : 'Open this café as support'}
        desc={ar ? 'جلسة للقراءة فقط، مربوطة بالمحل ده، وبتنتهي لوحدها. البداية والنهاية بيتسجلوا في سجل تدقيق الكافيه.' : 'Read-only, scoped to this café, and it expires on its own. Start and end are written to the café audit log.'}
      />
      {error && <Err error={error} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={ar ? 'المدة (دقيقة)' : 'Minutes'}>
          <Input type="number" min={1} max={60} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </Field>
        <Field label={ar ? 'السبب (اختياري)' : 'Reason (optional)'}>
          <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={ar ? 'مثال: مساعدة في إعداد المنيو' : 'e.g. help with menu setup'} />
        </Field>
        <div className="flex items-end">
          <Btn onClick={() => void start()} disabled={busy}>{ar ? 'افتح اللوحة في تاب جديد' : 'Open dashboard in a new tab'}</Btn>
        </div>
      </div>
      <div className="mt-4">
        {!rows && !error && <Spinner label={ar ? 'بنحمّل الجلسات' : 'Loading sessions'} />}
        {rows && rows.length === 0 && <p className="text-xs font-bold text-stone-400">{ar ? 'مفيش جلسات دعم على الكافيه ده.' : 'No support sessions on this café yet.'}</p>}
        {rows && rows.length > 0 && (
          <ul className="space-y-1.5">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2 text-xs">
                <span className="font-mono font-bold text-stone-600" dir="ltr">{r.admin_email}</span>
                <span className="font-bold text-stone-500">{new Date(r.started_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</span>
                <span className="font-bold text-stone-500">{Math.max(1, Math.round(r.duration_ms / 60000))} {ar ? 'دقيقة' : 'min'}</span>
                {r.reason && <span className="truncate font-bold text-stone-400">{r.reason}</span>}
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${r.active ? 'bg-amber-50 text-amber-700' : 'bg-stone-100 text-stone-500'}`}>
                  {r.active ? (ar ? 'مفتوحة' : 'Active') : ar ? 'انتهت' : 'Ended'}
                </span>
                {r.active && (
                  <Btn variant="soft" onClick={() => void end(r.id)} disabled={busy}>{ar ? 'إنهاء' : 'End'}</Btn>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
