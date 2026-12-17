'use strict';

/**
 * الحضور بالكود: كل موظف له كود قصير (8 خانات) يُطبع QR ويُمسح على الكاشير
 * لتسجيل الدخول والخروج، وكل تسجيل مربوط بوردية الكاشير المفتوحة وقت المسح.
 *
 * القرارات:
 *   - الكود فريد داخل المحل فقط، والمسح بيتم داخل وردية مفتوحة للكاشير اللي بيمسح؛
 *     من غير وردية مفتوحة مفيش حضور، لأن الحضور معناه «مين كان على الأرض في الوردية دي».
 *   - الحالة الحالية محفوظة في وثيقة واحدة لكل موظف (`attendance_state`) فسؤال
 *     «مين موجود دلوقتي» قراءة استعلام واحد، مش مسح لكل الحركات.
 *   - حدث الخروج بيحمل وقت الدخول (`started_at`) ومدته بالقوايم، فتقارير الفترة
 *     بتُحسب من أحداث جوه الفترة وحدها، حتى لو الوردية عدّت نص الليل.
 */

const crypto = require('crypto');
const { HttpError } = require('../lib/errors');
const { asStr } = require('../lib/validate');
const staffCode = require('../lib/staffCode');
const finance = require('./finance');

const EVENTS = 'attendance_events';
const STATE = 'attendance_state';
const MINUTE = 60000;
/** أقصى مدى لتقرير الحضور: سنة */
const MAX_RANGE_DAYS = 366;

const stateId = (shopId, userId) => `${shopId}__${userId}`;
const eventId = () => `att_${crypto.randomUUID()}`;
const round1 = (n) => Math.round(n * 10) / 10;

function asDay(v, label) {
  const s = asStr(v, { max: 10 });
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, 'INVALID_DATE', `${label} غير صحيح (YYYY-MM-DD)`);
  return s;
}

/** أول لحظة في اليوم بتوقيت المحل */
function dayStart(date, tz) {
  const [y, m, d] = date.split('-').map(Number);
  return require('../lib/tz').zonedToUtc(y, m, d, 0, 0, tz);
}

/** مدى التقرير [from, to] بأيام المحل — النهاية حصرية (بداية اليوم اللي بعد `to`) */
function period(from, to, tz) {
  const f = asDay(from, 'تاريخ البداية');
  const t = asDay(to, 'تاريخ النهاية');
  const start = dayStart(f, tz);
  const endDay = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)) + 1));
  const end = require('../lib/tz').zonedToUtc(endDay.getUTCFullYear(), endDay.getUTCMonth() + 1, endDay.getUTCDate(), 0, 0, tz);
  if (!(start < end)) throw new HttpError(400, 'INVALID_PERIOD', 'تاريخ البداية بعد النهاية');
  if ((end - start) / 86400000 > MAX_RANGE_DAYS) throw new HttpError(400, 'PERIOD_TOO_LONG', 'المدى أكبر من سنة');
  return { from: f, to: t, start, end };
}

/**
 * يتأكد إن كل عضو نشط عنده كود، ويولّد الناقص. الكتابة مرة واحدة لكل موظف
 * جديد؛ النداء بعد كده قراءة واحدة على الأعضاء وبلا كتابة.
 */
async function ensureCodes(db, shopId) {
  const members = await db.query('memberships', [{ field: 'shop_id', value: shopId }]);
  const active = members.filter((m) => m.active !== false);
  const missing = active.filter((m) => !staffCode.parse(m.staff_code || ''));
  for (const m of missing) {
    let code = staffCode.generate();
    for (let i = 0; i < 5; i += 1) {
      const clash = await db.get('staff_codes', staffCode.docId(shopId, code));
      if (!clash) break;
      code = staffCode.generate();
    }
    await db.update('memberships', m.id, { staff_code: code });
    await db.set('staff_codes', staffCode.docId(shopId, code), {
      shop_id: shopId,
      code,
      user_id: m.user_id,
      active: true,
      created_at: Date.now(),
    });
    m.staff_code = code;
  }
  return active;
}

/** أسماء الموظفين: مستخدمون + عضويات + أكوادهم وحالتهم دلوقتي */
async function listStaff(db, shopId) {
  const members = await ensureCodes(db, shopId);
  const users = await Promise.all(members.map((m) => db.get('users', m.user_id).catch(() => null)));
  const states = await db.query(STATE, [{ field: 'shop_id', value: shopId }]);
  const stateBy = new Map(states.map((s) => [s.user_id, s]));
  const now = Date.now();
  return members
    .map((m, i) => {
      const user = users[i] || null;
      const st = stateBy.get(m.user_id) || null;
      const on = st && st.status === 'in';
      return {
        user_id: m.user_id,
        name: (user && user.display_name) || (user && user.email) || m.user_id,
        email: (user && user.email) || null,
        role: m.role || 'staff',
        active: m.active !== false && (!user || user.active !== false),
        branch_id: m.branch_id || null,
        code: m.staff_code || null,
        code_display: staffCode.display(m.staff_code),
        on_now: Boolean(on),
        since: on ? st.since : null,
        minutes: on ? Math.max(0, Math.round((now - st.since) / MINUTE)) : 0,
      };
    })
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

/** كود جديد لموظف: القديم يتقفل والجديد يبدأ فورًا */
async function regenerateCode(db, shopId, userId, actor) {
  const membership = await db.get('memberships', `mem_${shopId}_${userId}`);
  if (!membership || membership.shop_id !== shopId) throw new HttpError(404, 'NOT_FOUND', 'الموظف غير موجود في هذا المحل');
  if (membership.staff_code) {
    const old = await db.get('staff_codes', staffCode.docId(shopId, membership.staff_code));
    if (old) await db.update('staff_codes', old.id, { active: false, revoked_at: Date.now(), revoked_by: actor ? actor.user_id || null : null });
  }
  let code = staffCode.generate();
  for (let i = 0; i < 5; i += 1) {
    const clash = await db.get('staff_codes', staffCode.docId(shopId, code));
    if (!clash) break;
    code = staffCode.generate();
  }
  await db.update('memberships', membership.id, { staff_code: code });
  await db.set('staff_codes', staffCode.docId(shopId, code), {
    shop_id: shopId,
    code,
    user_id: userId,
    active: true,
    created_at: Date.now(),
  });
  return { user_id: userId, code, code_display: staffCode.display(code) };
}

/**
 * مسح كود: دخول لو الموظف بره، وخروج لو جوّه. مربوط بوردية الكاشير اللي بيمسح.
 * كل القراءات قبل الكتابة، والكتابة في معاملة واحدة على وثيقة الحالة.
 */
async function scan(db, shopId, actor, body) {
  const code = staffCode.parse(body && body.code);
  if (!code) throw new HttpError(400, 'INVALID_CODE', 'الكود غير صحيح — 8 خانات من بطاقة الموظف');
  const index = await db.get('staff_codes', staffCode.docId(shopId, code));
  if (!index || index.shop_id !== shopId || index.active === false) throw new HttpError(404, 'CODE_NOT_FOUND', 'الكود غير معروف في هذا المحل');
  const membership = await db.get('memberships', `mem_${shopId}_${index.user_id}`);
  if (!membership || membership.active === false) throw new HttpError(404, 'CODE_NOT_FOUND', 'الموظف غير نشط');
  const user = await db.get('users', index.user_id);
  if (user && user.active === false) throw new HttpError(404, 'CODE_NOT_FOUND', 'الموظف غير نشط');
  // الحضور مالوش معنى بلا وردية: لازم يكون في درج مفتوح للكاشير اللي بيمسح
  const shift = await finance.activeShift(db, shopId, actor);
  if (!shift) throw new HttpError(409, 'SHIFT_REQUIRED', 'افتح وردية الأول — الحضور بيتسجل على وردية مفتوحة');

  const now = Date.now();
  const id = stateId(shopId, index.user_id);
  const name = (user && (user.display_name || user.email)) || index.user_id;
  return db.runTransaction(async (tx) => {
    const state = await tx.get(STATE, id);
    const on = state && state.status === 'in';
    const kind = on ? 'out' : 'in';
    const branchId = shift.branch_id || actor.branch_id || null;
    const event = {
      id: eventId(),
      shop_id: shopId,
      branch_id: branchId,
      staff_user_id: index.user_id,
      staff_name: name,
      kind,
      at: now,
      shift_id: shift.id,
      by_user_id: actor.user_id || null,
      by_user_name: actor.user_name || null,
      code,
    };
    if (kind === 'out') {
      event.started_at = state.since;
      event.minutes = Math.max(0, Math.round((now - state.since) / MINUTE));
      event.started_shift_id = state.shift_id || null;
    }
    tx.create(EVENTS, event.id, event);
    tx.set(STATE, id, {
      shop_id: shopId,
      user_id: index.user_id,
      staff_name: name,
      status: kind,
      since: now,
      event_id: event.id,
      shift_id: shift.id,
      branch_id: branchId,
      last_minutes: kind === 'out' ? event.minutes : null,
    });
    return {
      staff: { user_id: index.user_id, name },
      kind,
      at: now,
      minutes: kind === 'out' ? event.minutes : null,
      since: kind === 'in' ? now : state.since,
      shift_id: shift.id,
      branch_id: branchId,
      on_now: kind === 'in',
    };
  });
}

/** مين موجود دلوقتي — استعلام واحد على وثائق الحالة */
async function onNow(db, shopId) {
  const rows = await db.query(STATE, [
    { field: 'shop_id', value: shopId },
    { field: 'status', value: 'in' },
  ]);
  const now = Date.now();
  return rows
    .map((s) => ({
      user_id: s.user_id,
      name: s.staff_name || s.user_id,
      since: s.since,
      minutes: Math.max(0, Math.round((now - s.since) / MINUTE)),
      hours: round1(Math.max(0, (now - s.since) / MINUTE) / 60),
      shift_id: s.shift_id || null,
      branch_id: s.branch_id || null,
    }))
    .sort((a, b) => a.since - b.since);
}

/**
 * ساعات الفترة لكل موظف. الجلسة = حدث خروج بيحمل وقت الدخول، أو جلسة مفتوحة
 * من وثيقة الحالة. كل جلسة تُقصّ على حدود الفترة، فجلسة عدّت نص الليل
 * بتتحسب الجزء اللي جوّه الفترة بس.
 */
async function summary(db, shopId, { from, to, tz }) {
  const range = period(from, to, tz);
  const events = await db.queryOrdered(
    EVENTS,
    [{ field: 'shop_id', value: shopId }, { field: 'at', op: '>=', value: range.start }],
    { orderBy: 'at', direction: 'asc' }
  );
  const now = Date.now();
  const sessions = new Map(); // staff_user_id → [{start, end, shift_id}]
  const names = new Map();
  const push = (userId, name, session) => {
    names.set(userId, names.get(userId) || name);
    if (!sessions.has(userId)) sessions.set(userId, []);
    sessions.get(userId).push(session);
  };
  const openBy = new Map();
  for (const e of events) {
    if (e.at >= range.end) continue;
    names.set(e.staff_user_id, names.get(e.staff_user_id) || e.staff_name);
    if (e.kind === 'in') {
      openBy.set(e.staff_user_id, { start: e.at, shift_id: e.shift_id || null });
    } else if (e.kind === 'out') {
      const started = typeof e.started_at === 'number' ? e.started_at : (openBy.get(e.staff_user_id) || {}).start;
      if (typeof started === 'number') {
        push(e.staff_user_id, e.staff_name, { start: started, end: e.at, shift_id: e.started_shift_id || e.shift_id || null });
      }
      openBy.delete(e.staff_user_id);
    }
  }
  // جلسات مفتوحة: من الحالة الحالية، ولو بدأت قبل الفترة بتتحسب من أولها
  const states = await db.query(STATE, [{ field: 'shop_id', value: shopId }, { field: 'status', value: 'in' }]);
  for (const s of states) {
    names.set(s.user_id, names.get(s.user_id) || s.staff_name);
    push(s.user_id, s.staff_name, { start: s.since, end: null, shift_id: s.shift_id || null, open: true });
  }

  const rows = [];
  let totalMinutes = 0;
  for (const [userId, list] of sessions) {
    const clipped = [];
    let minutes = 0;
    let isOpen = false;
    for (const s of list) {
      const start = Math.max(s.start, range.start);
      const end = Math.min(s.end === null ? now : s.end, range.end);
      if (end <= start) continue;
      const m = Math.max(0, Math.round((end - start) / MINUTE));
      if (s.open || s.end === null) isOpen = true;
      minutes += m;
      clipped.push({ start, end: s.end, minutes: m, shift_id: s.shift_id || null, open: Boolean(s.open || s.end === null) });
    }
    if (!clipped.length) continue;
    totalMinutes += minutes;
    rows.push({
      user_id: userId,
      name: names.get(userId) || userId,
      sessions: clipped.sort((a, b) => a.start - b.start),
      sessions_count: clipped.length,
      minutes,
      hours: round1(minutes / 60),
      open: isOpen,
    });
  }
  rows.sort((a, b) => b.minutes - a.minutes || String(a.name).localeCompare(String(b.name)));
  return {
    from: range.from,
    to: range.to,
    staff: rows,
    totals: { staff: rows.length, minutes: totalMinutes, hours: round1(totalMinutes / 60), open: rows.filter((r) => r.open).length },
  };
}

/** حضور وردية بعينها (لصفحة تفاصيل الوردية) */
async function forShift(db, shopId, shiftId) {
  const rows = await db.query(EVENTS, [
    { field: 'shop_id', value: shopId },
    { field: 'shift_id', value: shiftId },
  ]);
  return rows
    .sort((a, b) => a.at - b.at)
    .map((e) => ({
      user_id: e.staff_user_id,
      name: e.staff_name,
      kind: e.kind,
      at: e.at,
      minutes: typeof e.minutes === 'number' ? e.minutes : null,
      by: e.by_user_name || null,
    }));
}

module.exports = {
  EVENTS,
  STATE,
  MAX_RANGE_DAYS,
  stateId,
  ensureCodes,
  listStaff,
  regenerateCode,
  scan,
  onNow,
  summary,
  forShift,
  period,
};
