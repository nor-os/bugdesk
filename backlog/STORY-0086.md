---
id: 86
type: story
title: "Planning settings: the project's currency and effort unit"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [planning, settings]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "currency should be set as project setting actually" and, on the effort unit, "this is also a project setting".

`planning` in project.json, edited in Settings › Planning:

```json
"planning": { "currency": "EUR", "unit": "day", "hoursPerDay": 8 }
```

- One currency per project, so every amount adds up without conversion. Amounts are shown with it.
- The unit is hours or days. `hoursPerDay` converts between the two where a rate is per day and effort is in hours.
- Changing either does not rewrite records; Settings warns that existing numbers are read in the new unit.

## Acceptance criteria

- [ ] Settings › Planning sets currency and unit; costs and efforts across the project show them
- [ ] A project without `planning` shows no planning fields anywhere
