---
id: 74
type: story
title: "Settings › Workflow shows its hierarchy, and the link between an action and its flow"
status: review
parent: 17
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: ui
labels: [workflow, settings, ux]
links: [relates-to STORY-0030, relates-to EPIC-0063]
created: 2026-12-15
updated: 2026-12-15T18:00Z
---

## Description

norman, 2026-12-15: "it is quite difficult to see that. Especially the link between the action and the flow is difficult to understand because there is no direct link in the ui. also the left nav is quite confusing and offers no hierarchy."

What is confusing today (ui/js/ticketdesk/workflow_page.js):

- The left nav is one flat list. "This project", the BUGS and BACKLOG headings and "Flows" all sit at the same level. "Tracker" then repeats Epic, Story and Task with the same look. Nothing says that Flows is a shared library rather than a type, or which Epic is the tracker's.
- The number beside each type has no word: it counts actions, not records.
- An action's flow shows only as grey text in its subtitle ("· runs Close"). The detail pane edits the flow in place, and says it is shared only in a dim line under it. From a flow, "Run by …" names its actions, but they cannot be clicked.

Three changes, all in the page (no change to project.json):

1. **The left nav is a tree.** Source (This project, Tracker), then store (Bugs, Backlog; the tracker's Tickets), then types. Each type has its icon and colour from the record-type table. Store groups collapse. Each source's flows sit under a divider as **Shared flows**, with a library icon. The Tracker source is collapsed unless opened or holding a problem. The count reads as actions ("7 actions" as a tooltip, or the word itself).
2. **The action ↔ flow link, both ways.**
   - An action's row shows a flow chip (`Close · shared ×3`) in place of the grey text.
   - The action's detail has a flow picker: this flow, another existing flow, or a new one. When the flow is shared, a banner says "Used by 3 actions: Bug › Close, Regression › Close, Chore › Close", each a link to that action. **Make a copy for this action only** gives the action its own flow.
   - In Shared flows, "Used by" is a row of chips that open the type and action. A flow nothing runs is marked *unused*.
3. **A lifecycle strip above each type's actions.** The type's statuses as chevrons, in order, with each action drawn as an arrow from the statuses it is offered in to its target. An action offered in any status, or with no status change, shows as a badge. Clicking an arrow or badge selects the action, and the selected action's arrow is highlighted.

## Acceptance criteria

- [x] The left nav nests source, store and type, with icons and colours from the record-type table. Store groups collapse, and Tracker is collapsed by default unless it holds a problem. Shared flows is set apart from the types under each source.
- [x] An action's row and detail name its flow, and say when it is shared and with whom. Each user is a link that selects that action.
- [x] From the action's detail, the action can switch to another existing flow, start a new one, or make a copy of its flow for itself alone. The other users of the old flow are unchanged.
- [x] In Shared flows, each user of a flow is a link to its action. An unused flow is marked so.
- [x] Each type's actions have a lifecycle strip: statuses in order, actions as arrows from where they are offered to their target. Clicking one selects the action.
- [x] Problem navigation (the error list's buttons) still selects the type, action or flow, and expands a collapsed group to show it.
- [x] Nothing in what is saved changes: one Save writes the same workflow as before for the same edits, and the existing DOM tests still pass.

## History

- 2026-12-15 · norman_agent · status: draft -> in-progress
- 2026-12-15 · norman_agent · status: in-progress -> review

## Comments

### 2026-12-15T14:00Z · norman_agent

Filed from norman's review of the Settings › Workflow page after EPIC-0063. All three changes asked for; criteria proposed, for norman to refine.

### 2026-12-15T18:00Z · norman_agent

Implemented (norman asked for it before the EPIC-0063 merge, so it was worked straight from draft). Settings › Workflow now has a folding tree (source › store › type, with the table's icons and colours, and Shared flows set apart), a flow chip on each action, a Runs picker with "Used by" links and "Make a copy for this action only", Used-by chips and *unused* in Shared flows, and a lifecycle strip of chevrons and arrows above each type's actions. Only the page changed: Save writes the same workflow for the same edits (pinned by tests). 12 new DOM tests and one server test; npm test and npm run test:server pass. Left as before: an action row's subtitle still names statuses by their raw names. Handed back for review.
