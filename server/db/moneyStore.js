'use strict';

/**
 * تخزين المال: كل حقل مالي بيتخزن باسمه + `_minor` ودايمًا عدد صحيح بالقروش.
 *
 * ليه طبقة هنا: الخدمات كلها بتشتغل بأسماء عادية (`total`، `price`، `amount`)
 * وبقروش، والمحوّل بيحوّل على الحدود:
 *   كتابة: `total: 6000`  ← يتخزن `total_minor: 6000`
 *   قراءة: `total_minor: 6000` ← ترجع `total: 6000` (والوثيقة القديمة اللي
 *          فيها `total: 60` بالجنيه بتتحول لـ 6000).
 *
 * الفايدة إن الشكل المخزَّن بيشرح نفسه بنفسه، والوثائق القديمة تفضل مقروءة
 * صح قبل الترحيل وبعده، والتحديث الجزئي لحقل واحد ما يلبّسش باقي الوثيقة.
 */

const money = require('../lib/money');

const minorName = (field) => `${field}_minor`;

// كل حقل مالي في كل مجموعة، مع الحقول المتداخلة (مصفوفات ومجموعات فرعية).
// `when` بيحدد الحقل المشروط: `value` في كود الخصم مبلغ بس لو النوع «مبلغ ثابت»؛
// النسبة مش فلوس ومابتتحولش.
const SCHEMA = {
  shops: {
    fields: ['delivery_fee', 'custom_price'],
    maps: { loyalty: ['earn_per', 'redeem_value'] },
    // مناطق التوصيل: رسوم كل منطقة وحدها الأدنى — قروش صحيحة داخل مصفوفة المحل
    lists: { delivery_zones: { fields: ['fee', 'min_order'] } },
  },
  delivery_zones: { fields: ['fee', 'min_order'] },
  items: { fields: ['price'] },
  options: { fields: ['price_delta'] },
  // تكلفة المادة: متوسط مرجّح (unit_cost) وآخر سعر مدفوع فعلًا (last_unit_cost)
  // وقيمة الرصيد بالقروش (stock_value) اللي المتوسط بيتحسب منها
  inventory_items: { fields: ['unit_cost', 'last_unit_cost', 'stock_value'] },
  // سجل التكلفة: كل استلام وكل تعديل يدوي وكل إلغاء استلام
  ingredient_costs: { fields: ['unit_cost', 'value', 'cost_after'] },
  // أمر الشراء: سعر الوحدة وتكلفة السطر وقيمة المستلم منه
  purchase_orders: {
    fields: ['total'],
    lists: {
      lines: { fields: ['unit_cost', 'line_total', 'value_received'] },
      receipts: { lists: { lines: { fields: ['unit_cost', 'value'] } } },
    },
  },
  recipes: { fields: ['cost'] },
  discounts: { fields: [{ name: 'value', when: (doc) => doc.type === 'fixed' }, 'min_total'] },
  orders: {
    fields: ['subtotal', 'discount_amount', 'loyalty_discount', 'delivery_fee', 'tax_total', 'tip', 'total'],
    lists: {
      items: {
        fields: ['unit_price', 'line_total'],
        lists: { options: { fields: ['price_delta'] } },
      },
      // سجل تعديلات الطلب: الإجمالي قبل وبعد كل تعديل، بالقروش في القاعدة وبالجنيه على الحدود
      edits: { fields: ['before_total', 'after_total'] },
    },
  },
  finance_events: { fields: ['amount', 'tax', 'tip'] },
  // تقسيم الفاتورة: مبلغ كل جزء، ومبلغ كل دفعة واستردادها — كله قروش صحيحة
  session_splits: {
    fields: ['bill_total'],
    lists: {
      shares: { fields: ['amount'] },
      payments: { fields: ['amount', 'refunded'], lists: { refunds: { fields: ['amount'] } } },
    },
  },
  finance_shifts: {
    fields: ['opening_cash', 'counted_cash', 'expected_cash', 'difference', 'cash_expenses'],
    maps: { totals: ['cash', 'card', 'instapay', 'wallet', 'other'], expected_breakdown: ['opening_cash', 'cash_payments', 'cash_expenses'] },
  },
  payment_requests: { fields: ['amount'] },
  // دفعات الاشتراك اليدوية: المبلغ بالقروش، والفترة اللي بتغطيها بالتواريخ
  platform_payments: { fields: ['amount'] },
  platform_settings: {
    fields: ['monthly_price', 'price_2_branches', 'price_3_branches'],
    lists: { plans: { fields: ['price'] } },
  },
  invoices: { fields: ['amount'] },
  // اقتراحات تعديل المنيو وسجل الموافقات: السعر داخل قبل/بعد قروش صحيحة زي أي مال
  menu_proposals: { maps: { before: ['price'], after: ['price'] } },
  approval_log: { maps: { before: ['price'], after: ['price'] } },
};

function fieldName(field) {
  return typeof field === 'string' ? field : field.name;
}

function applies(field, doc) {
  return typeof field === 'string' || !field.when || field.when(doc);
}

/** وثيقة من التخزين ← أسماء عادية بقروش (بتفهم القديم بالجنيه كمان) */
function readDoc(collection, doc) {
  const schema = SCHEMA[collection];
  if (!schema || !doc || typeof doc !== 'object') return doc;
  return applyRead(schema, { ...doc });
}

function applyRead(schema, obj) {
  for (const field of schema.fields || []) {
    const name = fieldName(field);
    const stored = obj[minorName(name)];
    if (applies(field, obj)) {
      if (stored !== undefined) {
        if (money.isMinor(stored)) obj[name] = stored;
      } else if (obj[name] !== undefined) {
        const converted = money.fromMajor(obj[name]);
        if (converted !== null) obj[name] = converted;
      }
    }
    if (stored !== undefined) delete obj[minorName(name)];
  }
  for (const [listName, sub] of Object.entries(schema.lists || {})) {
    if (Array.isArray(obj[listName])) obj[listName] = obj[listName].map((row) => applyRead(sub, { ...row }));
  }
  for (const [mapName, keys] of Object.entries(schema.maps || {})) {
    const source = obj[mapName];
    if (!source || typeof source !== 'object') continue;
    const next = { ...source };
    for (const key of keys) {
      const stored = next[minorName(key)];
      if (stored !== undefined) {
        if (money.isMinor(stored)) next[key] = stored;
        delete next[minorName(key)];
      } else if (next[key] !== undefined) {
        const converted = money.fromMajor(next[key]);
        if (converted !== null) next[key] = converted;
      }
    }
    obj[mapName] = next;
  }
  return obj;
}

/** أسماء عادية بقروش ← شكل التخزين (`_minor`، أعداد صحيحة فقط) */
function writeDoc(collection, doc) {
  const schema = SCHEMA[collection];
  if (!schema || !doc || typeof doc !== 'object') return doc;
  return applyWrite(schema, { ...doc });
}

function applyWrite(schema, obj) {
  for (const field of schema.fields || []) {
    const name = fieldName(field);
    if (!applies(field, obj)) {
      delete obj[minorName(name)];
      continue;
    }
    if (obj[name] === undefined) continue;
    if (obj[name] === null) {
      obj[minorName(name)] = null;
      delete obj[name];
      continue;
    }
    obj[minorName(name)] = money.assertMinor(obj[name], `${name}`);
    delete obj[name];
  }
  for (const [listName, sub] of Object.entries(schema.lists || {})) {
    if (Array.isArray(obj[listName])) obj[listName] = obj[listName].map((row) => applyWrite(sub, { ...row }));
  }
  for (const [mapName, keys] of Object.entries(schema.maps || {})) {
    const source = obj[mapName];
    if (!source || typeof source !== 'object') continue;
    const next = { ...source };
    for (const key of keys) {
      if (next[key] === undefined) continue;
      if (next[key] === null) {
        next[minorName(key)] = null;
        delete next[key];
        continue;
      }
      next[minorName(key)] = money.assertMinor(next[key], `${mapName}.${key}`);
      delete next[key];
    }
    obj[mapName] = next;
  }
  return obj;
}

function wrapTransaction(tx) {
  return {
    get: async (c, id) => {
      const doc = await tx.get(c, id);
      return doc ? readDoc(c, doc) : doc;
    },
    query: async (c, filters) => (await tx.query(c, filters)).map((doc) => readDoc(c, doc)),
    set: (c, id, doc) => tx.set(c, id, writeDoc(c, doc)),
    create: (c, id, doc) => tx.create(c, id, writeDoc(c, doc)),
    update: (c, id, patch) => tx.update(c, id, writeDoc(c, patch)),
    delete: (c, id) => tx.delete(c, id),
  };
}

/**
 * غلاف على محوّل القاعدة (ذاكرة أو Firestore) بيحوّل المال على الحدود فقط.
 * كل باقي الواجهة (الصور، الإثباتات، الإشارات…) بتمر زي ما هي.
 */
function withMoneyStore(adapter) {
  if (!adapter) return adapter;
  if (adapter.__moneyStore) return adapter;
  const wrapped = new Proxy(adapter, {
    get(target, prop) {
      if (prop === '__moneyStore') return true;
      if (prop === 'runTransaction') {
        return (fn) => target.runTransaction((tx) => fn(wrapTransaction(tx)));
      }
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      switch (prop) {
        case 'get':
          return async (c, id) => {
            const doc = await target.get(c, id);
            return doc ? readDoc(c, doc) : doc;
          };
        case 'query':
          return async (c, filters) => (await target.query(c, filters)).map((doc) => readDoc(c, doc));
        case 'queryOrdered':
          return async (c, filters, opts) => (await target.queryOrdered(c, filters, opts)).map((doc) => readDoc(c, doc));
        case 'queryPaged':
          return async (c, filters, opts) => {
            const page = await target.queryPaged(c, filters, opts);
            return { ...page, items: (page.items || []).map((doc) => readDoc(c, doc)) };
          };
        case 'set':
          return async (c, id, doc) => readDoc(c, await target.set(c, id, writeDoc(c, doc)));
        case 'create':
          return async (c, id, doc) => readDoc(c, await target.create(c, id, writeDoc(c, doc)));
        case 'update':
          // الرد بيترجع زي `get` بالظبط (أسماء عادية بقروش) — الوثيقة الخام فيها `_minor`
          return async (c, id, patch) => readDoc(c, await target.update(c, id, writeDoc(c, patch)));
        default:
          return value.bind(target);
      }
    },
  });
  return wrapped;
}

module.exports = { SCHEMA, readDoc, writeDoc, withMoneyStore };
