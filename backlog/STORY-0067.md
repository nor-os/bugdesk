---
id: 67
type: story
title: "Create, edit and retire a record type in Settings › Record types"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: ui, server
labels: [record-types, settings]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Settings › Record types gets **New type**: pick the store, then either blank or from a copy of an existing type (statuses, fields, hidden built-ins, moves and actions copied once). A type has a name (fixed after it is created), a label, a plural, a prefix, an icon, allowed parents, its fields and its statuses with roles and resolutions (STORY-0064, STORY-0066). Saving writes `types.<store>.<name>` to project.json, checked as strictly as `schema` is.

## Acceptance criteria

- [x] norman creates Question (blank) and Decision (from story) without touching project.json
- [x] A prefix that clashes with any prefix ever used in either store (current, `previous` or default) is refused
- [x] A type name cannot take a built-in name or a reserved word
- [x] **Retire** hides the type from New item and the type pickers; its records still read, show and edit; **Restore** brings it back. A type that still has records cannot be deleted, only retired
- [x] The editor shows the type's lifecycle as an ordered list with roles and categories, the way custom statuses show today

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Settings › Record types: New type (blank or copy, workflow copied), lifecycle editor, Retire/Restore, delete only without records. Per-type prefixes in both stores; a prefix used anywhere, ever, is refused. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
