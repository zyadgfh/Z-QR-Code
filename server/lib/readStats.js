'use strict';

/**
 * عدّاد قرايات Firestore لكل مسار (بيقول أنهي شاشة بتاكل الحصة اليومية: 50 ألف قراية).
 * - AsyncLocalStorage بيربط كل قراية بالطلب اللي عملها من غير ما نمرّر حاجة بين الدوال.
 * - الأرقام في ذاكرة النسخة بس (بتتصفّر مع كل cold start) وبتتعرض للأدمن على /api/admin/read-stats.
 * - الطلب اللي بيقرا 15 مستند أو أكتر بيتسجل سطر في اللوج: [reads] GET /api/... n=19
 */
const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();
const routes = new Map(); // label -> { requests, reads, max }
const since = Date.now();
const LOG_AT = 15;

function record(n) {
  const store = als.getStore();
  const add = Number.isFinite(n) && n > 0 ? n : 0;
  if (store && add) store.reads += add;
}

function middleware() {
  return (req, res, next) => {
    const store = { reads: 0 };
    res.on('finish', () => {
      const path = (req.baseUrl || '') + ((req.route && req.route.path) || '');
      const label = `${req.method} ${path || req.path.replace(/[0-9a-f-]{8,}/gi, ':id')}`;
      const row = routes.get(label) || { requests: 0, reads: 0, max: 0 };
      row.requests += 1;
      row.reads += store.reads;
      row.max = Math.max(row.max, store.reads);
      routes.set(label, row);
      if (store.reads >= LOG_AT) console.log(`[reads] ${label} n=${store.reads}`);
    });
    als.run(store, next);
  };
}

function snapshot() {
  const rows = [...routes.entries()]
    .map(([route, v]) => ({ route, requests: v.requests, reads: v.reads, avg: v.requests ? Math.round((v.reads / v.requests) * 10) / 10 : 0, max: v.max }))
    .sort((a, b) => b.reads - a.reads);
  return { since, total_reads: rows.reduce((s, r) => s + r.reads, 0), routes: rows.slice(0, 40) };
}

module.exports = { record, middleware, snapshot };
