/**
 * منيو الزبون كتطبيق على الشاشة الرئيسية: بيان باسم المحل + service worker للقشرة.
 *
 * النطاق `/{slug}` مش `/` عن قصد: `sw-push.js` بتاع إشعارات اللوحة متسجل على `/`،
 * وأي worker تاني على نفس النطاق كان هيشيله ويوقف إشعارات الطلبات.
 */

const WORKER = '/sw-menu.js';

/** يركّب بيان المحل والـworker، ويرجّع دالة بتشيل البيان لما الزبون يسيب المنيو */
export function installMenuApp(slug: string): () => void {
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = `/api/public/shops/${encodeURIComponent(slug)}/manifest.webmanifest`;
  document.head.appendChild(link);
  if (import.meta.env.PROD && 'serviceWorker' in navigator) void registerWorker(slug);
  return () => link.remove();
}

async function registerWorker(slug: string) {
  try {
    const reg = await navigator.serviceWorker.register(WORKER, { scope: `/${slug}` });
    const worker = reg.active || reg.waiting || reg.installing;
    // أول زيارة: الملفات اتحملت قبل ما الـworker يشتغل، فبنبعتله أساميها يخزنها
    const loaded = performance.getEntriesByType('resource').map((e) => e.name);
    worker?.postMessage({ type: 'qm-warm', urls: loaded });
  } catch {
    /* المتصفح مانع: المنيو شغال عادي من غير تثبيت */
  }
}
