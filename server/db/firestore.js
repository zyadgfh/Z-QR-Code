'use strict';

const { newRev } = require('./filters');
const imageStore = require('./imageStore');
const signals = require('../lib/signals');
const authCache = require('../lib/authCache');
const readStats = require('../lib/readStats');
const { HttpError } = require('../lib/errors');
const { normalizeCursor } = require('../lib/cursor');

const reportedIndexes = new Set();
/** Firestore code 9 = FAILED_PRECONDITION (composite index missing or still building) */
function isMissingIndex(err) {
  return Boolean(err && (err.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String(err.message || ''))));
}

/**
 * شكل الفهرس المركّب الذي يحتاجه استعلام: حقول المساواة أولًا (أي ترتيب)،
 * ثم حقل الترتيب/المدى بنفس ترتيب الاستعلام — نفس قاعدة Firestore للفهارس.
 * الاتجاه هنا للعرض في رسالة الخطأ وفي firestore.indexes.json؛ Firestore نفسه
 * بيرجع رابط إنشاء الفهرس الجاهز داخل نص خطئه.
 */
function indexFieldsFor(filters = [], { orderBy, direction = 'desc' } = {}) {
  const eq = [];
  const tail = [];
  for (const f of filters) {
    const op = f.op || '==';
    if (op === '==' || op === 'in') eq.push(f.field);
    else tail.push(f.field);
  }
  if (orderBy) tail.unshift(orderBy);
  const dir = direction === 'asc' ? 'ASCENDING' : 'DESCENDING';
  return [
    ...eq.map((fieldPath) => ({ fieldPath, order: 'ASCENDING' })),
    ...[...new Set(tail)].map((fieldPath) => ({ fieldPath, order: dir })),
  ];
}

/**
 * فهرس مركّب ناقص = خطأ صريح، لا قراءة صامتة للمجموعة كلها.
 * السقوط القديم كان يقرأ كل وثائق المجموعة ويصفّي في الذاكرة: الاستعلام «ينجح»
 * باستهلاك حصة القراءات اليومية، وده اللي حرق الحصة فعلًا في 8 ديسمبر.
 */
class MissingIndexError extends HttpError {
  constructor(collection, filters = [], opts = {}, cause = null) {
    const fields = indexFieldsFor(filters, opts);
    const shape = fields.map((f) => `${f.fieldPath} ${f.order === 'ASCENDING' ? 'ASC' : 'DESC'}`).join(', ');
    super(
      500,
      'MISSING_INDEX',
      `الاستعلام على «${collection}» محتاج فهرس مركّب مش منشور (${shape}). ` +
        'ضيفه في firestore.indexes.json وانشره — من غيره كان الاستعلام بيقرا المجموعة كلها بصمت.'
    );
    this.collection = collection;
    this.index = { collectionGroup: collection, queryScope: 'COLLECTION', fields };
    this.hint = String((cause && cause.message) || '').slice(0, 400) || null;
    // SEC-18: الرابط اللي Firestore بيرجعه مفيد للمشرف وقت التطوير، لكنه نص مزوّد خام.
    // بيُسجَّل على السيرفر دائمًا، ومُعالج الردود بيرميه من الردود في الإنتاج (lib/errors.safeDetails).
    if (this.hint) require('../lib/monitor').logServerError(`firestore:missing-index:${collection}`, new Error(this.hint));
    this.details = { collection, index: this.index, hint: this.hint };
  }
}

/** يسجّل كل شكل فهرس مرة واحدة في اللوج ويرمي خطأ صريحًا */
function reportMissingIndex(collection, filters, opts, err) {
  const shape = indexFieldsFor(filters, opts).map((f) => `${f.fieldPath}:${f.order.slice(0, 3)}`).join(',');
  const key = `${collection}(${shape})`;
  if (!reportedIndexes.has(key)) {
    reportedIndexes.add(key);
    console.error(`[firestore] MISSING INDEX ${key} — deploy firestore.indexes.json (no full-collection fallback)`);
  }
  return new MissingIndexError(collection, filters, opts, err);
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
    let snap;
    try {
      snap = await q.get();
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      throw reportMissingIndex(c, filters, {}, err);
    }
    readStats.record(Math.max(1, snap.size));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  async queryPaged(c, filters = [], { limit = 50, offset = 0, orderBy, direction = 'desc' } = {}) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    let countSnap;
    try {
      countSnap = await q.count().get();
      if (orderBy) q = q.orderBy(orderBy, direction);
      const snap = await q.offset(offset).limit(limit).get();
      readStats.record(Math.max(1, snap.size) + 1); // الصفحة + استعلام العدّ
      return { items: snap.docs.map((d) => ({ id: d.id, ...d.data() })), total: countSnap.data().count };
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      throw reportMissingIndex(c, filters, { orderBy, direction }, err);
    }
  }

  /**
   * filtered + ordered + limited read. A missing composite index is an error,
   * never a full-collection scan: see MissingIndexError above.
   * `after` = {value, id} cursor: reads from that position instead of skipping
   * `offset` documents (Firestore bills every skipped document as a read).
   */
  async queryOrdered(c, filters = [], { orderBy, direction = 'desc', limit, after } = {}) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    if (orderBy) q = q.orderBy(orderBy, direction);
    const cursor = normalizeCursor(after);
    if (cursor && orderBy) {
      // نبدأ بعد وثيقة المؤشر نفسها (DocumentSnapshot) بدل قيمة الحقل وحدها:
      // ده اللي بيضمن عدم تكرار أو ضياع صف لما تتساوى created_at، بلا أي
      // افتراض عن اتجاه __name__ في الفهرس. تكلفته قراءة واحدة للوثيقة.
      const anchor = await this._col(c).doc(cursor.id).get().catch(() => null);
      if (anchor && anchor.exists) {
        readStats.record(1);
        q = q.startAfter(anchor);
      } else {
        // الوثيقة اتشالت أثناء الترقيم: نكمل من قيمة الحقل (أقرب موقع ممكن)
        q = q.startAfter(cursor.value);
      }
    }
    if (Number.isFinite(limit) && limit > 0) q = q.limit(limit);
    let snap;
    try {
      snap = await q.get();
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      throw reportMissingIndex(c, filters, { orderBy, direction }, err);
    }
    readStats.record(Math.max(1, snap.size));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  async count(c, filters = []) {
    let q = this._col(c);
    for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
    let snap;
    try {
      snap = await q.count().get();
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      throw reportMissingIndex(c, filters, {}, err);
    }
    readStats.record(1); // العدّ بيتحسب قراية لكل 1000 مدخل فهرس (نحسبها 1 كحد أدنى)
    return snap.data().count;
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

  /**
   * زيادة عدّادات بمسار منقّط (days.05.views) مع إنشاء المستند لو مش موجود.
   * كتابة واحدة ذرّية بـFieldValue.increment: مفيش قراءة قبلها (update هنا بيقرا بعد الكتابة).
   */
  async increment(c, id, counters, base = {}) {
    const { FieldValue } = require('firebase-admin/firestore');
    const doc = { ...base, id };
    for (const [path, n] of Object.entries(counters)) {
      const keys = path.split('.');
      const last = keys.pop();
      let node = doc;
      for (const k of keys) node = node[k] = node[k] || {};
      node[last] = FieldValue.increment(n);
    }
    await this._col(c).doc(id).set(doc, { merge: true });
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
        query: async (c, filters = []) => {
          let q = this._col(c);
          for (const f of filters) q = q.where(f.field, f.op || '==', f.value);
          let snap;
          try {
            snap = await t.get(q);
          } catch (err) {
            if (!isMissingIndex(err)) throw err;
            throw reportMissingIndex(c, filters, {}, err);
          }
          readStats.record(Math.max(1, snap.size));
          const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (signals.isWatched(c)) for (const doc of docs) seen.set(`${c}/${doc.id}`, doc);
          return docs;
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

module.exports = { FirestoreDB, resolveCollectionPrefix, MissingIndexError, indexFieldsFor, isMissingIndex };
