'use strict';

/**
 * Cafe-local time. Vercel functions run in UTC, so anything that depends on
 * the wall clock (opening hours, "this month", hourly charts) must be computed
 * in the cafe's own time zone, not the server's.
 */
const BY_CURRENCY = {
  EGP: 'Africa/Cairo',
  SAR: 'Asia/Riyadh',
  AED: 'Asia/Dubai',
  KWD: 'Asia/Kuwait',
  QAR: 'Asia/Qatar',
  BHD: 'Asia/Bahrain',
  OMR: 'Asia/Muscat',
};
const DEFAULT_TZ = 'Africa/Cairo';

function isValidTz(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function shopTz(shop) {
  if (shop && isValidTz(shop.timezone)) return shop.timezone;
  return BY_CURRENCY[(shop && shop.currency) || 'EGP'] || DEFAULT_TZ;
}

const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }
  return fmtCache.get(tz);
}
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** wall-clock parts of `ms` in time zone `tz` */
function zonedParts(ms, tz = DEFAULT_TZ) {
  const p = {};
  for (const part of fmt(tz).formatToParts(new Date(ms))) p[part.type] = part.value;
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: WD[p.weekday],
  };
}

/** UTC ms of a wall-clock time in `tz` (handles DST by one correction pass) */
function zonedToUtc(year, month, day, hour = 0, minute = 0, tz = DEFAULT_TZ) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const p = zonedParts(guess, tz);
  const asIfUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  let out = guess - (asIfUtc - guess);
  const p2 = zonedParts(out, tz);
  const asIfUtc2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute);
  if (asIfUtc2 !== Date.UTC(year, month - 1, day, hour, minute)) out -= asIfUtc2 - Date.UTC(year, month - 1, day, hour, minute);
  return out;
}

function monthStartMs(tz = DEFAULT_TZ, now = Date.now()) {
  const p = zonedParts(now, tz);
  return zonedToUtc(p.year, p.month, 1, 0, 0, tz);
}

function dayKey(ms, tz = DEFAULT_TZ) {
  const p = zonedParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

module.exports = { shopTz, zonedParts, zonedToUtc, monthStartMs, dayKey, isValidTz, DEFAULT_TZ };
