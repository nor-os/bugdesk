---
id: 70
type: story
title: "Workflows for custom types: moves, actions, flows and mass actions"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: server, ui
labels: [record-types, workflow]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

`RecordWorkflow.Check` and workflow.js accept any type of the table (`workflow.types.<store>.<type>`, moves, actions, `massActions`, `removedDefaults`, a flow's `types`). A new type with no moves gets default moves from its status order and roles (next status, plus Drop/Close to each finished status), the way built-in types do today. Flows can read and set the type's custom fields. The workflow page lists custom types beside the built-in ones.

## Acceptance criteria

- [x] Question's workflow is edited on the workflow page; a flow that sets `asked_by` and moves to `answered` saves and runs
- [x] A flow 'for any record' is checked against custom types as well
- [x] A move or action naming a status or field the type does not have is refused on save, naming the type by its label

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Workflows (moves, actions, flows, mass actions) accept every type of the table; a type with no moves walks its own lifecycle by order and roles. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
