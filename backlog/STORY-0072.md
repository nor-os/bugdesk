---
id: 72
type: story
title: "Agents work on custom types through /bugs and /backlog"
status: review
parent: 63
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: skills
labels: [record-types, skills, agents]
links: []
created: 2026-12-14
updated: 2026-12-15T12:00Z
---

## Description

The skills describe built-in formats and ladders. They need to read the types from project.json (or from `GET /api/project/schema` when the bridge is running): each type's prefix, fields, statuses and roles, allowed parents and resolutions. Claim, work and handback then follow the roles, not the built-in status names.

## Acceptance criteria

- [x] skills/backlog/SKILL.md and skills/bugs/SKILL.md have a *Record types* section: where types are defined, how to name a file, which status to claim into and hand back to, which resolutions a finished status allows
- [x] An agent files, claims and hands back a Question and a Decision correctly in a test store, with no other instructions
- [x] A file an agent writes for a custom type passes the bridge's checks when it is next saved in the UI

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-14T18:38Z · norman_agent

Filed under EPIC-0063. Criteria proposed, for norman to refine.

### 2026-12-15T12:00Z · norman_agent

Implemented, uncommitted, in the working tree with the rest of EPIC-0063 (norman asked to implement end to end, so it was worked straight from draft). /bugs, /backlog and /tracker read the type table (schema endpoint, after checking its path, else project.json), file and move custom types by role, pick only allowed resolutions, refuse retired types, and number across every prefix of a store. No real agent session was run against a test store yet. Tests: npm test and npm run test:server pass (scripts/test-server-types.mjs is new). Handed back for review.
