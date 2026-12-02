'use strict';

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
    this.kind = 'firestore';
    // عزل البيئات: FIRESTORE_DB_ID يسمح لـstaging باستخدام قاعدة بيانات Firestore
    // مسماة منفصلة (مثال: 'staging') بدل الافتراضية — دونها يشارك الإنتاج وstaging
    // نفس قاعدة (default) نفس المشروع.
    this.db = env.FIRESTORE_DB_ID ? getFirestore(app, env.FIRESTORE_DB_ID) : getFirestore();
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

  /** اشتراك لحظي بتغييرات طلبات محل (F-01) — عبر onSnapshot؛ يُرجع دالة إلغاء */
  onOrders(shopId, cb) {
    const unsub = this._col('orders')
      .where('shop_id', '==', shopId)
      .onSnapshot(() => {
        try { cb(); } catch { /* مستمع ميت */ }
      });
    return unsub;
  }

  async get(c, id) {
    const snap = await this._col(c).doc(id).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }

  async query(c, filters = []) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    const snap = await q.get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  async queryPaged(c, filters = [], { limit = 50, offset = 0, orderBy, direction = 'desc' } = {}) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    const countSnap = await q.count().get();
    if (orderBy) q = q.orderBy(orderBy, direction);
    const snap = await q.offset(offset).limit(limit).get();
    return { items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), total: countSnap.data().count };
  }

  async set(c, id, doc) {
    const full = { ...doc, id };
    await this._col(c).doc(id).set(full);
    return { ...full };
  }

  async update(c, id, patch) {
    await this._col(c).doc(id).update(patch);
    return this.get(c, id);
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
    await this._col(c).doc(id).delete();
  }

  /** رفع صورة إلى Firebase Storage وجعلها قراءة عامة، وإرجاع رابطها */
  async saveImage(shopId, filename, buffer, mime) {
    const path = `shops/${shopId}/${filename}`;
    const file = this.bucket.file(path);
    await file.save(buffer, {
      contentType: mime,
      resumable: false,
      public: true,
      metadata: { cacheControl: 'public, max-age=31536000' },
    });
    return `https://storage.googleapis.com/${this._bucketName}/${path}`;
  }

  // تخزين الإثباتات داخل Firestore (مجموعة payment_proofs، تُسبق بـstg_ على staging):
  // لا طريق لها إطلاقًا من الإنترنت — أقوى من Storage المفتوح الذي يسمح بالقراءة
  // بأي مفتاح معروف (قواعد المشروع لا يمكن نشر default-deny فيها دون Blaze).
  static PROOF_MAX_STORED_BYTES = 700_000;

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
