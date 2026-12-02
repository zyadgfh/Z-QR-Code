'use strict';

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
    // اشتراكات البث اللحظي للطلبات (F-01): shopId -> Set<callback>
    this.ordersSubs = new Map();
  }

  _notifyOrders(shopId) {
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
      let ok = true;
      for (const f of filters) {
        const op = f.op || '==';
        if (op === '==') {
          if (doc[f.field] !== f.value) { ok = false; break; }
        } else if (op === 'in') {
          if (!Array.isArray(f.value) || !f.value.includes(doc[f.field])) { ok = false; break; }
        }
      }
      if (ok) out.push({ ...doc });
    }
    return out;
  }

  async queryPaged(c, filters = [], { limit = 50, offset = 0, orderBy, direction = 'desc' } = {}) {
    const rows = await this.query(c, filters);
    if (orderBy) rows.sort((a, b) => ((b[orderBy] || 0) - (a[orderBy] || 0)) * (direction === 'asc' ? -1 : 1));
    return { items: rows.slice(offset, offset + limit), total: rows.length };
  }

  async set(c, id, doc) {
    const full = { ...doc, id };
    this.col(c).set(id, full);
    if (c === 'orders') this._notifyOrders(full.shop_id);
    return { ...full };
  }

  async update(c, id, patch) {
    const doc = this.col(c).get(id);
    if (!doc) throw new Error(`not found: ${c}/${id}`);
    Object.assign(doc, patch);
    if (c === 'orders') this._notifyOrders(doc.shop_id);
    return { ...doc };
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
    this.col(c).delete(id);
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
