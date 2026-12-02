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
  const results = [];
  for (const prefix of prefixes) {
    for (const def of INDEX_DEFS.indexes) {
      const collection = prefix + def.collectionGroup;
      const name = `${collection}(${def.fields.map((f) => `${f.fieldPath}:${(f.order || 'ASCENDING').slice(0, 3)}`).join(',')})`;
      try {
        const res = await fetchFn(parent, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ queryScope: def.queryScope || 'COLLECTION', fields: def.fields }),
        });
        const text = await res.text();
        if (res.ok || res.status === 409) {
          results.push({ index: name, ok: true, status: res.status });
        } else {
          results.push({ index: name, ok: false, status: res.status, error: text.slice(0, 300) });
        }
      } catch (err) {
        results.push({ index: name, ok: false, error: String(err && err.message).slice(0, 300) });
      }
    }
  }
  const failed = results.filter((r) => !r.ok);
  return { total: results.length, failedCount: failed.length, failed, results };
}

module.exports = { ensureFirestoreIndexes };
