'use strict';

/**
 * كاش 30 ثانية للمستخدم والعضوية (قرار التكلفة، البند 5): بيوفر قراءتين Firestore على كل طلب للوحة.
 *
 * الكاش ممكن يتأخر في اتجاه السماح بس: أي فحص بيرفض بيانات من الكاش بيعيد القراءة من القاعدة الأول
 * قبل ما يرفض (يعني تفعيل 2FA أو صلاحية جديدة بيبان فورًا). وأي كتابة على users أو memberships في
 * نفس النسخة بتمسح الكاش، فالتأخير بيحصل بين نسخ السيرفر المختلفة بس، وفي حدود 30 ثانية
 * (زي كاش صلاحية الجلسة الموجود أصلًا).
 */

const TTL = 30000;
const users = new Map();
const memberships = new Map();

function prune(map) {
  if (map.size > 10000) map.clear();
}

async function getUser(db, id, { fresh = false } = {}) {
  const now = Date.now();
  const hit = users.get(id);
  if (!fresh && hit && hit.until > now) return { value: { ...hit.value }, cached: true };
  const value = await db.get('users', id);
  prune(users);
  if (value) users.set(id, { value: { ...value }, until: now + TTL });
  else users.delete(id);
  return { value, cached: false };
}

async function getMemberships(db, userId, { fresh = false } = {}) {
  const now = Date.now();
  const hit = memberships.get(userId);
  if (!fresh && hit && hit.until > now) return { value: hit.value.map((m) => ({ ...m })), cached: true };
  const value = await db.query('memberships', [{ field: 'user_id', value: userId }]);
  prune(memberships);
  memberships.set(userId, { value: value.map((m) => ({ ...m })), until: now + TTL });
  return { value, cached: false };
}

/** بيتنادي من محوّلات القاعدة بعد أي كتابة */
function touched(c, id) {
  if (c === 'users') {
    if (id) users.delete(id);
    else users.clear();
  } else if (c === 'memberships') {
    memberships.clear();
  }
}

function clear() {
  users.clear();
  memberships.clear();
}

module.exports = { getUser, getMemberships, touched, clear, TTL };
