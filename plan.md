# خطة تطوير واجهات Z-QR-Code

## الاتجاه
لغة Apple-inspired مستوحاة من Mizan Finance: خلفية grouped هادئة، أسطح زجاجية وظيفية فقط، لون teal مميز، تسلسل بصري واضح، RTL أولًا، وتنقل يتكيف بين sidebar على سطح المكتب وtab bar على الهاتف.

## النطاق
- تحديث design tokens العامة في `client/src/index.css` مع light/dark/reduced motion/transparency.
- إعادة تنظيم `DashLayout` ليستخدم shell أوضح، sidebar أخف، وشريط tab bar سفليًا على الهاتف.
- تحسين الصفحة الافتتاحية دون تغيير النصوص أو المسارات أو منطق API.
- استخدام GSAP فقط لحركة دخول قصيرة scoped مع cleanup، مع إبقاء الحركة اختيارية.

## حدود
لن ننسخ كود أو بيانات من المستودع المرجعي، ولن نغيّر API أو المصادقة أو منطق الطلبات.

## التحقق
TypeScript/Vite build ثم اختبارات المشروع الحالية.
