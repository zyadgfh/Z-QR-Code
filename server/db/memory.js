'use strict';

const { matchAll, applyQuery, newRev } = require('./filters');

/**
 * محوّل قاعدة بيانات في الذاكرة — للتطوير والاختبار وللعرض الحي فقط.
 * نفس واجهة FirestoreDB بالضبط، فكل منطق الأعمال يُكتب مرة واحدة.
 */
class MemoryDB {
  constructor() {
    this.kind = 'memory';
    this.cols = new Map();
    this.files = new Map();
    this.privateProofs = new Map();
    this.fileCounter = 0;
    // اشتراكات البث اللحظي للطلبات والتنبيهات (F-01): shopId -> Set<callback>
    this.ordersSubs = new Map();
    this.revs = new Map();
    this._txChain = Promise.resolve();
  }

  _notifyOrders(shopId) {
    this.bumpRev(`orders:${shopId}`);
    const subs = this.ordersSubs.get(shopId);
    if (!subs) return;
    for (const cb of subs) {
      try { cb(); } catch { /* مستSubscriber ميت */ }
    }
  }

  /** اشتراك لحظي بتغييرات طلبات محل — يُرجع دالة إلغاء */
  onOrders(shopId, cb) {
    if (!this.ordersSubs.has(shopId)) this.ordersSubs.set(shopId, new Set());
    this.ordersSubs.get(shopId).add(cb);
    return () => {
      this.ordersSubs.get(shopId)?.delete(cb);
    };
  }

  col(name) {
    if (!this.cols.has(name)) this.cols.set(name, new Map());
    return this.cols.get(name);
  }

  async get(c, id) {
    const doc = this.col(c).get(id);
    return doc ? { ...doc } : null;
  }

  async query(c, filters = []) {
    const out = [];
    for (const doc of this.col(c).values()) {
      if (matchAll(doc, filters)) out.push({ ...doc });
    }
    return out;
  }

  /** filtered + ordered + limited read (Firestore: uses a composite index) */
  async queryOrdered(c, filters = [], opts = {}) {
    return applyQuery(await this.query(c, []), filters, opts);
  }

  async count(c, filters = []) {
    return (await this.query(c, filters)).length;
  }

  /** change marker per key (e.g. orders:<shopId>) for cheap 304 polling */
  async getRev(key) {
    if (!this.revs.has(key)) this.revs.set(key, newRev());
    return this.revs.get(key);
  }

  bumpRev(key) {
    this.revs.set(key, newRev());
  }

  async queryPaged(c, filters = [], { limit = 50, offset = 0, orderBy, direction = 'desc' } = {}) {
    const rows = await this.query(c, filters);
    if (orderBy) rows.sort((a, b) => ((b[orderBy] || 0) - (a[orderBy] || 0)) * (direction === 'asc' ? -1 : 1));
    return { items: rows.slice(offset, offset + limit), total: rows.length };
  }

  async set(c, id, doc) {
    const full = { ...doc, id };
    this.col(c).set(id, full);
    if ((c === 'orders' || c === 'staff_alerts' || c === 'waiter_calls') && full.shop_id) {
      this._notifyOrders(full.shop_id);
    }
    return { ...full };
  }

  /** create-only write: fails when the document already exists */
  async create(c, id, doc) {
    if (this.col(c).has(id)) {
      const err = new Error(`already exists: ${c}/${id}`);
      err.code = 'ALREADY_EXISTS';
      throw err;
    }
    return this.set(c, id, doc);
  }

  async update(c, id, patch) {
    const doc = this.col(c).get(id);
    if (!doc) throw new Error(`not found: ${c}/${id}`);
    Object.assign(doc, patch);
    if ((c === 'orders' || c === 'staff_alerts' || c === 'waiter_calls') && doc.shop_id) {
      this._notifyOrders(doc.shop_id);
    }
    return { ...doc };
  }

  /**
   * معاملة ذرية متسلسلة تحاكي عقد Firestore تمامًا (القراءات قبل الكتابات،
   * والتراجع الكامل عند أي خطأ دون آثار جانبية).
   */
  async runTransaction(fn) {
    const run = async () => {
      let wrote = false;
      const ops = [];
      const tx = {
        get: async (c, id) => {
          if (wrote) {
            throw new Error('Firestore transactions require all reads to be executed before all writes');
          }
          const doc = this.col(c).get(id);
          return doc ? { ...doc } : null;
        },
        set: (c, id, doc) => {
          wrote = true;
          const full = { ...doc, id };
          ops.push({ type: 'set', c, id, doc: full });
          return { ...full };
        },
        create: (c, id, doc) => {
          wrote = true;
          const full = { ...doc, id };
          ops.push({ type: 'create', c, id, doc: full });
          return { ...full };
        },
        update: (c, id, patch) => {
          wrote = true;
          ops.push({ type: 'update', c, id, patch: { ...patch } });
        },
        delete: (c, id) => {
          wrote = true;
          ops.push({ type: 'delete', c, id });
        },
      };

      const out = await fn(tx);

      // التحقق المسبق من شروط create/update قبل تطبيق أي تعديل لضمان الذرية
      const stagedExists = new Map();
      const keyOf = (c, id) => `${c}/${id}`;
      const existsNow = (c, id) => {
        const k = keyOf(c, id);
        if (stagedExists.has(k)) return stagedExists.get(k);
        return this.col(c).has(id);
      };
      for (const op of ops) {
        if (op.type === 'create') {
          if (existsNow(op.c, op.id)) {
            const err = new Error(`already exists: ${op.c}/${op.id}`);
            err.code = 'ALREADY_EXISTS';
            throw err;
          }
          stagedExists.set(keyOf(op.c, op.id), true);
        } else if (op.type === 'set') {
          stagedExists.set(keyOf(op.c, op.id), true);
        } else if (op.type === 'update') {
          if (!existsNow(op.c, op.id)) {
            throw new Error(`not found: ${op.c}/${op.id}`);
          }
        } else if (op.type === 'delete') {
          stagedExists.set(keyOf(op.c, op.id), false);
        }
      }

      const touchedShops = new Set();
      for (const op of ops) {
        const map = this.col(op.c);
        if (op.type === 'set' || op.type === 'create') {
          map.set(op.id, { ...op.doc });
          if ((op.c === 'orders' || op.c === 'staff_alerts' || op.c === 'waiter_calls') && op.doc.shop_id) {
            touchedShops.add(op.doc.shop_id);
          }
        } else if (op.type === 'update') {
          const cur = map.get(op.id);
          Object.assign(cur, op.patch);
          if ((op.c === 'orders' || op.c === 'staff_alerts' || op.c === 'waiter_calls') && cur.shop_id) {
            touchedShops.add(cur.shop_id);
          }
        } else if (op.type === 'delete') {
          const cur = map.get(op.id);
          map.delete(op.id);
          if ((op.c === 'orders' || op.c === 'staff_alerts' || op.c === 'waiter_calls') && cur && cur.shop_id) {
            touchedShops.add(cur.shop_id);
          }
        }
      }

      for (const shopId of touchedShops) this._notifyOrders(shopId);
      return out;
    };

    const next = this._txChain.then(run, run);
    this._txChain = next.then(() => undefined, () => undefined);
    return next;
  }

  // Consume and update in one synchronous step so parallel deliveries cannot reuse a code.
  async consumeTelegramLink(shopId, hash, chatId, now) {
    const shop = this.col('shops').get(shopId);
    if (!shop || shop.archived === true || shop.telegram_link_hash !== hash ||
        !Number.isFinite(shop.telegram_link_expires_at) || shop.telegram_link_expires_at <= now) return null;
    shop.notify_telegram_chat_id = chatId;
    shop.notify_telegram_verified = true;
    shop.telegram_link_hash = null;
    shop.telegram_link_expires_at = null;
    return { id: shopId, name: shop.name };
  }

  async delete(c, id) {
    const doc = (c === 'orders' || c === 'staff_alerts' || c === 'waiter_calls') ? this.col(c).get(id) : null;
    this.col(c).delete(id);
    if (doc && doc.shop_id) this._notifyOrders(doc.shop_id);
  }

  async saveImage(shopId, filename, buffer, mime) {
    const id = `f${++this.fileCounter}${Math.random().toString(36).slice(2, 8)}`;
    this.files.set(id, { buffer, mime });
    return `/api/files/${id}`;
  }

  getImage(id) {
    return this.files.get(id) || null;
  }

  async savePrivateProof(key, buffer, mime, filename) {
    this.privateProofs.set(key, { buffer: Buffer.from(buffer), mime, filename });
    return key;
  }

  async readPrivateProof(key) {
    return this.privateProofs.get(key) || null;
  }

  async ping() {
    return { ok: true };
  }
}

module.exports = { MemoryDB };
