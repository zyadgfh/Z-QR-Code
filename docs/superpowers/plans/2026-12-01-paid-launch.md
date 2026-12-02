# Paid Launch, Payment Proofs, and Android Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert Z-QR-Code from direct manual admin activation to a tested paid-launch flow with a 7-day trial, 399 EGP default pricing, private payment-proof review, Android platform-owner notifications, secure signing, and staging acceptance gates.

**Architecture:** Keep all payment state transitions and authorization in Express services/routes. Add a `payment_requests` collection and a private file-store abstraction separate from public shop images; expose only platform-admin-authorized, short-lived proof access. Add Android FCM token registration and platform-admin notification records without changing the existing web-push notifier contract. Preserve manual payment activation and use a prefilled WhatsApp URL for escalation, not WhatsApp Cloud API.

**Tech Stack:** Node.js/Express/CommonJS, memory + Firestore adapters, React/Vite/TypeScript, Flutter/Dart, Firebase Cloud Messaging, GitHub Actions.

**Spec:** Decisions from the current conversation; existing references: `docs/PRODUCT_SPEC.md`, `docs/GRILLME_DECISIONS.md`, `docs/SECURITY.md`.

## Global Constraints

- New behavior is test-first: write a failing test, observe the expected failure, then implement the minimum behavior.
- Trial is globally 7 days for newly created shops.
- Default monthly price is 399 EGP and remains editable by platform admin.
- Payment proofs accept image or PDF only, maximum 10MB, with strict server-side MIME and size validation.
- Proofs are private, visible only to platform admins, and retained for the account lifetime.
- Rejected payment requests are terminal; the customer must create a new request.
- Android is the only official mobile platform for this launch; iOS is deferred.
- Production Android builds must fail when GitHub signing secrets are absent; no committed fallback key or password.
- WhatsApp Cloud API remains disabled; escalation is a prefilled manual WhatsApp link.
- Staging must be separate from production and must use non-production Firebase data.

## Review Focus

- Cross-tenant and cross-role access to payment proofs must return 403/404 without leaking existence.
- A 10MB boundary, MIME spoof, malformed multipart body, and executable/polyglot upload must not become a public file.
- Payment state transitions must be idempotent and reject accept/reject after a terminal state.
- FCM tokens must be scoped to platform admins and must not be exposed in notification payloads.
- The 24-hour escalation link must be deterministic, contain no secret proof URL, and use the configured support number.
- Trial and price changes must not alter existing paid periods or silently change historical invoices.

---

### Task 1: Subscription Defaults and Secure Android Signing

**Files:**
- Modify: `server/seed.js`, `server/services/shops.js`, `server/services/admin.js`, `server/routes/admin.js`, relevant subscription tests
- Modify: `server/.env.example` or equivalent environment documentation if present
- Modify: `.github/workflows/flutter-ci.yml`
- Modify: `docs/PRODUCT_SPEC.md`, `docs/GRILLME_DECISIONS.md`, `README.md`
- Test: existing subscription/commerce tests plus a new regression test for 7-day trial and 399 default

**Interfaces:**
- Existing `platform_settings.monthly_price` remains mutable by admin.
- Newly created shops use `trial_ends_at = created_at + 7 days`.

- [x] Write failing tests for a new shop receiving a 7-day trial and default platform price 399.
- [x] Run the focused tests and verify they fail against the current 13-day/300 defaults.
- [x] Implement the smallest default/config changes without changing existing paid periods.
- [x] Write a test that the Flutter workflow fails when signing secrets are absent.
- [x] Remove the hardcoded keystore fallback and make the release build step fail closed.
- [x] Run focused tests, `npm test`, and inspect the workflow diff.
- [x] Update product and operational docs.

### Task 2: Payment Request Domain and Private Proof Storage

**Files:**
- Create: `server/services/paymentRequests.js`
- Modify: `server/db/memory.js`, `server/db/firestore.js`, `server/app.js`
- Modify: `server/routes/public.js`, `server/routes/admin.js`
- Test: `tests/payment-requests.test.mjs`

**Interfaces:**
- `createPaymentRequest(db, shopId, input)` returns a pending request with immutable amount/currency snapshot.
- `listPaymentRequests(db, filters, paging)` returns admin-only metadata without raw proof bytes.
- `reviewPaymentRequest(db, requestId, decision, adminId)` accepts or rejects exactly once.
- `savePrivateProof/readPrivateProof` are not public file endpoints.

- [x] Write focused failing tests for creation, amount snapshot 399, image/PDF MIME allowlist, 10MB limit, and rejection of spoofed MIME.
- [x] Run the focused test file and verify the intended failures.
- [x] Implement private proof storage for memory and Firestore-backed production storage without public URLs.
- [x] Write failing tests for admin-only listing, proof retrieval authorization, accept/reject terminal transitions, and new-request-after-rejection behavior.
- [x] Implement routes and service transitions.
- [x] Run focused tests and the full Node suite.

### Task 3: Web Customer Payment Flow and Admin Review Surface

**Files:**
- Modify: `client/src/pages/dash/DashSettings.tsx` or subscription component
- Modify: relevant customer/account page and API client modules
- Modify: admin payment request page/components
- Test: client typecheck/build and route-level server tests

- [x] Add UI/API tests or deterministic route tests for pending/rejected/accepted states.
- [x] Implement image/PDF selection, client-side size hint, upload progress/error states, and terminal rejection copy.
- [x] Implement admin review list, proof preview/download via authorized endpoint, accept/reject controls, and reason display.
- [x] Add a prefilled manual WhatsApp support link for requests older than 24 hours.
- [x] Run typecheck/build and relevant server tests.

### Task 4: Android Platform Admin Payment Review and FCM Registration

**Files:**
- Modify: `mobile/pubspec.yaml`
- Modify: `mobile/lib/core/api/api_client.dart`, models, app/bootstrap
- Modify: `mobile/lib/features/admin/platform_admin_shell_screen.dart`
- Create or modify: notification/token service and payment review widgets
- Test: `mobile/test/payment_review_test.dart`, `mobile/test/notification_registration_test.dart`

- [x] Write failing Flutter tests for platform-admin-only payment request rendering and terminal review states.
- [x] Add FCM dependency and token registration only after authenticated `platform_admin` session.
- [x] Implement payment request list/detail/review actions and in-app notification inbox.
- [ ] Run `flutter analyze`, `flutter test`, and Android release build in CI.

### Task 5: Server Notification Records, FCM Delivery, and 24-Hour Escalation

**Files:**
- Create: `server/services/platformNotifications.js`
- Modify: `server/lib/notifier.js`, `server/routes/admin.js`, `server/db/*`
- Modify: payment request lifecycle hooks and tests
- Test: `tests/payment-notifications.test.mjs`

- [x] Write failing tests for stale request detection and deterministic WhatsApp URL (notification record and role-scoping tests are complete).
- [x] Implement notification records and provider abstraction; failures must not fail payment creation.
- [x] Implement an explicit stale-request query/route or scheduled job contract for 24-hour escalation.
- [x] Add no-secret payload assertions and role scoping tests.
- [x] Run focused Node tests; full Node gate remains required after all remaining mobile work.

### Task 6: Staging, Acceptance Gates, and Documentation

**Files:**
- Modify: `.github/workflows/ci.yml`, `.github/workflows/flutter-ci.yml`
- Create/modify: staging environment documentation and acceptance checklist
- Modify: `docs/OPS_RUNBOOK.md`, `docs/SECURITY.md`, `docs/README.md`

- [ ] Add CI checks for payment-request tests, build, audit, and fail-closed Android signing.
- [x] Document separate Firebase/Vercel staging configuration and non-production payment data.
- [x] Add a manual acceptance checklist covering web, Android, payment, privacy, and 24-hour support link.
- [ ] Run complete verification: `npm test`, `npm run build`, `npm audit --omit=dev`, and CI-equivalent Flutter commands where available.

## Completion Gates

- [ ] Full Node test suite passes with zero failures.
- [ ] Web typecheck and production build pass.
- [ ] Production dependency audit has no high/critical findings.
- [ ] Android CI passes analyze/tests/release build with real secrets; missing secrets fail.
- [ ] Staging acceptance checklist is completed and recorded.
- [ ] No public proof URL or cross-role proof access exists.
- [ ] Documentation reflects 7-day trial, 399 EGP default, manual proof review, Android-only launch, and iOS deferral.
