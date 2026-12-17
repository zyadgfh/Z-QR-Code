# Flutter → Expo parity report

- Base commit: `3dd516e0abd97dd62c5e9506cc6e55eac1d4910d` (branch `main`)
- Working branch: `arena/5562afac-z-qr-code`
- Flutter source of truth: `mobile/lib` (9 screens, `core/`, `widgets/ui_moments/`)
- Port: `mobile-expo/src` (TypeScript, Expo SDK 58, RN 0.88.2, React 19.3.0)

## Per-screen table

| Flutter screen (`mobile/lib`) | Expo screen | Behaviour ported | Gaps / notes |
| --- | --- | --- | --- |
| `features/home/home_hub_screen.dart` | `screens/HomeScreen.tsx` | slug + table fields (defaults `nile-cafe` / `3`), QR scan card, demo menu shortcut, UI-moments lab (sound switch, odometer stepper 1–10, rolling price `qty × 65`, 5-star pebble rating), Light/Dark/Auto segment, language toggle, trusted badge, merchant portal row, new-cafe signup sheet | Signup sheet validation mirrors the Dart one (email or phone, password ≥ 6); GsapReveal entrance animations replaced by RN `Animated` fades, `prefers-reduced-motion` respected |
| `features/customer/customer_menu_screen.dart` | `screens/MenuScreen.tsx` | shop header, open/closed + loyalty chips, table chip / takeaway chip, call waiter, tagline, search over the whole menu, category pills (hidden when only one category, first category preselected), sold-out items, item sheet with required single-choice groups, multi-choice groups, price deltas, qty 1–10, cart bar with total + count, toast on add | Flutter filters by category only while the query is empty — ported verbatim (search always spans the full menu). No "All" pill, matching Flutter. |
| `features/customer/cart_checkout_screen.dart` | `screens/CheckoutScreen.tsx` | line list with stepper + delete, table chip, kitchen note, discount-code field, tip chips (0/5/10/15), subtotal + total, swipe-to-confirm with a tap fallback, failure keeps the cart | Discount codes are validated server-side only (same as Flutter, which sends `discount_code` and lets the server decide) |
| `features/customer/order_status_screen.tsx` (`order_status_screen.dart`) | `screens/OrderStatusScreen.tsx` | 3-step tracker (`تم الإرسال`/`قيد التحضير`/`التقديم`), 5 s polling, ETA display, rating sheet, waiter call, reorder, terminal-state handling | Poll continues only while the screen is focused |
| `features/merchant/merchant_login_screen.dart` | `screens/MerchantLoginScreen.tsx` | merchant/platform role tabs (locked in the admin edition), email-or-phone + password, stay-signed-in switch, sign-in, forgot password, quick demo fill, server URL sheet, 2FA challenge and 2FA setup stages, bootstrap-first-admin, copy-to-clipboard for the secret | 2FA challenge token is never written to storage (same rule as Dart) |
| `features/merchant/force_change_password_screen.dart` | `screens/ForceChangePasswordScreen.tsx` | non-dismissible gate, current/new/confirm fields, strength rules, API `change_password`, sign-out escape hatch | — |
| `features/merchant/password_recovery_screen.dart` | `screens/PasswordRecoveryScreen.tsx` | identifier field, Telegram code request, 6-digit code + new password, success state, "link Telegram from the web dashboard" hint | Telegram deep link uses `https://t.me/...` if the API returns one, else stays on the instructions |
| `features/merchant/merchant_shell_screen.dart` | `screens/MerchantShellScreen.tsx` | live orders tab with ETA segment (10/15/20/30, default 15) and swipe-to-accept, kitchen KDS (dark board, stage advance), counter POS (demo menu, max qty 20, order totals), analytics (sparkline + top items), settings (sound switch, auto-route, table orders, staff alert dialog), role-filtered tabs, 20 s polling, logout | KDS/POS/analytics figures come from the same API/demo payloads; the Flutter `demoMenu` constant is mirrored in `api/demo.ts` |
| `features/admin/platform_admin_shell_screen.dart` | `screens/PlatformAdminShellScreen.tsx` | overview KPIs + MRR card + platform notes, signups tab (approve/reject with slug + reason), shops tab (create shop, pay, lock, archive, reset owner password), payments tab (review, mark paid), settings tab (currency, pricing, free-item limit, feature switches), notification bar, refresh, logout, 20 s polling | Non-`platform_admin` sessions are bounced, exactly like the Dart guard |
| `widgets/ui_moments/*`, `core/theme/liquid_glass.dart`, `core/motion/*` | `components/*` | `StretchSwitch`, `LiquidSegmented` → `Segmented`, `RollingNumberText` → `RollingNumber`, `OdometerStepper` → `Stepper`, `MorphActionPill` → `BtnTint` (busy/done/idle morph + drawn check), `SwipeConfirmTrack` → `SwipeConfirm`, `PebbleRating` → `Rating`, `StepTrackWidget` → `StepTrack`, `QmSkeleton*` → `feedback.SkeletonList`, `QmEmptyState` → `feedback.EmptyState`, `LiquidGlassSurface` → `GroupCard`/`GlassSurface`, `AmbientGlassBackground` → itself, `KineticIcon` → itself, `AnimatedStrokeCheck` → `KineticCheck` | Spring physics (`AppleSprings`) are approximated with RN `Animated` timings/springs |
| `core/i18n/strings.dart` | `i18n/strings.ts` | Arabic default, English toggle, RTL flip, `money()` with EGP/SAR/AED + unknown-code fallback, `orderSteps`, `itemsCount`, `prepTime`, `acceptedEta`, `westernDigits` | Covered by `src/i18n/__tests__/strings.test.ts` |
| `core/models/*`, `core/api/api_client.dart` | `api/types.ts`, `api/client.ts`, `api/config.ts` | every endpoint the app calls, session/base-URL binding, demo tokens never touching the network, `http://` rejected in release builds, offline-demo gating for `nile-cafe` only, 2FA flow, order/rating/waiter-call client tokens | Covered by `src/api/__tests__/{types,client}.test.ts` |
| `core/notifications/*` | `notifications/push.ts` | permission prompt, FCM/APNs token registration against the platform endpoint, foreground suppression, deep-link tap routing | Firebase credentials must be injected at build time (see README) |
| `main_subscriber.dart` / `main_admin.dart` + `app.dart` | `app.config.ts` + `App.tsx` | two editions (`com.zqrmenu.app` / `com.zqrmenu.admin`), subscriber stack vs admin-only stack, deep links, App Links intent filters, splash, theme + language providers, status/navigation bar tint | Admin edition mounts only login/recovery/force-change/admin shell |

## Visual layer (previously listed as gaps, now ported)

- **`AmbientGlassBackground`** — `components/AmbientGlassBackground.tsx`: flat base
  colour plus two static radial glow orbs drawn with `react-native-svg`
  (`RadialGradient`), so nothing repaints while scrolling. Wraps the home hub,
  login, menu and admin shell, matching the four Dart call sites.
- **`LiquidGlassSurface`** — `GroupCard` is now translucent over that background
  with a hairline border and no shadow (the Dart resting state); `floating` opts
  into the lifted variant with a shadow. A real backdrop blur
  (`expo-blur` + `dimezisBlurView`) is used only where the Dart code uses the
  floating glass over scrolling content: the menu cart bar (`GlassSurface`).
- **`KineticIcon`** — `components/KineticIcon.tsx`: the five presets from
  `flutter_animate` (pop / bounce / glide / ring / celestial) reproduced with
  `Animated` transforms, including the RTL mirror on `glide`. Used for the menu
  item tile.
- **`AnimatedStrokeCheck`** — `components/KineticCheck.tsx`: a vector tick whose
  `strokeDashoffset` animates to zero, with `stroke` / `badge` / `celebrate`
  styles. Wired into every `done` state of the action pill.

## Deliberately not ported (no Expo equivalent, or out of scope)

1. **GSAP timelines** (`core/motion/gsap_timeline.dart`) — Flutter's JS-driven timeline is replaced by RN `Animated`; the stagger/spring feel is approximated, not identical.
2. **`MorphActionPill` full width morph** — ported (`BtnTint` now takes `done`/`doneLabel`, cross-fades busy/done/idle and draws the check); the pill's *height* does not animate the way `AnimatedContainer` does, only its contents and colour.
4. **`SelectableText`** on the home notice — RN `Text` is not selectable by default; long-press copy is unavailable there.
5. **Flutter `MediaQuery.disableAnimationsOf`** — ported as `theme/useReducedMotion.ts`: it reads `AccessibilityInfo.isReduceMotionEnabled()` and subscribes to `reduceMotionChanged`, and every animated component (stepper, rolling price, switch, swipe-confirm, toast, skeleton, success check, number rolls) collapses to its end state when the setting is on.
6. **Kitchen-sink gallery** — kept as a development-only screen (`src/KITCHEN_SINK_NOTE.md`), not part of the shipped flows.

## Verification evidence

```
$ git rev-parse HEAD           # base commit of this branch
3dd516e0abd97dd62c5e9506cc6e55eac1d4910d

$ npm ci                       # repo root
exit 0 — found 0 vulnerabilities

$ npm test                     # repo root
# tests 435 / # pass 435 / # fail 0

$ npx tsc -p client/tsconfig.json --noEmit
exit 0 (no output)

$ npm run build
check:bundle: PASS (158.5 KB gzipped, ceiling 200 KB)

$ cd mobile-expo && npm ci
exit 0

$ npx tsc --noEmit
exit 0 (strict, no output)

$ npx jest
Test Suites: 9 passed, 9 total
Tests:       123 passed, 123 total

$ node -e "EasJsonUtils.getBuildProfileAsync(accessor, Platform.ANDROID, profile)"
preview           -> distribution=internal channel=preview        buildType=apk        APP_EDITION=subscriber
production        -> distribution=store    channel=production     buildType=app-bundle APP_EDITION=subscriber
preview-admin     -> distribution=internal channel=preview-admin  buildType=apk        APP_EDITION=superadmin
production-admin  -> distribution=store    channel=production     buildType=app-bundle APP_EDITION=superadmin

$ EAS_PROJECT_ID=... npx expo config --json --type prebuild
extra.eas.projectId -> set; unset when EAS_PROJECT_ID is empty (no EAS account required)

$ echo '{}' > google-services.json && npx expo prebuild --platform android --clean
android/build.gradle      classpath 'com.google.gms:google-services:4.4.4'
android/app/build.gradle  apply plugin: 'com.google.gms.google-services'
android/app/google-services.json  copied

$ npx expo-doctor
18/20 checks passed — 2 failures are network-only in this sandbox
  [FAIL] Check Expo config (app.json/app.config.js) schema  -> "fetch failed / TLS"
  [FAIL] Validate packages against React Native Directory      -> server error

$ npx expo export --platform android --output-dir dist/android      → exit 0
$ APP_EDITION=superadmin npx expo export --platform android ...     → exit 0
$ npx expo export --platform web --output-dir dist/web              → exit 0
```

## Native manifest audit (`expo prebuild`)

`expo export` only bundles JavaScript, so configuration that only matters at
build time was unverified. Running `npx expo prebuild --platform android --clean`
exposed two real defects, both now fixed:

1. **Every icon/splash path pointed at `./assets/images/...` while the files live
   in `./assets/`.** Prebuild failed outright (`ENOENT ... assets/images/icon.png`).
   Paths corrected; `assetBundlePatterns` updated to `assets/*`.
2. **`POST_NOTIFICATIONS` was missing from the generated manifest.** The manifest
   merger drops `expo-notifications`' own declaration of it, so push permission
   would never have been requested on Android 13+. Fixed by declaring the
   permission posture explicitly via `android.permissions` (INTERNET, VIBRATE,
   CAMERA, POST_NOTIFICATIONS for the subscriber build; INTERNET + CAMERA for the
   admin build).

Also added `plugins/withCameraOptional.js`, a config plugin that restores
`<uses-feature android:required="false">` for `android.hardware.camera` and
`android.hardware.camera.autofocus` (without it, Play hides the app from
camera-less devices). `android.usesCleartextTraffic="false"` and the
`tools:node="remove"` blocklist for the dangerous permissions are both confirmed
present in the generated manifest.

`src/__tests__/appConfig.test.ts` now locks all of this down on every test run,
because a wrong asset path passes `tsc` and `expo export` silently.

Limitation: this sandbox has no JDK, Android SDK or Gradle, so `prebuild` is the
furthest verifiable step here — **no APK/AAB was produced and nothing was
installed on a device**. The generated `android/` directory is git-ignored and
regenerated on demand.

## EAS build configuration

`eas.json` defines four Android profiles (subscriber/admin x preview/production)
validated against `@expo/eas-json` — the same module EAS CLI uses to read it:

| Profile | Edition | Distribution | Artifact |
| --- | --- | --- | --- |
| `preview` | subscriber | internal | APK |
| `production` | subscriber | store | AAB, `autoIncrement` |
| `preview-admin` | superadmin | internal | APK |
| `production-admin` | superadmin | store | AAB, `autoIncrement` |

Because `app.config.ts` is dynamic, `eas init` cannot write the project id; the
config takes `EAS_PROJECT_ID` and `EAS_OWNER` from the environment and emits
`extra.eas.projectId` / `owner` only when set. `android.googleServicesFile` is
attached only when the git-ignored `google-services.json` exists. First cloud
build also needs `npx eas-cli login` and either EAS-managed `remote` credentials
(default) or a local `credentials.json`.

## Merchant tabs added beyond Flutter

Flutter had no cashier/reservations/reviews/stock screens; these four live in
`src/screens/merchant/` and were verified with `tsc`, jest (see below) and
`expo export`. No device/browser render was possible in this environment.

| Tab | Endpoint(s) | Status |
| --- | --- | --- |
| `CashierTab` (الكاشير) | `GET /api/shop/pos/menu` + `GET /api/shop/summary` (currency), `POST /api/shop/orders/pos` (`service`, `payment_method`, `items[{item_id, qty, option_ids}]`, qty 1–10, ≤30 lines), `GET /api/shop/finance/shift`, `POST .../shift/open` (`opening_cash`), `POST .../shift/close` (`counted_cash`), `POST /api/shop/finance/orders/:id/pay` (`method`) | wired to the existing API; demo sessions use the labelled demo menu + an in-memory shift |
| `ReviewsTab` (التقييمات) | `GET /api/shop/analytics` → `ratings {count, avg, dist[5]}` (needs `finance_read`) + `rating {stars, comment, created_at}` on the raw docs from `GET /api/shop/orders` | wired; demo sessions see a labelled preview built from `demoReviews()` |
| `ReservationsTab` (الحجوزات) | `GET /api/shop/reservations?date=`, `POST /api/shop/reservations`, `PATCH /api/shop/reservations/:id` | wired to the routes below |
| `InventoryTab` (المخزون) | `GET /api/shop/inventory`, `POST/PUT/DELETE /api/shop/inventory(/:id)`, `POST /api/shop/inventory/:id/stock`, `GET /api/shop/inventory/moves?limit=`, `GET/PUT/DELETE /api/shop/recipes(/:itemId)` | wired to the routes below; three modes (items / moves / recipes), writes shown only with the `menu` permission (owner) |

### Reservations and stock contracts (as implemented)

Taken from `server/routes/shop.js`, `server/services/reservations.js` and
`server/services/inventory.js` — the mobile client mirrors them field for field.
Mounted under `/api/shop`, Bearer session, `requirePerm`, `{ error: { code,
message } }` failures, unknown ids → `404 NOT_FOUND`.

```
GET  /api/shop/reservations?date=YYYY-MM-DD          perm: orders
  → 200 { date, reservations: [{ id, shop_id, branch_id, customer_name,
                                 phone|null, party_size, date, time, table_number|null,
                                 note, status, created_at, created_by, updated_at,
                                 arrived_at? , no_show_at?, cancelled_at? }],
          summary: { bookings, covers, arrived, no_show }, table_count }
     date/time are shop-local strings; created_at/updated_at are epoch ms.
     status ∈ booked | arrived | no_show | cancelled
     summary.bookings/covers skip cancelled rows; table_count comes from the shop.
POST /api/shop/reservations                          perm: orders
  ←  { customer_name(2..60), phone(6..20), party_size(1..50), date(YYYY-MM-DD),
       time(HH:MM), table_number?(1..table_count), note?(..200), branch_id? }
  →  201 reservation      (409 TABLE_TAKEN when the table clashes within 90 min)
PUT  /api/shop/reservations/:id                      perm: orders
  ←  any of the POST fields      → 200 reservation   (409 NOT_EDITABLE once started)
PATCH /api/shop/reservations/:id                     perm: orders
  ←  { status }           → 200 reservation
     booked → arrived | no_show | cancelled ; arrived → cancelled ;
     no_show and cancelled are terminal ; 409 BAD_TRANSITION otherwise

GET  /api/shop/inventory                             perm: orders or menu
  → 200 { items: [{ id, name, name_en|null, unit, unit_label, stock, par_level,
                    supplier|null, note|null, active, low, updated_at,
                    unit_cost?, value? }],
          units: [{ value, label }],                   // kg|g|l|ml|piece|box|pack|bottle
          summary: { items, low, out, value?, low_names? } }
     stock is the absolute on-hand quantity and may be negative (order deductions
     are not clamped); low = par_level > 0 && stock <= par_level; out = stock <= 0.
     unit_cost/value only for members with menu or prices permission.
POST /api/shop/inventory/:id/stock                   perm: menu
  ←  { stock (absolute, >= 0), reason: restock|waste|count|manual, note? }
  →  200 item        (the server works out the delta and logs a stock_move)
POST /api/shop/inventory                            perm: menu
  ←  { name(2..60), unit ∈ kg|g|l|ml|piece|box|pack|bottle, stock ≥ 0,
       par_level ≥ 0, unit_cost 0..100000, name_en? ≤ 60, supplier? ≤ 80,
       note? ≤ 200 }
  →  201 item   (400 INVALID_NAME | INVALID_UNIT | INVALID_STOCK |
                 INVALID_PAR | INVALID_COST)
PUT  /api/shop/inventory/:id                        perm: menu
  ←  any subset of the POST fields — merged with the current row server-side
  →  200 item
DELETE /api/shop/inventory/:id                      perm: menu
  →  200 { id, deleted: true }
     409 INGREDIENT_IN_USE when the item feeds a recipe; the message names
     the recipe count and is shown to the user as-is.
GET  /api/shop/inventory/moves?limit=N              perm: orders or menu
  →  200 { moves: [{ id, ingredient_id, ingredient_name, unit, delta,
                     stock_after, reason, order_id|null, note|null,
                     user_id|null, user_name|null, created_at }] }
     newest first; N defaults to 50 and is clamped to 1..200.
     reason ∈ restock|waste|count|manual|order|cancel — order/cancel belong
     to the order flow, the mobile UI only writes the first four.

GET  /api/shop/recipes                              perm: orders or menu
  →  200 { recipes: [{ item_id, lines: [{ ingredient_id, qty, name|null,
                     unit|null, unit_label|null, unit_cost, missing,
                     line_cost }], cost, updated_at|null }] }
     cost / line_cost come from the server as-is; `missing` marks an
     ingredient that no longer exists in stock.
PUT  /api/shop/recipes/:itemId                      perm: menu
  ←  { lines: [{ ingredient_id, qty(0.001..100000) }] }   ≤ 30, no repeats
  →  200 recipe row     (an empty array deletes the recipe and comes back
                         as { item_id, lines: [], cost: 0 })
     400 INVALID_LINES | INVALID_INGREDIENT | INVALID_QTY,
     409 DUPLICATE_INGREDIENT, 404 NOT_FOUND for an unknown dish.
DELETE /api/shop/recipes/:itemId                    perm: menu
  →  200 { item_id, deleted: true }     (404 when the dish has no recipe)
```

## Screenshots

Rendered from the **web export** of this app against a local mock of the API
(port 8900) with Puppeteer + Chromium 158 at 412×892 @2x. They document layout,
RTL, theme and state handling — not production data.

`mobile-expo/docs/screenshots/subscriber/` (33 images, Arabic unless noted):

| File | Screen |
| --- | --- |
| `01-home-ar-light`, `01-home-ar-dark` | Home hub |
| `02-home-lower-*`, `03-home-bottom-*` | Home hub scrolled (UI moments lab, sign-in rows) |
| `04-home-en-light`, `04-home-en-dark` | Home hub in English (LTR) |
| `05-menu-ar-*` | Menu |
| `06-menu-category-ar-*` | Menu with a category selected |
| `07-item-sheet-ar-*` | Item sheet with a required option group |
| `08-menu-iced-ar-*`, `08b-item-sheet-2-ar-*` | Second category + item sheet |
| `09-menu-with-cart-ar-*` | Cart bar |
| `10-checkout-ar-*`, `11-checkout-lower-ar-*` | Checkout, top and tip/summary section |
| `12-merchant-login-ar-light` | Merchant login (role tabs, server sheet entry) |
| `13-merchant-orders-ar-light` | Live orders + ETA segment |
| `14-merchant-kds-ar-light` | Kitchen KDS |
| `14-merchant-pos-ar-light` | Counter POS |
| `14-merchant-analytics-ar-light` | Analytics |
| `14-merchant-settings-ar-light` | Settings |
| `15-signup-sheet-ar-light` | New-cafe signup sheet |
| `16-password-recovery-ar-light` | Password recovery |
| `17-qr-scanner-ar-light` | QR scanner sheet (web fallback message) |

`mobile-expo/docs/screenshots/super-admin/` (12 images):

| File | Screen |
| --- | --- |
| `admin-01-login-ar-light`, `admin-01-login-ar-dark` | Admin edition login (role locked) |
| `admin-02-overview-ar-*` | Overview KPIs + MRR |
| `admin-03-signups-ar-*` | Signups tab (empty state — demo sessions never list signups server-side, same as Flutter) |
| `admin-03-shops-ar-*` | Shops tab with actions |
| `admin-03-payments-ar-*` | Payments tab |
| `admin-03-settings-ar-*` | Platform settings |
