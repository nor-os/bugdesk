---
id: 65
type: story
title: "One record-type table drives the server, the UI and the skills"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: server, ui
labels: [record-types, refactor]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Move the hard-coded type list into one table, with the built-in types as seeded entries: `RecordSchema.TypesOf`, `BuiltinKeys`, `Hideable` and `BuiltinStatuses`; `BacklogItem.Ladders`, `Canon` and `Prefixes`; `Numbering`'s per-type prefixes; and in the UI `STORE_TYPES` in schema.js, `ITEM_LADDERS` in workflow.js, the kinds in new_item.js and convert.js, and the bug type labels in workflow.js. The server sends the table with `/api/project/schema`, and the UI reads it from there. Tab kinds stay defined when the page loads (kind_taxonomy.js), built from the table in /api/config. This story changes no behaviour.

## Acceptance criteria

- [x] One server class (`RecordTypes`) answers types per store, a type's label, prefix, icon, statuses, ladder order, built-in fields and allowed parents; every hard-coded list above reads from it
- [x] The UI has no list of type names of its own; grep for literal type lists in ui/js finds only the seeding fallbacks
- [x] An unknown type in a file still reads, as it does today
- [x] The full `npm test` set passes unchanged

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). One RecordTypes table on the server (server/RecordTypes.cs) and its mirror in ui/js/ticketdesk/schema.js; GET /api/project/schema returns recordTypes and resolutions. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
