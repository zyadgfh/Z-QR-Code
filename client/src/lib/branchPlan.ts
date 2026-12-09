/** Branch packages: 1 branch = base price, 2 and 3 have their own prices, more = through support. */
export type BranchPlan = {
  branch_limit: number;
  branches_used: number;
  can_add_branch: boolean;
  monthly_price: number | null;
  prices: Record<string, number>;
  self_serve_max: number;
  support_whatsapp: string;
};

export function tierLabel(n: number, lang: 'ar' | 'en'): string {
  if (lang === 'en') return n === 1 ? '1 branch' : `${n} branches`;
  if (n === 1) return 'فرع واحد';
  if (n === 2) return 'فرعين';
  if (n <= 10) return `${n} فروع`;
  return `${n} فرع`;
}

export function supportLink(plan: Pick<BranchPlan, 'support_whatsapp'> | null, lang: 'ar' | 'en'): string {
  // الرقم بييجي من إعدادات المنصة فقط — مفيش رقم ثابت في الكود
  const phone = (plan?.support_whatsapp || '').replace(/\D/g, '');
  if (!phone) return '';
  const text = lang === 'ar' ? 'السلام عليكم، عايز باقة لأكتر من 3 فروع للكافيه بتاعي' : 'Hi, I need a package for more than 3 branches';
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

/** BranchesCard asks the payment card to preselect a package and scroll to it */
export const CHOOSE_TIER_EVENT = 'qm:choose-branch-tier';
