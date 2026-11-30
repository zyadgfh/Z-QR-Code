# Shop Admin Workspace Loading Implementation Plan

> **For agentic workers:** Use the native session implementation path; complete the steps in order and verify each result. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent failed shop-workspace API requests from leaving the admin page in a permanent spinner or hiding successful sibling data.

**Architecture:** Load details, staff, and orders independently through a resource loader. Drive each tab's loading/error/content state from a pure view resolver, dispatch retries by resource, and keep order pagination transitions isolated and testable.

**Tech Stack:** React 18, TypeScript/Vite, Node.js `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-30-admin-workspace-loading.md`

## Global Constraints

- Preserve API routes, response shapes, authentication behavior, and existing page size and offsets.
- Do not add dependencies, merge, or deploy.
- Do not treat the possible Firestore index as a confirmed production cause.

## Review Focus

- Details failure ends its initial spinner and displays a retry; successful staff and orders remain available.
- Staff/orders failures are isolated to their own selected tabs and retry actions.
- Retry dispatch targets only the failed resource; successful responses clear errors.
- Order page offsets and previous/next boundaries remain correct.
- Page changes reload orders without unnecessarily blocking details or staff.

---

### Task 1: Independent resource loading, view state, and retry

**Files:**
- Create: `client/src/pages/admin/shopWorkspaceLoad.mjs`
- Create: `client/src/pages/admin/shopWorkspaceLoad.d.mts`
- Modify: `client/src/pages/admin/AdminPanel.tsx`
- Test: `tests/shop-workspace-load.test.mjs`

**Interfaces:**
- `loadShopWorkspaceResource<T>(request, handlers): Promise<void>` sets loading true, clears the resource error, calls the success handler on fulfillment, records a labeled message on rejection, and always clears loading in `finally`.
- `resolveShopWorkspaceView(section, state, fallbackErrors)` selects loading, retry, or content for only the selected resource.
- `retryShopWorkspaceResource(resource, loaders)` invokes only the selected resource loader.
- Pagination helpers calculate offsets and enforce previous/next boundaries for 50-order pages.

- [x] Write and run failing tests first for isolated resource failure/retry, view-state branches and sibling availability, retry dispatch, and order pagination.
- [x] Implement the loader and view/pagination helpers; wire independent details/staff/orders loads and retry controls into the workspace.
- [x] Run focused tests (6/6), full `npm test` (135/135), and `npm run build` (TypeScript and Vite build pass).
- [x] Review the final diff; independent read-only review found no actionable issues. Confirm the original Dependabot checkout is unchanged; leave changes uncommitted, unmerged, and undeployed.
