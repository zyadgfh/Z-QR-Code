// استعادة كلمة المرور: تيليجرام أو Google Authenticator فقط، والمستخدم يختار (DEAD-04 / INC-01)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startServer, api, login, NILE_OWNER } from './helpers.mjs';

const require = createRequire(import.meta.url);
const totp = require('../server/lib/totp');
const SECRET = 'whsec-recovery-test';
const ENV = { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_USERNAME: 'Z_QR_Menu_bot' };

function telegramMock() {
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes('api.telegram.org')) {
      if (String(url).includes('sendMessage')) sent.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { url: '' } }) };
    }
    throw new Error('unexpected fetch: ' + url);
  };
  return { sent, fetchImpl };
}

const hook = (base, update) => fetch(`${base}/api/public/notify/telegram`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET },
  body: JSON.stringify(update),
});

async function linkTelegram(base, token, chatId) {
  const link = await api(base, '/api/auth/recovery/telegram/link', { method: 'POST', token });
  assert.equal(link.status, 200, JSON.stringify(link.json));
  assert.match(link.json.code, /^usr_[A-Za-z0-9_-]{32}$/);
  assert.equal(link.json.bot_url, `https://t.me/Z_QR_Menu_bot?start=${link.json.code}`);
  await hook(base, { message: { chat: { id: chatId, type: 'private' }, from: { id: chatId }, text: `/start ${link.json.code}` } });
  return link.json.code;
}

const lastCode = (sent, chatId) => {
  const m = [...sent].reverse().find((x) => String(x.chat_id) === String(chatId) && /\d{6}/.test(x.text));
  return m && /(\d{6})/.exec(m.text)[1];
};

test('تيليجرام: ربط من اللوحة ← رمز للبوت ← كلمة جديدة؛ الجلسات تُبطل والرمز لمرة واحدة', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({ env: ENV, fetchImpl: tg.fetchImpl });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const code = await linkTelegram(base, token, 4242);
  const me = await api(base, '/api/auth/me', { token });
  assert.equal(me.json.user.telegram_recovery_linked, true);
  // الرابط لمرة واحدة
  await hook(base, { message: { chat: { id: 999, type: 'private' }, text: `/start ${code}` } });
  const owner = (await db.query('users', [{ field: 'email', value: NILE_OWNER.email }]))[0];
  assert.equal(owner.telegram_recovery_chat_id, '4242');

  const send = await api(base, '/api/auth/recovery/telegram/send', { method: 'POST', body: { identifier: NILE_OWNER.email } });
  assert.equal(send.status, 200);
  const otp = lastCode(tg.sent, 4242);
  assert.ok(otp, 'code delivered to the linked chat');
  assert.ok(!JSON.stringify(await db.get('users', owner.id)).includes(otp), 'code is stored hashed only');

  const wrong = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: otp === '000000' ? '111111' : '000000', new_password: 'brand-new-pass' } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.error.code, 'RECOVERY_FAILED');

  const ok = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: otp, new_password: 'brand-new-pass' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.token, undefined, 'no auto-login: 2FA still applies at next sign-in');
  assert.equal((await api(base, '/api/auth/me', { token })).status, 401, 'old sessions revoked');
  assert.equal((await api(base, '/api/auth/login', { method: 'POST', body: { email: NILE_OWNER.email, password: NILE_OWNER.password } })).status, 401);
  assert.equal((await api(base, '/api/auth/login', { method: 'POST', body: { email: NILE_OWNER.email, password: 'brand-new-pass' } })).status, 200);
  assert.ok(tg.sent.some((m) => String(m.chat_id) === '4242' && m.text.includes('تم تغيير كلمة مرور')), 'security notice sent');

  const replay = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: otp, new_password: 'another-pass-1' } });
  assert.equal(replay.status, 400, 'code is single use');
});

test('لا كشف للحسابات: نفس الرد لحساب غير موجود أو غير مربوط، ولا رسالة تُرسل', async () => {
  const tg = telegramMock();
  const { base } = await startServer({ env: ENV, fetchImpl: tg.fetchImpl });
  const a = await api(base, '/api/auth/recovery/telegram/send', { method: 'POST', body: { identifier: 'ghost@nowhere.io' } });
  const b = await api(base, '/api/auth/recovery/telegram/send', { method: 'POST', body: { identifier: NILE_OWNER.email } });
  assert.equal(a.status, 200);
  assert.deepEqual(a.json, b.json);
  assert.equal(tg.sent.length, 0);
  const ra = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: 'ghost@nowhere.io', method: 'totp', code: '123456', new_password: 'whatever-123' } });
  const rb = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'totp', code: '123456', new_password: 'whatever-123' } });
  assert.equal(ra.status, 400);
  assert.deepEqual(ra.json, rb.json, 'identical failure for missing account and account without 2FA');
  const bad = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'email', code: '123456', new_password: 'whatever-123' } });
  assert.equal(bad.json.error.code, 'INVALID_METHOD', 'only telegram or totp');
});

test('Google Authenticator: رمز المصادق الحالي يعيّن كلمة جديدة، ولا يُعاد استخدامه، والدخول بعدها يطلب 2FA', async () => {
  const { base, db } = await startServer({ env: ENV, fetchImpl: telegramMock().fetchImpl });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  const setup = await api(base, '/api/auth/2fa/setup', { method: 'POST', token });
  const now = () => totp.totpCodeAtStep(totp.base32Decode(setup.json.secret), Math.floor(Date.now() / 30000));
  assert.equal((await api(base, '/api/auth/2fa/verify', { method: 'POST', token, body: { code: now() } })).status, 200);

  const code = now();
  const ok = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'totp', code, new_password: 'totp-new-pass' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.mfa_required_on_login, true);
  const again = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'totp', code, new_password: 'totp-new-pass-2' } });
  assert.equal(again.status, 400, 'same authenticator code cannot be reused');
  const li = await api(base, '/api/auth/login', { method: 'POST', body: { email: NILE_OWNER.email, password: 'totp-new-pass' } });
  assert.equal(li.json.mfa_required, true);
  // تيليجرام غير مربوط → طريقة تيليجرام تفشل بنفس الرسالة
  const viaTg = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: '123456', new_password: 'x-new-pass-1' } });
  assert.equal(viaTg.json.error.code, 'RECOVERY_FAILED');
  const u = (await db.query('users', [{ field: 'email', value: NILE_OWNER.email }]))[0];
  assert.equal(u.password_recovered_via, 'totp');
});

test('5 محاولات خاطئة تقفل الاستعادة للحساب وتُسقط الرمز الحالي', async () => {
  const tg = telegramMock();
  const { base, db } = await startServer({ env: ENV, fetchImpl: tg.fetchImpl });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await linkTelegram(base, token, 5151);
  await api(base, '/api/auth/recovery/telegram/send', { method: 'POST', body: { identifier: NILE_OWNER.email } });
  const otp = lastCode(tg.sent, 5151);
  const wrongCode = otp === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i += 1) {
    await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: wrongCode, new_password: 'lock-test-pass' } });
  }
  const u = (await db.query('users', [{ field: 'email', value: NILE_OWNER.email }]))[0];
  assert.ok(u.recovery_locked_until > Date.now());
  assert.equal(u.recovery_otp_hash, null);
  const late = await api(base, '/api/auth/recovery/reset', { method: 'POST', body: { identifier: NILE_OWNER.email, method: 'telegram', code: otp, new_password: 'lock-test-pass' } });
  assert.equal(late.status, 400, 'correct code rejected while locked');
});

test('فك ربط تيليجرام يوقف وصول الرموز', async () => {
  const tg = telegramMock();
  const { base } = await startServer({ env: ENV, fetchImpl: tg.fetchImpl });
  const token = await login(base, NILE_OWNER.email, NILE_OWNER.password);
  await linkTelegram(base, token, 6161);
  assert.equal((await api(base, '/api/auth/recovery/telegram', { method: 'DELETE', token })).status, 200);
  assert.equal((await api(base, '/api/auth/me', { token })).json.user.telegram_recovery_linked, false);
  const before = tg.sent.length;
  await api(base, '/api/auth/recovery/telegram/send', { method: 'POST', body: { identifier: NILE_OWNER.email } });
  assert.equal(tg.sent.length, before);
});
