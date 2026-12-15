/**
 * Design tokens ported from `client/src/index.css` (the ميزان paper direction).
 * The Flutter `apple_tokens.dart` file is an older revision and is deliberately
 * not the source here.
 */

export type ColorSchemeName = 'light' | 'dark';

export interface Tokens {
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
  text: string;
  text2: string;
  textMuted: string;
  border: string;
  separator: string;
  tint: string;
  onTint: string;
  price: string;
  brass: string;
  glassBg: string;
  glassFloatBg: string;
  glassBorder: string;
  /** accent derivations computed from `tint`, mirroring the CSS color-mix rules */
  accentStrong: string;
  accentText: string;
  accentSoft: string;
  accentSofter: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  sky: string;
  skySoft: string;
  shadow: ShadowToken;
  radiusCard: number;
  radiusSheet: number;
  radiusControl: number;
  radiusIcon: number;
  hairline: number;
  /** semantic chip/surface palette used across the app */
  chart1: string;
  chart2: string;
  chart3: string;
  chart4: string;
  chart5: string;
  isDark: boolean;
}

export interface ShadowToken {
  color: string;
  offsetY: number;
  offsetX: number;
  radius: number;
  opacity: number;
  elevation: number;
}

/** neutral ramp remapped from Tailwind stone, exactly as the web client does */
export const neutral = {
  50: '#fcf8f1',
  100: '#f7f2e9',
  200: '#e7ded0',
  300: '#d8ccb9',
  400: '#a79c8c',
  500: '#7b7266',
  600: '#5a5348',
  700: '#423d34',
  800: '#2c2822',
  900: '#221e19',
  950: '#121110',
} as const;

export const semantic = {
  success: '#16A34A',
  warning: '#F59E0B',
  danger: '#DC2626',
  sky: '#0EA5E9',
} as const;

export const chartAccents = ['#34c759', '#ff9f0a', '#ff453a', '#5e5ce6'] as const;

// --- color math -------------------------------------------------------------

export function parseHex(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const value = Number.parseInt(full.slice(0, 6), 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

export function toHex({ r, g, b }: { r: number; g: number; b: number }): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Linear-space mix:  `color-mix(in oklab, a p%, b)` approximated by mixing in
 * sRGB with a gamma-aware ratio. p is 0..1 where 1 returns `a`.
 */
export function mix(a: string, b: string, pA: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  const w = Math.max(0, Math.min(1, pA));
  return toHex({
    r: ca.r * w + cb.r * (1 - w),
    g: ca.g * w + cb.g * (1 - w),
    b: ca.b * w + cb.b * (1 - w),
  });
}

export function alpha(color: string, opacity: number): string {
  const { r, g, b } = parseHex(color);
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.max(
    0,
    Math.min(1, opacity),
  )})`;
}

// --- token objects ----------------------------------------------------------

export function tokensFor(scheme: ColorSchemeName, brandTint?: string): Tokens {
  if (scheme === 'light') {
    const tint = brandTint ?? '#007aff';
    return {
      bg: '#f7f2e9',
      surface: '#fcf8f1',
      surface2: '#f2ebdf',
      surface3: '#e9e0d1',
      text: '#221e19',
      text2: 'rgba(34, 30, 25, 0.8)',
      textMuted: 'rgba(34, 30, 25, 0.64)',
      border: '#e7ded0',
      separator: '#e7ded0',
      tint,
      onTint: '#ffffff',
      price: '#9a6b3f',
      brass: '#9a6b3f',
      glassBg: 'rgba(251, 247, 239, 0.78)',
      glassFloatBg: 'rgba(251, 247, 239, 0.9)',
      glassBorder: 'rgba(27, 23, 18, 0.08)',
      accentStrong: mix(tint, '#000000', 0.86),
      accentText: mix(tint, '#000000', 0.88),
      accentSoft: alpha(tint, 0.11),
      accentSofter: alpha(tint, 0.06),
      danger: semantic.danger,
      dangerSoft: alpha(semantic.danger, 0.12),
      success: semantic.success,
      successSoft: alpha(semantic.success, 0.12),
      warning: semantic.warning,
      warningSoft: alpha(semantic.warning, 0.14),
      sky: semantic.sky,
      skySoft: alpha(semantic.sky, 0.13),
      shadow: {
        color: '#3e2f1a',
        offsetX: 0,
        offsetY: 10,
        radius: 28,
        opacity: 0.07,
        elevation: 3,
      },
      radiusCard: 20,
      radiusSheet: 28,
      radiusControl: 16,
      radiusIcon: 9,
      hairline: 0.5,
      chart1: tint,
      chart2: chartAccents[0],
      chart3: chartAccents[1],
      chart4: chartAccents[2],
      chart5: chartAccents[3],
      isDark: false,
    };
  }

  const tint = brandTint ?? '#0a84ff';
  return {
    bg: '#121110',
    surface: '#2a2724',
    surface2: '#1a1817',
    surface3: '#34302c',
    text: '#f3ede2',
    text2: 'rgba(243, 237, 226, 0.78)',
    textMuted: 'rgba(243, 237, 226, 0.52)',
    border: 'rgba(243, 237, 226, 0.07)',
    separator: 'rgba(243, 237, 226, 0.08)',
    tint,
    onTint: '#ffffff',
    price: '#c7a265',
    brass: '#c7a265',
    glassBg: 'rgba(25, 21, 18, 0.72)',
    glassFloatBg: 'rgba(36, 31, 26, 0.84)',
    glassBorder: 'rgba(255, 255, 255, 0.06)',
    accentStrong: mix(tint, '#ffffff', 0.7),
    accentText: mix(tint, '#ffffff', 0.72),
    accentSoft: alpha(tint, 0.18),
    accentSofter: alpha(tint, 0.1),
    danger: '#ff453a',
    dangerSoft: 'rgba(239, 68, 68, 0.14)',
    success: '#34c759',
    successSoft: 'rgba(34, 197, 94, 0.14)',
    warning: '#ff9f0a',
    warningSoft: 'rgba(245, 158, 11, 0.12)',
    sky: '#64d2ff',
    skySoft: 'rgba(14, 165, 233, 0.14)',
    shadow: {
      color: '#000000',
      offsetX: 0,
      offsetY: 10,
      radius: 30,
      opacity: 0.45,
      elevation: 3,
    },
    radiusCard: 20,
    radiusSheet: 28,
    radiusControl: 16,
    radiusIcon: 9,
    hairline: 0.5,
    chart1: tint,
    chart2: chartAccents[0],
    chart3: chartAccents[1],
    chart4: chartAccents[2],
    chart5: chartAccents[3],
    isDark: true,
  };
}

/** Font family names registered with expo-font at startup. */
export const fonts = {
  regular: 'IBMPlexSansArabic_400Regular',
  medium: 'IBMPlexSansArabic_500Medium',
  semibold: 'IBMPlexSansArabic_600SemiBold',
  bold: 'IBMPlexSansArabic_700Bold',
  display: 'NotoNaskhArabic_700Bold',
  displayFallback: 'IBMPlexSansArabic_700Bold',
} as const;

export const motion = {
  easeApple: 'cubic-bezier(0.28, 0.11, 0.32, 1)',
  fast: 180,
  base: 240,
  slow: 320,
  pressScale: 0.97,
} as const;
