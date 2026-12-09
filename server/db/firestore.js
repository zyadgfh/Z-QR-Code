'use strict';

const { applyQuery, newRev } = require('./filters');
const imageStore = require('./imageStore');
const signals = require('../lib/signals');
const authCache = require('../lib/authCache');
const readStats = require('../lib/readStats');

const warnedIndexes = new Set();
/** Firestore code 9 = FAILED_PRECONDITION (composite index missing or still building) */
function isMissingIndex(err) {
  return Boolean(err && (err.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String(err.message || ''))));
}
function warnIndex(c, err) {
  const key = c + ':' + String(err && err.message).slice(0, 80);
  if (warnedIndexes.has(key)) return;
  warnedIndexes.add(key);
  console.warn(`[firestore] missing index for ${c}, using slower fallback. Deploy firestore.indexes.json. ${String(err && err.message).slice(0, 300)}`);
}

/**
 * محوّل Firebase (Firestore + Storage) — للإنتاج.
 * كل الوصول للبيانات يتم من الخادم فقط عبر Admin SDK،
 * وقواعد أمان Firestore/Storage تقفل وصول العميل تمامًا (firestore.rules / storage.rules).
 */
class FirestoreDB {
  constructor(env = process.env) {
    const { getApps, initializeApp, cert } = require('firebase-admin/app');
    const { getFirestore } = require('firebase-admin/firestore');
    const { getStorage } = require('firebase-admin/storage');
    const apps = getApps();
    let app = apps[0];
    if (!apps.length) {
      const b64 = env.FIREBASE_SERVICE_ACCOUNT_B64;
      if (!b64) {
        throw new Error(
          'FIREBASE_SERVICE_ACCOUNT_B64 مطلوب عند DB_ADAPTER=firestore (محتوى ملف service account بترميز base64)'
        );
      }
      const sa = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      const bucket = env.FIREBASE_STORAGE_BUCKET || `${sa.project_id}.appspot.com`;
      app = initializeApp({
        credential: cert(sa),
        storageBucket: bucket,
      });
    }
    this._bucketName = env.FIREBASE_STORAGE_BUCKET || app.options.storageBucket;
    this._projectId = (app.options.credential && app.options.credential.projectId) || app.options.projectId || null;
    this._databaseId = env.FIRESTORE_DB_ID || '(default)';
    this.kind = 'firestore';
    // عزل البيئات: FIRESTORE_DB_ID يسمح لـstaging باستخدام قاعدة بيانات Firestore
    // مسماة منفصلة (مثال: 'staging') بدل الافتراضية — دونها يشارك الإنتاج وstaging
    // نفس قاعدة (default) نفس المشروع.
    this.db = env.FIRESTORE_DB_ID ? getFirestore(app, env.FIRESTORE_DB_ID) : getFirestore();
    // Firestore يرفض أي قيمة undefined داخل المستند (مثال: صنف بلا وصف أو مسببات حساسية).
    // بدل ما تفشل الكتابة بـ500، نخلي العميل يتجاهل الحقول غير المعرّفة — يشمل set/create/transactions.
    this.db.settings({ ignoreUndefinedProperties: true });
    this.bucket = getStorage().bucket();
    // عزل بديل بلا تكلفة: بادئة أسماء الـcollections — staging يعمل على
    // stg_* داخل نفس القاعدة بينما الإنتاج يبقى بدون بادئة. بديل مجاني لقاعدة
    // البيانات المسماة (التي تتطلب خطة Blaze) ويمكن الجمع بينهما لاحقًا.
    this._prefix = resolveCollectionPrefix(env);
  }

  /** نقطة الوصول الوحيدة للـcollections — تُلحق البادئة تلقائيًا إن وُجدت */
  _col(name) {
    return this.db.collection((this._prefix || '') + name);
  }

  /** ما يحتاجه المتصفح ليسمع لمستندات الإشارة (قيم عامة، مش أسرار) */
  realtimeConfig() {
    if (!this._projectId) return null;
    return { project_id: this._projectId, database_id: this._databaseId, collection: (this._prefix || '') + 'signals' };
  }

  async get(c, id) {
    const snap = await this._col(c).doc(id).get();
    readStats.record(1); // قراية مستند حتى لو مش موجود
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }

  async query(c, filters = []) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    const snap = await q.get();
    readStats.record(Math.max(1, snap.size));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  async queryPaged(c, filters = [], { limit = 50, offset = 0, orderBy, direction = 'desc' } = {}) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    const countSnap = await q.count().get();
    if (orderBy) q = q.orderBy(orderBy, direction);
    const snap = await q.offset(offset).limit(limit).get();
    readStats.record(Math.max(1, snap.size) + 1); // الصفحة + استعلام العدّ
    return { items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), total: countSnap.data().count };
  }

  /** filtered + ordered + limited read; falls back to an in-memory pass if the index is missing */
  async queryOrdered(c, filters = [], { orderBy, direction = 'desc', limit } = {}) {
    try {
      let q = this._col(c);
      for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
      if (orderBy) q = q.orderBy(orderBy, direction);
      if (Number.isFinite(limit) && limit > 0) q = q.limit(limit);
      const snap = await q.get();
      readStats.record(Math.max(1, snap.size));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      warnIndex(c, err);
      const eq = filters.filter((f) => (f.op || '==') === '==');
      return applyQuery(await this.query(c, eq), filters, { orderBy, direction, limit });
    }
  }

  async count(c, filters = []) {
    try {
      let q = this._col(c);
      for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
      const snap = await q.count().get();
      readStats.record(1); // العدّ بيتحسب قراية لكل 1000 مدخل فهرس (نحسبها 1 كحد أدنى)
      return snap.data().count;
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      warnIndex(c, err);
      const eq = filters.filter((f) => (f.op || '==') === '==');
      return applyQuery(await this.query(c, eq), filters).length;
    }
  }

  /** change marker per key (e.g. orders:<shopId>): an unguessable signals/<hmac> doc the browser listens to */
  _revRef(key) {
    return this._col('signals').doc(signals.signalId(key));
  }

  async getRev(key) {
    const ref = this._revRef(key);
    const snap = await ref.get();
    readStats.record(1);
    if (snap.exists && snap.data().v) return snap.data().v;
    const v = newRev();
    await ref.set({ v, at: Date.now() });
    return v;
  }

  async bumpRev(key) {
    await this._revRef(key).set({ v: newRev(), at: Date.now() }).catch(() => {});
  }

  async _bump(keys) {
    const uniq = [...new Set(keys)];
    if (uniq.length) await Promise.all(uniq.map((k) => this.bumpRev(k)));
  }

  async set(c, id, doc) {
    const full = { ...doc, id };
    await this._col(c).doc(id).set(full);
    authCache.touched(c, id);
    await this._bump(signals.keysFor(c, full));
    return { ...full };
  }

  /** create-only write: Firestore rejects it atomically when the document exists */
  async create(c, id, doc) {
    const full = { ...doc, id };
    await this._col(c).doc(id).create(full);
    authCache.touched(c, id);
    await this._bump(signals.keysFor(c, full));
    return { ...full };
  }

  async update(c, id, patch) {
    await this._col(c).doc(id).update(patch);
    const doc = await this.get(c, id);
    authCache.touched(c, id);
    if (!signals.quietPatch(c, patch)) await this._bump(signals.keysFor(c, doc));
    return doc;
  }

  /** معاملة ذرية فوق Firestore Admin SDK */
  async runTransaction(fn) {
    const touched = [];
    const written = [];
    const out = await this.db.runTransaction(async (t) => {
      touched.length = 0;
      // المستندات المقروءة داخل المعاملة: تحديث جزئي (بلا shop_id) لسه يعرف يحدّث الإشارة الصح بدون قراءة زيادة
      const seen = new Map();
      const tx = {
        get: async (c, id) => {
          const snap = await t.get(this._col(c).doc(id));
          readStats.record(1);
          const doc = snap.exists ? { id: snap.id, ...snap.data() } : null;
          if (doc && signals.isWatched(c)) seen.set(`${c}/${id}`, doc);
          return doc;
        },
        set: (c, id, doc) => {
          authCache.touched(c, id);
          written.push([c, id]);
          const full = { ...doc, id };
          touched.push(...signals.keysFor(c, full));
          t.set(this._col(c).doc(id), full);
          return { ...full };
        },
        create: (c, id, doc) => {
          authCache.touched(c, id);
          written.push([c, id]);
          const full = { ...doc, id };
          touched.push(...signals.keysFor(c, full));
          t.create(this._col(c).doc(id), full);
          return { ...full };
        },
        update: (c, id, patch) => {
          authCache.touched(c, id);
          written.push([c, id]);
          if (signals.isWatched(c) && !signals.quietPatch(c, patch)) touched.push(...signals.keysFor(c, { ...(seen.get(`${c}/${id}`) || {}), ...(patch || {}), id }));
          t.update(this._col(c).doc(id), patch);
        },
        delete: (c, id) => {
          authCache.touched(c, id);
          written.push([c, id]);
          if (signals.isWatched(c)) touched.push(...signals.keysFor(c, seen.get(`${c}/${id}`)));
          t.delete(this._col(c).doc(id));
        },
      };
      return fn(tx);
    });
    // بعد التنفيذ كمان: قراءة متزامنة ممكن تكون حطّت نسخة قديمة في الكاش أثناء المعاملة
    for (const [c, id] of written) authCache.touched(c, id);
    await this._bump(touched);
    return out;
  }

  // Recheck and consume inside a Firestore transaction, including on concurrent retries.
  async consumeTelegramLink(shopId, hash, chatId, now) {
    const ref = this._col('shops').doc(shopId);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const shop = snap.data();
      if (shop.archived === true || shop.telegram_link_hash !== hash ||
          !Number.isFinite(shop.telegram_link_expires_at) || shop.telegram_link_expires_at <= now ||
          shop.telegram_link_expires_at <= Date.now()) return null;
      tx.update(ref, { notify_telegram_chat_id: chatId, notify_telegram_verified: true, telegram_link_hash: null, telegram_link_expires_at: null });
      return { id: shopId, name: shop.name };
    });
  }

  async delete(c, id) {
    const prev = signals.isWatched(c) ? await this.get(c, id) : null;
    await this._col(c).doc(id).delete();
    authCache.touched(c, id);
    await this._bump(signals.keysFor(c, prev));
  }

  /**
   * رفع صورة إلى Firebase Storage وجعلها قراءة عامة، وإرجاع رابطها.
   * لو الـbucket مش موجود (أو Storage مش مفعّل أصلًا) بنقع تلقائيًا على مخزن
   * Firestore ونفس الواجهة ترجّع رابط يخدم من /api/public/images/<key>.
   */
  async saveImage(shopId, filename, buffer, mime) {
    if (!this._storageBroken) {
      try {
        const path = `shops/${shopId}/${filename}`;
        const file = this.bucket.file(path);
        await file.save(buffer, {
          contentType: mime,
          resumable: false,
          public: true,
          metadata: { cacheControl: 'public, max-age=31536000' },
        });
        return `https://storage.googleapis.com/${this._bucketName}/${path}`;
      } catch (err) {
        // فشل الـbucket مش خطأ في الصورة نفسها — بنكمل على مخزن Firestore
        this._storageBroken = true;
        console.warn(
          '[firestore] Storage غير متاح، التحويل لمخزن الصور في Firestore:',
          String((err && err.message) || err).slice(0, 200)
        );
      }
    }
    return this._saveImageInFirestore(shopId, filename, buffer, mime);
  }

  /** حفظ صورة عامة في Firestore على أجزاء — بلا أي تكلفة تخزين خارجية */
  async _saveImageInFirestore(shopId, filename, buffer, mime) {
    const raw = Buffer.from(buffer || Buffer.alloc(0));
    if (!raw.length) throw new Error('صورة فاضية');
    // سقف مقصود: الصورة العادية (1024×1024 JPEG) حدود 600KB، وأي حاجة أكبر بترفض
    // بدل ما تتحول لأجزاء كتير وتاكل من حصة Firestore المجانية.
    if (raw.length > FirestoreDB.MAX_STORED_IMAGE_BYTES) {
      throw new Error('حجم الصورة أكبر من المسموح في مخزن Firestore');
    }
    const key = imageStore.newImageKey();
    const chunks = imageStore.chunkBuffer(raw);
    const col = this._col('public_images');
    const ref = col.doc(key);
    // الأجزاء الأول وبعدين الميتا: لو أي جزء فشل (حصة/شبكة) الصورة مش بتظهر ناقصة،
    // وبننضف اللي اتكتب، وصورة الصنف القديمة بتفضل زي ما هي.
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        await ref.collection('chunks').doc(String(i)).set({ data: chunks[i].toString('base64') });
      }
    } catch (err) {
      for (let i = 0; i < chunks.length; i += 1) {
        await ref.collection('chunks').doc(String(i)).delete().catch(() => {});
      }
      throw err;
    }
    await ref.set({
      shop_id: shopId,
      filename: String(filename || '').slice(0, 160),
      mime: mime || 'image/jpeg',
      size: raw.length,
      chunks: chunks.length,
      created_at: Date.now(),
    });
    return imageStore.publicImagePath(key);
  }

  /** قراءة صورة محفوظة في Firestore (للرابط العام) — null لو مش موجودة */
  async getPublicImage(key) {
    if (!imageStore.isImageKey(key)) return null;
    const ref = this._col('public_images').doc(key);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const meta = snap.data() || {};
    const count = Number(meta.chunks) || 0;
    if (count <= 0) return null;
    const parts = [];
    for (let i = 0; i < count; i += 1) {
      const part = await ref.collection('chunks').doc(String(i)).get();
      if (!part.exists) return null;
      parts.push(String((part.data() || {}).data || ''));
    }
    const buffer = imageStore.joinChunks(parts);
    if (!buffer.length) return null;
    return { buffer, mime: meta.mime || 'image/jpeg' };
  }

  // تخزين الإثباتات داخل Firestore (مجموعة payment_proofs، تُسبق بـstg_ على staging):
  // لا طريق لها إطلاقًا من الإنترنت — أقوى من Storage المفتوح الذي يسمح بالقراءة
  // بأي مفتاح معروف (قواعد المشروع لا يمكن نشر default-deny فيها دون Blaze).
  static PROOF_MAX_STORED_BYTES = 700_000;

  /** سقف حجم الصورة الواحدة في مخزن Firestore (الصورة العادية حدود 600KB) */
  static MAX_STORED_IMAGE_BYTES = 8 * 1024 * 1024;

  async savePrivateProof(key, buffer, mime, filename) {
    const raw = Buffer.from(buffer);
    if (raw.length > FirestoreDB.PROOF_MAX_STORED_BYTES) {
      throw new Error('حجم إثبات الدفع يتجاوز سقف التخزين في Firestore');
    }
    await this._col('payment_proofs').doc(key).set({
      data: raw.toString('base64'),
      mime,
      filename: String(filename || key).slice(0, 160),
      size: raw.length,
      created_at: Date.now(),
    });
    return key;
  }

  async readPrivateProof(key) {
    // 1) المصدر الجديد: وثيقة Firestore
    const snap = await this._col('payment_proofs').doc(key).get();
    if (snap.exists) {
      const d = snap.data();
      return { buffer: Buffer.from(String(d.data || ''), 'base64'), mime: d.mime, filename: d.filename || key };
    }
    // 2) الترحيل الكسول: أصل قديم على Storage — يُقرأ ويُنقل إلى Firestore ثم يُحذف من Storage
    const file = this.bucket.file(`private-payment-proofs/${key}`);
    try {
      const [meta] = await file.getMetadata();
      const [buffer] = await file.download();
      await this.savePrivateProof(key, buffer, meta.contentType, meta.metadata?.filename || key).catch(() => {});
      await file.delete().catch(() => {});
      return { buffer, mime: meta.contentType, filename: meta.metadata?.filename || key };
    } catch (err) {
      if (err && err.code === 404) return null;
      throw err;
    }
  }

  /** فحص جاهزية الاتصال — يُستخدم في /api/health ويقول بالضبط ما الناقص */
  async ping() {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(Object.assign(new Error('deadline'), { code: 'TIMEOUT' })), 8000)
    );
    try {
      await Promise.race([
        this._col('platform_settings').doc('__ping').get(),
        timeout,
      ]);
      return { ok: true };
    } catch (err) {
      const code = err && err.code;
      let error = `تعذر الاتصال بـ Firestore (${code || 'خطأ غير معروف'}) — راجع إعدادات المشروع`;
      if (code === 'TIMEOUT' || code === 14)
        error = 'تعذر الوصول لخدمة Firestore خلال المهلة — غالبًا الشبكة تحجب googleapis.com أو المشروع غير موجود';
      else if (code === 5)
        error = 'Firestore غير مُفعّل في مشروع Firebase — فعّله من اللوحة: Firestore Database → Create database (Native mode)';
      else if (code === 7 || code === 16)
        error = 'بيانات الـ service account غير صحيحة أو لا تملك صلاحية — أعد توليد المفتاح وتأكد من صلاحياته';
      return { ok: false, error };
    }
  }
}

/** يتحقق من صلاحية بادئة الـcollections من البيئة (فارغة أو أحرف/أرقام/شرطة سفلية) */
function resolveCollectionPrefix(env = process.env) {
  const prefix = String(env.FIRESTORE_COLLECTION_PREFIX || '').trim();
  if (prefix && !/^[a-zA-Z0-9_]+$/.test(prefix)) {
    throw new Error('FIRESTORE_COLLECTION_PREFIX يجب أن يكون أحرفًا لاتينية وأرقامًا وشرطات سفلية فقط');
  }
  return prefix;
}

module.exports = { FirestoreDB, resolveCollectionPrefix };
