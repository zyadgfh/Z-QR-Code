import { useEffect, useMemo, useRef, useState } from 'react';
import { brandStyle, rememberBrand } from '../../lib/brand';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { deviceId } from '../../lib/clientSession';
import { recordMenuOpen } from '../../lib/menuBeacon';
import { installMenuApp } from '../../lib/menuApp';
import { custT, money, Lang } from '../../lib/i18n';
import { useCart, CartOption } from '../../stores/cart';
import {
  AnimIcon,
  AnimatedCross,
  AnimatedStar,
  CATEGORY_ICON_CYCLE,
  FluidSheet,
  LivePulseDot,
  EmptyState,
  MorphActionBtn,
  OdometerStepper,
  RollingNumber,
  Skeleton,
  SocialBrandIcon,
  type SocialPlatform,
} from '../../components/ui';
import ChatWidget from '../../components/ChatWidget';
import WelcomeGate from '../../components/WelcomeGate';
import { readCustomerPhone, readWelcomeState, shouldShowWelcome } from '../../lib/customerPhone';
import WaiterCall from '../../components/WaiterCall';
import { cafeContact, type CafeContact } from '../../lib/cafeContact.mjs';
import { revealSections, popIn } from '../../lib/anim';
import SessionCodeCard from '../../components/SessionCodeCard';
import NearbyOffer from '../../components/NearbyOffer';
import type { PublicProximity } from '../../lib/proximity.mjs';

type Opt = { id: string; name: string; name_en: string | null; price_delta: number };
type Group = { id: string; name: string; name_en: string | null; selection: 'single' | 'multi'; required: boolean; options: Opt[] };
type Item = {
  id: string;
  category_id: string;
  name: string;
  name_en: string | null;
  description: string | null;
  description_en?: string | null;
  price: number;
  photo_url: string | null;
  available?: boolean;
  sold_out?: boolean;
  allergens?: string[];
  calories?: number | null;
  weight_g?: number | null;
  groups: Group[];
};
type Branch = { id: string; name: string; address: string | null };
type DayWindow = { open: string; close: string } | null;
type LoyaltyPublic = {
  enabled?: boolean;
  points_per_unit?: number;
  unit_amount?: number;
  redeem_value?: number;
  min_redeem?: number;
};
/** ترتيب التصنيفات: كل تصنيف فرعي بعد أبيه مباشرةً، والأب اللي مالوش أصل في الآخر */
function orderCategories<T extends { id: string; parent_id?: string | null }>(cats: T[]): T[] {
  const childrenOf = new Map<string, T[]>();
  for (const c of cats) {
    if (!c.parent_id) continue;
    if (!childrenOf.has(c.parent_id)) childrenOf.set(c.parent_id, []);
    childrenOf.get(c.parent_id)!.push(c);
  }
  const out: T[] = [];
  for (const c of cats) {
    if (c.parent_id) continue;
    out.push(c);
    for (const ch of childrenOf.get(c.id) || []) out.push(ch);
  }
  for (const c of cats) {
    if (c.parent_id && !cats.some((p) => p.id === c.parent_id)) out.push(c);
  }
  return out;
}

type MenuData = {
  open: boolean;
  reason?: string;
  shop?: {
    slug: string;
    name: string;
    tagline?: string | null;
    phone?: string | null;
    logo_url: string | null;
    cover_url?: string | null;
    menu_language?: Lang;
    table_count?: number;
    default_eta_minutes?: number;
    delivery_fee?: number;
    theme?: string | null;
    brand_color?: string | null;
    currency?: string;
    social?: Record<string, string> | null;
    hours?: DayWindow[] | null;
    loyalty?: LoyaltyPublic | null;
    proximity?: PublicProximity | null;
  };
  branches?: Branch[];
  categories?: { id: string; name: string; name_en: string | null; parent_id?: string | null }[];
  items?: Item[];
};

const WEEKDAY_NAMES: Record<Lang, string[]> = {
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

const SOCIAL_ENTRIES: Array<[string, SocialPlatform, string]> = [
  ['instagram', 'instagram', 'Instagram'],
  ['facebook', 'facebook', 'Facebook'],
  ['whatsapp', 'whatsapp', 'WhatsApp'],
  ['tiktok', 'tiktok', 'TikTok'],
  ['twitter', 'twitter', 'X'],
  ['youtube', 'youtube', 'YouTube'],
  ['snapchat', 'snapchat', 'Snapchat'],
  ['website', 'website', 'Website'],
];

export default function CustomerMenu() {
  const { slug = '', table: tableParam } = useParams();
  const table = tableParam ? Number(tableParam) : null;
  const navigate = useNavigate();

  const [data, setData] = useState<MenuData | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeOrder, setActiveOrder] = useState<string | null>(null);
  const [selected, setSelected] = useState<Item | null>(null);
  const [q, setQ] = useState('');
  const [activeCat, setActiveCat] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [chatSignal, setChatSignal] = useState(0);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [tableSheetOpen, setTableSheetOpen] = useState(false);
  // مبدل لغة الزبون (F-14/UX-08): يظهر للمحلات المترجمة، ويُحفظ اختياره
  const [langOverride, setLangOverride] = useState<Lang | null>(() => (localStorage.getItem('qm-cust-lang') as Lang) || null);

  // شاشة الترحيب عند مسح QR: رقم الموبايل أولًا ← تسجيل في الولاء + الحماية بخطوتين + ربط Telegram
  const [welcomeOpen, setWelcomeOpen] = useState(() => shouldShowWelcome(slug));
  useEffect(() => setWelcomeOpen(shouldShowWelcome(slug)), [slug]);

  const rootRef = useRef<HTMLDivElement>(null);
  const cartLines = useCart((st) => st.bySlug[slug] || []);

  const addLine = useCart((st) => st.add);
  const setLineQty = useCart((st) => st.setQty);
  const removeLine = useCart((st) => st.remove);

  /** ٣) الصنف بيطير للسلة: دايرة صغيرة تسيب الكارت وتنزل على أيقونة السلة */
  const flyToCart = (from: HTMLElement | null) => {
    if (!from || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = from.getBoundingClientRect();
    const pill = document.getElementById('qm-cart-pill');
    const b = pill ? pill.getBoundingClientRect() : { left: window.innerWidth - 56, top: 12, width: 0, height: 0 };
    const size = 16;
    const dot = document.createElement('span');
    dot.style.cssText = `position:fixed;left:${a.left + a.width / 2 - size / 2}px;top:${a.top + a.height / 2 - size / 2}px;width:${size}px;height:${size}px;border-radius:999px;background:var(--tint);z-index:70;pointer-events:none;will-change:transform`;
    document.body.appendChild(dot);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    const anim = dot.animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 60}px) scale(0.95)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0.15 },
      ],
      { duration: 620, easing: 'cubic-bezier(0.4,0.05,0.5,1)' }
    );
    anim.onfinish = () => {
      dot.remove();
      const target = document.getElementById('qm-cart-pill');
      if (target) target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 340, easing: 'ease-out' });
      const badge = document.getElementById('qm-cart-badge');
      if (badge) badge.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.4)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
    };
  };

  const quickAdd = (it: Item, from: HTMLElement | null) => {
    const line = cartLines.find((l) => l.item_id === it.id);
    if (line) setLineQty(slug, line.key, line.qty + 1);
    else
      addLine(slug, {
        key: `${it.id}:${Date.now().toString(36)}`,
        item_id: it.id,
        name: it.name,
        name_en: it.name_en ?? null,
        unit_price: it.price,
        qty: 1,
        options: [],
      });
    flyToCart(from);
  };

  const quickDec = (it: Item) => {
    const line = cartLines.find((l) => l.item_id === it.id);
    if (!line) return;
    if (line.qty <= 1) removeLine(slug, line.key);
    else setLineQty(slug, line.key, line.qty - 1);
  };

  const shopLang = (data?.shop?.menu_language || 'ar') as Lang;
  const setCurrency = useCart((st) => st.setCurrency);
  const branchId = useCart((st) => st.branchBySlug[slug]);
  useEffect(() => {
    if (data?.shop?.currency) setCurrency(slug, data.shop.currency);
  }, [data?.shop?.currency, slug, setCurrency]);

  const hasEn = useMemo(
    () => !!(data?.items || []).some((i) => i.name_en || i.description_en) || !!(data?.categories || []).some((c) => c.name_en),
    [data]
  );
  const lang = ((hasEn && langOverride) || shopLang) as Lang;
  const t = custT(lang);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  const toggleLang = () => {
    const next: Lang = lang === 'ar' ? 'en' : 'ar';
    setLangOverride(next);
    localStorage.setItem('qm-cust-lang', next);
  };

  useEffect(() => {
    document.documentElement.dir = dir;
    document.documentElement.lang = lang;
  }, [dir, lang]);

  useEffect(() => {
    let alive = true;
    // no-cache: كاش المتصفح نفسه (stale-while-revalidate) كان ممكن يعرض سعر قديم أو منيو والنت فاصل
    api<MenuData>(`/api/public/shops/${slug}/menu`, { cache: 'no-cache' })
      .then((d) => {
        if (!alive) return;
        setData(d);
        if (d.reason !== 'locked') recordMenuOpen(slug, Boolean(table));
        if (d.categories?.length) setActiveCat(d.categories[0].id);
        if (d.branches?.length) {
          useCart.getState().setBranches(slug, d.branches);
          if (!useCart.getState().branchBySlug[slug]) {
            useCart.getState().setBranch(slug, d.branches[0].id);
          }
        }
      })
      .catch((e) => {
        if (!alive) return;
        if (e.status === 404) setNotFound(true);
        else setLoadError(e.message || '');
      });
    return () => {
      alive = false;
    };
  }, [slug, attempt]);

  // تثبيت المنيو كتطبيق: بعد ما نتأكد إن المحل موجود وشغال بس
  const installable = Boolean(data && data.reason !== 'locked');
  useEffect(() => (installable ? installMenuApp(slug) : undefined), [slug, installable]);

  // النت رجع: نجيب المنيو من غير ما الزبون يعمل حاجة
  useEffect(() => {
    if (loadError === null) return;
    const retry = () => { setLoadError(null); setAttempt((n) => n + 1); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [loadError]);

  // متابعة وجود طلب نشط لهذه الترابيزة
  useEffect(() => {
    if (!table) {
      setActiveOrder(null);
      return;
    }
    const id = localStorage.getItem(`qm-order:${slug}:${table}`);
    if (!id) return;
    api<any>(`/api/public/orders/${id}`)
      .then((st) => {
        if (st && st.state === 'waiting') setActiveOrder(id);
      })
      .catch(() => {});
  }, [slug, table]);

  // حركات الظهور عند تحميل صفحة الهبوط والمنيو
  useEffect(() => {
    if (!data || data.reason === 'locked') return;
    const mm = revealSections(rootRef.current);
    return () => mm?.revert();
  }, [data]);

  // حساب كميات الأصناف المضافة في السلة لعرض شارة حية على كل بطاقة صنف
  const qtyByItemId = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of cartLines) {
      m.set(l.item_id, (m.get(l.item_id) || 0) + l.qty);
    }
    return m;
  }, [cartLines]);

  // أصناف مختارة لبانر «مختارات الكافيه المميزة» في صفحة الهبوط
  const featuredItems = useMemo(() => {
    const available = (data?.items || []).filter((i) => !i.sold_out);
    if (available.length < 3) return [];
    const scored = [...available].sort((a, b) => {
      const sa = (a.photo_url ? 4 : 0) + (a.description ? 2 : 0) + (a.groups.length ? 1 : 0);
      const sb = (b.photo_url ? 4 : 0) + (b.description ? 2 : 0) + (b.groups.length ? 1 : 0);
      return sb - sa;
    });
    return scored.slice(0, 4);
  }, [data?.items]);

  // كود QR غلط أو قديم: صفحة خروج واضحة بدل شاشة فاضية بلا طريق رجوع
  if (notFound)
    return (
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="tint-scope flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#f5f5f7] p-6 text-center"
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white text-stone-500 shadow-apple">
          <AnimIcon name="qr" size={30} />
        </div>
        <h1 className="text-lg font-extrabold text-stone-800">{t('notFound')}</h1>
        <p className="max-w-xs text-sm font-medium leading-relaxed text-stone-600">
          {lang === 'ar'
            ? 'الكود اللي مسحته قديم أو ناقص. امسح كود الترابيزة اللي على الطاولة تاني، أو اطلب من الكاشير يبعتلك رابط المنيو.'
            : 'This code is old or incomplete. Scan the table card again, or ask the cashier for the menu link.'}
        </p>
        <div className="mt-1 flex w-full max-w-xs flex-col gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-tint inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2.5 text-sm font-extrabold"
          >
            <AnimIcon name="refresh" size={16} />
            <span>{lang === 'ar' ? 'حاول تاني' : 'Try again'}</span>
          </button>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-extrabold text-stone-700 transition hover:border-stone-300 active:scale-95"
          >
            <AnimIcon name="home" size={16} />
            <span>{lang === 'ar' ? 'الصفحة الرئيسية' : 'Home'}</span>
          </Link>
        </div>
      </div>
    );
  // مفيش منيو قديم بيتعرض من الكاش: الأسعار لازم تيجي من الخادم، فبنقول إن النت فاصل بصراحة
  if (!data && loadError !== null)
    return (
      <div dir={dir} className="tint-scope flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#f5f5f7] p-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white text-stone-500 shadow-apple">
          <AnimIcon name="warning" size={30} />
        </div>
        <h1 className="text-lg font-extrabold text-stone-800">{lang === 'ar' ? 'المنيو متحملش' : 'The menu did not load'}</h1>
        <p role="alert" className="max-w-xs text-sm font-medium leading-relaxed text-stone-600">
          {lang === 'ar' ? loadError : 'Check your connection and try again.'}
        </p>
        <button
          type="button"
          onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}
          className="btn-tint mt-1 inline-flex min-h-11 w-full max-w-xs items-center justify-center gap-2 px-4 py-2.5 text-sm font-extrabold"
        >
          <AnimIcon name="refresh" size={16} />
          <span>{lang === 'ar' ? 'حاول تاني' : 'Try again'}</span>
        </button>
      </div>
    );
  if (!data)
    return (
      <div className="mx-auto max-w-3xl space-y-3 px-4 py-6" aria-label="loading">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  // القفل الكامل يظهر فقط عند انتهاء/إيقاف الاشتراك؛ أما خارج أوقات الدوام فتظل صفحة الهبوط والمنيو متاحة للتصفح
  if (!data.open && data.reason === 'locked')
    return (
      <Unavailable
        lang={lang}
        name={data.shop?.name || ''}
        logo={data.shop?.logo_url || null}
        reason={data.reason}
      />
    );

  if (welcomeOpen)
    return (
      <div className="tint-scope" style={brandStyle(slug, data.shop?.brand_color)}>
        <WelcomeGate
          slug={slug}
          lang={lang}
          shopName={data.shop?.name || ''}
          logo={data.shop?.logo_url || null}
          loyaltyEnabled={data.shop?.loyalty?.enabled === true}
          initialPhone={readCustomerPhone()}
          initialStep={readWelcomeState(slug) === 'later' && readCustomerPhone() ? 'secure' : 'phone'}
          onDone={() => setWelcomeOpen(false)}
        />
      </div>
    );

  const canOrderNow = data.open !== false;
  const shop = data.shop;
  const currency = shop?.currency || 'EGP';
  const items = data.items || [];
  const rawCategories = data.categories || [];
  // التصنيفات الفرعية تظهر بعد أبيها مباشرةً (مستوى واحد). منيو مسطّح زي ما هو بدون تغيير.
  // ملاحظة: دالة عادية مش useMemo — الكومبوننت بيرجع بدري (تحميل/ترحيب) فالهوكس هنا بتتكسر.
  const categories = orderCategories(rawCategories);
  const parentName = (c: { parent_id?: string | null }) => {
    if (!c.parent_id) return null;
    const p = rawCategories.find((x) => x.id === c.parent_id);
    return p ? (lang === 'en' && p.name_en ? p.name_en : p.name) : null;
  };

  const itemsByCat = new Map<string, Item[]>();
  for (const it of items) {
    if (!itemsByCat.has(it.category_id)) itemsByCat.set(it.category_id, []);
    itemsByCat.get(it.category_id)!.push(it);
  }

  // بحث المنيو (F-08): يعمل محليًا على الاسم والوصف بلغتيه
  const query = q.trim().toLowerCase();
  const matches = (it: Item) =>
    !query ||
    [it.name, it.name_en, it.description, it.description_en].some((s) => (s || '').toLowerCase().includes(query));
  const catHasMatch = (c: { id: string }) => (itemsByCat.get(c.id) || []).some(matches);

  const theme = shop?.theme;
  const brandColor = shop?.brand_color;
  rememberBrand(slug, brandColor);

  const hasHours = Array.isArray(shop?.hours) && shop!.hours!.length === 7;
  const todayIndex = new Date().getDay();
  const todayWindow = hasHours ? shop!.hours![todayIndex] : null;
  const socialLinks = SOCIAL_ENTRIES.filter(([k]) => shop?.social?.[k]);
  const mapsUrl = shop?.social?.google_maps || null;
  const tableCount = Number(shop?.table_count || 0);
  const etaMinutes = Number(shop?.default_eta_minutes || 15);
  const loyaltyActive = Boolean(shop?.loyalty && shop.loyalty.enabled !== false);

  const defaultTagline =
    lang === 'ar'
      ? table
        ? `أهلًا بك على طاولة ${table} — استعرض أصنافنا المختارة واطلب مباشرة ليصل طلبك طازجًا.`
        : 'أهلًا بك في واجهتنا الرقمية — تصفح المنيو الكامل واطلب من طاولتك أو تيك أواي وتوصيل بكل سهولة.'
      : table
        ? `Welcome to Table ${table} — explore our handcrafted menu and order straight to your table.`
        : 'Welcome to our digital storefront — explore the full menu and order for dine-in, takeaway, or delivery.';

  // التمرير للقسم لازم يسيب مساحة شريط التصنيفات اللاصق، وإلا عنوان القسم يستخبى تحته.
  // بنقيس ارتفاع الشريط وقت الضغط بدل رقم ثابت (الشريط بيلفّ سطرين على الموبايل).
  const scrollToMenu = (catId?: string) => {
    if (catId) setActiveCat(catId);
    const el = document.getElementById(catId ? `cat-${catId}` : 'menu-explore');
    if (!el) return;
    const bar = document.querySelector('[data-menu-bar]') as HTMLElement | null;
    const clear = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
    const y = el.getBoundingClientRect().top + window.scrollY - clear - 12;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  const openCart = () => {
    const qs = new URLSearchParams();
    if (table) qs.set('t', String(table));
    if (langOverride) qs.set('lang', lang);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    navigate(`/${slug}/cart${suffix}`);
  };

  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);

  return (
    <div
      ref={rootRef}
      dir={dir}
      className={`tint-scope qm-grain relative isolate min-h-dvh bg-grouped pb-64 md:pb-32 text-label ${theme ? `menu-theme menu-theme-${theme}` : ''}`}
      style={brandStyle(slug, brandColor)}
    >
      {/* رابط تخطي: أول حاجة بيوصلها الكيبورد — ينط للقائمة مباشرة */}
      <a
        href="#menu-explore"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[90] focus:rounded-full focus:bg-[var(--tint)] focus:px-4 focus:py-2 focus:text-sm focus:font-extrabold focus:text-[var(--on-tint)] focus:shadow-apple"
      >
        {lang === 'ar' ? 'تخطَّ إلى المنيو' : 'Skip to the menu'}
      </a>

      {/* خلفيات المنيو (عينات ٧ و٨ و١٠): تدرّج أزرق/تيل + أرضية نقط + أورورا بطيئة */}
      <div aria-hidden="true" className="qm-mesh pointer-events-none absolute inset-x-0 top-0 -z-10 h-[620px] overflow-hidden">
        <div className="qm-dots absolute inset-0 opacity-60" />
        <div className="qm-aurora"><i /><i /><i /></div>
      </div>
      {/* ==================== الشريط العلوي الزجاجي لصفحة الهبوط ==================== */}
      <header className="glass sticky top-0 z-30">
        <div className="mx-auto flex max-w-6xl xl:max-w-7xl items-center justify-between gap-2.5 ps-4 pe-4 py-2.5 sm:ps-6 sm:pe-6 md:ps-16">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-start transition active:scale-[0.98]"
          >
            {shop?.logo_url ? (
              <img
                src={shop.logo_url}
                alt={shop?.name ? `${shop.name} logo` : 'Shop logo'}
                className="h-10 w-10 shrink-0 rounded-2xl object-cover ring-1 ring-black/10"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--tint)] text-base font-black text-[var(--on-tint)] shadow-sm">
                {(shop?.name || 'M').trim().charAt(0)}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-[14px] font-extrabold leading-tight text-label sm:text-base">{shop?.name}</p>
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-label-3">
                <LivePulseDot tone={canOrderNow ? 'emerald' : 'amber'} size={7} />
                <span>
                  {canOrderNow
                    ? lang === 'ar'
                      ? 'مفتوح الآن'
                      : 'Open now'
                    : lang === 'ar'
                      ? 'خارج أوقات العمل'
                      : 'Closed now'}
                </span>
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {/* شارة الطاولة أو اختيار نوع الطلب */}
            {tableCount > 0 && (
              <button
                type="button"
                onClick={() => setTableSheetOpen(true)}
                aria-label={
                  table
                    ? lang === 'ar' ? `${t('table')} ${table} — تغيير` : `Table ${table} — change`
                    : lang === 'ar' ? 'اختر ترابيزة أو تيك أواي' : 'Pick a table or takeaway'
                }
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-extrabold transition active:scale-95 sm:px-3 ${
                  table
                    ? 'bg-[var(--tint)] text-[var(--on-tint)] shadow-sm'
                    : 'bg-fill text-label-2 hover:bg-[var(--accent-soft)] hover:text-tint'
                }`}
              >
                <AnimIcon name={table ? 'table' : 'takeaway'} size={14} />
                {/* على 320px الاسم لازم ياخد مساحة: الرقم بس على الموبايل، والنص الكامل من sm */}
                {table ? (
                  <span dir="ltr" className="tabular-nums">
                    {table}
                  </span>
                ) : null}
                <span className="hidden whitespace-nowrap sm:inline">
                  {table
                    ? `· ${t('table')} ${table}`
                    : lang === 'ar'
                      ? 'تيك أواي · اختر طاولة'
                      : 'Takeaway · Pick table'}
                </span>
              </button>
            )}

            {hasEn && (
              <button
                type="button"
                onClick={toggleLang}
                className="min-h-9 shrink-0 rounded-full bg-fill px-2.5 py-1.5 text-xs font-extrabold text-label-2 transition active:scale-95 sm:px-3"
              >
                {lang === 'ar' ? 'EN' : 'ع'}
              </button>
            )}

            {cartCount > 0 && canOrderNow && (
              <button
                id="qm-cart-pill"
                type="button"
                onClick={openCart}
                className="hidden min-h-9 items-center gap-1.5 rounded-full bg-[var(--tint)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--on-tint)] shadow-sm transition hover:brightness-105 active:scale-95 sm:inline-flex"
              >
                <AnimIcon name="cart" size={14} />
                <span>{t('cart')}</span>
                <span id="qm-cart-badge" className="rounded-full bg-black/20 px-1.5 py-0.5 text-[11px]">
                  <RollingNumber value={cartCount} />
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ==================== قسم البطل (واجهة هبوط الكافيه المتكاملة) ==================== */}
      <section className="mx-auto max-w-6xl xl:max-w-7xl ps-4 pe-4 pt-4 sm:ps-6 sm:pe-6 sm:pt-6 md:ps-16">
        <div
          data-reveal
          className="relative overflow-hidden rounded-[28px] border border-[var(--border)] bg-cell shadow-apple"
        >
          {/* خلفية البطل: صورة غلاف اختيارية أو توهج هويـة الكافيه */}
          {shop?.cover_url ? (
            <div className="relative h-44 w-full overflow-hidden sm:h-60">
              <img
                src={shop.cover_url}
                alt={shop?.name || ''}
                className="h-full w-full object-cover"
              />
              <div
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(to bottom, rgba(0,0,0,0.12) 0%, rgba(0,0,0,0.45) 65%, var(--surface) 100%)',
                }}
              />
            </div>
          ) : (
            <div
              aria-hidden="true"
              className="pointer-events-none relative h-28 w-full overflow-hidden sm:h-36"
              style={{
                background:
                  'radial-gradient(110% 130% at 85% 0%, color-mix(in srgb, var(--brass) 20%, transparent) 0%, transparent 65%), radial-gradient(90% 110% at 10% 15%, color-mix(in srgb, var(--brass) 11%, transparent) 0%, transparent 60%), linear-gradient(180deg, color-mix(in srgb, var(--brass) 7%, var(--surface)) 0%, var(--surface) 100%)',
              }}
            >
              <div
                className="absolute -top-16 end-8 h-44 w-44 rounded-full opacity-25 blur-2xl"
                style={{ background: 'var(--tint)' }}
              />
            </div>
          )}

          <div className="relative -mt-12 px-5 pb-6 sm:-mt-14 sm:px-8 sm:pb-8">
            {/* الشعار + شارات الحالة السريعة */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex items-end gap-4">
                {shop?.logo_url ? (
                  <img
                    src={shop.logo_url}
                    alt={shop?.name ? `${shop.name} logo` : 'Shop logo'}
                    className="h-20 w-20 shrink-0 rounded-[24px] border-4 border-[var(--surface)] bg-cell object-cover shadow-apple sm:h-24 sm:w-24"
                  />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-[24px] border-4 border-[var(--surface)] bg-[var(--tint)] text-3xl font-black text-[var(--on-tint)] shadow-apple sm:h-24 sm:w-24 sm:text-4xl">
                    {(shop?.name || 'M').trim().charAt(0)}
                  </div>
                )}

                <div className="pb-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="tint-soft inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold">
                      <AnimIcon name="coffee" size={12} />
                      <span>{lang === 'ar' ? 'المنيو الرقمي التفاعلي' : 'Interactive Digital Menu'}</span>
                    </span>
                    {table && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tint)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--on-tint)]">
                        <AnimIcon name="table" size={12} />
                        <span>
                          {t('table')} {table}
                        </span>
                      </span>
                    )}
                  </div>
                  <h1 className="qm-display text-2xl tracking-tight text-label sm:text-4xl">{shop?.name}</h1>
                </div>
              </div>

              {/* أزرار الإجراء الرئيسية في البطل */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToMenu()}
                  className="btn-tint inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 py-2.5 text-center text-sm font-extrabold shadow-sm sm:w-auto"
                >
                  <AnimIcon name="utensils" size={16} />
                  <span>{lang === 'ar' ? 'استعرض المنيو واطلب الآن' : 'Explore Menu & Order'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAskOpen(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-label transition hover:border-[var(--tint)] hover:text-tint active:scale-95"
                >
                  <AnimIcon name="chat" size={16} className="text-tint" />
                  <span>{t('askMenu')}</span>
                </button>
              </div>
            </div>

            {/* النبذة الترحيبية للكافيه */}
            <p className="mt-3.5 max-w-2xl text-sm font-medium leading-relaxed text-label-2 sm:text-[15px]">
              {shop?.tagline || defaultTagline}
            </p>

            {/* تنبيه خارج ساعات العمل (مع بقاء التصفح مفتوحًا بالكامل) */}
            {!canOrderNow && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs font-extrabold text-amber-700 dark:text-amber-300">
                <span className="inline-flex items-center gap-2">
                  <AnimIcon name="clock" size={16} />
                  <span>{t('closedNow')}</span>
                </span>
                {hasHours && (
                  <button
                    type="button"
                    onClick={() => setHoursOpen(true)}
                    className="rounded-full bg-amber-500/20 px-3 py-1 text-[11px] font-black transition hover:bg-amber-500/30"
                  >
                    {lang === 'ar' ? 'عرض مواعيد العمل' : 'View opening hours'}
                  </button>
                )}
              </div>
            )}

            {/* بطاقات الحقائق السريعة لصفحة الهبوط */}
            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => hasHours && setHoursOpen(true)}
                className={`flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-2.5 text-start transition sm:gap-2.5 sm:p-3 ${
                  hasHours ? 'cursor-pointer hover:ring-2 hover:ring-[var(--accent-soft)] active:scale-[0.98]' : 'cursor-default'
                }`}
              >
                <span className="tint-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9">
                  <AnimIcon name="clock" size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-label-3">
                    {lang === 'ar' ? 'حالة الدوام' : 'Hours'}
                  </p>
                  <p className="text-xs font-extrabold leading-snug text-label break-words">
                    {todayWindow
                      ? `${todayWindow.open} – ${todayWindow.close}`
                      : canOrderNow
                        ? lang === 'ar'
                          ? 'مفتوح لخدمتكم'
                          : 'Open today'
                        : lang === 'ar'
                          ? 'مغلق اليوم'
                          : 'Closed today'}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-2.5 sm:gap-2.5 sm:p-3">
                <span className="tint-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9">
                  <AnimIcon name="timer" size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-label-3">
                    {lang === 'ar' ? 'التحضير المتوقع' : 'Prep time'}
                  </p>
                  <p className="text-xs font-extrabold leading-snug text-label break-words">
                    {lang === 'ar' ? `حوالي ${etaMinutes} دقيقة` : `~${etaMinutes} min`}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => tableCount > 0 && setTableSheetOpen(true)}
                className={`flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-2.5 text-start transition sm:gap-2.5 sm:p-3 ${
                  tableCount > 0 ? 'cursor-pointer hover:ring-2 hover:ring-[var(--accent-soft)] active:scale-[0.98]' : 'cursor-default'
                }`}
              >
                <span className="tint-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9">
                  <AnimIcon name={table ? 'table' : 'takeaway'} size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-label-3">
                    {lang === 'ar' ? 'طريقة الطلب' : 'Order mode'}
                  </p>
                  <p className="text-xs font-extrabold leading-snug text-label break-words">
                    {table
                      ? `${t('table')} ${table}`
                      : lang === 'ar'
                        ? 'صالة · تيك أواي · توصيل'
                        : 'Dine-in · Takeaway · Delivery'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => scrollToMenu()}
                className="flex items-center gap-2 rounded-2xl bg-[var(--surface-2)] p-2.5 text-start transition hover:ring-2 hover:ring-[var(--accent-soft)] active:scale-[0.98] sm:gap-2.5 sm:p-3"
              >
                <span className="tint-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9">
                  <AnimIcon name="menu" size={17} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-label-3">
                    {lang === 'ar' ? 'تشكيلة المنيو' : 'Menu items'}
                  </p>
                  <p className="text-xs font-extrabold leading-snug text-label break-words">
                    {lang === 'ar'
                      ? `${items.length} صنف في ${categories.length} قسم`
                      : `${items.length} items · ${categories.length} sections`}
                  </p>
                </div>
              </button>
            </div>

            {/* عرض «قريب منك»: بيظهر بس لو المحل فعّله، وبيبدأ من دوسة الزبون على «شارك موقعي» */}
            <NearbyOffer proximity={shop?.proximity ?? null} lang={lang} />

            {/* شريط الحضور الرقمي السريع داخل البطل (اتصال، خرائط جوجل، منصات التواصل) */}
            {(shop?.phone || mapsUrl || socialLinks.length > 0) && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
                {mapsUrl && (
                  <a
                    href={mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tint-soft inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition hover:brightness-95 active:scale-95"
                  >
                    <AnimIcon name="map-pin" size={14} />
                    <span>{t('viewOnGoogleMaps')}</span>
                  </a>
                )}
                {shop?.phone && (
                  <a
                    href={`tel:${shop.phone}`}
                    dir="ltr"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-xs font-extrabold text-label-2 transition hover:text-tint active:scale-95"
                  >
                    <AnimIcon name="phone" size={13} />
                    <span>{shop.phone}</span>
                  </a>
                )}
                {socialLinks.map(([k, platform, label]) => (
                  <a
                    key={k}
                    href={shop!.social![k]}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={label}
                    aria-label={label}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface-2)] text-label-2 transition hover:bg-[var(--accent-soft)] hover:text-tint active:scale-90"
                  >
                    <SocialBrandIcon platform={platform} size={16} />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ==================== متابعة الطلب النشط + اختيار الفروع + برنامج الولاء ==================== */}
      <div className="mx-auto max-w-6xl xl:max-w-7xl space-y-4 ps-4 pe-4 pt-4 sm:ps-6 sm:pe-6 md:ps-16">
        <SessionCodeCard
          slug={slug}
          lang={lang}
          table={table === null || table === undefined ? null : String(table)}
          branchId={branchId || data.branches?.[0]?.id}
          currency={currency}
        />

        {activeOrder && (
          <Link
            to={`/${slug}/o/${activeOrder}`}
            className="flex items-center justify-between rounded-[22px] bg-[var(--tint)] px-5 py-3.5 text-sm font-extrabold text-[var(--on-tint)] shadow-apple transition hover:brightness-105"
          >
            <span className="inline-flex items-center gap-2.5">
              <AnimIcon name="bell" size={18} live />
              <span>{t('activeOrder')}</span>
            </span>
            <AnimIcon name="arrow-right" size={18} />
          </Link>
        )}

        {data.branches && data.branches.length > 0 && (
          <section data-reveal>
            <p className="section-label mb-2">
              {lang === 'ar' ? 'اختر الفرع الأقرب إليك' : 'Choose your branch'}
            </p>
            <div className="flex gap-2.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
              {data.branches.map((b) => (
                <BranchChip key={b.id} slug={slug} id={b.id} name={b.name} address={b.address} />
              ))}
            </div>
          </section>
        )}

        {loyaltyActive && (
          <section
            data-reveal
            className="flex flex-col justify-between gap-3 rounded-[22px] border border-[var(--border)] bg-cell p-4 shadow-apple sm:flex-row sm:items-center sm:px-5"
          >
            <div className="flex items-start gap-3">
              <span className="tint-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl">
                <AnimIcon name="gift" size={20} />
              </span>
              <div>
                <p className="flex items-center gap-1.5 text-sm font-extrabold text-label">
                  <span>{lang === 'ar' ? 'برنامج نقاط ومكافآت الزوار' : 'Guest Loyalty Rewards'}</span>
                  <AnimatedStar size={14} className="text-amber-500" />
                </p>
                <p className="mt-0.5 text-xs font-medium text-label-3">
                  {lang === 'ar'
                    ? 'اجمع نقاطك تلقائيًا برقم هاتفك مع كل طلب، واستبدلها بخصم فوري من السلة بتوثيق آمن.'
                    : 'Earn points automatically with your phone number on every order and redeem instant discounts at checkout.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => scrollToMenu()}
              className="tint-soft shrink-0 self-start rounded-full px-4 py-2 text-xs font-extrabold transition hover:brightness-95 sm:self-center"
            >
              {lang === 'ar' ? 'ابدأ الطلب واكسب نقاطك' : 'Order & earn points'}
            </button>
          </section>
        )}

        {/* ==================== مختارات الكافيه المميزة (Showcase) ==================== */}
        {!query && featuredItems.length > 0 && (
          <section data-reveal className="pt-1">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <h2 className="flex items-center gap-2 text-lg font-black text-label sm:text-xl">
                <span>{lang === 'ar' ? 'مختارات مميزة من الكافيه' : 'Signature Highlights'}</span>
              </h2>
              <button
                type="button"
                onClick={() => scrollToMenu()}
                className="text-xs font-extrabold text-tint transition hover:underline"
              >
                {lang === 'ar' ? 'كل الأصناف' : 'Full menu'}
              </button>
            </div>
            <div className="qm-cards-in grid grid-cols-2 gap-3 lg:grid-cols-4">
              {featuredItems.map((it, idx) => {
                const title = lang === 'en' && it.name_en ? it.name_en : it.name;
                const desc = lang === 'en' && it.description_en ? it.description_en : it.description;
                const inCartQty = qtyByItemId.get(it.id) || 0;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setSelected(it)}
                    className="group flex flex-col overflow-hidden rounded-[22px] border border-[var(--border)] bg-cell text-start shadow-apple transition hover:-translate-y-0.5 active:scale-[0.98]"
                  >
                    <div className="relative h-28 w-full overflow-hidden bg-[var(--surface-2)] sm:h-32">
                      {it.photo_url ? (
                        <img
                          src={it.photo_url}
                          alt={title}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-300"
                        />
                      ) : (
                        <div
                          className="flex h-full w-full items-center justify-center"
                          style={{
                            background:
                              'radial-gradient(85% 85% at 50% 25%, color-mix(in srgb, var(--brass) 15%, transparent) 0%, transparent 75%)',
                          }}
                        >
                          <span className="tint-soft flex h-12 w-12 items-center justify-center rounded-2xl">
                            <AnimIcon name={CATEGORY_ICON_CYCLE[idx % CATEGORY_ICON_CYCLE.length]} size={24} />
                          </span>
                        </div>
                      )}
                      {inCartQty > 0 && (
                        <span className="absolute top-2.5 end-2.5 rounded-full bg-[var(--tint)] px-2 py-0.5 text-[11px] font-black text-[var(--on-tint)] shadow-sm">
                          {inCartQty}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-3.5">
                      <div>
                        <p className="line-clamp-1 text-sm font-extrabold text-label">{title}</p>
                        {desc && <p className="mt-0.5 line-clamp-1 text-[11px] text-label-3">{desc}</p>}
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="qm-price text-sm">{money(lang, it.price, currency)}</span>
                        <span
                          aria-hidden="true"
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-3)] text-base font-bold text-[var(--text)]"
                        >
                          +
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* ==================== مستكشف المنيو التفاعلي (شريط الأقسام والبحث + الشبكة) ==================== */}
      <div id="menu-explore" className="scroll-mt-14 pt-5">
        <div data-menu-bar className="glass sticky top-[60px] z-20 border-t border-[var(--glass-border)]">
          <div className="mx-auto max-w-6xl xl:max-w-7xl ps-4 pe-4 py-2.5 sm:ps-6 sm:pe-6 md:ps-16">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              {/* شرائح التصنيفات */}
              <nav className="flex gap-2 overflow-x-auto pb-0.5" style={{ scrollbarWidth: 'none' }}>
                {categories.map((c, i) => {
                  const isCurrent = activeCat === c.id;
                  const count = (itemsByCat.get(c.id) || []).length;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => scrollToMenu(c.id)}
                      className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition active:scale-95 sm:text-sm ${
                        isCurrent
                          ? 'bg-[var(--tint)] text-[var(--on-tint)] shadow-sm'
                          : 'bg-cell text-label shadow-apple hover:text-tint'
                      }`}
                    >
                      <AnimIcon name={CATEGORY_ICON_CYCLE[i % CATEGORY_ICON_CYCLE.length]} size={14} />
                      <span>{lang === 'en' && c.name_en ? c.name_en : c.name}</span>
                      <span className={`text-[11px] ${isCurrent ? 'opacity-85' : 'text-label-3'}`}>({count})</span>
                    </button>
                  );
                })}
              </nav>

              {/* بحث المنيو الفوري */}
              <div className="relative sm:w-64">
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('search')}
                  aria-label={t('search')}
                  className="w-full rounded-full bg-fill py-2 ps-4 pe-9 text-sm font-medium text-label outline-none placeholder:font-normal placeholder:text-label-3 focus:ring-4 focus:ring-[var(--accent-soft)]"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => setQ('')}
                    aria-label={lang === 'ar' ? 'مسح البحث' : 'Clear search'}
                    className="absolute inset-y-0 end-2 my-auto inline-flex h-6 w-6 items-center justify-center rounded-full bg-cell text-label-3 after:absolute after:-inset-2.5 after:content-['']"
                  >
                    <AnimatedCross size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* أقسام وأصناف المنيو في شبكة متجاوبة */}
        <main className="mx-auto mt-4 max-w-6xl xl:max-w-7xl space-y-7 ps-4 pe-4 sm:ps-6 sm:pe-6 md:ps-16">
          {categories
            .filter((c) => catHasMatch(c))
            .map((c) => {
              const catIdx = Math.max(0, categories.indexOf(c));
              const catItems = (itemsByCat.get(c.id) || []).filter(matches);
              return (
                <section key={c.id} id={`cat-${c.id}`} data-reveal className="scroll-mt-36">
                  <div className="mb-3 flex items-center justify-between px-1">
                    <h2 className="qm-display flex items-center gap-2 text-xl text-label sm:text-[22px]">
                      <span className="tint-soft inline-flex h-8 w-8 items-center justify-center rounded-xl">
                        <AnimIcon name={CATEGORY_ICON_CYCLE[catIdx % CATEGORY_ICON_CYCLE.length]} size={16} />
                      </span>
                      <span className="flex flex-col">
                        {parentName(c) && (
                          <span className="text-[11px] font-bold text-label-3">{parentName(c)}</span>
                        )}
                        <span>{lang === 'en' && c.name_en ? c.name_en : c.name}</span>
                      </span>
                    </h2>
                    <span className="text-xs font-bold text-label-3">
                      {lang === 'ar' ? `${catItems.length} صنف` : `${catItems.length} items`}
                    </span>
                  </div>

                  <div className="qm-cards-in grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {catItems.map((it, itIdx) => {
                      const sold = it.sold_out === true;
                      const desc = lang === 'en' && it.description_en ? it.description_en : it.description;
                      const inCartQty = qtyByItemId.get(it.id) || 0;
                      return (
                        <div
                          key={it.id}
                          className={`m-item group flex w-full min-w-0 cursor-pointer items-center gap-4 rounded-[20px] border border-[var(--separator)] bg-cell p-4 text-start shadow-apple transition hover:border-[var(--tint)] active:scale-[0.99] ${
                            sold ? 'opacity-55 saturate-50' : ''
                          }`}
                          onClick={() => setSelected(it)}
                        >
                          {it.photo_url ? (
                            <img
                              src={it.photo_url}
                              alt=""
                              loading="lazy"
                              className="h-20 w-20 shrink-0 rounded-[16px] object-cover"
                            />
                          ) : (
                            <div className="tint-soft flex h-20 w-20 shrink-0 items-center justify-center rounded-[16px]">
                              <AnimIcon name={CATEGORY_ICON_CYCLE[catIdx % CATEGORY_ICON_CYCLE.length]} size={26} />
                            </div>
                          )}

                          {/* نص الصنف زر حقيقي: الكيبورد وقارئ الشاشة يوصلوه من غير ما يبقى فيه زر جوه زر */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected(it);
                            }}
                            className="min-w-0 flex-1 text-start"
                          >
                            <span className="qm-index mb-1 block">{String(itIdx + 1).padStart(2, '0')}</span>
                            <span className="flex items-center gap-1.5">
                              <span className="line-clamp-2 min-w-0 text-[16px] font-extrabold text-label">
                                {lang === 'en' && it.name_en ? it.name_en : it.name}
                              </span>
                              {sold && (
                                <span className="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-black text-red-600">
                                  {t('soldOut')}
                                </span>
                              )}
                            </span>
                            {desc && <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-label-3">{desc}</span>}
                            <span className="mt-2 flex flex-wrap items-center gap-2">
                              <span className="qm-price text-[15px]">{money(lang, it.price, currency)}</span>
                              {Boolean(it.calories) && (
                                <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-bold text-label-3">
                                  {it.calories} kcal
                                </span>
                              )}
                            </span>
                          </button>

                          {inCartQty > 0 && !sold ? (
                            <div className="qm-stepper flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--surface-2)] p-0.5 shadow-apple">
                              <button
                                type="button"
                                aria-label={lang === 'ar' ? 'أنقص واحد' : 'Remove one'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  quickDec(it);
                                }}
                                className="relative flex h-8 w-8 items-center justify-center rounded-full text-base font-black text-[var(--text)] transition after:absolute after:-inset-1.5 after:content-[''] active:scale-90"
                              >
                                −
                              </button>
                              <span className="w-6 text-center text-sm font-black tabular-nums text-[var(--text)]">{inCartQty}</span>
                              <button
                                type="button"
                                aria-label={lang === 'ar' ? 'زوّد واحد' : 'Add one'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  quickAdd(it, e.currentTarget);
                                }}
                                className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[var(--tint)] text-base font-black text-[var(--on-tint)] transition after:absolute after:-inset-1.5 after:content-[''] active:scale-90"
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={lang === 'ar' ? 'أضف للسلة' : 'Add to cart'}
                              disabled={sold}
                              onClick={(e) => {
                                e.stopPropagation();
                                quickAdd(it, e.currentTarget);
                              }}
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-black transition ${
                                sold
                                  ? 'bg-[var(--surface-2)] text-label-3'
                                  : 'bg-[var(--surface-3)] text-[var(--text)] active:scale-95'
                              }`}
                            >
                              +
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}

          {!query && categories.length === 0 && (
            <EmptyState
              icon="coffee"
              title={lang === 'ar' ? 'لا توجد أصناف بعد' : 'No items yet'}
              desc={lang === 'ar' ? 'سيضيف الكافيه الأصناف قريبًا' : 'The café will add items soon'}
            />
          )}

          {query && !categories.some(catHasMatch) && (
            <div className="rounded-[22px] bg-cell py-12 text-center shadow-apple">
              <p className="text-sm font-extrabold text-label-3">
                {lang === 'ar' ? 'لا توجد أصناف مطابقة لبحثك' : 'No menu items match your search'}
              </p>
            </div>
          )}
        </main>
      </div>

      {/* ==================== خاتمة صفحة الهبوط (مواعيد العمل، الموقع، التواصل، الروابط القانونية) ==================== */}
      <LandingFooter
        lang={lang}
        shopName={shop?.name || ''}
        phone={shop?.phone || null}
        social={shop?.social || null}
        hours={hasHours ? shop!.hours! : null}
        onOpenHours={() => setHoursOpen(true)}
      />

      {/* شريط السلة العائم الزجاجي */}
      <CartBar
        slug={slug}
        table={table}
        canOrderNow={canOrderNow}
        lang={lang}
        currency={currency}
        onOpen={openCart}
      />

      {/* كود الجلسة + إجمالي الحساب: جلسة واحدة للترابيزة، واللي معاه الكود يضيف على نفس الفاتورة */}

      {/* اسأل المنيو (D6) — زر عائم + ورقة إجابة */}
      <AskMenu
        slug={slug}
        lang={lang}
        open={askOpen}
        onOpenChange={setAskOpen}
        contact={cafeContact({ tableChat: canOrderNow && !!table, phone: shop?.phone, social: shop?.social })}
        onOpenChat={() => {
          setAskOpen(false);
          setChatSignal((n) => n + 1);
        }}
        bottomClass={table && canOrderNow ? 'bottom-56' : 'bottom-24'}
      />

      {/* نداء الويتر بضغطة واحدة — للترابيزات */}
      {canOrderNow && !!table && <WaiterCall slug={slug} table={table} lang={lang} side="start" bottomClass="bottom-40" />}

      {/* محادثة الترابيزة مع الكاشير */}
      {canOrderNow && !!table && (
        <ChatWidget slug={slug} table={table} lang={lang} side="start" bottomClass="bottom-24" panelBottomClass="bottom-40" openSignal={chatSignal} />
      )}

      {/* ورقة تخصيص الصنف */}
      <FluidSheet open={Boolean(selected)} onClose={() => setSelected(null)} dir={dir} ariaLabelledBy="qm-item-sheet-title" maxWidthClass="max-w-lg">
        {selected && (
          <ItemSheet
            key={selected.id}
            item={selected}
            lang={lang}
            slug={slug}
            table={table}
            canOrderNow={canOrderNow}
            currency={currency}
            onAdded={() => setSelected(null)}
          />
        )}
      </FluidSheet>

      {/* ورقة اختيار الطاولة أو الطلب الخارجي */}
      <FluidSheet open={tableSheetOpen} onClose={() => setTableSheetOpen(false)} dir={dir} ariaLabelledBy="qm-table-sheet-title" maxWidthClass="sm:max-w-md">
        <div className="mb-3 flex items-center justify-between">
          <h3 id="qm-table-sheet-title" className="flex items-center gap-2 text-base font-black text-stone-900">
            <AnimIcon name="table" size={18} className="text-tint" />
            <span>{lang === 'ar' ? 'اختر طريقة الطلب أو رقم طاولتك' : 'Choose Order Mode or Table'}</span>
          </h3>
          <button
            type="button"
            onClick={() => setTableSheetOpen(false)}
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-full bg-stone-100 text-stone-500 after:absolute after:-inset-2 after:content-['']"
          >
            <AnimatedCross size={14} />
          </button>
        </div>
        <p className="mb-3 text-xs font-medium text-stone-500">
          {lang === 'ar'
            ? 'إذا كنت داخل الكافيه اختر رقم طاولتك ليصلك الطلب إليها، أو اختر الطلب الخارجي (تيك أواي / توصيل).'
            : 'Sitting inside the café? Pick your table number, or choose takeaway / delivery.'}
        </p>
        <button
          type="button"
          onClick={() => {
            setTableSheetOpen(false);
            navigate(`/${slug}`);
          }}
          className={`mb-3 flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-sm font-extrabold transition ${
            !table ? 'border-teal-700 bg-teal-50 text-teal-800' : 'border-stone-200 bg-white text-stone-700'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <AnimIcon name="takeaway" size={16} />
            <span>{lang === 'ar' ? 'طلب خارجي (تيك أواي أو توصيل)' : 'External Order (Takeaway / Delivery)'}</span>
          </span>
        </button>
        {tableCount > 0 && (
          <div className="grid max-h-60 grid-cols-4 gap-2 overflow-y-auto pt-1 sm:grid-cols-5">
            {Array.from({ length: tableCount }, (_, idx) => idx + 1).map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => {
                  setTableSheetOpen(false);
                  navigate(`/${slug}/t/${num}`);
                }}
                className={`rounded-2xl border py-2.5 text-center text-sm font-black transition active:scale-95 ${
                  table === num ? 'border-teal-700 bg-[var(--tint)] text-white shadow-sm' : 'border-stone-200 bg-white text-stone-700 hover:border-teal-600'
                }`}
              >
                {num}
              </button>
            ))}
          </div>
        )}
      </FluidSheet>

      {/* ورقة مواعيد العمل الأسبوعية */}
      {hasHours && (
        <FluidSheet open={hoursOpen} onClose={() => setHoursOpen(false)} dir={dir} ariaLabelledBy="qm-hours-sheet-title" maxWidthClass="sm:max-w-md">
          <div className="mb-3 flex items-center justify-between">
            <h3 id="qm-hours-sheet-title" className="flex items-center gap-2 text-base font-black text-stone-900">
              <AnimIcon name="clock" size={18} className="text-tint" />
              <span>{lang === 'ar' ? 'مواعيد العمل الأسبوعية' : 'Weekly Opening Hours'}</span>
            </h3>
            <button
              type="button"
              onClick={() => setHoursOpen(false)}
              aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
              className="relative inline-flex h-7 w-7 items-center justify-center rounded-full bg-stone-100 text-stone-500 after:absolute after:-inset-2 after:content-['']"
            >
              <AnimatedCross size={14} />
            </button>
          </div>
          <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
            {shop!.hours!.map((w, idx) => {
              const isToday = idx === todayIndex;
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between px-4 py-2.5 text-sm ${
                    isToday ? 'bg-teal-50/60 font-black text-teal-900' : 'font-semibold text-stone-700'
                  }`}
                >
                  <span>{WEEKDAY_NAMES[lang][idx]}</span>
                  <span dir="ltr" className="text-xs font-extrabold">
                    {w ? `${w.open} – ${w.close}` : lang === 'ar' ? 'مغلق' : 'Closed'}
                  </span>
                </div>
              );
            })}
          </div>
        </FluidSheet>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-[#f5f5f7] p-6 text-center">{children}</div>;
}

/** خاتمة صفحة الهبوط للمحل: الحضور الرقمي + خرائط جوجل + مواعيد العمل + الروابط القانونية */
function LandingFooter({
  lang,
  shopName,
  phone,
  social,
  hours,
  onOpenHours,
}: {
  lang: Lang;
  shopName: string;
  phone: string | null;
  social: Record<string, string> | null;
  hours: DayWindow[] | null;
  onOpenHours: () => void;
}) {
  const t = custT(lang);
  const links = SOCIAL_ENTRIES.filter(([k]) => social?.[k]);
  const maps = social?.google_maps;

  return (
    <footer className="mx-auto mt-12 max-w-6xl xl:max-w-7xl ps-4 pe-4 pb-8 sm:ps-6 sm:pe-6 md:ps-16">
      <div className="rounded-[26px] border border-[var(--border)] bg-cell p-6 shadow-apple">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-lg font-black text-label">{shopName}</p>
            <p className="mt-0.5 text-xs font-medium text-label-3">
              {lang === 'ar'
                ? 'اطلب مباشرة من صفحة الهبوط الرقمية للكافيه واستلم طلبك بأسرع وقت.'
                : 'Order directly from our digital café landing page for the fastest service.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hours && (
              <button
                type="button"
                onClick={onOpenHours}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-extrabold text-label transition hover:text-tint"
              >
                <AnimIcon name="clock" size={15} />
                <span>{lang === 'ar' ? 'مواعيد العمل' : 'Opening hours'}</span>
              </button>
            )}
            {phone && (
              <a
                href={`tel:${phone}`}
                dir="ltr"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-extrabold text-label transition hover:text-tint"
              >
                <AnimIcon name="phone" size={14} />
                <span>{phone}</span>
              </a>
            )}
            {maps && (
              <a
                href={maps}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-tint inline-flex min-h-10 items-center gap-1.5 px-4 py-2 text-xs font-extrabold"
              >
                <AnimIcon name="map-pin" size={15} />
                <span>{t('viewOnGoogleMaps')}</span>
              </a>
            )}
          </div>
        </div>

        {links.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
            <span className="me-1 text-xs font-bold text-label-3">{t('followUs')}:</span>
            {links.map(([k, platform, label]) => (
              <a
                key={k}
                href={social![k]}
                target="_blank"
                rel="noopener noreferrer"
                title={label}
                aria-label={label}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-2)] text-label transition hover:text-tint active:scale-90"
              >
                <SocialBrandIcon platform={platform} size={17} />
              </a>
            ))}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4 text-[11px] font-bold text-label-3">
          <div className="flex items-center gap-3">
            <Link to={`/privacy?lang=${lang}`} className="hover:text-label">
              {t('privacy')}
            </Link>
            <span>·</span>
            <Link to={`/terms?lang=${lang}`} className="hover:text-label">
              {t('terms')}
            </Link>
          </div>
          <Link to="/" className="inline-flex items-center gap-1 text-label-3 transition hover:text-tint">
            <AnimIcon name="qr" size={13} />
            <span>Z-QR Platform</span>
          </Link>
        </div>
      </div>
    </footer>
  );
}

export function Unavailable({ lang, name, logo, reason }: { lang: Lang; name: string; logo: string | null; reason?: string }) {
  const t = custT(lang);
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#f5f5f7] p-6 text-center">
      {logo ? (
        <img src={logo} alt={name ? `${name} logo` : 'Shop logo'} className="h-20 w-20 rounded-full object-cover opacity-60" />
      ) : (
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-stone-200 text-stone-500">
          <AnimIcon name="utensils-crossed" size={30} />
        </div>
      )}
      <h1 className="text-xl font-extrabold text-stone-700">{name || t('notFound')}</h1>
      <p className="rounded-2xl bg-white px-5 py-4 text-lg font-bold text-stone-600 shadow-apple">
        {reason === 'closed_hours' ? t('closedNow') : t('locked')}
      </p>
      <p className="max-w-xs text-sm font-medium leading-relaxed text-stone-600">
        {lang === 'ar'
          ? 'لو ده مش متوقع، اسأل الكاشير أو جرّب تمسح كود الترابيزة تاني.'
          : 'If this is unexpected, ask the cashier or scan the table code again.'}
      </p>
      <Link
        to="/"
        className="mt-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-extrabold text-stone-700 shadow-apple transition hover:border-stone-300 active:scale-95"
      >
        <AnimIcon name="home" size={16} />
        <span>{lang === 'ar' ? 'الصفحة الرئيسية' : 'Home'}</span>
      </Link>
    </div>
  );
}

function CartBar({
  slug,
  table,
  canOrderNow,
  lang,
  currency = 'EGP',
  onOpen,
}: {
  slug: string;
  table: number | null;
  canOrderNow: boolean;
  lang: Lang;
  currency?: string;
  onOpen: () => void;
}) {
  const lines = useCart((s) => s.bySlug[slug] || []);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
  const barRef = useRef<HTMLButtonElement>(null);
  const wasVisible = useRef(false);

  useEffect(() => {
    const firstShow = count > 0 && !wasVisible.current;
    wasVisible.current = count > 0;
    if (!firstShow) return;
    const mm = popIn(barRef.current);
    return () => mm?.revert();
  }, [count]);

  if (count === 0) return null;
  return (
    <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 mx-auto max-w-lg px-3 pt-3">
      <button
        ref={barRef}
        type="button"
        onClick={onOpen}
        disabled={!canOrderNow}
        className="glass-float flex w-full items-center justify-between rounded-[22px] border border-white/60 px-5 py-3.5 font-extrabold text-stone-900 shadow-apple transition hover:bg-white active:scale-[0.98] disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AnimIcon name="cart" size={18} className="shrink-0 text-teal-700" />
          <span className="min-w-0 truncate">
            {custT(lang)('viewCart')}
            {!table ? (lang === 'ar' ? ' · تيك أواي / توصيل' : ' · Takeaway / Delivery') : ''}
          </span>
          <span className="shrink-0 rounded-full bg-teal-700 px-2.5 py-0.5 text-xs text-white">
            <RollingNumber value={count} />
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap ps-2">{money(lang, Math.round(total * 100) / 100, currency)}</span>
      </button>
    </div>
  );
}

function ItemSheet({
  item,
  lang,
  slug,
  table,
  canOrderNow,
  currency = 'EGP',
  onAdded,
}: {
  item: Item;
  lang: Lang;
  slug: string;
  table: number | null;
  canOrderNow: boolean;
  currency?: string;
  onAdded: () => void;
}) {
  const t = custT(lang);
  const add = useCart((s) => s.add);
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => {
    const init: Record<string, string[]> = {};
    for (const g of item.groups) if (g.required && g.selection === 'single') init[g.id] = [g.options[0]?.id].filter(Boolean) as string[];
    return init;
  });
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  const picked: CartOption[] = useMemo(() => {
    const out: CartOption[] = [];
    for (const g of item.groups)
      for (const oid of chosen[g.id] || []) {
        const o = g.options.find((x) => x.id === oid);
        if (o) out.push({ option_id: o.id, group_name: g.name, option_name: o.name, name_en: o.name_en, price_delta: o.price_delta });
      }
    return out;
  }, [chosen, item.groups]);

  const unit = Math.round((item.price + picked.reduce((s, o) => s + o.price_delta, 0)) * 100) / 100;

  const toggle = (g: Group, oid: string) => {
    setChosen((prev) => {
      const cur = prev[g.id] || [];
      if (g.selection === 'single') return { ...prev, [g.id]: [oid] };
      return { ...prev, [g.id]: cur.includes(oid) ? cur.filter((x) => x !== oid) : [...cur, oid] };
    });
  };

  const missing = item.groups.filter((g) => g.required && !(chosen[g.id] || []).length);

  const onAdd = () => {
    if (missing.length || !canOrderNow || item.sold_out === true) return;
    add(slug, {
      key: `${item.id}__${picked.map((p) => p.option_id).sort().join('-')}__${Math.random().toString(36).slice(2, 7)}`,
      item_id: item.id,
      name: item.name,
      name_en: item.name_en,
      unit_price: unit,
      qty,
      options: picked,
    });
    setAdded(true);
    setTimeout(onAdded, 450);
  };

  return (
    <div>
      {item.photo_url && <img src={item.photo_url} alt="" className="mb-3 h-48 w-full rounded-[22px] object-cover" />}
      <h3 id="qm-item-sheet-title" className="text-[21px] font-extrabold tracking-tight text-stone-900">{lang === 'en' && item.name_en ? item.name_en : item.name}</h3>
      {(lang === 'en' ? item.description_en || item.description : item.description) && (
        <p className="mt-1 text-sm text-stone-500">{lang === 'en' ? item.description_en || item.description : item.description}</p>
      )}
      {((item.allergens && item.allergens.length > 0) || item.calories || item.weight_g) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(item.allergens || []).map((a) => (
            <span key={a} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700">
              <AnimIcon name="warning" size={12} />
              <span>{a}</span>
            </span>
          ))}
          {Boolean(item.calories) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-bold text-stone-600">
              <AnimIcon name="flame" size={12} className="text-orange-500" />
              <span>{item.calories} kcal</span>
            </span>
          )}
          {Boolean(item.weight_g) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-bold text-stone-600">
              <AnimIcon name="scale" size={12} />
              <span>{item.weight_g} g</span>
            </span>
          )}
        </div>
      )}
      {item.sold_out === true && (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-2xl bg-red-50 px-3 py-2 text-sm font-extrabold text-red-600">
          <AnimIcon name="ban" size={15} />
          <span>{t('soldOut')}</span>
        </p>
      )}

      <div className="mt-4 space-y-4">
        {item.groups.map((g) => (
          <div key={g.id}>
            <p className="mb-1.5 flex items-center gap-2 text-sm font-extrabold text-stone-700">
              {lang === 'en' && g.name_en ? g.name_en : g.name}
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${g.required ? 'bg-red-50 text-red-600' : 'bg-stone-100 text-stone-500'}`}>
                {g.required ? t('required') : t('optional')}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => {
                const isOn = (chosen[g.id] || []).includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => toggle(g, o.id)}
                    className={`rounded-2xl border px-3 py-2 text-sm font-bold transition active:scale-95 ${
                      isOn
                        ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm'
                        : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                    }`}
                  >
                    {lang === 'en' && o.name_en ? o.name_en : o.name}
                    {o.price_delta > 0 && <span className="ms-1 text-xs text-teal-700">+{money(lang, o.price_delta, currency)}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-center gap-3">
        <OdometerStepper value={qty} min={1} max={10} onChange={setQty} />
        <MorphActionBtn
          onClick={onAdd}
          done={added}
          disabled={Boolean(missing.length) || !canOrderNow || item.sold_out === true}
          doneLabel={t('added')}
          idleLabel={
            item.sold_out === true ? (
              <span className="inline-flex items-center gap-1.5">
                <AnimIcon name="ban" size={15} />
                <span>{t('soldOut')}</span>
              </span>
            ) : !canOrderNow ? (
              <span className="inline-flex items-center gap-1.5">
                <AnimIcon name="clock" size={15} />
                <span>{lang === 'ar' ? 'مغلق حاليًا' : 'Closed now'}</span>
              </span>
            ) : (
              `${t('add')} · ${money(lang, Math.round(unit * qty * 100) / 100, currency)}`
            )
          }
          className="flex-1"
        />
      </div>
      {!table && canOrderNow && (
        <p className="mt-2 text-center text-[11px] font-bold text-stone-500">
          {lang === 'ar'
            ? 'سيتم إعداد الطلب كتيك أواي أو توصيل من السلة (أو اختر رقم طاولتك من الأعلى)'
            : 'Checkout supports takeaway or delivery (or pick your table number from the top bar)'}
        </p>
      )}
    </div>
  );
}

function BranchChip({ slug, id, name, address }: { slug: string; id: string; name: string; address: string | null }) {
  const setBranch = useCart((s) => s.setBranch);
  const active = useCart((s) => s.branchBySlug[slug] === id);
  return (
    <button
      type="button"
      onClick={() => setBranch(slug, id)}
      className={`shrink-0 rounded-2xl border px-3.5 py-2 text-start transition active:scale-95 ${
        active
          ? 'border-[var(--tint)] bg-[var(--accent-soft)] shadow-sm'
          : 'border-[var(--border)] bg-cell'
      }`}
    >
      <p className={`inline-flex items-center gap-1.5 text-xs font-black ${active ? 'text-tint' : 'text-label'}`}>
        <AnimIcon name="building" size={14} />
        <span>{name}</span>
      </p>
      {address && <p className="mt-0.5 text-[10px] font-bold text-label-3">{address}</p>}
    </button>
  );
}

const CONTACT_BTN = 'btn-tint mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-extrabold';

/** «اسأل المنيو» (D6): نداء خادمي بـ Gemini على بيانات هذا المحل حصرًا */
function AskMenu({
  slug,
  lang,
  open,
  onOpenChange,
  contact,
  onOpenChat,
  bottomClass = 'bottom-24',
}: {
  slug: string;
  lang: Lang;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  contact: CafeContact | null;
  onOpenChat: () => void;
  bottomClass?: string;
}) {
  const t = custT(lang);
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState('');
  const [needsCafe, setNeedsCafe] = useState(false);
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  const ask = async () => {
    if (!q.trim() || asking) return;
    setAsking(true);
    setErr(null);
    setAnswer('');
    setNeedsCafe(false);
    try {
      const r = await api<{ answer: string; contact_cafe?: boolean }>(`/api/public/shops/${slug}/ask`, { method: 'POST', body: { question: q.trim() }, clientToken: deviceId() });
      setAnswer(r.answer);
      setNeedsCafe(r.contact_cafe === true);
    } catch (e: any) {
      setErr(e.message);
    }
    setAsking(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        aria-label={t('askMenu')}
        title={t('askMenu')}
        className={`no-print glass-float fixed ${bottomClass} z-40 inline-flex h-12 w-12 items-center justify-center rounded-full border border-white/60 text-sm font-extrabold text-stone-900 shadow-apple transition active:scale-95`}
        style={{ insetInlineStart: '0.5rem' }}
      >
        <AnimIcon name="chat" size={18} className="text-[var(--tint,#007aff)]" />
      </button>

      <FluidSheet open={open} onClose={() => onOpenChange(false)} dir={dir} ariaLabelledBy="qm-ask-sheet-title" maxWidthClass="sm:max-w-md">
        <div className="mb-1 flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
            <AnimIcon name="bot" size={16} />
          </span>
          <h3 id="qm-ask-sheet-title" className="flex-1 text-base font-black text-stone-900">{t('askMenu')}</h3>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-full bg-stone-100 text-xs font-black text-stone-500 after:absolute after:-inset-2 after:content-['']"
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
          >
            <AnimatedCross size={14} />
          </button>
        </div>
        <p className="mb-3 text-[11px] font-bold text-stone-400">{t('askNote')}</p>
        <textarea
          value={q}
          onChange={(e) => setQ(e.target.value.slice(0, 300))}
          placeholder={t('askPh')}
          aria-label={t('askMenu')}
          rows={2}
          className="w-full resize-none rounded-2xl border border-stone-200 p-3 text-sm outline-none focus:border-teal-600"
        />
        <MorphActionBtn
          onClick={ask}
          busy={asking}
          disabled={!q.trim()}
          busyLabel={t('askThinking')}
          idleLabel={t('askSend')}
          className="mt-2 w-full text-sm"
        />
        {err && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{err}</p>}
        {answer && (
          <div className="mt-3 rounded-2xl bg-[#f5f5f7] p-4">
            <p className="whitespace-pre-wrap text-sm font-semibold leading-relaxed text-stone-700" dir="auto">
              {answer}
            </p>
            {/* سؤال مكونات أو حساسية: المساعد مابيجاوبش، والزبون يسأل الكافيه نفسه */}
            {needsCafe && contact?.kind === 'chat' && (
              <button type="button" onClick={onOpenChat} className={CONTACT_BTN}>
                <AnimIcon name="chat" size={16} />
                <span>{t('contactCafe')}</span>
              </button>
            )}
            {needsCafe && contact?.kind === 'link' && (
              <a
                href={contact.href}
                {...(contact.href.startsWith('tel:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                className={CONTACT_BTN}
              >
                <AnimIcon name={contact.href.startsWith('tel:') ? 'phone' : 'chat'} size={16} />
                <span>{t('contactCafe')}</span>
              </a>
            )}
          </div>
        )}
      </FluidSheet>
    </>
  );
          }
