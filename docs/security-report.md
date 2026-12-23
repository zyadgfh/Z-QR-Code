# Security report — QR Menu

Date: 2026-12-23
Branch: `arena/3f292a4e-z-qr-code` (rebased onto `main` at `2ecdf39`, which includes #102 and #103; originally based on `545e460`)
Scope: dependency audit, error exposure to clients, production debug flags. No business logic, no `mobile-expo/`, no deployment.

Rebase note (2026-12-23): after #102 (HttpOnly session cookie, enforced CSP, shared DB-backed rate limits) and #103 (menu views, visit log, QR print sheet, installable menu) merged to `main`, this branch was rebased onto current `main`. Conflicts were resolved by keeping both sides: #102's rate-store/CSP imports and `menuViews` shutdown flush stay, and this PR's `safeDetails` import, generic cron/retention answers and final non-API error handler stay (the deleted Redis client is not referenced anywhere). Two rows below that described pre-#102 state (dashboard token in `localStorage`, per-instance rate limits) are updated accordingly - both were fixed by #102, not by this PR.

## 1. Already solid

Verified in code and by the existing suites in this run:

- Server-side authorization: roles are checked on every call, tenant queries are scoped by `shop_id` from the identity, and cross-shop access answers 404 without disclosing existence (`server/lib/session.js`, `server/lib/shopContext.js`, `tests/isolation*.test.mjs`, `tests/branch-isolation.test.mjs`).
- Password and token handling: scrypt hashes, timing-safe comparisons, mandatory MFA for `owner`/`platform_admin` by default, one-time TOTP/recovery consumption (`server/lib/auth.js`, `server/lib/totp.js`, `tests/auth*.test.mjs`).
- Secrets: single source `server/lib/secrets.js`; production refuses a weak/default `JWT_SECRET` and refuses the memory adapter without an explicit flag (`server/app.js`, `tests/prodguard.test.mjs`). No secrets in the tree; gitleaks and the license scan run in CI.
- Input and money handling: server-side validation only, totals recomputed from the database, money stored in piastres (`server/lib/validate.js`, `tests/anti-tamper.test.mjs`, `tests/money-*.test.mjs`).
- SSRF guard for tenant webhooks: DNS re-check at send time, private/metadata ranges blocked, redirects refused (`server/lib/urlSafety.js`, `tests/webhook-ssrf.test.mjs`).
- Client sessions: anonymous order/waiter/chat sessions are bound to a random token stored only as a SHA-256 hash, sent in `X-Client-Session` (`server/lib/publicSession.js`, `tests/public-session-security.test.mjs`).
- Global API error handler already answered unknown failures with a short generic message plus a request id, and logged the detail server-side (`server/app.js`, `server/lib/monitor.js`). A 413/400 JSON guard existed as well.
- Security headers (`nosniff`, `SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, HSTS on HTTPS) and a server-side CSP are applied to every API response. Since #102 the page CSP is enforced (shared definition in `server/lib/csp.js` + `vercel.json`, `tests/csp.test.mjs`), not report-only.
- Dashboard web session since #102: an HttpOnly, Secure, SameSite=Lax cookie instead of a token in `localStorage` (`server/lib/sessionCookie.js`, `client/src/stores/auth.ts`, `tests/cookie-session.test.mjs`). This closes the old SEC-14 finding; this PR does not touch session handling.
- Rate-limit counters since #102 are shared across instances through the database (`server/lib/rateStore.js`, cleaned up by a `rate_limits` retention rule, `tests/rate-store.test.mjs`); the optional Redis client was removed on `main` and is not reintroduced here.

## 2. Fixed in this pull request

### 2.1 Dependencies (`npm audit`)

Before: 7 moderate advisories, all in the dev-only `firebase-tools` tree (`archiver@7.0.1` → `archiver-utils@5.0.2` / `zip-stream@6.0.1`, `exegesis@4.3.0`, each pulling `glob@10.5.0` → `minimatch@9.0.9`). `npm audit --omit=dev` was already 0.

Fix: two npm `overrides` in the root `package.json` force `glob@^14.0.9` for `archiver-utils` and `exegesis`; `glob` 14 brings `minimatch@11.0.22`. No package upgrade outside the dev toolchain, no breaking upgrade needed.

After: `npm audit` reports 0 vulnerabilities. Both consumers use `glob.sync(pattern, options)` and `glob` 14 still exposes `.sync`; verified with a zip round-trip through `archiver`/`archiver-utils`, an `exegesis` controller load, and `firebase --version` (16.0.1) starting cleanly.

### 2.2 Error exposure

The rule now enforced: a production client gets a short code/message and a request id; stack traces, server file paths and raw provider text go to the server log only (`lib/monitor.logServerError`).

| Surface | Before | Now |
|---|---|---|
| `GET /api/cron/retention` 500 | raw `err.message` | generic message + `request_id`, detail logged |
| `GET /api/cron/retention` per-rule result | raw DB error text | `RETENTION_STEP_FAILED`, detail logged |
| Subscription sweep summary (cron/admin) | raw DB error text | `SWEEP_QUERY_FAILED` / `<shop>: SHOP_SWEEP_FAILED` / `NOTIFY_FAILED`, detail logged |
| `POST /api/backup/drive/run` 502 | raw Google Drive error | Arabic user message + `BACKUP_FAILED`, detail logged |
| Backup cron results and stored `last_error` | raw provider error | `BACKUP_FAILED` / fixed Arabic message, detail logged |
| Drive token refresh (`DRIVE_AUTH_FAILED`) | raw OAuth error | Arabic reconnect message, detail logged |
| AI image providers (`AI_ERROR`) | provider's own error message | provider name + HTTP status only, detail logged |
| `HttpError.details` in production | passed through as-is | `safeDetails()` strips `hint`/`stack`/`cause`/`path`/`trace`; Firestore's raw index hint is logged instead |
| `GET /api/health` → `telegram.delivery_error` | raw Telegram text | `HTTP <status>` only, raw text logged |
| Webhook delivery `error` field | raw `fetch` exception text | `NETWORK_ERROR` (HTTP status and `redirect_blocked`/`blocked_url` unchanged) |
| Plan catalog cache error (platform admin) | raw DB error text | `CATALOG_LOAD_FAILED`, detail logged |
| Errors raised outside the API router (static/SPA files) | Express default handler (prints stack when `NODE_ENV` is not `production`) | final handler in `server/index.js`: generic text, detail logged |

`MISSING_INDEX` keeps its code, message and index shape: that is a documented operator contract (`tests/firestore-index-loud.test.mjs`) and describes the missing index, not a provider error. Only its raw Firestore `hint` is removed in production.

### 2.3 Production debug flags

- No debug/diagnostic flag exists in `server/` or `api/`: a static test fails if code ever reads `DEBUG*`, `VERBOSE`, `EXPOSE_*`, `SHOW_STACK`/`SHOW_ERRORS`.
- A behavioural test boots the app in production with `DEBUG`, `DEBUG_ERRORS`, `DEBUG_MODE`, `EXPOSE_ERRORS`, `SHOW_STACK`, `SHOW_ERRORS`, `VERBOSE` all set and asserts the response is still the generic 500.
- `ALLOW_INSECURE_WEBHOOKS=1` (local testing, allows plaintext `http` webhook URLs) is now ignored when `NODE_ENV=production`.

New regression suite: `tests/error-exposure.test.mjs` (8 tests). `tests/telegram-webhook.test.mjs` gained one assertion that the raw Telegram text is not echoed.

## 3. Still open, and why

| Item | Why it is still open |
|---|---|
| `glob`/`minimatch` overrides are outside the ranges `archiver-utils` and `exegesis` declare (`^10`) | No patched release exists inside `^10` (a fix requires `minimatch` >= 11.0.8), and the only in-range npm fix is a downgrade of `firebase-tools` to 13.11.2, a breaking downgrade of the CLI used by CI. The override was validated at the module level (see 2.1) and by the real Firebase emulator job in CI on this pull request (`npm run test:rules`: pass). Residual risk: an upstream change in `archiver-utils`/`exegesis` behaviour that the emulator path does not exercise (functions packaging is not run in CI). |
| Dev toolchain now needs Node 20+ (`glob` 14 / `minimatch` 11 engines) | The app itself still runs on Node >= 18.17 (`engines` unchanged); only the `firebase-tools` dev dependency needs 20+. CI already runs Node 22 and 26. |
| `SEED_DEMO_ON_BOOT=1` against a real Firestore database still plants demo accounts with published passwords (`admin@qrmenu.app/admin123`, AUDIT D19) | Closing it means either failing startup or skipping the seed in every `NODE_ENV=production` deploy, which includes staging that relies on this seed. That is an owner/deployment decision, not an error-exposure fix. |
| `MFA_ENFORCED=0` disables the mandatory MFA check for `owner`/`platform_admin` | Documented deployment switch, not a debug flag; changing it would change access control behaviour. Default is enforced. |
| Backup `last_error` values written before this PR | Those documents can still hold old raw provider text until the next failed run overwrites them with the generic message. |
| `api/ai-proxy.mjs` streams upstream provider bodies (including error bodies) to its caller | Separate token-gated internal proxy, not part of the QR menu client surface; it intentionally passes provider responses through. |

## 4. Verification for this change

| Check | Result |
|---|---|
| `npm ci` with the new lockfile | pass |
| `npm audit` | 0 vulnerabilities (was 7 moderate, all dev-only) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm test` (`node --test tests/*.test.mjs`) | 826 tests, 826 pass, 0 fail (after the rebase onto `main` incl. #102/#103; was 768 before) |
| `npm run build` (tsc + vite + `check:bundle`) | pass, first-load bundle 159.7 KB gzip (ceiling 200 KB) |
| `npm audit` / `npm audit --omit=dev` after the rebase | 0 vulnerabilities / 0 vulnerabilities |
| server boot via `server/index.js` (merged signal-flush + final error handler) | starts cleanly; `/api/health` answers 200 |
| `npm run test:rules` (Firebase emulator) | not run locally (no Java here); ran in CI on the pre-rebase head of this pull request — pass; CI re-runs it on the rebased head |
| CI on the pre-rebase head (tests on Node 22 and 26, audit, licenses, gitleaks, Firebase rules emulator, Vercel builds) | all pass (superseded by the rebased head) |
| Deployment | not performed |
