'use strict';

/**
 * Run a job at most once per `ms` for a given key, per database instance.
 * Used for housekeeping (deleting idle chats and waiter calls) that used to run
 * on every staff poll. Per instance only: on serverless each warm instance
 * cleans up on its own schedule, which is fine for cleanup work.
 */
const lastRun = new WeakMap();

function shouldRun(db, key, ms) {
  let m = lastRun.get(db);
  if (!m) {
    m = new Map();
    lastRun.set(db, m);
  }
  const now = Date.now();
  if (now - (m.get(key) || 0) < ms) return false;
  m.set(key, now);
  if (m.size > 5000) m.clear();
  return true;
}

module.exports = { shouldRun };
