'use strict';

/**
 * مقاييس التشغيل وسطر اليوم (المرحلة 6، البند 4) — مجاني بالكامل وبلا كرون جديد.
 *
 * المبدأ: كل رقم هنا مقروء من بيانات متخزنة أصلًا (طلبات، أحداث اشتراك، حالة
 * النسخ، طلبات الدفع) أو من عدّاد في الذاكرة. مفيش خدمة مراقبة مدفوعة، ومفيش
 * استطلاع شبكة، ومفيش قراءة تخص محلًا واحدًا في حلقة.
 *
 * مين بيشغّله: كرون الاحتفاظ اليومي الموجود (/api/cron/retention) بعد دورة حياة
 * الاشتراك. مفيش كرون ثالث، وVercel Hobby مسموح له باثنين فقط.
 *
 * مخرجاته:
 *   - وثيقة ops_daily واحدة لكل يوم (سطر اليوم + المقاييس) يقرأها الأدمن من
 *     /api/admin/ops/daily ويوصل نصها على تيليجرام/البوش عبر
 *     platformNotifications.notifyAdmins الموجود أصلًا.
 *   - تنبيهات لقواعد قابلة للتصرّف فقط، مع تهدئة (cooldown) عشان ما يبقاش سبام.
 *
 * ما لا يُنبَّه عليه بقصد: نسبة أخطاء HTTP من نسخة واحدة (cold start بيصفّرها)،
 * ومحل بلا طلبات لأن مفيش زباين — الاتنين بيظهروا في السطر، ومش بيصحّوا حدًا.
 */

const DAY = 24 * 60 * 60 * 1000;
const DAILY = 'ops_daily';
const ALERT_STATE = 'ops_alert_state';
const ALERT_STATE_ID = 'default';
const ORDERS_LIMIT = 2000;
const QUIET_AFTER_MS = 48 * 60 * 60 * 1000;

function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function pct(part, whole) {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

/** يجمع المقاييس من المتخزَّن — بلا كتابة وبلا إشعار */
async function collect(db, { now = Date.now(), windowMs = DAY, opsCounters = null } = {}) {
  const since = now - windowMs;
  const [orders, subEvents, connections, shops, pendingPayments] = await Promise.all([
    db
      .queryOrdered('orders', [{ field: 'created_at', op: '>=', value: since }], {
        orderBy: 'created_at',
        direction: 'desc',
        limit: ORDERS_LIMIT,
      })
      .catch(() => []),
    db
      .queryOrdered('subscription_events', [{ field: 'created_at', op: '>=', value: since }], {
        orderBy: 'created_at',
        direction: 'desc',
        limit: 500,
      })
      .catch(() => []),
    db.query('backup_connections', []).catch(() => []),
    db.query('shops', []).catch(() => []),
    db.query('payment_requests', [{ field: 'status', value: 'pending' }]).catch(() => []),
  ]);

  const created = orders.length;
  const cancelled = orders.filter((o) => o && o.status === 'cancelled').length;
  const done = orders.filter((o) => o && o.status === 'done').length;
  const activeShops = new Set(orders.map((o) => o && o.shop_id).filter(Boolean));

  // محل بياخد طلبات ومتوقف فعليًا: موقوف/مقفول/مؤرشف — كلها حالة متخزنة، بلا قراءة إضافية
  const shopsLive = (shops || []).filter((s) => s && s.archived !== true);
  const stopped = shopsLive.filter((s) => s.locked === true || s.subscription_state === 'suspended');
  // محل «ساكت»: من غير طلبات في النافذة. ملاحظة، مش تنبيه — ممكن يكون مفيش زباين.
  const quiet = shopsLive.filter((s) => !activeShops.has(s.id));

  const transitions = {};
  for (const ev of subEvents || []) {
    if (!ev || ev.kind !== 'transition') continue;
    const to = String(ev.to || 'unknown');
    transitions[to] = (transitions[to] || 0) + 1;
  }

  const connected = (connections || []).filter((c) => c && c.refresh_token_enc);
  const failing = connected.filter((c) => c.last_status === 'error');
  const stale = connected.filter(
    (c) => !c.last_backup_at || now - Number(c.last_backup_at) > 2 * DAY
  );

  const stalePayments = (pendingPayments || []).filter(
    (p) => p && now - Number(p.created_at || 0) >= DAY
  ).length;

  const nameOf = new Map((shops || []).map((s) => [s.id, s.name || s.slug || s.id]));
  const names = (rows) => rows.slice(0, 5).map((c) => String(nameOf.get(c.shop_id) || c.shop_id));

  return {
    at: now,
    window_ms: windowMs,
    orders: {
      created,
      done,
      cancelled,
      failure_rate: pct(cancelled, created),
      capped: created >= ORDERS_LIMIT,
    },
    shops: {
      total: (shops || []).length,
      live: shopsLive.length,
      active: activeShops.size,
      quiet_count: quiet.length,
      quiet: quiet.slice(0, 5).map((s) => String(s.name || s.slug || s.id)),
      stopped_count: stopped.length,
      stopped: stopped.slice(0, 5).map((s) => String(s.name || s.slug || s.id)),
    },
    subscriptions: {
      transitions,
      events: (subEvents || []).length,
      suspended_now: stopped.length,
    },
    backups: {
      connected: connected.length,
      failing: names(failing),
      failing_count: failing.length,
      stale: names(stale),
      stale_count: stale.length,
    },
    payments: { pending_stale: stalePayments },
    http: opsCounters && typeof opsCounters.snapshot === 'function' ? opsCounters.snapshot(now) : null,
  };
}

/** القواعد اللي تستاهل تصحّي صاحبه — كل واحدة ليها سبب يتصرّف فيه */
function alertsOf(metrics) {
  const out = [];
  const o = metrics.orders;
  if (o.created >= 5 && o.cancelled >= 3 && o.failure_rate >= 20) {
    out.push({
      key: 'orders_failing',
      title: 'طلبات بتفشل',
      body: `${o.cancelled} طلب ملغي من ${o.created} في آخر 24 ساعة (${o.failure_rate}%)`,
    });
  }
  if (metrics.shops.stopped_count > 0) {
    out.push({
      key: 'shop_stopped',
      title: 'محل متوقف عن استقبال الطلبات',
      body: `${metrics.shops.stopped_count} محل موقوف/مقفول: ${metrics.shops.stopped.join('، ')}`,
    });
  }
  if (metrics.backups.failing_count > 0) {
    out.push({
      key: 'backup_failing',
      title: 'نسخة احتياطية فاشلة',
      body: `آخر نسخة فشلت عند: ${metrics.backups.failing.join('، ')} — يحتاج إعادة ربط درايف`,
    });
  }
  if (metrics.backups.stale_count > 0) {
    out.push({
      key: 'backup_stale',
      title: 'نسخة احتياطية متأخرة',
      body: `مرّ يومان بلا نسخة ناجحة عند: ${metrics.backups.stale.join('، ')}`,
    });
  }
  return out;
}

/** سطر اليوم: قصير ومقروء على تيليجرام (بلا إيموجي وبلا أرقام زايدة) */
function dailyLine(metrics, now = Date.now()) {
  const d = new Date(now);
  const date = `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
  const o = metrics.orders;
  const s = metrics.subscriptions;
  const b = metrics.backups;
  const lines = [
    `سطر ${date}: ${o.created} طلب · ${o.cancelled} ملغي (${o.failure_rate}%) · ${metrics.shops.active}/${metrics.shops.live} محل بيبيع`,
    `اشتراكات: ${Object.entries(s.transitions).map(([k, v]) => `${k} ${v}`).join(' · ') || 'بلا انتقال'} · موقوف الآن ${s.suspended_now}`,
    `نسخ: ${b.connected} مربوط · ${b.failing_count} فاشل · ${b.stale_count} متأخر · دفعات معلّقة +24س: ${metrics.payments.pending_stale}`,
  ];
  if (metrics.http) {
    lines.push(`أخطاء 5xx: ${metrics.http.error_rate}% من ${metrics.http.requests} طلب (نسخة واحدة، منذ ${dayKey(metrics.http.since)})`);
  }
  return lines.join('\n');
}

async function alertStateOf(db) {
  try {
    const doc = await db.get(ALERT_STATE, ALERT_STATE_ID);
    return (doc && doc.keys) || {};
  } catch {
    return {};
  }
}

async function saveAlertState(db, keys, now) {
  try {
    await db.set(ALERT_STATE, ALERT_STATE_ID, { id: ALERT_STATE_ID, keys, updated_at: now });
  } catch {
    /* حالة التهدئة ليست حرجة: أسوأ حالة تنبيه مكرر */
  }
}

/**
 * التشغيل اليومي: يجمع، يكتب وثيقة اليوم، يبعت السطر والتنبيهات.
 * @returns {Promise<{metrics: object, line: string, alerts: object[], sent: number}>}
 */
async function runDaily({ db, env = {}, platformNotifications = null, now = Date.now(), notify = true } = {}) {
  const opsCounters = require('../lib/opsCounters');
  const metrics = await collect(db, { now, opsCounters });
  const line = dailyLine(metrics, now);
  const alerts = alertsOf(metrics);
  const cooldownMs = Math.max(60_000, Number(env.OPS_ALERT_COOLDOWN_MS) || 12 * 60 * 60 * 1000);

  const key = dayKey(now);
  try {
    await db.set(DAILY, key, {
      id: key,
      created_at: now,
      line,
      metrics,
      alerts: alerts.map((a) => a.key),
    });
  } catch {
    /* فشل كتابة الوثيقة لا يمنع الإشعار */
  }

  let sent = 0;
  if (notify && platformNotifications && typeof platformNotifications.notifyAdmins === 'function') {
    const daily = await platformNotifications
      .notifyAdmins('ops_daily', { id: key, title: 'سطر اليوم', body: line }, { title: 'سطر اليوم', body: line })
      .catch(() => null);
    if (daily) sent += 1;

    const state = await alertStateOf(db);
    let changed = false;
    for (const alert of alerts) {
      const last = Number(state[alert.key] || 0);
      if (last && now - last < cooldownMs) continue;
      const out = await platformNotifications
        .notifyAdmins(`ops_${alert.key}`, { id: `${key}:${alert.key}`, title: alert.title, body: alert.body }, {
          title: alert.title,
          body: alert.body,
        })
        .catch(() => null);
      if (out) {
        state[alert.key] = now;
        changed = true;
        sent += 1;
      }
    }
    if (changed) await saveAlertState(db, state, now);
  }

  return { metrics, line, alerts, sent };
}

async function recent(db, { limit = 14 } = {}) {
  const rows = await db
    .queryOrdered(DAILY, [], { orderBy: 'created_at', direction: 'desc', limit })
    .catch(() => []);
  return rows.map((r) => ({ day: r.id, created_at: r.created_at, line: r.line, alerts: r.alerts || [] }));
}

module.exports = { collect, alertsOf, dailyLine, runDaily, recent, dayKey, DAILY };
