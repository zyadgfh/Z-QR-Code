'use strict';

const INDEX_DEFS = require('../../firestore.indexes.json');

/**
 * إنشاء الفهارس المركبة التي يحتاجها queryPaged (فلتر مساواة + ترتيب) تلقائيًا
 * عبر Firestore Admin REST باستخدام Service Account من البيئة — بديل بلا نقرات
 * عن نشر firestore.indexes.json بالـCLI. المتاحات المسبقة (stg_*) لا ترث فهارس
 * المجموعات الأصلية، لذا تُنشأ لكل بادئة مطبقة. ALREADY_EXISTS نجاح (idempotent).
 *
 * المفعِّل: FIRESTORE_INDEX_BOOTSTRAP=1 (staging فقط — الإنتاج لا يحتاجه).
 */

const API = 'https://firestore.googleapis.com/v1';

async function ensureFirestoreIndexes(opts = {}) {
  const { env = process.env, fetchFn = fetch } = opts;
  const b64 = env.FIREBASE_SERVICE_ACCOUNT_B64;
  if (!b64) throw new Error('FIREBASE_SERVICE_ACCOUNT_B64 مطلوب لإنشاء الفهارس');
  const sa = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  const databaseId = env.FIRESTORE_DB_ID || '(default)';
  const parent = `${API}/projects/${sa.project_id}/databases/${encodeURIComponent(databaseId)}/indexes`;

  const makeClient = opts.makeClient || (async () => {
    const { GoogleAuth } = require('google-auth-library');
    const auth = new GoogleAuth({ credentials: sa, scopes: ['https://www.googleapis.com/auth/datastore'] });
    return auth.getClient();
  });
  const client = await makeClient(sa);
  const { token } = await client.getAccessToken();
  if (!token) throw new Error('تعذر الحصول على توكن الوصول لـ Firestore Admin');

  const prefixes = ['', ...(env.FIRESTORE_COLLECTION_PREFIX ? [env.FIRESTORE_COLLECTION_PREFIX] : [])];
  const plainText = (t) => String(t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const results = [];
  // v1 رفض بـ404 حيًا (HTML) وschema v1beta1 مختلف: collectionId + order (بدون queryScope) — وهو السطح المخدوم لعمليات الفهارس
  let apiVersion = env.FIRESTORE_INDEX_API_VERSION || 'v1beta1';
  const definitions = [];
  for (const prefix of prefixes) {
    for (const def of INDEX_DEFS.indexes) {
      const collection = prefix + def.collectionGroup;
      const name = `${collection}(${def.fields.map((f) => `${f.fieldPath}:${(f.order || 'ASCENDING').slice(0, 3)}`).join(',')})`;
      const payload = apiVersion === 'v1'
        ? { queryScope: 'COLLECTION', collectionGroup: collection, fields: def.fields.map((f) => ({ fieldPath: f.fieldPath, order: f.order || 'ASCENDING' })) }
        : { collectionId: collection, fields: def.fields.map((f) => ({ fieldPath: f.fieldPath, order: f.order || 'ASCENDING' })) };
      definitions.push({ name, collection, fields: def.fields });
      const parent = `${API.replace('/v1', '')}/${apiVersion}/projects/${sa.project_id}/databases/${encodeURIComponent(databaseId)}/indexes`;
      try {
        const res = await fetchFn(parent, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const text = await res.text();
        if (res.ok || res.status === 409) {
          results.push({ index: name, ok: true, status: res.status, api: apiVersion });
        } else {
          results.push({ index: name, ok: false, status: res.status, api: apiVersion, error: plainText(text).slice(0, 400) });
        }
      } catch (err) {
        results.push({ index: name, ok: false, api: apiVersion, error: String(err && err.message).slice(0, 400) });
      }
    }
  }
  // الفهارس بعد القبول تُبنى خلال دقائق — انتظر جاهزيتها عبر list قبل الإعلان
  const listParent = `${API.replace('/v1', '')}/${apiVersion}/projects/${sa.project_id}/databases/${encodeURIComponent(databaseId)}/indexes`;
  const maxPolls = Number(env.FIRESTORE_INDEX_POLL_TRIES || 30);
  let ready = false;
  let lastState = '';
  for (let i = 0; i < maxPolls; i++) {
    await new Promise((r) => setTimeout(r, i === 0
      ? Number(env.FIRESTORE_INDEX_POLL_DELAY_MS || 5000)
      : Number(env.FIRESTORE_INDEX_POLL_STEP_MS || 15000)));
    try {
      const res = await fetchFn(listParent, { method: 'GET', headers: { authorization: `Bearer ${token}` } });
      const text = await res.text();
      let list = [];
      try { list = JSON.parse(text).indexes || []; } catch { /* HTML رفض — سجل وأعد */ }
      const doneAll = definitions.every((d) =>
        list.some((ix) =>
          ix.state === 'READY' &&
          (ix.collectionId === d.collection || ix.collectionGroup === d.collection) &&
          Array.isArray(ix.fields) && ix.fields.length === d.fields.length &&
          d.fields.every((f, j) =>
            ix.fields[j].fieldPath === f.fieldPath &&
            (ix.fields[j].direction || ix.fields[j].order) === (f.order || 'ASCENDING')
          )
        )
      );
      lastState = `${list.length} فهرس مرصود`;
      if (doneAll) { ready = true; break; }
    } catch (err) {
      lastState = String(err && err.message).slice(0, 120);
    }
  }
  const failed = results.filter((r) => !r.ok);
  return { apiVersion, ready, lastState, total: results.length, failedCount: failed.length, failed, results };
}

module.exports = { ensureFirestoreIndexes };
