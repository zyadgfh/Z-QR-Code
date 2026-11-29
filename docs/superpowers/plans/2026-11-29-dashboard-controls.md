# Dashboard and Platform Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add status filtering to the shop order board, expand shop and platform controls, and make shop branding visible and isolated for customers.

**Architecture:** Keep order ownership enforced by the existing shop-scoped API; implement status filtering in the board as a presentation concern. Persist one bounded shop operations setting (`default_eta_minutes`) and one platform safety setting (`shop_creation_enabled`) through existing settings endpoints. Expose only each shop's own logo in public menu data and show a safe preview/link in the platform admin table.

**Tech Stack:** React + TypeScript + Tailwind v4, Express, existing memory/Firestore DB adapters, node:test.

## Global Constraints

- Never trust client-provided shop or order IDs for cross-shop access.
- Preserve existing Arabic/English translations and RTL behavior.
- Use existing GSAP helpers and reduced-motion behavior; no new animation dependency.
- Keep logo upload constrained to existing image parsing/storage and customer-visible `logo_url`.

## Review Focus

- Filtered order cards must retain the same shop-scoped dataset and action handlers.
- Invalid operational settings must be rejected server-side.
- Disabled platform shop creation must reject creation without affecting existing shops.
- A shop's public menu and logo must not leak another shop's data.

### Task 1: Shop order status filter
- Modify `client/src/pages/dash/DashOrders.tsx` and `client/src/lib/i18n.ts`.
- Add all/pending/preparing/ready/done segmented controls with counts; pass filtered arrays to existing groups.
- Verify actions continue using the original order IDs.

### Task 2: Shop operations controls and branding
- Modify `server/services/shops.js`, `client/src/pages/dash/DashSettings.tsx`, `client/src/pages/dash/DashOrders.tsx`, and customer logo alt text.
- Persist and validate `default_eta_minutes` (1–300), use it as the acceptance modal default, and retain existing logo upload/public menu flow.

### Task 3: Super-admin controls
- Modify `server/services/admin.js`, `server/routes/admin.js`, `client/src/pages/admin/AdminPanel.tsx`, and translations.
- Add `shop_creation_enabled`, enforce it on create, add shop status filtering, and return/display safe logo preview plus customer-menu link.

### Task 4: Tests and verification
- Add focused server tests for settings validation, platform creation gate, logo isolation, and existing cross-shop order isolation.
- Run focused tests, full `npm test`, `npm run build`, and `git diff --check`.
