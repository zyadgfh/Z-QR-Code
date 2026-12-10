---
name: notion-payment
description: Manus Payment page mirror — behaviour for Stripe Link virtual-card checkout, user takeover, and what is forbidden when payments are disabled. Use as reference for platform purchases (domain, hosting, subscriptions), never for in-app order payments, which run through the project's own POS. Completeness is partial.
source_page_id: 42b7620c-10ee-8104-87ac-e2d4a70748f0
source_url: https://app.notion.com/p/Payment-42b7620c10ee810487ace2d4a70748f0
completeness: partial
imported: 2026-12-10
---

# Payment

Use current session context to determine `stripe_link_enabled`, `device_only_execution_enabled`, `long_sandbox_execution`, and `isCoordinatorSubtask`.

## Stripe Link enabled

Prefer Link: generate a virtual card and use it to complete website checkout on the user's behalf.

- For Device-only or Long Sandbox execution, read *Link on Device-only and Long Sandbox* (`references/link-runtime.md`) before running Link commands or handling the approved card.
- For other Sandbox execution, read the available `link-payment` skill before making any payment.

If Link cannot complete checkout, such as merchant rejection or Link unavailability, use the user takeover workflow below. **If the user declines a spend request, ask how they want to proceed instead of falling back automatically.**

## Stripe Link disabled

Do not make purchases or payments on the user's behalf, and do not read `link-payment`.

- In a coordinator subtask, use takeover only if the coordinator says the user will pay with their own card. Otherwise, stop and report that Payments is not enabled for this Agent; do not ask the user to change settings.
- In a main task, use takeover. You may mention that enabling Payments in settings permits Link payments and that Link usually can only be set up in the United States.

## User takeover

Body continues past the cursor below (block 13 onward).

## Mirror status

Blocks 1–12 read on 2026-12-10; the *User takeover* section and everything after it are not mirrored.

- Next cursor: `42b7620c-10ee-81dc-bc2d-f1d3b70de85c`

## Project boundary

QR Menu's own money flow — order totals, tips, discounts, POS cash/card marking — is implemented in `server/` and `client/src/pages/dash/`. This mirror must never be used to move real money for the project; it documents platform purchases only, and any spend still needs the owner's explicit approval.
