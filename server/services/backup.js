'use strict';

/**
 * النسخ الاحتياطي والاسترجاع — ملف واحد لكل محل، محفوظ في درايف صاحبه.
 *
 * المبدأ: الكافيه يملك بياناته. النسخة بتتبني من نفس مصادر التصدير اليدوي
 * (exportShop) وبتزوّد عليها الصور (اللي مش موجودة في التصدير القديم) ونسخة
 * الإعدادات، وبتتحفظ gzip في درايف المالك نفسه تحت مجلد واحد باسم ثابت.
 *
 * الاسترجاع: الوضع الافتراضي محل جديد بحساب مالك جديد (مفيش لمس لبيانات حية)،
 * ووضع تاني محدود جدًا: استرجاع الكتالوج فقط لنفس المحل بتأكيد صريح باسم المحل.
 * الطلبات والمال والولاء مش بتترجع في الوضع التاني أبدًا.
 */

const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { HttpError } = require('../lib/errors');
const { asStr, asInt, isSlug, asImageUrl } = require('../lib/validate');
const tokenVault = require('../lib/tokenVault');
const drive = require('./googleDrive');

const SCHEMA = 'z-qr-code-backup-1';
const FOLDER_NAME = 'Z-QR Menu backups';
const FILE_PREFIX = 'z-qr-menu-backup';
const MAX_BACKUP_BYTES = 40 * 1024 * 1024; // سقف الملف بعد gzip
const MAX_ORDERS = 5000;
const CONNECTIONS = 'backup_connections';

// حقول هوية/دفع/أسرار مش بتترجع من النسخة — المحل الجديد بياخد هويته الجديدة
const SHOP_DENY = new Set([
  'id',
  'slug',
  'owner_email',
  'plan',
  'paid_until',
  'trial_ends_at',
  'locked',
  'custom_price',
  'branch_limit',
  'created_at',
  'updated_at',
  'archived',
  'notify_telegram_chat_id',
  'notify_telegram_verified',
]);

function isSecretKey(key) {
  return /(^|_)(hash|secret|token|key)($|_)/i.test(String(key));
}

function cleanShopDoc(shop) {
  const out = {};
  for (const [k, v] of Object.entries(shop || {})) {
    if (SHOP_DENY.has(k) || isSecretKey(k)) continue;
    out[k] = v;
  }
  return out;
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
}

// ---------- الصور ----------

/** يقرأ صورة من المخزن حسب شكل الرابط: /api/files/<id> (ذاكرة) أو /api/public/images/<key> (Firestore) */
async function readImageByUrl(db, url) {
  const s = String(url || '');
  let m = /^\/api\/public\/images\/([A-Za-z0-9_-]{8,80})$/.exec(s);
  if (m && typeof db.getPublicImage === 'function') {
    const out = await db.getPublicImage(m[1]);
    return out ? { buffer: out.buffer, mime: out.mime || 'image/jpeg' } : null;
  }
  m = /^\/api\/files\/([A-Za-z0-9]+)$/.exec(s);
  if (m && typeof db.getImage === 'function') {
    const out = db.getImage(m[1]);
    return out ? { buffer: out.buffer, mime: out.mime || 'image/jpeg' } : null;
  }
  return null; // روابط خارجية (Storage) بتتسجل زي ما هي — مش بننزّلها من الشبكة
}

function itemImageUrls(items = []) {
  const urls = new Set();
  for (const it of items) {
    const u = typeof it.photo_url === 'string' ? it.photo_url : '';
    if (u) urls.add(u);
  }
  return [...urls];
}

// ---------- بناء النسخة ----------

async function buildBackup(db, shopId) {
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const cols = ['categories', 'items', 'option_groups', 'options', 'branches', 'discounts', 'orders', 'loyalty_accounts', 'finance_events', 'finance_shifts'];
  const rows = await Promise.all(cols.map((c) => db.query(c, [{ field: 'shop_id', value: shopId }])));
  const data = {};
  cols.forEach((c, i) => {
    data[c] = rows[i];
  });
  data.orders = data.orders.slice().sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, MAX_ORDERS);

  const images = [];
  const external = [];
  for (const url of itemImageUrls(data.items)) {
    const img = await readImageByUrl(db, url);
    if (img) images.push({ url, mime: img.mime, data: img.buffer.toString('base64') });
    else external.push(url);
  }

  return {
    schema: SCHEMA,
    exported_at: Date.now(),
    shop: { ...cleanShopDoc(shop), slug: shop.slug, name: shop.name },
    categories: data.categories,
    items: data.items,
    option_groups: data.option_groups,
    options: data.options,
    branches: data.branches,
    discounts: data.discounts,
    orders: data.orders,
    loyalty_accounts: data.loyalty_accounts,
    finance_events: data.finance_events,
    finance_shifts: data.finance_shifts,
    images,
    external_images: external,
    meta: {
      counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
      images: images.length,
      external_images: external.length,
    },
  };
}

function encodeBackup(obj) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 9 });
  if (gz.length > MAX_BACKUP_BYTES) throw new HttpError(413, 'BACKUP_TOO_LARGE', 'حجم النسخة أكبر من الحد المسموح');
  return gz;
}

function decodeBackup(buffer) {
  let obj;
  try {
    obj = JSON.parse(zlib.gunzipSync(Buffer.from(buffer)).toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_BACKUP', 'الملف مش نسخة صالحة (فك الضغط أو JSON فشل)');
  }
  return validateBackup(obj);
}

function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') throw new HttpError(400, 'INVALID_BACKUP', 'النسخة فاضية');
  if (obj.schema !== SCHEMA) throw new HttpError(400, 'UNSUPPORTED_SCHEMA', 'إصدار النسخة غير مدعوم');
  const shop = obj.shop;
  if (!shop || typeof shop !== 'object' || !asStr(shop.name, { max: 60, min: 2 })) {
    throw new HttpError(400, 'INVALID_BACKUP', 'النسخة مفيهاش بيانات محل صالحة');
  }
  for (const key of ['categories', 'items', 'option_groups', 'options', 'branches', 'discounts', 'orders', 'loyalty_accounts', 'finance_events', 'finance_shifts', 'images']) {
    if (obj[key] !== undefined && !Array.isArray(obj[key])) throw new HttpError(400, 'INVALID_BACKUP', `حقل ${key} غير صالح`);
  }
  return obj;
}

// ---------- الاتصال بدرايف ----------

function publicConnection(conn) {
  if (!conn) return null;
  return {
    connected: true,
    connected_at: conn.connected_at || null,
    scope: conn.scope || null,
    folder_id: conn.folder_id || null,
    last_backup_at: conn.last_backup_at || null,
    last_backup_file_id: conn.last_backup_file_id || null,
    last_backup_bytes: conn.last_backup_bytes || null,
    last_status: conn.last_status || null,
    last_error: conn.last_error || null,
    auto: conn.auto !== false,
  };
}

async function getConnection(db, shopId) {
  return db.get(CONNECTIONS, shopId);
}

async function saveConnection(db, shopId, { refreshToken, scope, userId, folderId, env, now = Date.now() }) {
  const enc = tokenVault.encrypt(env, refreshToken);
  const doc = {
    shop_id: shopId,
    refresh_token_enc: enc,
    refresh_fp: tokenVault.fingerprint(env, refreshToken),
    scope: scope || drive.DRIVE_SCOPE,
    folder_id: folderId || null,
    connected_at: now,
    connected_by: userId || null,
    last_backup_at: null,
    last_backup_file_id: null,
    last_backup_bytes: null,
    last_status: 'ok',
    last_error: null,
    auto: true,
  };
  await db.set(CONNECTIONS, shopId, doc);
  return doc;
}

async function disconnect(db, shopId, { env, fetchImpl }) {
  const conn = await getConnection(db, shopId);
  if (!conn) return { connected: false };
  let revoked = false;
  try {
    revoked = await drive.revokeToken({ token: tokenVault.decrypt(env, conn.refresh_token_enc), fetchImpl });
  } catch {
    revoked = false;
  }
  await db.delete(CONNECTIONS, shopId);
  return { connected: false, revoked };
}

async function accessTokenFor(db, shopId, { env, fetchImpl }) {
  const conn = await getConnection(db, shopId);
  if (!conn) throw new HttpError(409, 'DRIVE_NOT_CONNECTED', 'درايف مش مربوط بالمحل ده');
  const refreshToken = tokenVault.decrypt(env, conn.refresh_token_enc);
  try {
    const out = await drive.refreshAccessToken({
      refreshToken,
      clientId: env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      fetchImpl,
    });
    return { accessToken: out.access_token, conn };
  } catch (err) {
    // SEC-18: نص مزوّد OAuth/درايف يبقى في السجل — العميل ياخد رمزًا ورسالة عربية عامة
    require('../lib/monitor').logServerError('backup:drive-auth', err);
    if (err && err.code === 'RECONNECT_REQUIRED') {
      await db.update(CONNECTIONS, shopId, { last_status: 'error', last_error: 'الصلاحية اتلغت من حساب جوجل — لازم يعيد الربط' });
      throw new HttpError(502, 'DRIVE_AUTH_FAILED', 'الصلاحية اتلغت من حساب جوجل — لازم يعيد ربط درايف');
    }
    throw new HttpError(502, 'DRIVE_AUTH_FAILED', 'تعذر تجديد صلاحية درايف — جرّب تعيد الربط أو بعدين');
  }
}

async function runBackup(db, shopId, { env, fetchImpl, now = Date.now(), trigger = 'manual' } = {}) {
  const { accessToken, conn } = await accessTokenFor(db, shopId, { env, fetchImpl });
  const backup = await buildBackup(db, shopId);
  const gz = encodeBackup(backup);
  const folderId = conn.folder_id || (await drive.ensureFolder({ accessToken, name: FOLDER_NAME, fetchImpl }));
  const slug = String(backup.shop.slug || 'shop');
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const name = `${FILE_PREFIX}-${slug}-${stamp}.json.gz`;
  const up = await drive.uploadFile({ accessToken, name, buffer: gz, folderId, fetchImpl });
  await db.update(CONNECTIONS, shopId, {
    folder_id: folderId,
    last_backup_at: now,
    last_backup_file_id: up.id,
    last_backup_bytes: up.size,
    last_status: 'ok',
    last_error: null,
    last_trigger: trigger,
  });
  return { file_id: up.id, name: up.name, bytes: up.size, counts: backup.meta.counts, images: backup.meta.images };
}

async function listBackups(db, shopId, { env, fetchImpl }) {
  const { accessToken, conn } = await accessTokenFor(db, shopId, { env, fetchImpl });
  const folderId = conn.folder_id || (await drive.ensureFolder({ accessToken, name: FOLDER_NAME, fetchImpl }));
  const files = await drive.listFiles({ accessToken, folderId, namePrefix: FILE_PREFIX, fetchImpl });
  return files;
}

async function fetchBackupFile(db, shopId, fileId, { env, fetchImpl }) {
  const { accessToken } = await accessTokenFor(db, shopId, { env, fetchImpl });
  const buf = await drive.downloadFile({ accessToken, fileId: String(fileId || ''), fetchImpl });
  return decodeBackup(buf);
}

// ---------- الاسترجاع ----------

function countsOf(backup) {
  const c = (k) => (Array.isArray(backup[k]) ? backup[k].length : 0);
  return {
    categories: c('categories'),
    items: c('items'),
    option_groups: c('option_groups'),
    options: c('options'),
    branches: c('branches'),
    discounts: c('discounts'),
    orders: c('orders'),
    loyalty_accounts: c('loyalty_accounts'),
    finance_events: c('finance_events'),
    finance_shifts: c('finance_shifts'),
    images: c('images'),
  };
}

/** معاينة بلا أي كتابة: إيه اللي هيتعمل بالظبط */
async function previewRestore(db, backup, { mode = 'new_shop', slug = null, ownerEmail = null } = {}) {
  const counts = countsOf(backup);
  const out = { mode, schema: backup.schema, exported_at: backup.exported_at || null, shop_name: backup.shop.name, counts, warnings: [] };
  if (mode === 'new_shop') {
    const wantSlug = String(slug || '').toLowerCase();
    out.slug = wantSlug;
    if (wantSlug && !isSlug(wantSlug)) throw new HttpError(400, 'INVALID_SLUG', 'الرابط المختصر غير صالح');
    if (wantSlug && (await db.get('shops', `shop_${wantSlug.replace(/-/g, '_')}`))) out.warnings.push('الرابط مستخدم — هيتم توليد رابط جديد');
    if (ownerEmail) {
      const taken = await db.query('users', [{ field: 'email', value: String(ownerEmail).toLowerCase() }]);
      if (taken.length) out.warnings.push('البريد مستخدم بالفعل بحساب تاني');
    }
    if (backup.external_images && backup.external_images.length) out.warnings.push(`${backup.external_images.length} صورة برابط خارجي هتتحفظ كرابط بس`);
  } else {
    out.warnings.push('استرجاع الكتالوج بس: الطلبات والمال والولاء مش هيترجعوا');
  }
  return out;
}

async function uniqueSlug(db, base) {
  let candidate = String(base || '').toLowerCase().trim();
  if (!isSlug(candidate)) candidate = `restored-${crypto.randomBytes(3).toString('hex')}`;
  if (!(await db.get('shops', `shop_${candidate.replace(/-/g, '_')}`))) return candidate;
  for (let i = 2; i <= 30; i += 1) {
    const next = `${candidate.slice(0, 34)}-${i}`;
    if (isSlug(next) && !(await db.get('shops', `shop_${next.replace(/-/g, '_')}`))) return next;
  }
  return `restored-${crypto.randomBytes(4).toString('hex')}`;
}

/** يعيد كتابة روابط الصور: كل صورة بتتحفظ في المخزن من جديد وبيرجع رابطها الجديد */
async function restoreImages(db, shopId, images = []) {
  const map = new Map();
  for (const img of images) {
    const url = typeof img.url === 'string' ? img.url : '';
    const b64 = typeof img.data === 'string' ? img.data : '';
    if (!url || !b64) continue;
    const buffer = Buffer.from(b64, 'base64');
    if (!buffer.length) continue;
    const saved = await db.saveImage(shopId, 'restored.jpg', buffer, img.mime || 'image/jpeg');
    map.set(url, saved);
  }
  return map;
}

function remap(value, map) {
  return map.has(value) ? map.get(value) : value;
}

/**
 * استرجاع كامل في محل جديد بحساب مالك جديد.
 * مفيش لمس لأي بيانات قائمة: كل الوثائق بتتكتب بمعرّفات جديدة.
 */
async function restoreIntoNewShop(db, backup, { name, slug, ownerEmail, ownerPasswordHash, phone = null, now = Date.now() } = {}) {
  const b = validateBackup(backup);
  const owner = asStr(ownerEmail, { max: 160, min: 3 });
  if (!owner) throw new HttpError(400, 'OWNER_REQUIRED', 'بريد المالك الجديد مطلوب');
  if (typeof ownerPasswordHash !== 'string' || !ownerPasswordHash.includes(':')) {
    throw new HttpError(400, 'PASSWORD_REQUIRED', 'كلمة سر المالك الجديد مطلوبة');
  }
  const taken = await db.query('users', [{ field: 'email', value: owner.toLowerCase() }]);
  if (taken.length) throw new HttpError(409, 'EMAIL_TAKEN', 'البريد مستخدم بالفعل بحساب تاني');
  const finalSlug = await uniqueSlug(db, slug || `${b.shop.slug || 'restored'}-restored`);
  const shopId = `shop_${finalSlug.replace(/-/g, '_')}`;
  const userId = `user_${finalSlug.replace(/-/g, '_')}_owner`;
  const shopName = asStr(name, { max: 60, min: 2 }) || b.shop.name;

  const base = cleanShopDoc(b.shop);
  const shopDoc = {
    ...base,
    slug: finalSlug,
    name: shopName,
    phone: asStr(phone, { max: 20 }) || b.shop.phone || null,
    owner_email: owner.toLowerCase(),
    plan: 'free',
    currency: base.currency || 'EGP',
    created_at: now,
    trial_ends_at: now + 7 * 86400000,
    paid_until: null,
    locked: false,
    restored_from: { schema: b.schema, exported_at: b.exported_at || null, source_shop: b.shop.slug || null },
  };

  const imageMap = await restoreImages(db, shopId, b.images);
  const idMap = new Map();
  const mapId = (oldId, prefix) => {
    if (!oldId) return null;
    if (!idMap.has(oldId)) idMap.set(oldId, newId(prefix));
    return idMap.get(oldId);
  };

  const write = (collection, docs) =>
    Promise.all(docs.map((doc) => db.set(collection, doc.__newId, doc)));

  const categories = (b.categories || []).map((c) => {
    const { id, shop_id, ...rest } = c;
    return { ...rest, __newId: mapId(id, 'cat'), shop_id: shopId };
  });
  const items = (b.items || []).map((it) => {
    const { id, shop_id, category_id, photo_url, ...rest } = it;
    return {
      ...rest,
      __newId: mapId(id, 'item'),
      shop_id: shopId,
      category_id: category_id ? mapId(category_id, 'cat') : null,
      photo_url: photo_url ? remap(photo_url, imageMap) : null,
    };
  });
  const groups = (b.option_groups || []).map((g) => {
    const { id, shop_id, ...rest } = g;
    return { ...rest, __newId: mapId(id, 'og'), shop_id: shopId };
  });
  const options = (b.options || []).map((o) => {
    const { id, shop_id, group_id, ...rest } = o;
    return { ...rest, __newId: mapId(id, 'opt'), shop_id: shopId, group_id: group_id ? mapId(group_id, 'og') : null };
  });
  const branches = (b.branches || []).map((x) => {
    const { id, shop_id, ...rest } = x;
    return { ...rest, __newId: mapId(id, 'br'), shop_id: shopId };
  });
  const discounts = (b.discounts || []).map((x) => {
    const { id, shop_id, ...rest } = x;
    return { ...rest, __newId: mapId(id, 'disc'), shop_id: shopId };
  });
  const orders = (b.orders || []).map((o) => {
    const { id, shop_id, branch_id, session_id, items: oItems, ...rest } = o;
    return {
      ...rest,
      __newId: mapId(id, 'ord'),
      shop_id: shopId,
      branch_id: branch_id ? mapId(branch_id, 'br') : null,
      session_id: null,
      items: Array.isArray(oItems)
        ? oItems.map((line) => ({ ...line, item_id: line && line.item_id ? mapId(line.item_id, 'item') : null }))
        : oItems,
      restored: true,
    };
  });
  const loyalty = (b.loyalty_accounts || []).map((x) => {
    const { id, shop_id, ...rest } = x;
    return { ...rest, __newId: mapId(id, 'loy'), shop_id: shopId };
  });
  const financeEvents = (b.finance_events || []).map((x) => {
    const { id, shop_id, order_id, shift_id, ...rest } = x;
    return {
      ...rest,
      __newId: mapId(id, 'fin'),
      shop_id: shopId,
      order_id: order_id ? mapId(order_id, 'ord') : null,
      shift_id: shift_id ? mapId(shift_id, 'shift') : null,
    };
  });
  const shifts = (b.finance_shifts || []).map((x) => {
    const { id, shop_id, branch_id, ...rest } = x;
    return { ...rest, __newId: mapId(id, 'shift'), shop_id: shopId, branch_id: branch_id ? mapId(branch_id, 'br') : null };
  });

  await db.runTransaction(async (tx) => {
    tx.create('shops', shopId, shopDoc);
    tx.create('users', userId, { email: owner.toLowerCase(), phone_login: null, password_hash: ownerPasswordHash, role: 'owner', created_at: now });
    tx.create('memberships', `mem_${shopId}_${userId}`, { shop_id: shopId, user_id: userId, role: 'owner', created_at: now });
  });

  await write('categories', categories);
  await write('items', items);
  await write('option_groups', groups);
  await write('options', options);
  await write('branches', branches);
  await write('discounts', discounts);
  await write('loyalty_accounts', loyalty);
  await write('finance_shifts', shifts);
  await write('orders', orders);
  await write('finance_events', financeEvents);

  return {
    shop_id: shopId,
    slug: finalSlug,
    owner_email: owner.toLowerCase(),
    counts: countsOf(b),
    images_restored: imageMap.size,
  };
}

/**
 * استرجاع الكتالوج فقط لنفس المحل (بعد غلطة: أصناف اتمسحت أو اتخربت).
 * مش بيلمس الطلبات ولا المال ولا الولاء ولا الإعدادات المالية.
 */
async function restoreCatalog(db, shopId, backup, { confirmName } = {}) {
  const b = validateBackup(backup);
  const shop = await db.get('shops', shopId);
  if (!shop) throw new HttpError(404, 'NOT_FOUND', 'المحل غير موجود');
  const want = asStr(confirmName, { max: 60 });
  if (!want || want.trim() !== String(shop.name).trim()) {
    throw new HttpError(400, 'CONFIRM_REQUIRED', 'اكتب اسم المحل بالظبط لتأكيد الاسترجاع');
  }
  const imageMap = await restoreImages(db, shopId, b.images);
  const existing = await Promise.all(['categories', 'items', 'option_groups', 'options'].map((c) => db.query(c, [{ field: 'shop_id', value: shopId }])));
  const idMap = new Map();
  const mapId = (oldId, prefix) => {
    if (!oldId) return null;
    if (!idMap.has(oldId)) idMap.set(oldId, newId(prefix));
    return idMap.get(oldId);
  };
  const cats = (b.categories || []).map((c) => {
    const { id, shop_id, ...rest } = c;
    return { id: mapId(id, 'cat'), ...rest, shop_id: shopId };
  });
  const items = (b.items || []).map((it) => {
    const { id, shop_id, category_id, photo_url, ...rest } = it;
    return {
      id: mapId(id, 'item'),
      ...rest,
      shop_id: shopId,
      category_id: category_id ? mapId(category_id, 'cat') : null,
      photo_url: photo_url ? remap(photo_url, imageMap) : null,
    };
  });
  const groups = (b.option_groups || []).map((g) => {
    const { id, shop_id, ...rest } = g;
    return { id: mapId(id, 'og'), ...rest, shop_id: shopId };
  });
  const options = (b.options || []).map((o) => {
    const { id, shop_id, group_id, ...rest } = o;
    return { id: mapId(id, 'opt'), ...rest, shop_id: shopId, group_id: group_id ? mapId(group_id, 'og') : null };
  });

  for (const [col, rows] of [['categories', existing[0]], ['items', existing[1]], ['option_groups', existing[2]], ['options', existing[3]]]) {
    for (const row of rows) await db.delete(col, row.id);
  }
  for (const [col, rows] of [['categories', cats], ['items', items], ['option_groups', groups], ['options', options]]) {
    for (const row of rows) await db.set(col, row.id, row);
  }
  require('../lib/menuCache').invalidate(db, shopId);
  return { shop_id: shopId, counts: countsOf(b), images_restored: imageMap.size };
}

module.exports = {
  SCHEMA,
  FOLDER_NAME,
  FILE_PREFIX,
  CONNECTIONS,
  MAX_BACKUP_BYTES,
  buildBackup,
  encodeBackup,
  decodeBackup,
  validateBackup,
  countsOf,
  previewRestore,
  restoreIntoNewShop,
  restoreCatalog,
  getConnection,
  saveConnection,
  publicConnection,
  disconnect,
  accessTokenFor,
  runBackup,
  listBackups,
  fetchBackupFile,
  cleanShopDoc,
};
