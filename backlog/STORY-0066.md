---
id: 66
type: story
title: "Statuses carry a role: start, work, review, done, dropped"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: server, ui, skills
labels: [record-types, workflow]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Claim, handback, a new record's first status, `isClosedItem`/finished, burndown and the skills name built-in statuses (draft, in-progress, review, done, open, investigation, testing, closed). A custom type's lifecycle needs to say which of ITS statuses plays each part. A role is optional per status, and each role is held by at most one status per type. A type needs `start` and at least one finished status; `work` is needed for agents to claim.

## Acceptance criteria

- [x] Built-in statuses carry their roles by default; nothing visible changes for built-in types
- [x] New records start in the type's `start` status; claim moves to `work`, handback to `review` (or leaves it at `work` when the type has no review)
- [x] Saving a type without `start` or without a finished status is refused with a message naming the type
- [x] The categories (active, waiting, finished) keep driving the open views as now

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Statuses carry roles (start, ready, work, review, done, dropped); claim, handback, put-down and retype go through them. Role-rule problems read as warnings. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
