---
id: 83
type: story
title: "A type without a lifecycle: its records follow their parent"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [record-types, workflow]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "allocation types would have no lifecycle then (just a single status). lifecycle is on the parent."

A single status alone is not enough: `markFinished` (ui/js/ticketdesk/backlog_data.js) holds a parent open while anything under it is not finished, so an allocation in an active status would stop its story ever closing. A type therefore says `"lifecycle": false`:

- It has one status, which needs no category role and offers no moves, actions or flows.
- Its records do not hold their parent open, and count as finished when the parent is.
- They are not offered on boards, queues or "ready to work on" as work of their own; the parent's page lists them.
- Claim and handback in the skills do not apply to them.

## Acceptance criteria

- [ ] A story with only allocations under it is finished when the story is done
- [ ] Settings › Record types can switch a type's lifecycle off; the status editor then shows the single status only
- [ ] Records of such a type do not appear on the board
