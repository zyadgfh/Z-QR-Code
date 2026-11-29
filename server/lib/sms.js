'use strict';

/**
 * بوابات الرسائل النصية SMS (توسعة NOTIF) — واجهة مجردة بعدة مزوّدين:
 * twilio / vonage / msg91 / generic (webhook HTTP خاص بأي مزوّد محلي).
 * المفاتيح من متغيرات البيئة فقط؛ بدون مزوّد مُعدّ تُعطَّل القناة بصمت
 * (provider=null) تمامًا كباقي قنوات الإشعارات، ولا تؤثر على الطلبات إطلاقًا.
 *
 * ملاحظة الأرقام: تُرسل كما هي بعد تنظيف المسافات — يفضَّل الصيغة الدولية
 * (+20…) لضمان القبول عند المزوّدين.
 */

/** تنظيف الفواصل فقط — يبقى الشكل كما أُدخل */
function normalizePhone(raw) {
  return String(raw || '').replace(/[\s\-()]/g, '');
}

/**
 * تحويل الرقم لصيغة دولية E.164 يفهمها كل المزوّدين:
 * +20… تبقى كما هي · 00… تُستبدل بـ + · أرقام محلية تبدأ بـ 0 تُسبق برمز
 * الدولة الافتراضي (DEFAULT_COUNTRY_CODE — مصر 20 غيابًا).
 */
function toE164(raw, fallbackCountry = '20') {
  let d = normalizePhone(raw);
  if (!d) return '';
  if (d.startsWith('+')) return d;
  if (d.startsWith('00')) return '+' + d.slice(2);
  if (d.startsWith('0')) return '+' + String(fallbackCountry || '20').replace(/^\+/, '') + d.slice(1);
  return '+' + d;
}

function createSms(env = {}) {
  const provider = String(env.SMS_PROVIDER || '').trim().toLowerCase();
  const configured =
    (provider === 'twilio' && Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER)) ||
    (provider === 'vonage' && Boolean(env.VONAGE_API_KEY && env.VONAGE_API_SECRET && env.VONAGE_FROM_NUMBER)) ||
    (provider === 'msg91' && Boolean(env.MSG91_AUTH_KEY)) ||
    (provider === 'generic' && Boolean(env.SMS_WEBHOOK_URL));

  /**
   * إرسال رسالة واحدة — لا يرمي أخطاء أبدًا؛ يرجع { sent, provider, reason? }
   * حتى تبقى القناة fire-and-forget آمنة داخل تدفق الطلبات.
   */
  async function send(to, text) {
    if (!configured) return { sent: false, provider: null, reason: 'NOT_CONFIGURED' };
    if (!to || !text) return { sent: false, provider, reason: 'NO_RECIPIENT' };
    const dest = toE164(to, env.DEFAULT_COUNTRY_CODE || '20');
    if (!dest) return { sent: false, provider, reason: 'NO_RECIPIENT' };
    try {
      if (provider === 'twilio') return await sendTwilio(dest, text);
      if (provider === 'vonage') return await sendVonage(dest, text);
      if (provider === 'msg91') return await sendMsg91(dest, text);
      if (provider === 'generic') return await sendGeneric(dest, text);
      return { sent: false, provider: null, reason: 'UNKNOWN_PROVIDER' };
    } catch (e) {
      console.error('[sms]', e.message);
      return { sent: false, provider, reason: 'SEND_FAILED' };
    }
  }

  async function sendTwilio(to, text) {
    const sid = env.TWILIO_ACCOUNT_SID;
    const auth = Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: normalizePhone(to), From: env.TWILIO_FROM_NUMBER, Body: text.slice(0, 1600) }),
    });
    if (!res.ok) throw new Error(`twilio: ${res.status}`);
    return { sent: true, provider: 'twilio' };
  }

  async function sendVonage(to, text) {
    const res = await fetch('https://rest.nexmo.com/sms/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: env.VONAGE_API_KEY,
        api_secret: env.VONAGE_API_SECRET,
        to: normalizePhone(to).replace(/^\+/, ''),
        from: env.VONAGE_FROM_NUMBER,
        text: text.slice(0, 1600),
        type: 'unicode',
      }),
    });
    const json = await res.json().catch(() => null);
    const status = json && json.messages && json.messages[0] && json.messages[0].status;
    if (!res.ok || String(status) !== '0') throw new Error(`vonage: ${status || res.status}`);
    return { sent: true, provider: 'vonage' };
  }

  async function sendMsg91(to, text) {
    const res = await fetch('https://api.msg91.com/api/v2/sendsms', {
      method: 'POST',
      headers: { authkey: env.MSG91_AUTH_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: env.MSG91_SENDER || 'QRMENU',
        route: env.MSG91_ROUTE || '4',
        country: env.MSG91_COUNTRY || '20',
        sms: [{ to: [normalizePhone(to).replace(/^\+/, '')], message: text.slice(0, 1600) }],
      }),
    });
    if (!res.ok) throw new Error(`msg91: ${res.status}`);
    return { sent: true, provider: 'msg91' };
  }

  async function sendGeneric(to, text) {
    const headers = { 'content-type': 'application/json' };
    if (env.SMS_WEBHOOK_TOKEN) headers.authorization = `Bearer ${env.SMS_WEBHOOK_TOKEN}`;
    const res = await fetch(env.SMS_WEBHOOK_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to: normalizePhone(to), text: text.slice(0, 1600), provider: 'generic' }),
    });
    if (!res.ok) throw new Error(`generic: ${res.status}`);
    return { sent: true, provider: 'generic' };
  }

  return { provider: configured ? provider : null, send };
}

module.exports = { createSms, normalizePhone, toE164 };
