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
  let apiVersion = env.FIRESTORE_INDEX_API_VERSION || 'v1'; // v1 مرفوض أحيانًا بـ404 — v1beta1 السطح المخدوم
  for (const prefix of prefixes) {
    for (const def of INDEX_DEFS.indexes) {
      const collection = prefix + def.collectionGroup;
      const name = `${collection}(${def.fields.map((f) => `${f.fieldPath}:${(f.order || 'ASCENDING').slice(0, 3)}`).join(',')})`;
      let done = false;
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        const parent = `${API.replace('/v1', '')}/${apiVersion}/projects/${sa.project_id}/databases/${encodeURIComponent(databaseId)}/indexes`;
        try {
          const res = await fetchFn(parent, {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ queryScope: def.queryScope || 'COLLECTION', fields: def.fields }),
          });
          const text = await res.text();
          if (res.ok || res.status === 409) {
            results.push({ index: name, ok: true, status: res.status, api: apiVersion });
            done = true;
          } else if (res.status === 404 && apiVersion === 'v1') {
            apiVersion = 'v1beta1'; // حجب v1 — أعد عبر السطح القديم
          } else {
            results.push({ index: name, ok: false, status: res.status, api: apiVersion, error: plainText(text).slice(0, 400) });
            done = true;
          }
        } catch (err) {
          results.push({ index: name, ok: false, api: apiVersion, error: String(err && err.message).slice(0, 400) });
          done = true;
        }
      }
    }
  }
  const failed = results.filter((r) => !r.ok);
  return { apiVersion, total: results.length, failedCount: failed.length, failed, results };
}

module.exports = { ensureFirestoreIndexes };
