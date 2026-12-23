# Z QR Menu — Expo (TypeScript) app

A React Native + Expo SDK 58 rewrite of the Flutter app in `../mobile/`, covering the
same two shipped editions and the same server contract.

| Edition | `APP_EDITION` | Android package | Scheme | Entry screen |
| --- | --- | --- | --- | --- |
| Subscriber | *(default)* | `com.zqrmenu.app` | `zqrmenu://` | Home hub (customer + merchant + signup) |
| Super admin | `superadmin` | `com.zqrmenu.admin` | `zqrmenuadmin://` | Platform login only |

Nothing in this directory is wired into the root Vercel build: it is only added to
`.vercelignore`, and it is deliberately **not** a member of the root npm workspaces.

## Quick start

```bash
cd mobile-expo
npm ci
npm start              # Expo dev server; press w for web, a for Android
npm run web            # web preview
APP_EDITION=superadmin npm start   # super-admin edition
```

Point the app at a different API without rebuilding native code:

- Settings sheet inside the login screen ("server" icon) — saved to SecureStore, wins over
  the build value at runtime, and clears any session bound to the previous host.
- Or bake it in: `EXPO_PUBLIC_API_BASE_URL=https://staging.example.com npm run export:web`
  (`ZQR_API_BASE_URL` and `API_BASE_URL` are accepted aliases).
- `ZQR_ALLOW_OFFLINE_DEMO=true` mirrors `--dart-define=ZQR_ALLOW_OFFLINE_DEMO=true`.

Plain `http://` base URLs are rejected in a release bundle, exactly like `ApiClient` in the
Flutter app; they are accepted in development builds.

## What is implemented

Screens (all reachable from the stack, RTL-first, Arabic default + English toggle,
light/dark/system themes):

- **Home hub** — slug + table entry, QR scanner entry, demo menu shortcut, quick
  "UI moments" lab (stepper / rating / rolling price / sound switch), merchant portal,
  new-cafe signup, language and theme controls.
- **Menu** — shop header with open/closed and loyalty chips, table or takeaway chip,
  call-waiter, search across the whole menu, category pills, sold-out items, item sheet
  with required/optional option groups and 1–10 quantity, cart bar.
- **Checkout** — line editing, notes, discount code field, tip chips, subtotal/total,
  swipe-to-confirm (also tappable for accessibility), failure keeps the cart intact.
- **Order status** — 3-step tracker, polling, rating, waiter call, reorder.
- **Merchant login** — role tabs, 2FA challenge/setup, bootstrap-first-admin, forced
  password change, Telegram recovery, instant demo sessions.
- **Merchant shell** — live orders (ETA selector, 10/15/20/30), kitchen KDS, counter POS,
  analytics, settings; tabs filtered by role; 20 s polling; staff alerts.
- **Platform admin shell** — overview, signups, shops (create/pay/lock/archive/reset
  owner password), payments, settings; rejected for any non-`platform_admin` session.
- **Kitchen sink** — development-only component gallery (see `src/KITCHEN_SINK_NOTE.md`).

Native build check: `npx expo prebuild --platform android` (the `android/` folder is
git-ignored and regenerated). It is the only way to catch build-time config
mistakes — asset paths and the permission merge — which `expo export` never sees.

Cross-cutting: deep links (`https://<host>/<slug>/t/<table>`, `/<slug>/o/<order>`,
`?t=` and `zqrmenu://`), Android App Links intent filters, push registration and tap routing, haptics, reduced-motion-aware animations.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm test` | Jest (`jest-expo`) — 14 suites / 164 tests over money+strings, push registration and tap routing, deep links, models/cart/role matrix, `ApiClient` (incl. cashier shift/POS and the reservations/inventory server contract: item CRUD, stock moves, recipes), reduce-motion timings, the shipped app config, and `eas.json` against Expo's own schema |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run doctor` | `expo-doctor` |
| `npm run export:android` / `export:web` | Production exports into `dist/` |
| `APP_EDITION=superadmin npm run export:android` | Super-admin export |
| `npx eas-cli build --profile <p>` | Cloud build using the profiles in `eas.json` (needs an Expo account) |

## EAS builds

`eas.json` carries four Android profiles over one codebase; `APP_EDITION` is what
splits the two shipped editions. Every value was checked against
`@expo/eas-json` (the schema validator EAS CLI itself uses) by
`src/__tests__/easConfig.test.ts`.

| Profile | Edition | Distribution | Artifact | Channel |
| --- | --- | --- | --- | --- |
| `preview` | subscriber | internal | APK | `preview` |
| `production` | subscriber | store | AAB, `autoIncrement` | `production` |
| `preview-admin` | superadmin | internal | APK | `preview-admin` |
| `production-admin` | superadmin | store | AAB, `autoIncrement` | `production-admin` |

Before the first cloud build a human must link the project:

```bash
npx eas-cli login
npx eas-cli init          # creates/links an EAS project; prints a project id
export EAS_PROJECT_ID=<the id it printed>
export EAS_OWNER=<your Expo username>        # optional; sets expo.owner
```

Two things to know:

- **`eas init` cannot write into a dynamic `app.config.ts`.** It prints the
  project id and stops. `app.config.ts` reads `EAS_PROJECT_ID` and `EAS_OWNER`
  from the environment (shell or EAS secret) and only then emits
  `extra.eas.projectId` / `owner`. Unset, `expo export` and local prebuild
  still work with no EAS account.
- **`APP_EDITION` comes from the build profile, not the shell.** `eas.json` sets
  it per profile, so `eas build --profile production-admin` builds
  `com.zqrmenu.admin` without any extra flags; passing `APP_EDITION=` by hand
  while picking a different profile is the one way to build the wrong binary.

The first Android build with `credentialsSource: "remote"` (the default) asks
EAS to generate and store the keystore. To sign locally instead, set
`"credentialsSource": "local"` on the profile and supply `credentials.json`.

## Merchant tabs beyond Flutter parity

The merchant shell carries four tabs the Flutter app does not have, all inside
`src/screens/merchant/`:

| Tab | Backend | State |
| --- | --- | --- |
| **الكاشير (Cashier)** — replaces the old demo POS | `GET /api/shop/pos/menu`, `POST /api/shop/orders/pos`, `GET/POST /api/shop/finance/shift*`, `POST /api/shop/finance/orders/:id/pay` | live against the real API; demo sessions get the labelled demo menu and a local shift |
| **التقييمات (Reviews)** | `GET /api/shop/analytics` (`ratings`) + the `rating` field on `/api/shop/orders` | live; demo sessions see a labelled preview |
| **الحجوزات (Reservations)** | `GET /api/shop/reservations?date=YYYY-MM-DD` (day + `summary` + `table_count`), `POST /api/shop/reservations`, `PATCH /api/shop/reservations/:id` (`{status}`, server-side `NEXT` map) | live against the routes in `server/routes/shop.js`; demo sessions get labelled preview bookings |
| **المخزون (Stock)** | `GET /api/shop/inventory` (`items` + `units` + `summary`), `POST /api/shop/inventory/:id/stock` (absolute `{stock, reason}`), `POST/PUT/DELETE /api/shop/inventory(/:id)`, `GET /api/shop/inventory/moves?limit=`, `GET/PUT/DELETE /api/shop/recipes(/:itemId)` | live; three modes (items / moves / recipes), writes need the `menu` permission (owner); demo sessions get labelled preview rows |

Both tabs speak the contract the server actually implements (see
`docs/PARITY.md`): shop-local `date`/`time` strings, the `booked → arrived |
no_show | cancelled` status graph, absolute `stock` with `par_level`, the
`kg|g|l|ml|piece|box|pack|bottle` unit enum, and epoch-ms stamps. Stock is
displayed as-is, including negative counts left by order deductions.

Role gating: cashier + owner see الكاشير/الحجوزات/المخزون; owner alone sees
التقييمات (it needs `finance_read`, same as the analytics tab). Inventory
writes — add/edit/delete, counted stock and recipe editing — are rendered only
for the owner because the server requires the `menu` permission for them.

## Push notifications

Path: `getDevicePushTokenAsync()` (native FCM token) -> `POST /api/shop/notifications/fcm-token`
-> `merchant_fcm_tokens` -> `firebase-admin` `messaging.send({ token })`.

- **Not an Expo push token.** The server does not use Expo's push service, so the
  "FCM V1 service account key" in the EAS credentials screen is not needed. EAS needs only
  the Android keystore. Never put the service account in the app or in `eas.json`.
- A token belongs to **one shop**: it is registered once the shop is known and again when
  the shop changes. An owner of several shops is alerted for the selected shop only.
- Alerts go to `owner` and `cashier`. The settings tab shows whether this device is
  registered; the orders tab shows the reason when it is not.
- Scheduled orders alert when they become live, which happens on the first orders request
  after their time (there is no background worker), so with every client closed they wait.

### Device test (needs a real Android phone with Google Play services)

1. Build and install (EAS setup is above): `npx eas-cli build --platform android --profile preview`. Expo Go and
   APKs built before this version cannot be used. If Android refuses the update, uninstall
   the old app first (different signing key).
2. Sign in as the shop owner, choose the shop if asked, and **allow** notifications.
3. Settings tab: it must read "this device is registered". Otherwise note the reason shown.
4. Place an order for that shop from another device, three times: app open, app in the
   background, and app swiped away from recents. Do not use "Force stop": Android blocks
   pushes until the app is opened again.
5. Each time the notification must appear with sound, and tapping it must open the orders
   tab with that order first.
6. Log out and place one more order: no notification may arrive.

If step 3 passes and step 4 does not, look for `[merchant notifications] FCM rejected` in
the Vercel function logs; the line carries the Firebase error code.

## Human follow-ups before shipping

1. **Signing** — no keystore is in the repo by design. Supply one via EAS/`gradle` config
   in your CI secret store; the Flutter `key.properties` is not reusable as-is.
2. **Firebase** — nothing to supply: `google-services.json` is committed (public client
   identifiers for both package names) and the `FIREBASE_*` values are in `eas.json`.
   `GOOGLE_SERVICES_JSON` may point at another path. Push still needs the device test
   below, because no push has been verified on a phone yet.
3. **App Links / assetlinks** — `APPLINKS_HOST` must match the host serving
   `/.well-known/assetlinks.json` with the release signing SHA-256; the Play Console
   fingerprint is needed before verification passes.
4. **Screenshots in `docs/screenshots/`** were rendered from the web export against a
   local mock API (see `docs/PARITY.md`), not against production data.
5. **iOS** — the bundle identifier is a placeholder; nothing has been built or tested on iOS.
