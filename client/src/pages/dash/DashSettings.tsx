import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { dashT, fmtDate, money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { useAuth, Shop } from '../../stores/auth';
import { compressImage } from '../../lib/img';
import {
  AnimIcon,
  AnimatedCheck,
  Btn,
  Card,
  CardHead,
  Err,
  Field,
  Input,
  Ok,
  Select,
  SocialBrandIcon,
  Spinner,
  StatusChip,
  type AnimIconName,
  type SocialPlatform,
} from '../../components/ui';
import ChangePasswordCard from '../../components/ChangePassword';
import DiscountsCard from '../../components/DiscountsCard';
import BackupCard from '../../components/BackupCard';
import DriveBackupCard from '../../components/DriveBackupCard';
import TaxCard from '../../components/TaxCard';
import ReceiptCard from '../../components/ReceiptCard';
import DomainCard from '../../components/DomainCard';
import AuditCard from '../../components/AuditCard';
import SupportCard, { SupportAccessCard } from '../../components/SupportCard';
import { WebhooksCard } from '../../components/HealthAndWebhooks';
import BranchesCard from '../../components/BranchesCard';
import LoyaltyCard from '../../components/LoyaltyCard';
import ProximityCard from '../../components/ProximityCard';
import TelegramLinkCard from '../../components/TelegramLinkCard';
import RecoveryTelegramCard from '../../components/RecoveryTelegramCard';
import DashboardThemeCard from '../../components/DashboardThemeCard';
import { popIn, staggerCards } from '../../lib/anim';
import { type BranchPlan, CHOOSE_TIER_EVENT, supportLink, tierLabel } from '../../lib/branchPlan';

type Summary = {
  shop: Shop & { currency?: string };
  my_role: string;
  subscription?: { monthly_price: number; payment_instructions: string; payment_instructions_en?: string };
  branch_plan?: BranchPlan;
};

type PaymentRequest = {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  amount: number;
  currency: string;
  proof_filename: string;
  branch_limit?: number;
  created_at: number;
  reviewed_at?: number | null;
  rejection_reason?: string | null;
};

/** مسودة منطقة توصيل في الواجهة — النص بيتحول لأرقام وقت الحفظ بس */
type ZoneDraft = {
  id?: string;
  name: string;
  kind: 'areas' | 'radius';
  areasText: string;
  radius: string;
  fee: string;
  minOrder: string;
  eta: string;
  enabled: boolean;
};

/** وثيقة المنطقة من الخادم (بالجنيه) ← مسودة للواجهة */
function zonesToDrafts(list: unknown): ZoneDraft[] {
  if (!Array.isArray(list)) return [];
  return list.map((z: any) => ({
    id: typeof z?.id === 'string' ? z.id : undefined,
    name: String(z?.name || ''),
    kind: z?.kind === 'radius' ? 'radius' : 'areas',
    areasText: Array.isArray(z?.areas) ? z.areas.join('\n') : '',
    radius: z?.radius_m ? String(z.radius_m) : '',
    fee: z?.fee === undefined || z?.fee === null ? '' : String(z.fee),
    minOrder: z?.min_order === undefined || z?.min_order === null ? '' : String(z.min_order),
    eta: z?.eta_minutes ? String(z.eta_minutes) : '',
    enabled: z?.enabled !== false,
  }));
}

/** مسودة ← جسم الطلب: الأسماء سطر لكل منطقة، والأرقام بالجنيه (الخادم يحولها لقروش) */
function draftsToPayload(list: ZoneDraft[]) {
  return list
    .filter((z) => z.name.trim())
    .map((z) => ({
      ...(z.id ? { id: z.id } : {}),
      name: z.name.trim(),
      kind: z.kind,
      areas:
        z.kind === 'areas'
          ? z.areasText
              .split(/[\n,،]/)
              .map((a) => a.trim())
              .filter(Boolean)
          : [],
      radius_m: z.kind === 'radius' ? Number(z.radius) || 0 : null,
      fee: Number(z.fee) || 0,
      min_order: Number(z.minOrder) || 0,
      eta_minutes: Number(z.eta) || 0,
      enabled: z.enabled,
    }));
}

const MENU_THEME_NAMES: Record<string, { ar: string; en: string }> = {
  default: { ar: 'فاتح', en: 'Light' },
  dark: { ar: 'غامق', en: 'Dark' },
  neon: { ar: 'نيون', en: 'Neon' },
  sunset: { ar: 'غروب', en: 'Sunset' },
  mono: { ar: 'أبيض وأسود', en: 'Mono' },
};

const THEMES: Array<{ id: string; icon: AnimIconName }> = [
  { id: '', icon: 'sun' },
  { id: 'dark', icon: 'moon' },
  { id: 'neon', icon: 'sparkles' },
  { id: 'sunset', icon: 'sunset' },
  { id: 'mono', icon: 'contrast' },
];

const DAY_DATE = new Date(2024, 0, 7);


type ShopMethod = { id: string; kind: string; label_ar: string; label_en?: string; values?: string[]; enabled?: boolean; sort?: number };

/**
 * طرق الدفع اللي الكاشير بيستخدمها جوه الكافيه (مستوى المحل).
 * المالك بيعدلها دائمًا، والكاشير بس لو عنده صلاحية «طرق الدفع».
 */
function CounterMethodsCard({ lang }: { lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const [methods, setMethods] = useState<ShopMethod[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api<{ methods: ShopMethod[]; can_edit: boolean }>('/api/shop/payment-methods')
      .then((d) => {
        if (!alive) return;
        setMethods(d.methods || []);
        setCanEdit(d.can_edit === true);
        setLoaded(true);
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  const patch = (i: number, p: Partial<ShopMethod>) => setMethods((list) => list.map((m, j) => (j === i ? { ...m, ...p } : m)));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const out = await api<{ methods: ShopMethod[] }>('/api/shop/payment-methods', { method: 'PUT', body: { methods } });
      setMethods(out.methods || methods);
      setMsg(ar ? 'تم الحفظ' : 'Saved');
    } catch (e: any) {
      setMsg(e.message || (ar ? 'ماحصلش حفظ' : 'Could not save'));
    }
    setBusy(false);
  };

  if (!loaded) return null;

  return (
    <Card data-card>
      <CardHead
        icon="credit-card"
        title={ar ? 'طرق الدفع عند الكاشير' : 'Counter payment methods'}
        desc={ar ? 'اللي بتظهر للكاشير في شاشة البيع وفي المالية. لازم طريقة كاش واحدة على الأقل.' : 'Shown to the cashier in POS and finance. At least one cash method is required.'}
      />
      <div className="space-y-2">
        {methods.map((m, i) => (
          <div key={m.id || i} className="grid gap-2 rounded-2xl border border-stone-200 bg-white p-3 sm:grid-cols-2">
            <Field label={ar ? 'الاسم بالعربي' : 'Arabic label'}>
              <Input disabled={!canEdit} value={m.label_ar} onChange={(e) => patch(i, { label_ar: e.target.value })} />
            </Field>
            <Field label="Name (English)">
              <Input dir="ltr" disabled={!canEdit} value={m.label_en ?? ''} onChange={(e) => patch(i, { label_en: e.target.value })} />
            </Field>
            <Field label={ar ? 'النوع' : 'Kind'}>
              <Select disabled={!canEdit} value={m.kind} onChange={(e) => patch(i, { kind: e.target.value })}>
                <option value="cash">{ar ? 'كاش' : 'Cash'}</option>
                <option value="card">{ar ? 'بطاقة' : 'Card'}</option>
                <option value="instapay">InstaPay</option>
                <option value="wallet">{ar ? 'محفظة إلكترونية' : 'Wallet'}</option>
                <option value="other">{ar ? 'أخرى' : 'Other'}</option>
              </Select>
            </Field>
            <Field label={ar ? 'رقم/حساب (اختياري)' : 'Number (optional)'}>
              <Input
                dir="ltr"
                disabled={!canEdit}
                value={(m.values ?? []).join(', ')}
                onChange={(e) => patch(i, { values: e.target.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean) })}
              />
            </Field>
            <div className="flex items-center justify-between sm:col-span-2">
              <label className="flex items-center gap-2 text-xs font-bold">
                <input type="checkbox" disabled={!canEdit} checked={m.enabled !== false} onChange={(e) => patch(i, { enabled: e.target.checked })} />
                {ar ? 'مفعّلة' : 'Enabled'}
              </label>
              {canEdit && (
                <button type="button" onClick={() => setMethods((list) => list.filter((_, j) => j !== i))} className="text-xs font-extrabold text-red-600">
                  {ar ? 'حذف' : 'Remove'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Btn type="button" onClick={() => setMethods((list) => [...list, { id: '', kind: 'cash', label_ar: '', label_en: '', values: [], enabled: true }])}>
            {ar ? '+ إضافة طريقة' : '+ Add method'}
          </Btn>
          <Btn type="button" onClick={save} disabled={busy}>
            {busy ? '…' : ar ? 'حفظ طرق الدفع' : 'Save methods'}
          </Btn>
          {msg && <span className="text-xs font-bold text-stone-500">{msg}</span>}
        </div>
      )}
    </Card>
  );
}

export default function DashSettings() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const me = useAuth((s) => s.me);
  const loadMe = useAuth((s) => s.loadMe);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [paymentFile, setPaymentFile] = useState<File | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  // which branch package the owner pays for (null = keep the current one)
  const [tier, setTier] = useState<number | null>(null);
  // طريقة الدفع اللي صاحب الكافيه حوّل عليها — الخادم بياخد لقطة منها على الطلب
  const [payMethod, setPayMethod] = useState<string>('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // هوية المحل
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [phone, setPhone] = useState('');
  const [menuLang, setMenuLang] = useState<'ar' | 'en'>('ar');
  const [currency, setCurrency] = useState('EGP');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const logoRef = useRef<HTMLImageElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  // المظهر
  const [theme, setTheme] = useState<string>('');
  const [brandColor, setBrandColor] = useState<string>('#007aff');
  // الدوام
  const [hoursOn, setHoursOn] = useState(false);
  const [hours, setHours] = useState<Array<{ open: string; close: string } | null>>(Array(7).fill(null));
  // التوصيل
  const [deliveryFee, setDeliveryFee] = useState('');
  // مناطق التوصيل: رسوم وحد أدنى لكل منطقة، بنصف قطر أو بأسماء مناطق
  const [zones, setZones] = useState<ZoneDraft[]>([]);
  // الروابط الاجتماعية ورابط المكان على الخرائط
  const [social, setSocial] = useState<Record<string, string>>({});
  const [defaultEta, setDefaultEta] = useState(15);

  // حالة حفظ لكل قسم — رسائل مستقلة بأسلوب iOS
  const [busy, setBusy] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Summary>('/api/shop/summary').then((s) => {
      setSummary(s);
      setName(s.shop.name);
      setTagline((s.shop as any).tagline || '');
      setPhone(s.shop.phone);
      setMenuLang(s.shop.menu_language);
      setCurrency((s.shop as any).currency || 'EGP');
      setLogoUrl(s.shop.logo_url);
      setCoverUrl((s.shop as any).cover_url || null);
      const h = (s.shop as any).hours as Array<{ open: string; close: string } | null> | null;
      if (Array.isArray(h) && h.length === 7) {
        setHoursOn(true);
        setHours(h.map((d) => (d ? { ...d } : null)));
      }
      setTheme((s.shop as any).theme || '');
      setBrandColor((s.shop as any).brand_color || '#007aff');
      setDeliveryFee(String((s.shop as any).delivery_fee ?? ''));
      setZones(zonesToDrafts((s.shop as any).delivery_zones));
      setSocial((s.shop as any).social || {});
      setDefaultEta(Number((s.shop as any).default_eta_minutes || 15));
    });
    api<{ items: PaymentRequest[] }>('/api/shop/payment-requests')
      .then((r) => setPaymentRequests(r.items || []))
      .catch(() => setPaymentRequests([]));
  }, []);

  useEffect(() => {
    if (!summary) return;
    const mm = staggerCards(wrapRef.current);
    return () => mm?.revert();
  }, [summary]);

  useEffect(() => {
    if (!logoUrl) return;
    const mm = popIn(logoRef.current);
    return () => mm?.revert();
  }, [logoUrl]);

  useEffect(() => {
    const onChoose = (e: Event) => {
      const n = Number((e as CustomEvent).detail) || null;
      setTier(n);
      document.getElementById('pay-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    window.addEventListener(CHOOSE_TIER_EVENT, onChoose);
    return () => window.removeEventListener(CHOOSE_TIER_EVENT, onChoose);
  }, []);

  if (!summary) return <Spinner label={t('loading')} />;
  const shop = summary.shop;

  const flashSaved = (key: string) => {
    setSavedKey(key);
    setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 2500);
  };

  const saveSection = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await api('/api/shop/settings', { method: 'PUT', body });
      await loadMe();
      flashSaved(key);
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(null);
  };

  const uploadLogo = async (file: File) => {
    setUploading(true);
    try {
      const dataUrl = await compressImage(file, 400, 0.85);
      const res = await api<{ url: string }>('/api/shop/uploads', { method: 'POST', body: { dataUrl } });
      setLogoUrl(res.url);
      await saveSection('identity', { logo_url: res.url });
    } catch (e: any) {
      setError(e.message);
    }
    setUploading(false);
  };

  const uploadCover = async (file: File) => {
    setUploadingCover(true);
    try {
      const dataUrl = await compressImage(file, 1280, 0.84);
      const res = await api<{ url: string }>('/api/shop/uploads', { method: 'POST', body: { dataUrl } });
      setCoverUrl(res.url);
      await saveSection('identity', { cover_url: res.url });
    } catch (e: any) {
      setError(e.message);
    }
    setUploadingCover(false);
  };

  const submitPaymentProof = async () => {
    if (!paymentFile) return;
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'].includes(paymentFile.type)) {
      setPaymentMessage(lang === 'ar' ? 'اختار صورة أو ملف PDF.' : 'Choose an image or a PDF.');
      return;
    }
    // proofs are stored inside the database, so the server keeps them under 700KB.
    // Phone screenshots are often bigger: shrink images here instead of failing.
    const MAX_PROOF = 690_000;
    if (paymentFile.type === 'application/pdf' && paymentFile.size > MAX_PROOF) {
      setPaymentMessage(lang === 'ar' ? 'ملف الـ PDF أكبر من 700KB. ابعت سكرين شوت للتحويل بدل منه.' : 'The PDF is over 700KB. Send a screenshot of the transfer instead.');
      return;
    }
    setPaymentBusy(true);
    setPaymentMessage(null);
    try {
      let mime = paymentFile.type;
      let filename = paymentFile.name;
      let base64 = '';
      const b64Bytes = (b: string) => Math.floor((b.length * 3) / 4);
      if (mime !== 'application/pdf' && paymentFile.size > MAX_PROOF) {
        for (const [dim, q] of [[1600, 0.82], [1280, 0.72], [1000, 0.62]] as const) {
          base64 = (await compressImage(paymentFile, dim, q)).split(',')[1] || '';
          if (b64Bytes(base64) <= MAX_PROOF) break;
        }
        if (b64Bytes(base64) > MAX_PROOF) throw new Error(lang === 'ar' ? 'الصورة كبيرة جدًا حتى بعد الضغط. قص الجزء اللي فيه التحويل وابعته.' : 'The image is still too large. Crop it to the transfer details.');
        mime = 'image/jpeg';
        filename = filename.replace(/\.[a-z0-9]+$/i, '') + '.jpg';
      } else {
        base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(lang === 'ar' ? 'الملف ده مش بيتقري، جرب ملف تاني.' : 'Could not read the file.'));
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
          reader.readAsDataURL(paymentFile);
        });
      }
      const methods = ((summary.subscription as unknown as { payment_methods?: { id: string; enabled?: boolean }[] })?.payment_methods ?? []).filter((m) => m.enabled !== false);
      const methodId = payMethod || methods[0]?.id || '';
      if (!methodId) {
        setPaymentMessage(lang === 'ar' ? 'إدارة المنصة لسه مضافتش طرق دفع. كلمنا على واتساب.' : 'No payment methods are available yet.');
        setPaymentBusy(false);
        return;
      }
      const created = await api<PaymentRequest>('/api/shop/payment-requests', {
        method: 'POST',
        body: { proof: { filename, mime, base64 }, branch_limit: tier ?? undefined, method_id: methodId },
      });
      setPaymentRequests((items) => [created, ...items]);
      setPaymentFile(null);
      setPaymentMessage(lang === 'ar' ? 'صورة التحويل وصلت، وهنراجعها ونفعّل الاشتراك.' : 'Proof sent. It is now being reviewed.');
    } catch (e: any) {
      setPaymentMessage(e.message || (lang === 'ar' ? 'ماقدرناش نبعت الإثبات، جرب تاني.' : 'Could not send proof.'));
    } finally {
      setPaymentBusy(false);
    }
  };

  const saved = (key: string) => savedKey === key && <Ok>{t('saved')}</Ok>;

  return (
    <div ref={wrapRef} className="space-y-4">
      {error && <Err error={error} />}

      {/* ---------- شكل لوحة التحكم (على الجهاز ده) ---------- */}
      <DashboardThemeCard lang={lang} />

      {/* ---------- هوية المحل ---------- */}
      <Card data-card>
        <CardHead icon="store" title={t('secIdentity')} desc={t('identityDesc')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('shopName')}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('phone')}><Input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" /></Field>
          <Field label={t('currency')}>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="EGP">EGP — ج.م</option>
              <option value="SAR">SAR — ر.س</option>
              <option value="AED">AED — د.إ</option>
              <option value="KWD">KWD — د.ك</option>
              <option value="QAR">QAR — ر.ق</option>
              <option value="BHD">BHD — د.ب</option>
              <option value="OMR">OMR — ر.ع</option>
              <option value="JOD">JOD — د.أ</option>
              <option value="USD">USD — $</option>
              <option value="EUR">EUR — €</option>
            </Select>
          </Field>
          <Field label={t('menuLanguage')}>
            <Select value={menuLang} onChange={(e) => setMenuLang(e.target.value as 'ar' | 'en')}>
              <option value="ar">العربية (RTL)</option>
              <option value="en">English (LTR)</option>
            </Select>
          </Field>
          <Field label={t('logo')}>
            <div className="flex items-center gap-3">
              {logoUrl && (
                <img
                  ref={logoRef}
                  src={logoUrl}
                  alt=""
                  className="h-12 w-12 rounded-2xl border border-stone-100 object-cover shadow-sm"
                />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border border-stone-200 px-3.5 py-2.5 text-sm font-bold text-stone-600 transition hover:bg-stone-50 active:scale-[0.97]">
                <AnimIcon name="image" size={15} />
                <span>{uploading ? t('uploading') : t('uploadPhoto')}</span>
                <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
              </label>
            </div>
          </Field>
          <Field label={lang === 'ar' ? 'صورة غلاف صفحة هبوط الكافيه (اختياري)' : 'Café landing cover image (optional)'}>
            <div className="flex flex-wrap items-center gap-3">
              {coverUrl && (
                <img
                  src={coverUrl}
                  alt=""
                  className="h-12 w-24 rounded-2xl border border-stone-100 object-cover shadow-sm"
                />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border border-stone-200 px-3.5 py-2.5 text-sm font-bold text-stone-600 transition hover:bg-stone-50 active:scale-[0.97]">
                <AnimIcon name="image" size={15} />
                <span>{uploadingCover ? t('uploading') : t('uploadPhoto')}</span>
                <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadCover(e.target.files[0])} />
              </label>
              {coverUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setCoverUrl(null);
                    saveSection('identity', { cover_url: null });
                  }}
                  className="rounded-2xl px-3 py-2 text-xs font-bold text-red-600 transition hover:bg-red-50"
                >
                  {t('delete')}
                </button>
              )}
            </div>
          </Field>
          <div className="sm:col-span-2">
            <Field label={lang === 'ar' ? 'نبذة ترحيبية في صفحة هبوط المنيو (اختياري — حتى 140 حرفًا)' : 'Welcome tagline on café landing page (optional — up to 140 chars)'}>
              <Input
                value={tagline}
                maxLength={140}
                onChange={(e) => setTagline(e.target.value)}
                placeholder={lang === 'ar' ? 'مثال: قهوة مختصة محضّرة بشغف ومخبوزات طازجة يوميًا — اطلب من طاولتك أو تيك أواي' : 'e.g. Specialty coffee crafted daily — order right from your table or takeaway'}
              />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Btn
            onClick={() =>
              saveSection('identity', {
                name,
                tagline: tagline.trim() || null,
                phone,
                menu_language: menuLang,
                currency,
                logo_url: logoUrl,
                cover_url: coverUrl,
              })
            }
            disabled={busy === 'identity'}
          >
            {busy === 'identity' ? '…' : t('saveThisSection')}
          </Btn>
          <a
            href={`/${shop.slug}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-tint transition hover:brightness-95"
          >
            <AnimIcon name="eye" size={15} />
            <span>{lang === 'ar' ? 'معاينة صفحة هبوط الكافيه' : 'Preview café landing page'}</span>
          </a>
          {saved('identity')}
        </div>
      </Card>

      {/* ---------- تشغيل الطلبات ---------- */}
      <Card data-card>
        <CardHead icon="timer" title={lang === 'ar' ? 'تشغيل الطلبات' : 'Order operations'} desc={lang === 'ar' ? 'قيمة افتراضية تظهر للموظف عند قبول الطلب ويمكن تعديلها لكل طلب.' : 'Default ETA shown when accepting an order; it can still be changed per order.'} />
        <div className="max-w-xs">
          <Field label={lang === 'ar' ? 'الوقت الافتراضي للتجهيز (دقيقة)' : 'Default preparation time (minutes)'}>
            <Input type="number" min={1} max={300} dir="ltr" value={defaultEta} onChange={(e) => setDefaultEta(Number(e.target.value))} />
          </Field>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <Btn onClick={() => saveSection('operations', { default_eta_minutes: defaultEta })} disabled={busy === 'operations'}>{busy === 'operations' ? '…' : t('saveThisSection')}</Btn>
          {saved('operations')}
        </div>
      </Card>
      {/* ---------- الروابط الاجتماعية والحضور الرقمي ---------- */}
      <Card data-card>
        <CardHead icon="globe" title={t('secSocial')} desc={t('socialDesc')} />
        <div className="grid gap-4 sm:grid-cols-2">
          {([
            ['facebook', 'socialFacebook', 'https://facebook.com/yourpage'],
            ['instagram', 'socialInstagram', 'https://instagram.com/yourshop'],
            ['tiktok', 'socialTiktok', 'https://tiktok.com/@yourshop'],
            ['twitter', 'socialTwitter', 'https://x.com/yourshop'],
            ['youtube', 'socialYoutube', 'https://youtube.com/@yourshop'],
            ['snapchat', 'socialSnapchat', 'https://snapchat.com/add/yourshop'],
            ['whatsapp', 'socialWhatsapp', 'https://wa.me/201xxxxxxxxx'],
          ] as Array<[SocialPlatform, string, string]>).map(([key, label, ph]) => (
            <Field
              key={key}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <SocialBrandIcon platform={key} size={13} />
                  <span>{t(label as any)}</span>
                </span>
              }
            >
              <Input
                dir="ltr"
                value={social[key] || ''}
                placeholder={ph}
                onChange={(e) => setSocial({ ...social, [key]: e.target.value })}
              />
            </Field>
          ))}
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <AnimIcon name="map" size={13} />
                <span>{t('socialGoogleMaps')}</span>
              </span>
            }
          >
            <Input dir="ltr" value={social.google_maps || ''} placeholder="https://maps.app.goo.gl/…" onChange={(e) => setSocial({ ...social, google_maps: e.target.value })} />
            <p className="mt-1 text-xs text-stone-400">{t('socialMapsHint')}</p>
          </Field>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <Btn
            onClick={() =>
              saveSection('social', {
                social: { ...social, google_maps: social.google_maps || '' },
              })
            }
            disabled={busy === 'social'}
          >
            {busy === 'social' ? '…' : t('saveThisSection')}
          </Btn>
          {saved('social')}
        </div>
      </Card>

      {/* ---------- المظهر ---------- */}
      <Card data-card>
        <CardHead icon="palette" title={t('secAppearance')} desc={t('appearanceDesc')} />
        <Field label={t('themeMenu')}>
          <div className="grid grid-cols-5 gap-2">
            {THEMES.map((th) => (
              <button
                key={th.id}
                onClick={() => setTheme(th.id)}
                className={`flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 transition-[transform,border-color,background-color,box-shadow] duration-200 active:scale-95 ${
                  theme === th.id ? 'border-transparent bg-[var(--accent-soft)] text-tint ring-2 ring-[var(--tint)]' : 'border-transparent bg-[var(--surface-2)] text-stone-500 hover:brightness-[0.98]'
                }`}
              >
                <AnimIcon name={th.icon} size={20} />
                <span className={`text-[11px] font-semibold ${theme === th.id ? 'text-tint' : 'text-stone-400'}`}>{MENU_THEME_NAMES[th.id || 'default'][lang]}</span>
              </button>
            ))}
          </div>
        </Field>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label={t('brandColor')}>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={brandColor}
                onChange={(e) => setBrandColor(e.target.value)}
                className="h-11 w-16 cursor-pointer rounded-2xl border border-stone-200 bg-white p-1"
              />
              <span className="flex items-center gap-2 text-sm font-extrabold text-stone-600" dir="ltr">
                <span className="h-5 w-5 rounded-full border border-stone-100 shadow-sm" style={{ backgroundColor: brandColor }} />
                <code className="text-xs font-black text-stone-500">{brandColor.toUpperCase()}</code>
              </span>
            </div>
          </Field>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <Btn
            onClick={() =>
              saveSection('appearance', {
                theme: theme || null,
                brand_color: /^#[0-9a-fA-F]{6}$/.test(brandColor) ? brandColor : null,
              })
            }
            disabled={busy === 'appearance'}
          >
            {busy === 'appearance' ? '…' : t('saveThisSection')}
          </Btn>
          {saved('appearance')}
        </div>
      </Card>

      {/* ---------- مواعيد العمل ---------- */}
      <Card data-card>
        <CardHead icon="clock" title={t('secHours')} desc={t('hoursDesc')} />
        <label className="flex cursor-pointer items-center gap-2 text-sm font-extrabold text-stone-700">
          <input type="checkbox" checked={hoursOn} onChange={(e) => setHoursOn(e.target.checked)} className="h-4 w-4 accent-teal-700" />
          {t('hoursEnabled')}
        </label>
        {hoursOn && (
          <div className="mt-3 space-y-2">
            {hours.map((d, i) => {
              const dayName = DAY_DATE.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'long' });
              return (
                <div key={i} className="flex items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2">
                  <span className="w-24 shrink-0 text-sm font-extrabold text-stone-600">{dayName}</span>
                  <button
                    onClick={() => setHours((hs) => hs.map((x, xi) => (xi === i ? (x ? null : { open: '09:00', close: '23:00' }) : x)))}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${d ? 'bg-teal-700 text-white' : 'bg-white text-stone-400 shadow-sm'}`}
                  >
                    {d ? (
                      <>
                        <AnimatedCheck variant="stroke" tone="white" size={12} />
                        <span>مفتوح</span>
                      </>
                    ) : (
                      'مغلق'
                    )}
                  </button>
                  {d && (
                    <>
                      <input
                        type="time"
                        value={d.open}
                        onChange={(e) => setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, open: e.target.value } : x)))}
                        className="rounded-xl border border-stone-200 bg-white px-2 py-1.5 text-sm font-bold"
                        dir="ltr"
                      />
                      <span className="text-stone-300">→</span>
                      <input
                        type="time"
                        value={d.close}
                        onChange={(e) => setHours((hs) => hs.map((x, xi) => (xi === i && x ? { ...x, close: e.target.value } : x)))}
                        className="rounded-xl border border-stone-200 bg-white px-2 py-1.5 text-sm font-bold"
                        dir="ltr"
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-4 flex items-center gap-2">
          <Btn onClick={() => saveSection('hours', { hours: hoursOn ? hours : null })} disabled={busy === 'hours'}>
            {busy === 'hours' ? '…' : t('saveThisSection')}
          </Btn>
          {saved('hours')}
        </div>
      </Card>

      {/* ---------- التوصيل ---------- */}
      <Card data-card>
        <CardHead icon="delivery" title={t('secDelivery')} desc={t('deliveryFeeHint')} />
        <Field label={t('deliveryFee')}>
          <div className="flex items-center gap-2 sm:max-w-xs">
            <Input
              type="number"
              min={0}
              step="0.5"
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              placeholder="0"
              dir="ltr"
            />
            <span className="text-sm font-black text-stone-400">{money(lang, Number(deliveryFee) || 0, currency)}</span>
          </div>
        </Field>

        {/* مناطق التوصيل: لو عرّفت مناطق، الرسوم بقت من المنطقة والحد الأدنى بيتفرض */}
        <div className="mt-5 border-t border-stone-100 pt-4">
          <p className="text-[13px] font-bold text-stone-500">
            {lang === 'ar'
              ? 'مناطق التوصيل — لو ضفت مناطق، الرسوم بتتحدد من المنطقة بدل الرسوم الموحدة'
              : 'Delivery zones — once you add zones, each zone sets its own fee instead of the flat fee'}
          </p>
          <div className="mt-3 space-y-3">
            {zones.map((z, i) => (
              <div key={z.id || `new-${i}`} className="rounded-2xl border border-stone-200 p-3">
                <div className="flex items-center gap-2">
                  <Input
                    value={z.name}
                    onChange={(e) => setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, name: e.target.value } : x)))}
                    placeholder={lang === 'ar' ? 'اسم المنطقة (مثال: الجزيرة)' : 'Zone name (e.g. El Gezira)'}
                    maxLength={40}
                  />
                  <button
                    type="button"
                    onClick={() => setZones((zs) => zs.filter((_, xi) => xi !== i))}
                    className="shrink-0 rounded-full px-2 py-1 text-xs font-bold text-red-500 transition active:scale-95"
                  >
                    {lang === 'ar' ? 'حذف' : 'Remove'}
                  </button>
                </div>

                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Field label={lang === 'ar' ? 'طريقة التحديد' : 'How it is defined'}>
                    <Select
                      value={z.kind}
                      onChange={(e) =>
                        setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, kind: e.target.value as 'areas' | 'radius' } : x)))
                      }
                    >
                      <option value="areas">{lang === 'ar' ? 'أسماء مناطق' : 'Area names'}</option>
                      <option value="radius">{lang === 'ar' ? 'نصف قطر حوالين المحل' : 'Radius around the shop'}</option>
                    </Select>
                  </Field>
                  {z.kind === 'areas' ? (
                    <Field label={lang === 'ar' ? 'أسماء المناطق (سطر لكل واحدة)' : 'Area names (one per line)'}>
                      <textarea
                        value={z.areasText}
                        onChange={(e) =>
                          setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, areasText: e.target.value } : x)))
                        }
                        rows={2}
                        placeholder={lang === 'ar' ? 'الجزيرة\nالشادر' : 'El Gezira\nEl Shader'}
                        className="w-full rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 py-2.5 text-[15px] font-medium text-stone-800 outline-none focus:border-[var(--tint)]"
                      />
                    </Field>
                  ) : (
                    <Field label={lang === 'ar' ? 'نصف القطر (متر)' : 'Radius (meters)'}>
                      <Input
                        type="number"
                        min={100}
                        max={50000}
                        value={z.radius}
                        onChange={(e) =>
                          setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, radius: e.target.value } : x)))
                        }
                        placeholder="3000"
                        dir="ltr"
                      />
                    </Field>
                  )}
                </div>

                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <Field label={lang === 'ar' ? 'رسوم التوصيل' : 'Delivery fee'}>
                    <Input
                      type="number"
                      min={0}
                      step="0.5"
                      value={z.fee}
                      onChange={(e) => setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, fee: e.target.value } : x)))}
                      placeholder="0"
                      dir="ltr"
                    />
                  </Field>
                  <Field label={lang === 'ar' ? 'الحد الأدنى للطلب' : 'Minimum order'}>
                    <Input
                      type="number"
                      min={0}
                      step="0.5"
                      value={z.minOrder}
                      onChange={(e) =>
                        setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, minOrder: e.target.value } : x)))
                      }
                      placeholder="0"
                      dir="ltr"
                    />
                  </Field>
                  <Field label={lang === 'ar' ? 'وقت التوصيل (دقيقة)' : 'Delivery time (min)'}>
                    <Input
                      type="number"
                      min={0}
                      max={300}
                      value={z.eta}
                      onChange={(e) => setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, eta: e.target.value } : x)))}
                      placeholder="30"
                      dir="ltr"
                    />
                  </Field>
                </div>

                <label className="mt-2 inline-flex items-center gap-2 text-xs font-bold text-stone-600">
                  <input
                    type="checkbox"
                    checked={z.enabled}
                    onChange={(e) =>
                      setZones((zs) => zs.map((x, xi) => (xi === i ? { ...x, enabled: e.target.checked } : x)))
                    }
                  />
                  <span>{lang === 'ar' ? 'المنطقة شغالة' : 'Zone is active'}</span>
                </label>
              </div>
            ))}
          </div>
          {zones.length < 12 && (
            <div className="mt-3">
              <Btn
                variant="soft"
                onClick={() =>
                  setZones((zs) => [
                    ...zs,
                    { name: '', kind: 'areas', areasText: '', radius: '', fee: '', minOrder: '', eta: '', enabled: true },
                  ])
                }
              >
                {lang === 'ar' ? '+ منطقة جديدة' : '+ New zone'}
              </Btn>
            </div>
          )}
          <p className="mt-2 text-[11px] font-bold text-stone-400">
            {lang === 'ar'
              ? 'نصف القطر بيتقاس من موقع المحل (الإعدادات ← عرض «قريب منك») — مفيش أي خرائط مدفوعة'
              : 'Radius is measured from the shop location (Settings → Nearby offer) — no paid maps needed'}
          </p>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <Btn
            onClick={() =>
              saveSection('delivery', {
                delivery_fee: deliveryFee === '' ? 0 : Number(deliveryFee),
                delivery_zones: draftsToPayload(zones),
              })
            }
            disabled={busy === 'delivery'}
          >
            {busy === 'delivery' ? '…' : t('saveThisSection')}
          </Btn>
          {saved('delivery')}
        </div>
      </Card>

      {/* ---------- الاشتراك ---------- */}
      <Card data-card>
        <CardHead
          icon="credit-card"
          title={t('subscription')}
          action={<StatusChip status={shop.status} t={t} />}
        />
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p><span className="font-bold text-stone-400">{t('trialEndsAt')}: </span><span className="font-extrabold">{fmtDate(lang, shop.trial_ends_at)}</span></p>
          <p><span className="font-bold text-stone-400">{t('paidUntilAt')}: </span><span className="font-extrabold">{fmtDate(lang, shop.paid_until)}</span></p>
          {summary.subscription && (
            <>
              <p>
                <span className="font-bold text-stone-400">{t('monthlyPrice')}: </span>
                <span className="font-extrabold text-teal-700">
                  {summary.subscription.monthly_price
                    ? `${summary.subscription.monthly_price} ${lang === 'ar' ? 'ج.م' : 'EGP'}`
                    : (lang === 'ar' ? 'تواصل مع الدعم' : 'Contact support')}
                </span>
              </p>
              {summary.branch_plan && (
                <p>
                  <span className="font-bold text-stone-400">{lang === 'ar' ? 'باقتك' : 'Your package'}: </span>
                  <span className="font-extrabold">{tierLabel(summary.branch_plan.branch_limit, lang)}</span>
                  <span className="text-xs font-bold text-stone-400"> · {lang === 'ar' ? `مستخدم ${summary.branch_plan.branches_used}` : `${summary.branch_plan.branches_used} in use`}</span>
                </p>
              )}
              <p className="rounded-2xl bg-[#f5f5f7] p-3.5 text-xs font-semibold leading-relaxed text-stone-600 sm:col-span-2">
                {lang === 'en' && summary.subscription.payment_instructions_en
                  ? summary.subscription.payment_instructions_en
                  : summary.subscription.payment_instructions}
              </p>
            </>
          )}
        </div>
      </Card>

      {/* ---------- طرق الدفع عند الكاشير (مستوى المحل) ---------- */}
      <CounterMethodsCard lang={lang} />

      {/* ---------- الدفع اليدوي وإثبات التحويل ---------- */}
      {summary.my_role === 'owner' && (
        <Card data-card id="pay-card" className="scroll-mt-24">
          <CardHead
            icon="upload"
            title={lang === 'ar' ? 'إرسال إثبات الدفع' : 'Submit payment proof'}
            desc={lang === 'ar' ? 'حوّل عبر المحفظة أو InstaPay ثم ارفع صورة أو PDF للمراجعة.' : 'Pay by wallet or InstaPay, then upload an image or PDF for review.'}
          />
          {summary.branch_plan && (() => {
            const plan = summary.branch_plan;
            const custom = plan.branch_limit > plan.self_serve_max;
            const tiers = [1, 2, 3];
            const chosen = tier ?? plan.branch_limit;
            return (
              <div className="mb-3">
                <p className="mb-2 text-xs font-extrabold text-stone-500">{lang === 'ar' ? 'باقة الفروع' : 'Branch package'}</p>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={lang === 'ar' ? 'باقة الفروع' : 'Branch package'}>
                  {tiers.map((n) => {
                    const active = !custom && chosen === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={custom}
                        onClick={() => setTier(n === plan.branch_limit ? null : n)}
                        className={`rounded-2xl border px-2 py-3 text-center transition active:scale-[0.97] disabled:opacity-40 ${active ? 'border-[var(--tint,#007aff)] bg-[var(--tint,#007aff)]/10' : 'border-stone-200 bg-white'}`}
                      >
                        <span className="block text-sm font-black text-stone-800">{tierLabel(n, lang)}</span>
                        <span className="mt-0.5 block text-xs font-extrabold text-stone-500">
                          {plan.prices[String(n)] ? `${plan.prices[String(n)]} ${lang === 'ar' ? 'ج.م' : 'EGP'}` : (lang === 'ar' ? 'تواصل مع الدعم' : 'Contact us')}
                        </span>
                        {n === plan.branch_limit && <span className="mt-1 block text-[10px] font-bold text-stone-400">{lang === 'ar' ? 'باقتك دلوقتي' : 'Current'}</span>}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs font-bold text-stone-500">
                  {custom
                    ? (lang === 'ar' ? `باقتك ${tierLabel(plan.branch_limit, lang)} بسعر متفق عليه. للتغيير كلمنا على واتساب.` : `Your custom package covers ${tierLabel(plan.branch_limit, lang)}. Message us on WhatsApp to change it.`)
                    : (lang === 'ar' ? 'أكتر من 3 فروع؟ ' : 'More than 3 branches? ')}
                  <a href={supportLink(plan, lang)} target="_blank" rel="noopener noreferrer" className="font-extrabold text-[var(--tint,#007aff)] underline">
                    {lang === 'ar' ? 'كلمنا على واتساب' : 'Message us on WhatsApp'}
                  </a>
                </p>
              </div>
            );
          })()}
          <div className="rounded-2xl bg-[#f5f5f7] p-3.5 text-sm leading-relaxed text-stone-600">
            {(() => {
              const plan = summary.branch_plan;
              const amount = tier && plan ? plan.prices[String(tier)] : summary.subscription?.monthly_price;
              if (!amount) {
                return lang === 'ar'
                  ? 'السعر لسه متحددش من إدارة المنصة. كلمنا على واتساب ونبعتلك تفاصيل الاشتراك.'
                  : 'The price has not been set yet. Message us on WhatsApp for subscription details.';
              }
              return lang === 'ar'
                ? `المبلغ المطلوب: ${amount} ج.م في الشهر. ابعت سكرين شوت التحويل، وإحنا بنصغّر الصورة لو كبيرة.`
                : `Amount due: ${amount} EGP a month. Send a screenshot of the transfer; large images are shrunk automatically.`;
            })()}
          </div>
          {(() => {
            const methods = ((summary.subscription as unknown as { payment_methods?: { id: string; label_ar: string; label_en?: string; values?: string[]; enabled?: boolean }[] })?.payment_methods ?? []).filter((m) => m.enabled !== false);
            if (!methods.length) {
              return (
                <p className="mt-3 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm font-bold text-amber-800">
                  {lang === 'ar' ? 'إدارة المنصة لسه مضافتش طرق دفع. كلمنا على واتساب ونبعتلك بيانات التحويل.' : 'No payment methods have been added yet.'}
                </p>
              );
            }
            return (
              <div className="mt-4">
                <p className="mb-2 text-xs font-extrabold text-stone-500">{lang === 'ar' ? 'حوّل على' : 'Transfer to'}</p>
                <div className="space-y-2">
                  {methods.map((m) => {
                    const active = (payMethod || methods[0].id) === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPayMethod(m.id)}
                        className={`w-full rounded-2xl border p-3 text-start transition active:scale-[0.99] ${active ? 'border-[var(--tint,#007aff)] bg-[var(--tint,#007aff)]/10' : 'border-stone-200 bg-white'}`}
                      >
                        <span className="block text-sm font-black text-stone-800">{lang === 'en' && m.label_en ? m.label_en : m.label_ar}</span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {(m.values ?? []).map((v) => (
                            <span
                              key={v}
                              dir="ltr"
                              role="button"
                              tabIndex={0}
                              aria-label={lang === 'ar' ? `نسخ ${v}` : `Copy ${v}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigator.clipboard?.writeText(v);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  navigator.clipboard?.writeText(v);
                                }
                              }}
                              className="inline-flex cursor-copy items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-extrabold text-stone-700 ring-1 ring-stone-200"
                            >
                              {v} <span className="text-stone-400">{lang === 'ar' ? 'نسخ' : 'copy'}</span>
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-2xl border border-stone-200 px-3.5 py-2.5 text-sm font-bold text-stone-600 transition hover:bg-stone-50 active:scale-[0.97]">
              <AnimIcon name="upload" size={15} />
              <span>{paymentFile?.name || (lang === 'ar' ? 'اختيار صورة أو PDF' : 'Choose image or PDF')}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp,application/pdf"
                hidden
                onChange={(e) => {
                  setPaymentFile(e.target.files?.[0] || null);
                  setPaymentMessage(null);
                }}
              />
            </label>
            <Btn onClick={submitPaymentProof} disabled={!paymentFile || paymentBusy}>
              {paymentBusy ? '…' : lang === 'ar' ? 'إرسال للمراجعة' : 'Submit for review'}
            </Btn>
          </div>
          {paymentMessage && <p className="mt-3 text-sm font-bold text-stone-600">{paymentMessage}</p>}
          <div className="mt-5 space-y-2">
            {paymentRequests.length === 0 ? (
              <p className="text-sm text-stone-400">{lang === 'ar' ? 'مفيش طلبات دفع قبل كده.' : 'No previous payment requests.'}</p>
            ) : paymentRequests.map((request) => {
              const status = request.status === 'pending'
                ? (lang === 'ar' ? 'بنراجعه' : 'Pending review')
                : request.status === 'approved'
                  ? (lang === 'ar' ? 'تم القبول' : 'Approved')
                  : (lang === 'ar' ? 'اترفض، ابعت طلب جديد' : 'Rejected. Please submit a new request');
              return (
                <div key={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-stone-100 px-3.5 py-3 text-sm">
                  <div>
                    <p className="font-extrabold text-stone-700">{request.proof_filename}</p>
                    {request.branch_limit && <p className="text-xs font-bold text-stone-500">{tierLabel(request.branch_limit, lang)} · {request.amount} {lang === 'ar' ? 'ج.م' : 'EGP'}</p>}
                    <p className="text-xs text-stone-400">{new Date(request.created_at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB')}</p>
                    {request.status === 'rejected' && request.rejection_reason && <p className="mt-1 text-xs font-bold text-red-600">{request.rejection_reason}</p>}
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-black ${request.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : request.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                    {status}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <BranchesCard />
      <LoyaltyCard />
      <ProximityCard />
      <TaxCard />
      <ReceiptCard />
      <DomainCard />
      {summary.my_role === 'owner' && <TelegramLinkCard />}
      <BackupCard />
      {summary.my_role === 'owner' && <DriveBackupCard />}
      <SupportCard />
      <AuditCard />
      <SupportAccessCard />
      <WebhooksCard />
      <ChangePasswordCard />
      <RecoveryTelegramCard />
      <DiscountsCard />
    </div>
  );
}
