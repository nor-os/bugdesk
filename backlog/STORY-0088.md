---
id: 88
type: story
title: "Actual effort: a second type, logged through a wizard on the parent"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [allocations, planning]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "planned vs. actual: yes, this can be a second record type. we should support the user entering effort however with a wizard / button, so that the user does not need to go into the child ticket every time effort is reported."

- A built-in type for actual effort (working name `booking`, prefix `BOOK`), shaped like an allocation: no lifecycle, assignee, resolution, effort rows.
- A **Log effort** button on any epic, story or task: pick who (defaults to me), the period and the amount. It adds a row to that person's booking under the record, creating the booking if there is none.
- Parents get `Actual`, `Actual cost` and `Remaining` (planned minus actual) as calculated fields.

## Acceptance criteria

- [ ] norman logs 2 days for himself on a story in three clicks, without opening a child record
- [ ] Logging again in the same period adds to that row
- [ ] The story shows planned, actual and remaining
