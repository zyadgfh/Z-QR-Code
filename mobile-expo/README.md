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
`?t=` and `zqrmenu://`), Android App Links intent filters, push registration hooks
(Firebase values injected at build time), haptics, reduced-motion-aware animations.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm test` | Jest (`jest-expo`) — 6 suites / 65 tests over money+strings, deep links, models/cart/role matrix, `ApiClient`, reduce-motion timings, and the shipped app config |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run doctor` | `expo-doctor` |
| `npm run export:android` / `export:web` | Production exports into `dist/` |
| `APP_EDITION=superadmin npm run export:android` | Super-admin export |

## Human follow-ups before shipping

1. **Signing** — no keystore is in the repo by design. Supply one via EAS/`gradle` config
   in your CI secret store; the Flutter `key.properties` is not reusable as-is.
2. **Firebase** — `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`,
   `FIREBASE_APP_ID_ANDROID` plus `google-services.json` must be injected at build time.
   Without them push registration is skipped and the app logs a warning.
3. **App Links / assetlinks** — `APPLINKS_HOST` must match the host serving
   `/.well-known/assetlinks.json` with the release signing SHA-256; the Play Console
   fingerprint is needed before verification passes.
4. **Screenshots in `docs/screenshots/`** were rendered from the web export against a
   local mock API (see `docs/PARITY.md`), not against production data.
5. **iOS** — the bundle identifier is a placeholder; nothing has been built or tested on iOS.
