/*
 * Service Worker منيو الزبون (نطاقه /{slug} بس). بيخزن قشرة التطبيق عشان تفتح بسرعة وأوفلاين.
 *
 * القاعدة: اللي في القايمة البيضا هو بس اللي بيتخزن. أي طلب تاني — وأولهم كل /api/ —
 * الـworker مابيلمسوش أصلًا، فالمنيو والأسعار والطلبات دايمًا من الخادم. مفيش نسخة
 * قديمة بتتعرض لو النت فاصل: الواجهة بتقول إن النت فاصل.
 */
const CACHE = 'qm-menu-shell-v1';
const PREFIX = 'qm-menu-shell-';
const MAX_ASSETS = 150;
/**
 * القشرة ملف المنصة الثابت، مش صفحة المحل: صفحة /{slug} ممكن الخادم يحط فيها نص المنيو
 * بأسعاره للزواحف، ودي ماينفعش تتخزن.
 */
const SHELL = '/index.html';

/** ملفات اسمها فيه بصمة محتواها، أو ثابتة: آمنة للتخزين */
function isAsset(url) {
  return url.origin === self.location.origin
    && !url.search
    && (/^\/assets\/[^/]+\.(?:js|css|woff2?|svg|png|webp)$/.test(url.pathname)
      || /^\/fonts\/[^/]+\.woff2$/.test(url.pathname)
      || /^\/icons\/[^/]+\.png$/.test(url.pathname)
      || url.pathname === '/favicon.svg');
}

const isHtml = (res) => /^text\/html/i.test(res.headers.get('content-type') || '');

/** الـrewrite بيرجّع index.html لأي مسار ناقص، فملف JS ناقص ممكن ييجي HTML بـ200 */
const storable = (res) => res.ok && res.type === 'basic' && !res.redirected && !isHtml(res);

async function store(cache, key, res) {
  await cache.put(key, res);
  const assets = (await cache.keys()).filter((r) => isAsset(new URL(r.url)));
  await Promise.all(assets.slice(0, Math.max(0, assets.length - MAX_ASSETS)).map((r) => cache.delete(r)));
}

async function addAssets(urls) {
  const cache = await caches.open(CACHE);
  await Promise.all(urls.map(async (raw) => {
    try {
      const url = new URL(raw, self.location.origin);
      if (!isAsset(url) || (await cache.match(url.href))) return;
      const res = await fetch(url.href);
      if (storable(res)) await store(cache, url.href, res);
    } catch (e) {
      /* ملف واحد مايوقفش الباقي */
    }
  }));
}

/** يجيب القشرة الحالية ويخزنها هي والملفات المكتوبة جواها */
async function refreshShell() {
  const res = await fetch(SHELL, { cache: 'no-cache' });
  if (!res.ok || res.type !== 'basic' || res.redirected || !isHtml(res)) return;
  const html = await res.clone().text();
  const cache = await caches.open(CACHE);
  await cache.put(SHELL, res);
  await addAssets([...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]));
}

self.addEventListener('install', (event) => {
  event.waitUntil(refreshShell().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'qm-warm' && Array.isArray(data.urls)) event.waitUntil(addAssets(data.urls.slice(0, MAX_ASSETS)));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate' && url.origin === self.location.origin && !url.pathname.startsWith('/api/')) {
    event.respondWith((async () => {
      try {
        const res = await fetch(request);
        event.waitUntil(refreshShell().catch(() => {}));
        return res;
      } catch (err) {
        const cached = await (await caches.open(CACHE)).match(SHELL);
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }

  if (!isAsset(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(url.href);
    if (hit) return hit;
    const res = await fetch(request);
    if (storable(res)) event.waitUntil(store(cache, url.href, res.clone()).catch(() => {}));
    return res;
  })());
});
