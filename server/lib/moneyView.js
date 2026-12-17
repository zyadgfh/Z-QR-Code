'use strict';

/**
 * عرض المال على الحدود: قروش (الداخل) ← جنيه (الخارج).
 *
 * الواجهات (الويب والتطبيق) لسه بتشوف أرقامًا بالجنيه زي قبل كده بالظبط،
 * فالتحويل بيحصل هنا مرة واحدة وبالشكل اللي كل وثيقة بتعرفه من `SCHEMA`.
 */

const money = require('./money');
const { SCHEMA } = require('../db/moneyStore');

function fieldName(field) {
  return typeof field === 'string' ? field : field.name;
}

function applies(field, doc) {
  return typeof field === 'string' || !field.when || field.when(doc);
}

function present(schema, doc) {
  const out = { ...doc };
  for (const field of schema.fields || []) {
    const name = fieldName(field);
    if (!applies(field, out)) continue;
    if (money.isMinor(out[name])) out[name] = money.toMajor(out[name]);
  }
  for (const [listName, sub] of Object.entries(schema.lists || {})) {
    if (Array.isArray(out[listName])) out[listName] = out[listName].map((row) => present(sub, row));
  }
  for (const [mapName, keys] of Object.entries(schema.maps || {})) {
    const source = out[mapName];
    if (!source || typeof source !== 'object') continue;
    const next = { ...source };
    for (const key of keys) if (money.isMinor(next[key])) next[key] = money.toMajor(next[key]);
    out[mapName] = next;
  }
  return out;
}

/** وثيقة من مجموعة معروفة ← الشكل اللي بيتبعت للعميل */
function of(collection, doc) {
  const schema = SCHEMA[collection];
  if (!schema || !doc || typeof doc !== 'object') return doc;
  return present(schema, doc);
}

/** مصفوفة وثائق */
function list(collection, docs) {
  return (docs || []).map((doc) => of(collection, doc));
}

/** مبلغ واحد بقروش ← جنيه */
const amount = (minor) => (money.isMinor(minor) ? money.toMajor(minor) : minor || 0);

/** زي `amount` لكن بيسيب الغياب زي ما هو (null/undefined تفضل غايبة) */
const optional = (minor) => (money.isMinor(minor) ? money.toMajor(minor) : minor);

/** إعدادات المنصة: الباقات وأسعارها على الحدود */
const settings = (value) => of('platform_settings', value);

module.exports = { of, list, amount, optional, settings };
