---
id: 85
type: story
title: "Roles and teams in the project, as placeholder assignees"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: server, ui
labels: [team, planning]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

norman, 2026-12-16: "roles / teams as placeholders: I like that. we should add a role / team configuration to the project."

- Settings › Team gets Roles (e.g. "Senior developer") and Teams (e.g. "Platform"), each with the same team fields (STORY-0084), so a role can have a day rate.
- A person may belong to roles and teams.
- An assignee can be a person, a role or a team. A placeholder is written `role:senior-dev` or `team:platform`, so it never clashes with a person's name.
- Swapping a placeholder for a person is an ordinary assignee change; the cost then follows the person's rate.
- Filters and the capacity view (STORY-0089) can show placeholders as "unstaffed".

## Acceptance criteria

- [ ] An allocation assigned to a role takes the role's day rate
- [ ] Reassigning it to a person takes that person's rate
- [ ] A filter finds every allocation still on a placeholder
