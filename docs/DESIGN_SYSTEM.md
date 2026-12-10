# نظام التصميم المركزي — Z-QR-Code (D7)

> السلطة التصميمية: **apple-design-skill** (github.com/tzzs/apple-design-skill) — المبادئ الثمانية (Purpose, Agency, Responsibility, Familiarity, Flexibility, Simplicity, Craft, Delight) وLiquid Glass.
> الهندسة الحركية: **greensock/gsap-skills** (الرسمي) — gsap-react (scope + ctx.revert)، gsap-core (easing/stagger/autoAlpha)، احترام prefers-reduced-motion.
> الترجمة: مبادئ آبل بهوية المنصة نفسها (أزرق زجاجي + أسطح رمادية محايدة) — لا نسخ واجهات آبل حرفيًا.

## التوكنات (client/src/index.css `:root` / `html.dark`)
| التوكن | فاتح | داكن |
|---|---|---|
| `--bg` | #f5f5f7 | #1c1c1e |
| `--surface` | #ffffff | #2c2c2e |
| `--surface-2/3` | #f5f5f7 / #ebebed | #1c1c1e / #3a3a3c |
| `--text` / `--text-2` / `--text-muted` | #1d1d1f / #48484d / #8e8e93 | #f2f2f7 / #d1d1d6 / #8e8e93 |
| `--border` | rgba(0,0,0,.07) | rgba(255,255,255,.09) |
| `--accent` / `--accent-strong` | #2563eb / #1d4ed8 | #60a5fa / #93c5fd |
| `--glass-*` | زجاج فاتح 72/82% | زجاج داكن 72/82% |
| `--shadow-apple` | ناعم فاتح | ناعم داكن |

## آلية المظهر
- كلاس `.dark` على `<html>` — مخزن `client/src/lib/theme.ts` (zustand): `light|dark|system` محفوظ `qm-theme`، متابعة حية لتغير تفضيل النظام.
- **قلب المظهر**: تجاوزات utilities (`dark .bg-white …`) كـCSS غير طبقي يتغلب على طبقات Tailwind v4 — كل الصفحات القائمة تتحول داكنة دون تعديل ملف-بملف، بلا مصدر حقيقة ثانٍ.
- مبدّل Segmented (فاتح / داكن / النظام) في ترويسة اللوحة + Toast تأكيد.

## الحركة (GSAP + motion/react)
- النظام القائم `lib/anim.ts`: revealSections/staggerCards/sheetIn/popIn/haloPulse/fadeInUp/shake — قواعد gsap-skills مطبقة: أهداف عبر عناصر/نطاق، حركات من-إلى قصيرة (0.5s±)، eases built-in، بلا مستمعات عائمة، وتوقف كامل تحت reduced-motion عبر `gsap.matchMedia()`.

### حدّ المسؤولية بين النظامين (مُلزِم منذ 2026-12-10)
يوجد نظامان للحركة في المشروع، وكلاهما يحترم تقليل الحركة:

| النظام | أين يُستخدم | أمثلة |
|---|---|---|
| `gsap` (+ `@gsap/react`) | حركة **المشهد**: الظهور عند التمرير، التسلسل، الحالات المرتبطة بالـ scroll | `data-reveal`, staggerCards, ScrollTrigger, animateMeterBars |
| `motion/react` | حركة **المكوّن**: الحضور والغياب، تغيّر الحجم، السحب، الأرقام المتحركة | `AnimatePresence`, OdometerStepper, SwipeConfirmTrack, BottomSheet |

القواعد:
1. لا نضيف مكتبة ثالثة. أي حركة جديدة تختار أحد النظامين حسب الجدول أعلاه.
2. لا نُحرّك نفس العنصر بالنظامين معًا (تعارض transforms وملكية الـ cleanup).
3. كل حركة تحتاج مسار تقليل: `gsap.matchMedia('(prefers-reduced-motion: no-preference)')` أو `useReducedMotion()`.
4. `index.css:405` يوقف كل الحركات تحت `prefers-reduced-motion` كشبكة أمان أخيرة، لا كبديل عن القاعدة 3.
5. المدة: 150–300ms للتفاعلات الدقيقة، وحتى 600ms للمشاهد. لا حركة لانهائية إلا مؤشرات حالة حيّة موثّقة (نبضة التتبع).

## المكوّنات المعيارية (ui.tsx + ui-moments.tsx)
Btn · Input · Select · Textarea · Field/Label · Card/CardHead · Modal (sheetIn) · Chip · StatusChip · Spinner · Switch (iOS-style, aria switch) · Segmented · EmptyState · Skeleton · Toaster (toast store — ردود عالمية فوق الطبقات).
**+ مكونات UI Moments الفيزيائية (`client/src/components/ui-moments.tsx` & `mobile/lib/widgets/ui_moments/ui_moments_widgets.dart`)**:
- محرك الفيزياء التحليلي المغلق `MomentSpring(omega, zeta)` (دون انحراف عددي وبسكون `0fps` عند الاستقرار) عبر 5 مواد حركية: `mechanical`, `rubber`, `taut`, `viscous`, `fluid`، مع دالة حفظ الحجم `squash(s) = [exp(s), exp(-s)]` ومقاومة السحب `rubberBand`.
- المكونات المطبّقة عبر الويب والجوال: `OdometerStepper` · `StretchSwitch` · `SwipeConfirm` (`SwipeConfirmTrack`) · `MorphActionBtn` (`MorphActionPill`) · `LiquidSegmented` · `RollingNumber` (`RollingNumberText`) · `PebbleRating` · `FluidSheet` · `StepTrack`.

## التوحيد الكامل بين الويب (`client/`) وتطبيق الجوال (`mobile/`)
- تطابق كامل للتوكنات اللونية والزجاجية (`AppleTokens` + `LiquidGlassSurface`) مع إصلاح التباين الزجاجي للوضع الداكن (`.glass-bar`، أشرطة الجوال السفلية، الفلاتر، وودجت المساعد الذكي).
- حركات GSAP (`gsap.matchMedia()` + `ScrollTrigger` + `Flip` + `animateMeterBars` + `capStagger` بسقف إجمالي `<= 350ms`) على الويب وما يقابلها على Flutter عبر `gsap_timeline.dart` بمعدل 120Hz (Impeller).
- توثيق وأمان كامل لتطبيق الجوال (راجع `docs/MOBILE_TRUST_AND_SIGNING.md`): نقاط `/.well-known/assetlinks.json` و`/.well-known/apple-app-site-association` وتوقيع إصدار أندرويد v2/v3/v4 وحماية Play Protect وPrivacyInfo لآبل.

## الحالات الموحدة
default/hover/active/focus-visible(حلقة `--ring`)/disabled/loading(Spinner/Skeleton)/success(Ok/toast)/error(Err هزة).

## ما تم إنجازه من المقترحات السابقة
تم تفعيل تقسيم الحزم (`manualChunks`: `vendor-gsap`, `vendor-motion`, `vendor-react`) وتطبيق `gsap.matchMedia()` وتعميم توكنات الوضع الداكن عبر كل الشاشات.
