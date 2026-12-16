---
id: 87
type: story
title: "The Allocation type: who works how much on an epic, story or task, and when"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui, skills
labels: [allocations, record-types]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

A built-in backlog type, `allocation` (prefix `ALLOC`), built on STORY-0081 to STORY-0086:

- Parents epic, story or task; takes no children (STORY-0082); no lifecycle (STORY-0083).
- Assignee required: a person, role or team (STORY-0085). Custom fields as any type.
- `commitment`: tentative or confirmed (norman: "allocation status: yes").
- `resolution` (day, month or year) and `start` (the first period, picked from a calendar), chosen once. norman: "we never mix."
- An `## Effort` section, one row per period, consecutive from `start`:

```markdown
## Effort

- 2027-01: 5
- 2027-02: 8
- 2027-03: 4
```

- Calculated fields (STORY-0081): `Effort` = sum of the rows; `Rate` = `[Assignee].[Day rate]`; `Cost` = each row × the rate valid in its period, summed.
- Epics, stories and tasks get `Effort` and `Cost` as calculated fields rolling up their own allocations plus their children's totals. They show only in a project that has `planning` set (STORY-0086).

### On the parent's page

Like acceptance criteria: an Allocations list under the description, one line per allocation (assignee, commitment, total, cost), each expandable to its rows as a grid of periods. Rows are edited there, without opening the allocation.

### Skills

/backlog can file an allocation and read effort and cost.

## Acceptance criteria

- [ ] norman adds an allocation to a story from the story's page, picks month and January 2027, and types effort into three monthly cells
- [ ] The story's and epic's Effort and Cost update
- [ ] The allocation's resolution cannot be changed once it has rows (or only by clearing them)
- [ ] A project with no allocations is unchanged
