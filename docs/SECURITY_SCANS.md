# فحص الأسرار وتراخيص الاعتماديات في CI

> المرحلة 6، البند 7 من `docs/IMPLEMENTATION_PLAN.md`. آخر تحديث: 18 ديسمبر 2026.
> سير العمل: `.github/workflows/security-scan.yml` — على كل دفع وPR إلى `main`.

## فحص الأسرار (gitleaks)

- الأداة مفتوحة المصدر (MIT)، تُنزَّل في CI من إصدار مثبّت **8.30.1** مع التحقق من
  بصمة SHA-256 للملف قبل فك الضغط. لا خدمة مدفوعة، ولا توكن يحتاج إنشاءه.
- يفحص **كل سجل المستودع** (`fetch-depth: 0`)، لا آخر كوميت فقط: سر اتشُال من شجرة
  العمل يظل مكشوفًا في السجل، فلازم يظهر.
- القواعد: الافتراضية كلها + `.gitleaks.toml`. الاستثناءات فيه محصورة في:
  - `mobile-expo/google-services.json` و`mobile-expo/eas.json`: إعداد Firebase
    العميل — مفتاح الويب علني بطبيعته ويُشحن داخل التطبيق؛ الحماية في
    `firestore.rules` و`storage.rules`.
  - `mobile-expo/src/api/client.ts` و`mobile/lib/core/api/api_client.dart`: ثوابت
    أسماء رؤوس، لا مفاتيح.
  - ثلاثة ملفات اختبار فيها JWT مُلفَّق ومفتاح بريد نصي وهمي.
- **ممنوع** إضافة أي سر خادم (توكن بوت، سر جلسات، مفتاح خدمة) إلى الاستثناءات.
  لو ظهر واحد: دوّره واحذفه من الشجرة، ولا تستثنِه.

### تشغيله محليًا

```bash
# نفس الإصدار المستخدم في CI
curl -sSL -o gitleaks.tgz https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
tar xzf gitleaks.tgz gitleaks
./gitleaks git . --config .gitleaks.toml --redact --exit-code 1
```

## فحص التراخيص

`npm run check:licenses` (`scripts/check-licenses.cjs`) — سكربت بلا أي حزمة إضافية:

- يقرا `package-lock.json` وترخيص كل حزمة مثبتة، ويقيّم تعبير SPDX
  (`OR` أعلى أولوية من `AND`).
- المسموح: MIT, ISC, Apache-2.0, BSD-2/3-Clause, 0BSD, MPL-2.0, OFL-1.1,
  CC0-1.0, CC-BY-3.0/4.0, BlueOak-1.0.0, Python-2.0, Unlicense, WTFPL, X11, Zlib.
- الممنوع صراحة: GPL, AGPL, LGPL, SSPL, BUSL, Elastic, CC-BY-NC, Commons-Clause.
- أي ترخيص غير مذكور = فشل (نرفض بدل ما نفترض).

### الاستثناءات الموثقة

`.license-allowlist.json` — حاليًا حزمتا GSAP فقط: ترخيص GreenSock القياسي مجاني
لكن ليس OSI، ويمنع بيع المنتج كمنافس لـGSAP نفسه؛ الاستخدام داخل تطبيقنا مسموح.
الاستثناء مكتوب في المستودع بسببه، ويُراجع عند أي ترقية كبرى.

## ما لم يُغطَّ بعد

- فحص تراخيص مشاريع `mobile-expo/` و`mobile/` (لهما lockfiles خاصة): خارج نطاق
  هذه المرحلة لأن `mobile-expo/` ممنوع المساس به الآن.
- `npm audit` موجود في `ci.yml` ويتحقق من الثغرات، لا التراخيص.
