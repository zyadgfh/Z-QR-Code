# Chart

Stack: Web — React 18 + Vite + Tailwind 4 (client/); Mobile — Flutter 3.24+ (mobile/); Server — Node/Express (server/)
Platforms: Web (phones + desktop), Android, iOS
Visits: on

## Top tasks
1. Customer: scan QR → browse the menu → order → track order status (starts on CustomerMenu /:slug)
2. Merchant: run live orders, kitchen, and POS (DashOrders, KitchenDisplay, DashPOS)
3. Merchant: manage menu, tables/QR, and settings (DashMenu, DashTables, DashSettings)

## Users and context
Diners at a table, one-handed on a phone, Arabic-first, often in a hurry. Café staff at the counter and in the kitchen, on desktop and phone, all day.

## Brand
- Color: Accent #2563eb (light) / #60a5fa (dark); surfaces #f5f5f7 / #ffffff; per-shop tint from brand_color (docs/DESIGN_SYSTEM.md, client/src/index.css :root)
- Type: IBM Plex Sans Arabic (body, @fontsource) + Noto Naskh Arabic 700 (display)
- Keep: Liquid Glass surfaces on headers and floating bars; row-icon tinted squares as the shared component language; teal for order states; brass accents in dark mode
- Style: none (custom Apple HIG + Liquid Glass, not a named style)

## Accepted
- rtl-physical on WelcomeGate phone input: tracking-wider on dir="ltr" Latin digits is intentional digit spacing, 2026-12-10
- template-punctuation on CustomerMenu service meta ("صالة · تيك أواي · توصيل"): real service-type information, 2026-12-10
- glass-everywhere: Liquid Glass is the brand (docs/DESIGN_SYSTEM.md), 2026-12-10
- decorative-pulse (qm-dot-pulse): live order-tracker status dot, disabled under prefers-reduced-motion, 2026-12-10
- icon-tile (EmptyState, order-status icons): design-system row-icon, single-purpose, 2026-12-10
- clickable-div on dialog backdrops (DashLayout, AdminPanel): supplementary close path; a real Close button is inside the dialog, 2026-12-10
- back-gesture on Flutter force-change-password (PopScope canPop: false): intentional security, must change password, 2026-12-10

- rtl-physical on dir="ltr" numeric inputs (tracking-wider / tracking-widest in LoyaltyVerifyCard, SessionCodeCard, WelcomeGate): deliberate digit spacing on Latin codes, 2026-12-10

- row-icon brand language: owner approved keeping (2026-12-10)
- WelcomeGate phone gate: owner approved browse-first on 2026-12-10 — skip added on the phone step; phone is collected at checkout (LoyaltyVerifyCard) and post-order. 2FA nag behavior unchanged.

## Off limits
- None currently. Business-flow and brand changes still need explicit owner approval before treatment.
