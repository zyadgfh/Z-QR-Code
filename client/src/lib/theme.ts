import { create } from 'zustand';

/**
 * المظهر المركزي: فاتح / داكن / حسب النظام + ستة ثيمات بأسلوب ميزان (Apple).
 * الاختيار محفوظ على الجهاز نفسه (localStorage)، ومش بيتسجل في قاعدة البيانات.
 * منيو الزبون مش بيتأثر بالثيم: بياخد لون الكافيه نفسه (انظر .tint-scope في index.css).
 */

export type Theme = 'light' | 'dark' | 'system';

export type AppleTheme =
  | 'liquid-glass'
  | 'cupertino-classic'
  | 'titanium-pro'
  | 'emerald-vault'
  | 'midnight-indigo'
  | 'desert-sand';

export const APPLE_THEMES: ReadonlyArray<{
  id: AppleTheme;
  nameAr: string;
  nameEn: string;
  subAr: string;
  subEn: string;
  swatch: string;
}> = [
  { id: 'liquid-glass', nameAr: 'أزرق آبل', nameEn: 'Apple Blue', subAr: 'الافتراضي: رمادي فاتح وأزرق iOS', subEn: 'Default: soft gray and iOS blue', swatch: 'linear-gradient(135deg,#007AFF,#5AC8FA)' },
  { id: 'cupertino-classic', nameAr: 'كوبرتينو', nameEn: 'Cupertino', subAr: 'أبيض صافي وأزرق أغمق', subEn: 'Pure white, deeper blue', swatch: 'linear-gradient(135deg,#0066CC,#3395FF)' },
  { id: 'titanium-pro', nameAr: 'تيتانيوم', nameEn: 'Titanium', subAr: 'رمادي دافي ولمسة دهبي', subEn: 'Warm gray with a gold accent', swatch: 'linear-gradient(135deg,#3A3835,#C59B43)' },
  { id: 'emerald-vault', nameAr: 'زمردي', nameEn: 'Emerald', subAr: 'أخضر هادي', subEn: 'Calm green', swatch: 'linear-gradient(135deg,#047857,#10B981)' },
  { id: 'midnight-indigo', nameAr: 'نيلي', nameEn: 'Indigo', subAr: 'بنفسجي غامق مريح', subEn: 'Deep, easy-on-the-eyes indigo', swatch: 'linear-gradient(135deg,#4338CA,#7C3AED)' },
  { id: 'desert-sand', nameAr: 'رملي', nameEn: 'Sand', subAr: 'بيج دافي وبرتقالي', subEn: 'Warm beige and amber', swatch: 'linear-gradient(135deg,#9A5822,#E08E45)' },
];

const KEY = 'qm-theme';
const APPLE_KEY = 'qm-apple-theme';
const VALID = new Set<string>(APPLE_THEMES.map((t) => t.id));

function resolve(t: Theme): boolean {
  if (t === 'dark') return true;
  if (t === 'light') return false;
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function apply(t: Theme, a: AppleTheme) {
  if (typeof document === 'undefined') return;
  const dark = resolve(t);
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.dataset.appleTheme = a;
  const meta = document.getElementById('app-theme-color') as HTMLMetaElement | null;
  // لون شريط المتصفح = خلفية الثيم الحالية
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || (dark ? '#05070c' : '#f2f2f7');
}

type ThemeState = {
  theme: Theme;
  appleTheme: AppleTheme;
  setTheme: (t: Theme) => void;
  setAppleTheme: (a: AppleTheme) => void;
  init: () => void;
};

export const useTheme = create<ThemeState>((set, get) => ({
  theme: 'system',
  appleTheme: 'liquid-glass',
  setTheme: (t) => {
    try { localStorage.setItem(KEY, t); } catch { /* التخزين غير متاح */ }
    apply(t, get().appleTheme);
    set({ theme: t });
  },
  setAppleTheme: (a) => {
    try { localStorage.setItem(APPLE_KEY, a); } catch { /* التخزين غير متاح */ }
    apply(get().theme, a);
    set({ appleTheme: a });
  },
  init: () => {
    let t: Theme = 'system';
    let a: AppleTheme = 'liquid-glass';
    try {
      const saved = localStorage.getItem(KEY) as Theme | null;
      if (saved === 'light' || saved === 'dark' || saved === 'system') t = saved;
      const savedA = localStorage.getItem(APPLE_KEY);
      if (savedA && VALID.has(savedA)) a = savedA as AppleTheme;
    } catch {
      /* التخزين غير متاح */
    }
    apply(t, a);
    set({ theme: t, appleTheme: a });
    // متابعة تغيّر تفضيل النظام أثناء وضع «حسب النظام»
    if (typeof window !== 'undefined') {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
        if (get().theme === 'system') apply('system', get().appleTheme);
      });
    }
  },
}));
