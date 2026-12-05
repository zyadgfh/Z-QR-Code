import type React from 'react';

/**
 * لون الكافيه في صفحات الزبون. المنيو بيحفظه للجلسة عشان السلة وصفحة متابعة الطلب
 * ياخدوا نفس اللون من غير طلب زيادة للسيرفر.
 */
const KEY = (slug: string) => `qm-brand:${slug}`;
const HEX = /^#[0-9a-f]{3,8}$/i;

export function rememberBrand(slug: string, color?: string | null) {
  try {
    if (color && HEX.test(color)) sessionStorage.setItem(KEY(slug), color);
    else sessionStorage.removeItem(KEY(slug));
  } catch {
    /* التخزين غير متاح */
  }
}

export function brandStyle(slug: string, color?: string | null): React.CSSProperties | undefined {
  let c = color && HEX.test(color) ? color : null;
  if (!c) {
    try { c = sessionStorage.getItem(KEY(slug)); } catch { c = null; }
  }
  return c ? ({ ['--brand' as string]: c } as React.CSSProperties) : undefined;
}
