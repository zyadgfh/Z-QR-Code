import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  Armchair,
  ArrowRight,
  ArrowUp,
  Ban,
  BarChart3,
  House,
  Bell,
  BellOff,
  Bike,
  Bot,
  Building2,
  CakeSlice,
  Calendar,
  Camera,
  ChefHat,
  ChevronDown,
  Circle,
  ClipboardList,
  Clock,
  Coffee,
  Coins,
  ConciergeBell,
  Contrast,
  Copy,
  CreditCard,
  CupSoda,
  Database,
  Download,
  Eye,
  FileText,
  Flame,
  FolderOpen,
  Footprints,
  Gift,
  Globe,
  Handshake,
  Heart,
  Hourglass,
  Image,
  Inbox,
  Info,
  KeyRound,
  Laptop,
  Layers,
  Lock,
  Map,
  MapPin,
  MessageCircle,
  Monitor,
  Moon,
  Package,
  Palette,
  Pencil,
  Phone,
  Pizza,
  Plus,
  Printer,
  QrCode,
  Radio,
  Receipt,
  RefreshCw,
  Rocket,
  RotateCcw,
  Sandwich,
  Scale,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingBasket,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Store,
  Sun,
  Sunset,
  Tag,
  Terminal,
  Timer,
  Trash2,
  Trophy,
  Truck,
  Unlock,
  Upload,
  User,
  UserPlus,
  Users,
  Utensils,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

const APPLE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/**
 * علامة التحقق المرسومة حركيًا بأسلوب Apple SF Symbols (Draw-On Stroke + Spring Overshoot)
 * تحلّ محل جميع رموز الإيموجي النصية للتحقق والإتمام والاحتفال.
 */
export interface AnimatedCheckProps {
  /** نمط العرض: خط مرسوم، شارة دائرية، شارة احتفال شعاعية، أو مربع قائمة تفاعلي */
  variant?: 'stroke' | 'badge' | 'celebrate' | 'checkbox';
  /** حالة التفعيل (تُستخدم مع نمط checkbox أو لإعادة تشغيل الحركة) */
  checked?: boolean;
  /** الحجم بالبكسل */
  size?: number;
  /** اللون الدلالي للشارة */
  tone?: 'teal' | 'emerald' | 'white' | 'current';
  className?: string;
}

export function AnimatedCheck({
  variant = 'stroke',
  checked = true,
  size = 18,
  tone = 'current',
  className = '',
}: AnimatedCheckProps) {
  const reduce = useReducedMotion();

  if (variant === 'checkbox') {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-[6px] border transition-colors duration-200 ${
          checked
            ? 'border-teal-600 bg-teal-600 text-white dark:border-teal-400'
            : 'border-stone-300 bg-white/70 dark:border-stone-600 dark:bg-stone-800/60'
        } ${className}`}
      >
        {checked && (
          <svg viewBox="0 0 24 24" fill="none" className="h-[72%] w-[72%]">
            <motion.path
              d="M5 12.6L9.6 17.2L19 7.4"
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={reduce ? false : { pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: reduce ? 0 : 0.28, ease: APPLE_EASE }}
            />
          </svg>
        )}
      </span>
    );
  }

  if (variant === 'stroke') {
    const strokeColor =
      tone === 'teal'
        ? 'text-teal-700 dark:text-teal-300'
        : tone === 'emerald'
          ? 'text-emerald-600 dark:text-emerald-400'
          : tone === 'white'
            ? 'text-white'
            : '';

    return (
      <motion.svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={`inline-block shrink-0 align-[-0.16em] ${strokeColor} ${className}`}
        initial={reduce ? false : { scale: 0.82, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 460, damping: 24 }}
      >
        <motion.path
          d="M4.5 12.6L9.4 17.5L19.5 6.8"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: checked ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : 0.3, ease: APPLE_EASE }}
        />
      </motion.svg>
    );
  }

  // badge & celebrate variants
  const badgeBg =
    tone === 'emerald'
      ? 'bg-emerald-500 text-white shadow-emerald-500/25'
      : tone === 'white'
        ? 'bg-white/20 text-white ring-1 ring-white/35 backdrop-blur-sm'
        : 'bg-teal-600 text-white shadow-teal-600/25 dark:bg-teal-400 dark:text-stone-950';

  const rays = [0, 60, 120, 180, 240, 300];

  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`relative inline-flex shrink-0 items-center justify-center align-middle ${className}`}
    >
      {!reduce && (
        <motion.span
          className={`pointer-events-none absolute inset-0 rounded-full ${
            tone === 'emerald'
              ? 'bg-emerald-400/35'
              : tone === 'white'
                ? 'bg-white/35'
                : 'bg-teal-400/35'
          }`}
          initial={{ scale: 0.72, opacity: 0.6 }}
          animate={{ scale: 1.48, opacity: 0 }}
          transition={{ duration: 0.58, ease: APPLE_EASE }}
        />
      )}

      {variant === 'celebrate' &&
        !reduce &&
        rays.map((deg) => (
          <motion.span
            key={deg}
            style={{ transform: `rotate(${deg}deg)` }}
            className="pointer-events-none absolute inset-0 flex items-start justify-center"
            initial={{ opacity: 0.9 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.62, ease: APPLE_EASE }}
          >
            <motion.span
              className={`block h-1.5 w-0.5 rounded-full ${
                tone === 'white' ? 'bg-white' : 'bg-teal-500 dark:bg-teal-300'
              }`}
              initial={{ y: 2, scaleY: 0.4 }}
              animate={{ y: -Math.max(5, size * 0.24), scaleY: 1.15 }}
              transition={{ duration: 0.52, ease: APPLE_EASE }}
            />
          </motion.span>
        ))}

      <motion.span
        className={`relative flex h-full w-full items-center justify-center rounded-full shadow-sm ${badgeBg}`}
        initial={reduce ? false : { scale: 0.68, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 430, damping: 20 }}
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-[58%] w-[58%]">
          <motion.path
            d="M5 12.6L9.6 17.2L19 7.4"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduce ? 0 : 0.34, delay: reduce ? 0 : 0.06, ease: APPLE_EASE }}
          />
        </svg>
      </motion.span>
    </span>
  );
}

/** أيقونة الإغلاق / الحذف المتجهية السلسة (بدل رموز الضرب النصية) */
export function AnimatedCross({
  size = 15,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`inline-block shrink-0 align-[-0.14em] ${className}`}
      whileHover={reduce ? undefined : { rotate: 90, scale: 1.08 }}
      whileTap={reduce ? undefined : { scale: 0.9 }}
      transition={{ type: 'spring', stiffness: 460, damping: 24 }}
    >
      <path
        d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5"
        stroke="currentColor"
        strokeWidth={2.3}
        strokeLinecap="round"
      />
    </motion.svg>
  );
}

/** نجمة التقييم والولاء الهندسية بنبضة زنبركية مدروسة */
export function AnimatedStar({
  size = 15,
  filled = true,
  className = '',
}: {
  size?: number;
  filled?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      className={`inline-block shrink-0 align-[-0.15em] ${className}`}
      initial={reduce ? false : { scale: 0.78, rotate: -10, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      whileHover={reduce ? undefined : { scale: 1.15, rotate: 8 }}
      transition={{ type: 'spring', stiffness: 440, damping: 20 }}
    >
      <path
        d="M12 2.75l2.82 5.71 6.3.92-4.56 4.44 1.08 6.28L12 17.13l-5.64 2.97 1.08-6.28-4.56-4.44 6.3-.92L12 2.75z"
        stroke="currentColor"
        strokeWidth={filled ? 1.2 : 2}
        strokeLinejoin="round"
      />
    </motion.svg>
  );
}

/** مؤشر نبض حيّ ناعم لحالات الطابور والطلبات الجديدة (بدل الدوائر النصية الملونة) */
export function LivePulseDot({
  tone = 'red',
  size = 10,
  className = '',
}: {
  tone?: 'red' | 'amber' | 'sky' | 'emerald' | 'teal';
  size?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const palette: Record<string, { core: string; ring: string }> = {
    red: { core: 'bg-red-500', ring: 'bg-red-400/55' },
    amber: { core: 'bg-amber-500', ring: 'bg-amber-400/55' },
    sky: { core: 'bg-sky-500', ring: 'bg-sky-400/55' },
    emerald: { core: 'bg-emerald-500', ring: 'bg-emerald-400/55' },
    teal: { core: 'bg-teal-500', ring: 'bg-teal-400/55' },
  };
  const colors = palette[tone] || palette.teal;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`relative inline-flex shrink-0 items-center justify-center align-middle ${className}`}
    >
      {!reduce && (
        <motion.span
          className={`absolute inset-0 rounded-full ${colors.ring}`}
          animate={{ scale: [1, 2.05], opacity: [0.65, 0] }}
          transition={{ duration: 1.75, repeat: Infinity, ease: 'easeOut' }}
        />
      )}
      <span className={`relative h-full w-full rounded-full ${colors.core}`} />
    </span>
  );
}

export type SocialPlatform =
  | 'whatsapp'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'twitter'
  | 'youtube'
  | 'snapchat'
  | 'website'
  | 'maps';

/** أيقونات الشبكات الاجتماعية والخرائط المتجهية النظيفة */
export function SocialBrandIcon({
  platform,
  size = 16,
  className = '',
}: {
  platform: SocialPlatform;
  size?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const wrap = (svg: React.ReactNode) => (
    <motion.span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center align-[-0.15em] ${className}`}
      whileHover={reduce ? undefined : { scale: 1.12, y: -1 }}
      transition={{ type: 'spring', stiffness: 450, damping: 22 }}
    >
      {svg}
    </motion.span>
  );

  switch (platform) {
    case 'whatsapp':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L4 20l1.2-4.2A8.5 8.5 0 1 1 21 11.5Z" />
          <path d="M9.4 9.2c.2-.4.5-.5.8-.5h.5c.2 0 .4.1.5.4l.6 1.4c.1.2 0 .5-.1.7l-.5.6c.5.9 1.3 1.7 2.2 2.2l.6-.5c.2-.1.5-.2.7-.1l1.4.6c.3.1.4.3.4.5v.5c0 .4-.2.7-.6.9-.5.3-1.3.4-2.3.1-2.2-.7-4.4-2.8-5.1-5-.3-.9-.1-1.7.4-1.8Z" />
        </svg>,
      );
    case 'instagram':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
        </svg>,
      );
    case 'facebook':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 3h-3a5 5 0 0 0-5 5v3H6v4h3v6h4v-6h3l1-4h-4V8a1 1 0 0 1 1-1h3V3Z" />
        </svg>,
      );
    case 'tiktok':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
        </svg>,
      );
    case 'twitter':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 4l16 16M20 4 4 20" />
        </svg>,
      );
    case 'youtube':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="5" width="20" height="14" rx="4" />
          <polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none" />
        </svg>,
      );
    case 'snapchat':
      return wrap(
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4c-3 0-5 2.2-5 5.4v2.1l-1.6.7c-.5.2-.5.9 0 1.1l1.8.7c-.4 1.4-1.5 2.4-3.2 2.8.7 1 2.2 1.5 3.6 1.5.9 0 1.6.7 2.4.7h4c.8 0 1.5-.7 2.4-.7 1.4 0 2.9-.5 3.6-1.5-1.7-.4-2.8-1.4-3.2-2.8l1.8-.7c.5-.2.5-.9 0-1.1L17 11.5V9.4C17 6.2 15 4 12 4Z" />
        </svg>,
      );
    case 'maps':
      return wrap(<Map size={size} strokeWidth={2} />);
    default:
      return wrap(<Globe size={size} strokeWidth={2} />);
  }
}

type MotionKind = 'pop' | 'ring' | 'bounce' | 'glide' | 'celestial' | 'pulse';

interface IconSpec {
  icon: LucideIcon;
  motion: MotionKind;
  rtlFlip?: boolean;
}

const REGISTRY = {
  home: { icon: House, motion: 'glide' },
  settings: { icon: Settings, motion: 'celestial' },
  sliders: { icon: SlidersHorizontal, motion: 'pop' },
  'user-plus': { icon: UserPlus, motion: 'pop' },
  user: { icon: User, motion: 'pop' },
  users: { icon: Users, motion: 'pop' },
  key: { icon: KeyRound, motion: 'ring' },
  shield: { icon: ShieldCheck, motion: 'pop' },
  lock: { icon: Lock, motion: 'pop' },
  unlock: { icon: Unlock, motion: 'pop' },
  pencil: { icon: Pencil, motion: 'pop' },
  trash: { icon: Trash2, motion: 'ring' },
  tag: { icon: Tag, motion: 'pop' },
  building: { icon: Building2, motion: 'pop' },
  store: { icon: Store, motion: 'pop' },
  'credit-card': { icon: CreditCard, motion: 'pop' },
  wallet: { icon: Wallet, motion: 'pop' },
  coins: { icon: Coins, motion: 'bounce' },
  archive: { icon: Archive, motion: 'pop' },
  restore: { icon: RotateCcw, motion: 'celestial' },
  scroll: { icon: ScrollText, motion: 'pop' },
  database: { icon: Database, motion: 'pop' },
  chat: { icon: MessageCircle, motion: 'bounce' },
  monitor: { icon: Monitor, motion: 'pop' },
  smartphone: { icon: Smartphone, motion: 'pop' },
  laptop: { icon: Laptop, motion: 'pop' },
  terminal: { icon: Terminal, motion: 'pop' },
  bell: { icon: Bell, motion: 'ring' },
  'bell-off': { icon: BellOff, motion: 'pop' },
  waiter: { icon: ConciergeBell, motion: 'ring' },
  footprints: { icon: Footprints, motion: 'glide', rtlFlip: true },
  receipt: { icon: Receipt, motion: 'pop' },
  printer: { icon: Printer, motion: 'pop' },
  qr: { icon: QrCode, motion: 'pop' },
  camera: { icon: Camera, motion: 'pop' },
  sparkles: { icon: Sparkles, motion: 'celestial' },
  gift: { icon: Gift, motion: 'bounce' },
  trophy: { icon: Trophy, motion: 'bounce' },
  heart: { icon: Heart, motion: 'pulse' },
  sun: { icon: Sun, motion: 'celestial' },
  moon: { icon: Moon, motion: 'celestial' },
  sunset: { icon: Sunset, motion: 'celestial' },
  globe: { icon: Globe, motion: 'pop' },
  map: { icon: Map, motion: 'pop' },
  'map-pin': { icon: MapPin, motion: 'bounce' },
  palette: { icon: Palette, motion: 'pop' },
  clock: { icon: Clock, motion: 'celestial' },
  timer: { icon: Timer, motion: 'pulse' },
  hourglass: { icon: Hourglass, motion: 'celestial' },
  delivery: { icon: Bike, motion: 'glide', rtlFlip: true },
  truck: { icon: Truck, motion: 'glide', rtlFlip: true },
  takeaway: { icon: ShoppingBag, motion: 'bounce' },
  cart: { icon: ShoppingCart, motion: 'bounce' },
  basket: { icon: ShoppingBasket, motion: 'bounce' },
  utensils: { icon: Utensils, motion: 'pop' },
  'utensils-crossed': { icon: UtensilsCrossed, motion: 'pop' },
  chef: { icon: ChefHat, motion: 'bounce' },
  coffee: { icon: Coffee, motion: 'pulse' },
  drink: { icon: CupSoda, motion: 'bounce' },
  cake: { icon: CakeSlice, motion: 'pop' },
  pizza: { icon: Pizza, motion: 'pop' },
  burger: { icon: Sandwich, motion: 'pop' },
  flame: { icon: Flame, motion: 'pulse' },
  scale: { icon: Scale, motion: 'pop' },
  package: { icon: Package, motion: 'pop' },
  rocket: { icon: Rocket, motion: 'bounce' },
  upload: { icon: Upload, motion: 'bounce' },
  download: { icon: Download, motion: 'bounce' },
  folder: { icon: FolderOpen, motion: 'pop' },
  file: { icon: FileText, motion: 'pop' },
  eye: { icon: Eye, motion: 'pop' },
  image: { icon: Image, motion: 'pop' },
  menu: { icon: ClipboardList, motion: 'pop' },
  chart: { icon: BarChart3, motion: 'pop' },
  calendar: { icon: Calendar, motion: 'pop' },
  layers: { icon: Layers, motion: 'pop' },
  radio: { icon: Radio, motion: 'pulse' },
  phone: { icon: Phone, motion: 'ring' },
  table: { icon: Armchair, motion: 'pop' },
  inbox: { icon: Inbox, motion: 'pop' },
  ban: { icon: Ban, motion: 'pop' },
  bot: { icon: Bot, motion: 'bounce' },
  handshake: { icon: Handshake, motion: 'pop' },
  'arrow-right': { icon: ArrowRight, motion: 'glide', rtlFlip: true },
  'arrow-up': { icon: ArrowUp, motion: 'bounce' },
  'chevron-down': { icon: ChevronDown, motion: 'pop' },
  plus: { icon: Plus, motion: 'pop' },
  copy: { icon: Copy, motion: 'pop' },
  refresh: { icon: RefreshCw, motion: 'celestial' },
  circle: { icon: Circle, motion: 'pop' },
  contrast: { icon: Contrast, motion: 'pop' },
  send: { icon: Send, motion: 'glide', rtlFlip: true },
  warning: { icon: AlertTriangle, motion: 'ring' },
  info: { icon: Info, motion: 'pop' },
} satisfies Record<string, IconSpec>;

export type AnimIconName = keyof typeof REGISTRY;

export function isAnimIconName(v: unknown): v is AnimIconName {
  return typeof v === 'string' && v in REGISTRY;
}

export interface AnimIconProps {
  name: AnimIconName;
  size?: number;
  strokeWidth?: number;
  /** نبض حي مستمر لحالات الانتظار والتحضير النشطة */
  live?: boolean;
  className?: string;
}

/**
 * مكوّن الأيقونة الحركية الموحّد للمنصة (أسلوب SF Symbols 6)
 * يمنح كل أيقونة دخولاً متزنًا واستجابة لمسية فيزيائية عند التفاعل مع احترام تقليل الحركة.
 */
export function AnimIcon({
  name,
  size = 16,
  strokeWidth = 2,
  live = false,
  className = '',
}: AnimIconProps) {
  const reduce = useReducedMotion();
  const spec: IconSpec = REGISTRY[name];
  const IconComp = spec.icon;

  const initial = reduce
    ? false
    : spec.motion === 'celestial'
      ? { scale: 0.8, rotate: -24, opacity: 0 }
      : spec.motion === 'glide'
        ? { x: -4, opacity: 0 }
        : spec.motion === 'bounce'
          ? { y: 3, scale: 0.86, opacity: 0 }
          : { scale: 0.85, opacity: 0 };

  const animate =
    live && !reduce
      ? spec.motion === 'ring'
        ? { scale: 1, opacity: 1, rotate: [0, -11, 10, -6, 3, 0] }
        : { scale: [1, 1.09, 1], opacity: 1, y: 0, x: 0, rotate: 0 }
      : { scale: 1, opacity: 1, x: 0, y: 0, rotate: 0 };

  const hover = reduce
    ? undefined
    : spec.motion === 'ring'
      ? { rotate: [0, -14, 12, -7, 0], transition: { duration: 0.42 } }
      : spec.motion === 'celestial'
        ? { rotate: 22, scale: 1.1 }
        : spec.motion === 'glide'
          ? { x: 2.5, scale: 1.06 }
          : spec.motion === 'bounce'
            ? { y: -2, scale: 1.09 }
            : { scale: 1.09 };

  return (
    <motion.span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center align-[-0.16em] ${
        spec.rtlFlip ? 'rtl:-scale-x-100' : ''
      } ${className}`}
      initial={initial}
      animate={animate}
      whileHover={hover}
      transition={
        live && !reduce
          ? { duration: 2.1, repeat: Infinity, repeatDelay: 1.2, ease: 'easeInOut' }
          : { type: 'spring', stiffness: 440, damping: 24 }
      }
    >
      <IconComp size={size} strokeWidth={strokeWidth} />
    </motion.span>
  );
}

/** أيقونات الفئات الذكية لقائمة الطعام بدل مصفوفة الإيموجي التقليدية */
export const CATEGORY_ICON_CYCLE: AnimIconName[] = [
  'utensils',
  'coffee',
  'drink',
  'cake',
  'burger',
  'pizza',
  'sparkles',
  'flame',
];
