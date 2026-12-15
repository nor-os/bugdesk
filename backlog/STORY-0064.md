---
id: 64
type: story
title: "Resolutions belong to finished statuses, not to the whole store"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: server, ui
labels: [record-types, workflow, resolution]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

norman, 2026-12-14: the change status step's resolution dropdown has fixed items, and it "needs to be tied to the custom status". Today `RecordSchema.Resolutions` and schema.js `RESOLUTIONS` are one list for both stores. The move dialog (workflow.js `resolutionField`), the edit masks (pages.js, backlog_pages.js), mass actions, the duplicate flow and the server check in `CheckFlow` all offer it whatever status is targeted, and `defaultResolution` is hard-coded per store.

Each status gets `resolutions` (its allowed names) and `resolution` (the default). The store gets a catalogue `resolutions.<store>` of `{name, label}`: the six built-ins plus the project's own. The built-in finished statuses get today's behaviour as their defaults: bug `closed` gets all six, defaulting to fixed; `dropped` gets all six, defaulting to wont-fix; backlog `done` gets none. This story ships alone, before the rest of the epic.

## Acceptance criteria

- [x] A custom finished status lists its resolutions and a default in Settings › Record types; saving refuses a name that is not in the catalogue
- [x] Moving into a finished status offers only that status's resolutions, preselecting its default; a status with none asks for none
- [x] A `set-field resolution` step is checked against the statuses its flow can reach (server and workflow.js); the duplicate action needs `duplicate` on its target status
- [x] The edit mask's resolution dropdown follows the record's current status, and still shows a value outside the list rather than dropping it
- [x] The Resolution filter offers the whole catalogue; an unconfigured project behaves exactly as today

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Each finished status carries its own resolutions and default; a project catalogue extends the six built-ins. The Change status step and the move dialog offer only what the target status allows. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
