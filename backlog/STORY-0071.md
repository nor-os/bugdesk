---
id: 71
type: story
title: "Retype and convert across custom types"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: server, ui
labels: [record-types, convert]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

Retype (Program.cs, `ClampStatus` over the fixed `Canon` order) and Convert (convert.js, bug ↔ backlog) assume the built-in ladders. With custom types the status maps by role, and then by category; when that is ambiguous, the dialog asks. Field values with no field on the new type stay in the file, as removed fields' values do today.

## Acceptance criteria

- [x] Retyping a Question in `answering` to a story lands it in `in-progress` (work → work); a status with no match asks
- [x] Convert offers custom types of the other store
- [x] No field value is lost from the file by a retype or a convert

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). Retype and Convert map a status by same name, then role, then category, then start, ask when that is ambiguous, and accept a statusMap. A finished status never clamps down to an active one. No field is lost; files are renamed under the new prefix. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
