---
id: 81
type: story
title: "Calculated fields: a field whose value is a formula over the record, its links and its children"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [calculated-fields, schema]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "I would like for you to define this as a general concept, which I can re-use: calculated fields." Mechanics as in ../Tables (`docs/18-expressions.md`, `services/tables-api/src/tables/api/expressions/`).

### Declaration

A new field type `calculated` beside text, number, date, bool and choice (`RecordSchema.FieldTypes`), with a `formula`. The result type is derived from the formula, never chosen.

```json
{ "name": "effort", "label": "Effort", "type": "calculated",
  "formula": "SUM([Allocations].[Effort]) + SUM([Children].[Effort])" }
```

### Language (a subset of Tables')

- `[Field]` reads a field of the record, by label, stored by name so a relabel does not break it.
- `[Link].[Field]` reads one value through a link field (the assignee, STORY-0084/0085). One hop.
- `SUM / COUNT / AVG / MIN / MAX([Children].[Field], filter)` reads the records below, optionally filtered by type or by a condition in the child's scope. COUNT and SUM over nothing are 0; the others are blank.
- Arithmetic, comparisons, `IF`, `COALESCE`, and the date functions planning needs.
- **Nested roll-ups are allowed** (unlike Tables): a roll-up over children that are themselves calculated takes their aggregate, so tasks roll into their story first and the epic takes the story's total.

### Evaluation

- On the server (C#), so the UI, filters, dashboards, the API and the skills see the same value. Never written into the record file.
- Cached per record, keyed by the mtime of every record the value read (itself, its children, its links, project.json). A change to any of them recomputes it.
- Cycle detection names the path ("Effort → Cost → Effort"). A formula that fails shows blank and the error, never a wrong number.
- Settings checks a formula as it is typed and underlines the position of an error.

## Acceptance criteria

- [ ] A calculated field can be added to any type in Settings › Record types; the record shows its value read-only, marked as calculated, with the formula on hover
- [ ] Editing a child changes the parent's value on the next read; nothing is written into the parent's file
- [ ] A formula that refers to itself through another field is refused on save, naming the path
- [ ] Calculated fields can be shown as columns, filtered and used in dashboard tiles
