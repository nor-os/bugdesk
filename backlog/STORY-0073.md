---
id: 73
type: story
title: "Built-in record types are editable: label, prefix, statuses"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: server, ui
labels: [record-types, settings]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Decision (norman, 2026-12-14, confirmed 2026-12-15): the built-in types become editable like custom ones. Rename the label, change the prefix (already in Numbering), change resolutions, reorder statuses and reassign roles. Built-in statuses can then be removed, once nothing (the skills, claim and handback) names them directly any more but goes through roles (STORY-0066, STORY-0072). Built-in types can be retired but not deleted.

## Acceptance criteria

- [x] Chore can be relabelled and its lifecycle changed; the bug store's claim and handback still work through roles
- [x] Removing a built-in status that records still hold is refused, naming how many records hold it
- [x] An unconfigured project shows the built-ins exactly as today

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Built-in types can be relabelled (label, plural, icon, colour) and retired, and their statuses relabelled, given roles or removed (refused while records hold them, naming the count). Not done: reordering a built-in type's statuses, and editing built-in parents in Settings. norman confirmed on 2026-12-15 that built-in types stay editable. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
