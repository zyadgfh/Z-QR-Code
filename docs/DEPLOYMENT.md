# النشر: كيف يعمل الإنتاج، وماذا يجب أن يكون مضبوطًا

> مكتوب من `vercel.json` و`api/index.js` و`server/lib/env.js` وسير عمل
> `.github/` على `main` (18 ديسمبر 2026).

## 1. أين يعمل إيه

| الجزء | المكان | ملاحظات |
|---|---|---|
| الواجهة (`client/dist`) | Vercel (ثابت) | تُخدَم قبل الدالة، وكل مسار غير `/api` يعود إلى `index.html` |
| الـAPI | Vercel Serverless: `api/index.js` | دالة واحدة، `maxDuration: 60` |
| القاعدة | Firestore (مشروع `elmohandes7stock`) | `DB_ADAPTER=firestore` |
| النسخ | Google Drive لكل محل | OAuth `drive.file` |
| الإشعارات | Telegram Bot + Web Push (VAPID) + FCM | كل قناة تُعطَّل وحدها عند غياب مفاتيحها |
| المراقبة | Sentry (اختياري) + سطر التشغيل اليومي | بلا DSN لا يُرسل شيء ولا يفشل شيء |

إعدادات Vercel الفعلية (`vercel.json`):

- `installCommand: npm ci`، `buildCommand: npm run build`،
  `outputDirectory: client/dist`.
- كرونان فقط: `/api/cron/retention` 02:30 و`/api/backup/cron/run` 03:15 (UTC).
- `rewrites`: كل `/api/*` و`/.well-known/*` و`/robots.txt` و`/sitemap.xml` إلى
  الدالة، وصفحات المحلات للبوتات بحسب `user-agent`، وأي مسار آخر إلى
  `/index.html`.
- `headers`: `X-Robots-Tag: noindex` على `/dash` و`/admin`، وخمس ترويسات أمان على
  `/(.*)` (nosniff، X-Frame-Options، Referrer-Policy، Permissions-Policy،
  CSP تقريرية). التفاصيل في `docs/OWASP-REVIEW.md`.

## 2. متغيرات البيئة

البوابة `server/lib/env.js` تفشل عند الإقلاع برسالة عربية واضحة. الحالة:

**إلزامية في الإنتاج**

| المتغير | لماذا |
|---|---|
| `DB_ADAPTER` | `firestore` (القيمة `memory` مرفوضة في الإنتاج إلا بعلم صريح) |
| `JWT_SECRET` | 24 حرفًا على الأقل، بلا قيم تطوير معروفة |
| `FIREBASE_SERVICE_ACCOUNT_B64` | بيانات حساب الخدمة (Base64) |
| `FIREBASE_PROJECT_ID` | مشروع Firebase |
| `CRON_SECRET` | بدونها كرون الاحتفاظ يرد 503 |

**حسب الميزة**

| المجموعة | المتغيرات |
|---|---|
| تيليجرام | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME`, `ADMIN_TELEGRAM_CHAT_ID` |
| بوش | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (وإلا تُشتق من `JWT_SECRET`) |
| درايف | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URL`, `BACKUP_TOKEN_KEY` |
| نسخ | `BACKUP_ENABLED`, `BACKUP_CRON_LIMIT` |
| ذكاء اصطناعي | `AI_PROVIDER`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN` |
| Redis (اختياري) | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` |
| مراقبة | `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` |
| تشغيل | `OPS_ALERT_COOLDOWN_MS`, `MFA_ENFORCED`, `TRUST_PROXY`, `PUBLIC_MENU_CACHE_MS`, `PLAN_CACHE_MS` |
| بيئات | `FIRESTORE_COLLECTION_PREFIX` (staging)، `SEED_DEMO_ON_BOOT`، `FIRESTORE_INDEX_BOOTSTRAP` |

لا تُطبع قيمة أي سر في أي تقرير؛ `env.js` يذكر الأسماء فقط.

## 3. Firebase

```bash
# القواعد (منع افتراضي) والفهارس
firebase deploy --only firestore:rules,storage:rules
firebase deploy --only firestore:indexes   # أو اترك indexBootstrap في staging
```

- `firestore.rules`: منع كامل إلا قراءة مستند إشارة واحد بمعرّف HMAC.
- `storage.rules`: منع افتراضي، وقراءة عامة لصور المحلات فقط.
- الفهارس المركّبة في `firestore.indexes.json`؛ أي استعلام يحتاج فهرسًا يرد
  `MISSING_INDEX` مع شكل الفهرس المطلوب في `details`.

## 4. البيئات

| البيئة | القاعدة | البادئة | الاستخدام |
|---|---|---|---|
| محلية | MemoryDB + بذرة ديمو | لا | تطوير واختبارات |
| staging | Firestore | `stg_` | رحلات القبول (`tests/staging/`) |
| إنتاج | Firestore | لا | `z-qr-menu.vercel.app` |

## 5. سير العمل في CI

| السير | متى | يعمل إيه |
|---|---|---|
| `ci.yml` | كل دفع/PR | اختبارات على Node 22 و26، `npm run build`، حارس حجم الحزمة، رفع خرائط المصدر لـSentry على main، `npm audit --audit-level=high` |
| `security-scan.yml` | كل دفع/PR | gitleaks على كل السجل (إصدار مثبّت ببصمة) + فحص تراخيص الاعتماديات |
| `restore-drill.yml` | أول كل شهر + يدوي | تدريب استعادة نسخة في قاعدة فاضية |
| `security-fingerprint.yml` | يوميًا + عند تغيير القواعد | بصمة أمنية على الإنتاج بلا مصادقة: قواعد التخزين default-deny، بوابة الإعداد الأول مغلقة، القاعدة Firestore |
| `staging-acceptance.yml` | عند تغيير رحلات staging | رحلات دفع وخصوصية ومراجعة على staging |
| `flutter-ci.yml` | مسارات `mobile/` | إرث Flutter؛ سيُحذف في مرحلة حذف Flutter |

## 6. التشغيل المحلي

```bash
npm ci
npm run dev        # Express على PORT (افتراضي 3000) بمحوّل الذاكرة وبذرة ديمو
npm test           # node --test على tests/*.test.mjs
npm run build      # tsc --noEmit + vite build + seo + حارس الحزمة
npm run check:licenses
node scripts/restore-drill.cjs
```

الاختبارات لا تلمس Firestore ولا الشبكة: كل شيء على MemoryDB وبـ`fetchImpl` مزروع.

## 7. حدود المنصة (مهمة قبل أي وعي بالإنتاج)

- **Vercel Hobby**: حد نشر يومي. تجاوزه يعني أن الدفعات لا تُنشر حتى يُفتح النافذة
  (حدث في 7 ديسمبر ومرة أخرى في 18 ديسمبر مع ترويسات الأمان).
- **Firestore Spark**: 50 ألف قراية يوميًا؛ الحصة استُنفدت مرة في 8 ديسمبر. الكاشات
  في القسم 5 من `docs/ARCHITECTURE.md` هي الضابط.
- **GitHub Actions**: مجاني للمستودع العام، فلا تكلفة للفحوص أو التدريب.
- **Vercel Hobby شروط غير تجارية**: بند يحتاج مراجعة عند أول إيراد.
