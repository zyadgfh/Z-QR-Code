---
name: ancs
description: ANCS — Apple-grade visual taste audit for the QR Menu project (تذوق بصري بطابع آبل). Reviews any screen or component against Apple's design principles (calm surfaces, one accent, hierarchy by type and space), Liquid Glass materials, the project's central design tokens, motion discipline (GSAP + reduced-motion), RTL, and accessibility. Use when reviewing UI quality, polishing screens, auditing a design, or before shipping — "راجع التصميم", "التذوق البصري", "does this feel Apple?". Produces concrete findings as What / Why / Fix.
---

# ANCS — Apple Visual Taste Audit (QR Menu)

> Lineage: this audit gave the project its Apple-grade taste pass (first used in the 2026-11 sessions alongside `/cfsa` for security — see `docs/SECURITY.md`). It is project-scoped: it judges screens against Apple's principles **and this project's own design system**.

## When to use
- Reviewing or polishing any screen: customer menu / cart / order status, shop dashboard (`/dash/*`), POS (`/dash/pos`), platform admin (`/admin`).
- Before shipping any visual change.
- When the owner asks for a taste review ("راجع التصميم", "شكله آبل؟", "تذوق بصري").

## Ground rules
- **Read the actual code/CSS** — never guess colors, sizes, or spacing. Cite file + line.
- Judge against the project's design authority, in this order:
  1. `docs/DESIGN_SYSTEM.md` — central tokens + disciplines; `docs/UI_AUDIT.md` — baseline audit.
  2. `~/.claude/skills/apple-design-skill/references/` — HIG: `principles.md`, `materials-color.md`, `components.md`, `layout.md`, `accessibility.md`, `patterns-gestures.md`.
  3. `~/.claude/skills/appledesign1/skills/apple-design/SKILL.md` — web motion craft: springs, gestures, momentum, interruptibility.
- **Ground vs guess**: every number/spec you cite must come from a file you read; otherwise say it's a guess.
- Output findings **in the user's language (Arabic by default)**.

## Pass 1 — the eight principles (Apple HIG)
Score each screen pass/flag with one line of evidence:
**Purpose · Agency · Responsibility · Familiarity · Flexibility · Simplicity · Craft · Delight**

## Pass 2 — project disciplines (must-check)
1. **Calm surfaces, ONE accent** — teal only; no second accent, no decorative color noise.
2. **Hierarchy by type & space** — not by borders/boxes/weight spam; tracking + scale do the work.
3. **Tokens only** — colors/radii/shadows/spacing come from the central tokens (`index.css`); flag hard-coded hex drift.
4. **Materials by platform** — iOS glass for customer screens (glass header, floating cart bar, spring sheets), calm macOS for dashboards; contrast must survive **light and dark** themes.
5. **Motion discipline** — 0.4–0.6s, built-in eases, GSAP context + cleanup, `gsap.matchMedia` under `prefers-reduced-motion: no-preference`; every animation needs a reduced-motion story.
6. **RTL-first** — logical properties, mirroring, `dir` handling; Arabic and English both first-class (watch LTR numbers inside RTL text).
7. **Accessibility** — `focus-visible` ring, aria on interactive components, tap targets ≥44px, contrast.
8. **Truthful states** — loading (Skeleton), empty (EmptyState), error (Err); no dead ends, no fake affordances.

## Procedure
1. Identify the screen and its context (customer iOS-style vs dashboard macOS-style).
2. Read the component + the styles/tokens it uses.
3. Run Pass 1 and Pass 2; note violations with `file:line`.
4. Produce a findings table ordered by impact.
5. Close with the top 3 fixes + a one-line verdict and a score **N/10**.

## Output shape
- One-line verdict + score.
- Table: **What | Why (principle or file) | Fix**.
- Top 3 fixes — concrete (token/class changes), ready to apply.
