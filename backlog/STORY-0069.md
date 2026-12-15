---
id: 69
type: story
title: "Custom types in the hierarchy: parents, children, rollups and burndown"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: server, ui
labels: [record-types, hierarchy, dashboards]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

A type lists the types that may be its parent (`parents`). As today this is guidance, not enforcement: the picker preselects it, and only a missing parent and cycles are refused (BacklogItem). A type with children rolls up like an epic: finished means it and everything under it is finished, and it gets inherited phase and due dates. Burndown scopes (STORY-0037, STORY-0038) are offered for any type that has children, not only epics and projects.

## Acceptance criteria

- [x] A Question under a story shows in the backlog tree, and the story's 'finished' waits for it
- [x] A Decision can hold tasks; its burndown is available in the dashboards' scope picker
- [x] The parent picker preselects the type's first allowed parent; a hand-written parent of another type still reads

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Parents per type, finished rollups, inherited phase/due for any container type, burndown scoped to any type with children; saved epic/project bindings still work. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
