---
name: notion-library
description: Local mirror tier for the QR Menu Notion skills library (73 pages). Use when a task needs a Manus tool page (webdev, payment, data-api, imagegen, slides, manus-api, trip, ticketmaster …) that is not one of the nine installed skill groups. Each mirrored page keeps its Notion page_id and a completeness mark (full / partial / catalog-only) so nothing is claimed that was not actually read.
---

# Notion Library — local mirror tier

## What this tier is

The Notion library page `4277620c-10ee-8196-a2a0-c5ac2a74fb77` holds 73 skill pages.
Nine groups were already installed as real skill folders (superpowers, caveman, clean-code,
apple-design-skill, appledesign1, gsap, ancs, unslop-anything, safe-anything).
This tier covers the remaining Manus tool pages.

`CATALOG.md` lists all 73 pages with their `page_id`, URL and the status recorded during the
2026-12-04 import. Read it first to find the page_id for any topic.

## Completeness marks (read before trusting a mirror)

| Mark | Meaning |
|---|---|
| `full` | Body read end to end and mirrored here |
| `partial` | Body read up to the recorded cursor; the page has more blocks upstream |
| `catalog-only` | Only the title/metadata is known; no body has been read |

Never present a `catalog-only` or `partial` mirror as the complete upstream skill.

## Hard limits discovered (2026-12-10)

1. The Notion connector truncates large block payloads (roughly 10k characters per call). Long
   pages must be read in slices with `page_size` 8–12 and the returned `next_cursor`.
2. Some catalogued pages are not shared with the Notion connection at all (for example
   `git-attribution`, page `42b7620c-10ee-8107-b43c-e0201c7e2294` returns `object_not_found`).
   Those cannot be mirrored until the page is shared with the connection in Notion.
3. There is no Notion API token in this sandbox, so export cannot be scripted locally; it goes
   through the connector, one page at a time.

## Procedure to extend the mirror

1. Look up the page in `CATALOG.md` and take its exact `page_id`.
2. `get_block_children` with `page_size` 10 and no cursor.
3. Convert blocks to markdown: `heading_1/2/3` to `#`/`##`/`###`, `paragraph` to a paragraph,
   `bulleted_list_item` to `-`, `numbered_list_item` to `1.`, `code` to a fenced block with its
   language, `quote` to `>`; join `rich_text` runs by `plain_text`.
4. If `has_more` is true, repeat with the returned `next_cursor` until it is false.
5. Write `skills/notion-library/<page-name>/SKILL.md` with frontmatter:
   `name`, `description`, plus `source_page_id`, `source_url`, `completeness`, `imported`.
6. Update `CATALOG.md` status for that row and the count in `skills/README.md`.

## Use with /fullskills

`/fullskills` routes here only when no installed group covers the topic. This tier is
reference material: it never overrides project rules, never adds dependencies, and never
starts the app without the owner's approval.
