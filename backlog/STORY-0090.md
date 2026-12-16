---
id: 90
type: story
title: "CSV export of effort rows"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [allocations, export]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

One line per effort row, from allocations and bookings: record, type, parent and its epic, assignee, commitment, period, effort, rate, cost, currency. Exported from the backlog's current filter or from a record (its subtree).

## Acceptance criteria

- [ ] The export opens in a spreadsheet with one line per row, and its totals match the epic's Effort and Cost
- [ ] Planned and actual rows are told apart by a column
