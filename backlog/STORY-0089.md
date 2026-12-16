---
id: 89
type: story
title: "Capacity view: allocated effort per person and period against availability"
status: draft
parent: 80
phase:
assignee:
reporter: norman
due:
points:
subsystem: ui
labels: [allocations, dashboards]
links: []
created: 2026-12-16
updated: 2026-12-16T21:17Z
---

## Description

A grid of people, roles and teams (rows) by period (columns), each cell the effort allocated across the project, against the person's availability (a dated team field, STORY-0084). Over-allocation is marked; placeholders show as unstaffed. Filters by commitment and phase. Also offered as a dashboard source.

## Acceptance criteria

- [ ] The view shows each person's allocated days per month, and marks a month above their availability
- [ ] Clicking a cell lists the allocations behind it
- [ ] Tentative allocations can be shown or hidden
