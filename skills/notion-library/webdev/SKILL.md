---
name: notion-webdev
description: Manus Webdev page mirror — how the webdev MCP tools are called (init/attach, config, local versus hosted projects) for building and deploying web apps. Use as reference when a task needs the Manus webdev tool surface rather than this repo's own Vite/Supabase stack. Completeness is partial.
source_page_id: 42b7620c-10ee-8104-87a5-ce19194cf8e8
source_url: https://app.notion.com/p/webdev-42b7620c10ee810487a5ce19194cf8e8
completeness: partial
imported: 2026-12-10
---

# Webdev (Manus tool page)

Webdev tools are called through `mcp` on server `webdev-mcp`, and the `webdev.` prefix is part of each tool name (`"server":"webdev-mcp","name":"webdev.config"`).

## Before init or attach

- Batch `tool.get` for `webdev.init_project` (existing project: `webdev.attach_project`) and `webdev.config` together with only the applicable pre-init page. These names are exact, so `tool.list` is not needed.
- Then call init/attach alone: `init_project` owns `applicationKind`, `template` and `features` selection.
- **Local First (Studio / Cloud Computer):** follow *Work Locally* for rediscovery and the managed-versus-plain-local choice before entering this Addon workflow (a local Game keeps its managed workflow).

## Related pages

- `webdev-seo`, `webdev-worklocally`, `workflow`, `workflow-composer`, `data-api` in `../CATALOG.md`.

## Mirror status

The page body was read in slices on 2026-12-10 and is longer than the connector payload allows in one call; the skill/workflow sections between the head and the tail were not captured.

## Use in this repo

QR Menu's stack is Vite + React + Express + Supabase. This mirror is reference only: it must not change the project's build, hosting or tooling decisions.
