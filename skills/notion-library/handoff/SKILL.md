---
name: notion-handoff
description: Manus Handoff page mirror — transfer one regular file between devices through private temporary storage using handoff.create, handoff.inspect and handoff.receive. Use when moving an artifact between the sandbox and the owner's machine. Completeness is partial.
source_page_id: 42b7620c-10ee-81b7-ad47-cdc1cc9870e7
source_url: https://app.notion.com/p/Handoff-42b7620c10ee81b7ad47cdc1cc9870e7
completeness: partial
imported: 2026-12-10
---

# Handoff

Handoff copies one regular file through private temporary storage. It is an explicit transfer, not continuous synchronization.

## Send a file

1. Use `handoff.create` with a path relative to the current session workspace.
2. Return the `handoff_id`, file name, size, SHA-256, and expiry to the user.
3. Never expose or ask for an object key, storage URL, or access token.

## Receive a file

1. Use `handoff.inspect` when the ID or expected file is uncertain.
2. Use `handoff.receive` on the destination execution device. The destination is relative to that device's current workspace; omit it to use the original file name.
3. Prefer the original file name or another flat file name. Use a subdirectory only when the user requested that location; missing parent directories are created automatically, and newly created empty directories are rolled back if receive fails.
4. If the destination exists, report the conflict and ask for a different relative destination. Do not overwrite it.
5. Report the final local path only after size and SHA-256 verification and atomic placement succeed.

## Mirror status

Blocks 1–12 read on 2026-12-10. Upstream page has more blocks (`has_more: true`).

- Next cursor: `42b7620c-10ee-81ab-9544-d03369d4126a`
- Resume with `get_block_children` on this page_id using that cursor.
