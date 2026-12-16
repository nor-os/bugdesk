---
id: 84
type: story
title: "Team members have fields of the project's own, some with values valid from/to a date"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [team, schema]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "A team member is assigned a day rate in a specific currency ... I switch the assignee - the day rate changes." And: "like with ticket types - keep the schema flexible and editable in settings." And on rate changes: "valid from/to makes sense".

Today a collaborator is `{ name, agent, added }` in project.json. This story adds:

- A team schema, `schema.team.fields`, with the same field types as records, edited in Settings › Team.
- A field may be **dated**: its value is a list of `{ value, from, to }`, and a read on a date takes the one valid then.
- Values sit on the collaborator entry. A person TeamGrowth adds gets the fields empty.
- Formulas reach them through a link field: `[Assignee].[Day rate]` (STORY-0081). In a roll-up over effort rows, a dated field is read at each row's period (the first day of it).

## Acceptance criteria

- [ ] norman adds a "Day rate" field (number, dated) in Settings › Team and enters a rate per person
- [ ] A rate change from 1 March applies to March onwards and leaves January as it was
- [ ] Overlapping from/to ranges are refused on save
