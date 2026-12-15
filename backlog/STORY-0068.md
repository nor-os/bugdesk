---
id: 68
type: story
title: "Custom types everywhere a built-in type shows"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: ui
labels: [record-types, ui]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Everywhere a record type shows should treat a custom type like a built-in one: the New item dialog (with its fields and default parent), the bug list and backlog pages, filters (type, status and resolution enums), saved filters, columns, mass actions, the command palette, search results, tab kinds and breadcrumbs, the help topics on record types, and dashboard sources and tile editors.

## Acceptance criteria

- [x] A Question is filed from New item and the command palette, with its custom fields asked for as the type's settings say
- [x] The type and status filters offer custom types and their statuses; a saved filter on a type that is later retired still loads
- [x] A dashboard tile can count, list and chart by a custom type and its statuses
- [x] A saved layout with a tab of a custom type opens; if the type was retired, the tab still opens the record

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Custom types show in New item, lists, filters, columns, mass actions, search, breadcrumbs and dashboards, with their own labels, icons and colours. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
