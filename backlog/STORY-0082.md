---
id: 82
type: story
title: "A type declares whether it takes children, and which types"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [record-types, schema]
links: [relates-to EPIC-0063]
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "also here we need to stay generic. each type can define whether it can have children and which types it accepts as children."

Today the CHILD names its usual parents (`schema.<store>.<type>.parents`), and that list is only a guide: any record may be a parent (skills/backlog/SKILL.md, *Hierarchy*). This story puts the rule on the PARENT and makes it a rule:

```json
"story": { "children": ["task", "allocation"] },
"allocation": { "children": [] }
```

- `children` absent: the type's current behaviour (built-in seed, or derived from the other types' `parents`), so a project that configures nothing is unchanged.
- `children: []`: the type takes none.
- One source of truth: `parents` is read for old files and shown in Settings as the inverse, but saving writes `children`.
- New child, move and convert offer only allowed types. A record already under a parent that does not allow it still reads and is shown with a warning; nothing rewrites it.

## Acceptance criteria

- [ ] Settings › Record types shows, per type, "Takes children" and the list of allowed child types, editable
- [ ] "New child" on a story offers task and allocation, and nothing on an allocation
- [ ] A project.json with no `children` keys behaves as before
