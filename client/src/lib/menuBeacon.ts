import { api } from './api';
import { deviceId } from './clientSession';

/**
 * إشارتين صغيرتين من منيو الزبون للوحة المالك: «المنيو اتفتح» و«زيارة على ترابيزة».
 * فشلهم مايظهرش للزبون أبدًا، ومابيوقفش المنيو.
 */

/** الرجوع للمنيو من السلة أو صفحة الطلب مش فتحة جديدة؛ بعد نص ساعة بيتحسب فتحة */
const REOPEN_MS = 30 * 60_000;
const lastOpen = new Map<string, number>();

/** `scan` = الرابط فيه رقم ترابيزة، يعني جاي من كود QR */
export function recordMenuOpen(slug: string, scan: boolean) {
  const now = Date.now();
  if (now - (lastOpen.get(slug) || 0) < REOPEN_MS) return;
  lastOpen.set(slug, now);
  api(`/api/public/shops/${encodeURIComponent(slug)}/menu-views`, { method: 'POST', body: { scan }, clientToken: deviceId() }).catch(() => {});
}

export function recordVisit(slug: string, visit: { table: string; branchId?: string | null; sessionId?: string | null }) {
  api(`/api/public/shops/${encodeURIComponent(slug)}/visits`, {
    method: 'POST',
    body: { table: visit.table, branch_id: visit.branchId || undefined, session_id: visit.sessionId || undefined },
    clientToken: deviceId(),
  }).catch(() => {});
}
