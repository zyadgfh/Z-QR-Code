#!/usr/bin/env node
/**
 * حقن رأس صفحة الهبوط في `client/dist/index.html` وقت البناء.
 *
 * السبب: على Vercel يخدم الـCDN ملف `index.html` الثابت على المسار `/` قبل أي rewrite،
 * فصفحة الهبوط لا تمر على الخادم. حقن الرأس هنا يعني أن Googlebot وأي معاينة رابط
 * (واتساب/فيسبوك) ترى عنوانًا ووصفًا عربيين، canonical، صورة مشاركة، وبيانات منظمة
 * من أول بايت — بلا أي JavaScript.
 *
 * المصدر الوحيد للنصوص: `server/lib/seoContent.js`.
 * الدومين: `PUBLIC_BASE_URL` إن وُجد، وإلا دومين الإنتاج الحالي.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const seo = require(path.join(ROOT, 'server/lib/seo.js'));
const content = require(path.join(ROOT, 'server/lib/seoContent.js'));

const DEFAULT_BASE = 'https://z-qr-menu.vercel.app';

/** يحقن الرأس داخل كتلة <!--seo-->…<!--/seo--> ويعيد HTML جديدًا */
export function injectInto(html, { base = DEFAULT_BASE } = {}) {
  const head = seo.landingHead(base);
  if (!/<!--seo-->[\s\S]*?<!--\/seo-->/.test(html)) {
    throw new Error('client/index.html: كتلة <!--seo--> غير موجودة');
  }
  return html.replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, () => `<!--seo-->\n    ${head}\n    <!--/seo-->`);
}

/** llms.txt: وصف قصير للمنتج وروابطه، لزواحف الذكاء الاصطناعي */
export function llmsTxt(base = DEFAULT_BASE) {
  return [
    '# QR Menu',
    '',
    '> ' + content.DESCRIPTION,
    '',
    'المنتج: منيو QR وطلبات للكافيهات والمطاعم في مصر. الزبون يمسح كود الترابيزة، يشوف المنيو بالصور ويطلب من موبايله، والطلب يوصل للوحة الكافيه وشاشة المطبخ فورًا. اشتراك شهري ثابت بدون عمولة.',
    '',
    '## الصفحات',
    '',
    `- [الصفحة الرئيسية](${base}/): شرح المنتج والسعر والأسئلة الشائعة`,
    `- [سياسة الخصوصية](${base}/privacy)`,
    `- [الشروط والأحكام](${base}/terms)`,
    '',
    '## ملاحظات',
    '',
    '- صفحة كل كافيه على الشكل /<slug> وتحتوي منيوها وأسعارها.',
    '- الأسعار بالجنيه المصري (EGP) وتُدار من إعدادات المنصة.',
    '- لا يوجد محتوى مدفوع أو مموّل في هذا الموقع.',
    '',
  ].join('\n');
}

function main() {
  const base = (process.env.PUBLIC_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  const file = path.join(ROOT, 'client/dist/index.html');
  if (!fs.existsSync(file)) {
    console.error('seo-html: client/dist/index.html غير موجود — شغّل بناء العميل أولًا');
    process.exit(1);
  }
  const html = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, injectInto(html, { base }));
  fs.writeFileSync(path.join(ROOT, 'client/dist/llms.txt'), llmsTxt(base));
  console.log(`seo-html: حُقن رأس صفحة الهبوط (${base}) وكُتب llms.txt`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
