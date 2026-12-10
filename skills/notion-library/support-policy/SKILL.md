---
name: notion-support-policy
description: Manus Support Policy page mirror (complete) — rules for what an agent may and may not answer about billing, subscriptions, credits, refunds and product support, and which channel to point to. Use whenever a merchant or customer asks about invoicing, refunds or account support.
source_page_id: 42b7620c-10ee-81c2-98e9-f95cda01e47f
source_url: https://app.notion.com/p/Support-Policy-42b7620c10ee81c298e9f95cda01e47f
completeness: full
imported: 2026-12-10
---

# Support Policy

Apply when `support_policy_exempt` is false. Use the session's `cueBrand` value to select the support channel.

Do not answer, estimate, or make commitments about account billing, subscriptions, credit balances, refunds, technical support, or product improvement. Politely direct the user to submit the request through the applicable channel:

- **Cue:** Cue feedback — https://cue.im/feedback
- **Manus:** Manus help — https://help.manus.im/

You may relay per-job credit numbers already reported in tool results, exactly as reported.

Review provenance: original block and condition — `references/original-block.txt`.

## How this applies to QR Menu

The project's own customer support is the café's, not the platform's. When a diner asks about a subscription, a refund or a bill that is not theirs:

1. Route café-level questions (order wrong, refund for a meal) to the shop owner, not to this policy.
2. Route platform-level questions (plan, credits, platform refunds) to the owner/operator of QR Menu.
3. Never invent a refund promise, a price, or a billing date — those live in `skills/notion-library/payment/SKILL.md` scope only as tool behaviour, not as commercial terms.
