---
id: 77
type: story
title: "A flow can convert its record into another type: a Question becomes a Decision"
status: review
parent: 17
phase:
assignee: norman
reporter: norman
due:
points: 8
subsystem: server, ui
labels: [workflow, convert, record-types]
links: [relates-to EPIC-0063, relates-to STORY-0030]
created: 2026-12-15
updated: 2026-12-15T22:00Z
---

## Description

norman, 2026-12-15: "Ability to convert a ticket in a workflow (e.g. convert a question to a decision) missing. by default, we would keep the original and update it's status but we can also delete it or do nothing with it and/or add a link between the newly created ticket and the original".

Decided by norman, 2026-12-15: the target may be **any type, in the same store or the other one**, so the step also covers today's bug ↔ backlog Convert.

Today a record can only be converted from its page's Convert command, and only into the other store (POST /api/convert, ui/js/ticketdesk/convert.js). The original is always closed or dropped and marked `convertedTo`. Retype (retype.js) changes a record's type in place, which is not the same thing: the user wants a new record, with the original kept as its history.

### The step

A new flow step, **Convert to another type** (`convert`, category Record, in ui/js/ticketdesk/workflow.js `stepTypes`), with these settings:

- **Into**: any type the project offers in either store (built-in or its own), shown as "Backlog › Decision". Required.
- **Title**: a template, `${record.title}` by default.
- **The original**: one of
  - **Keep it, and move it to a status** (the default). The status is one of the source types' own statuses, and the step asks for a resolution when that status needs one. By default it proposes the type's `dropped` status (STORY-0064 roles), or its `done` status when it has no dropped one.
  - **Delete it**: the file goes to the store's trash folder, as Delete does today.
  - **Leave it as it is.**
- **Link the two**: none (the default) or one of the link verbs, written from the new record to the original. Not offered when the original is deleted.

The new record carries over what today's convert carries over: title, description, reporter, comments, history, the fields the new type has, and one comment listing every value it has no field for. It starts at its type's start status. It always records `convertedFrom`. A kept original records `convertedTo`, so both pages keep showing their banners.

### Where it runs

- The action's flow runs on the client as usual. When it reaches the step, it adds a `convert` part to its plan and goes on, so later steps still apply to the original. The action is saved as ONE request: the server writes the new record first, then applies the rest of the action and the step's choice for the original. If the new record cannot be written, nothing changes. The UI then opens the new record, or says where it went.
- The server checks the step on a workflow save, as it checks the others (server/RecordWorkflow.cs): the target type exists, the status belongs to the source types, the resolution is allowed there, and the link verb is a real one. The editor's `checkFlow` reports the same problems at the step.
- Mass actions do not offer an action whose flow converts.

### The page's Convert command

The record page's Convert dialog offers the same choice: any type in either store, what happens to the original (keep and move it to a status, delete, leave), and an optional link. The defaults keep today's behaviour for bug ↔ backlog: a bug is closed, an item dropped.

_Deliberate change (review rounds 1–2): the dialog also proposes how the original ended (`duplicate` where the status allows it) and a `relates-to` link from the new record, in place of the old `duplicates <new>` link on the original with no resolution. A closed or dropped record with no resolution is what STORY-0050 set out to end, and the flow's step links the same way. A caller of POST /api/convert that sends no `original` still gets exactly the old result._

## Acceptance criteria

- [x] The Convert step can be added to any action's flow, with the settings above, and it is checked in the editor and on the server.
- [x] Running an action with the step creates the new record of the chosen type, with the carried-over content, then does exactly what the step says to the original (move it to a status with a resolution, delete it, or leave it) and adds the link when one is chosen. All of it is one request, and a failure changes nothing.
- [x] The Question → Decision example works end to end in a project that defines both types, and so does Bug → Story.
- [x] The page's Convert dialog offers any type in either store, and the same choices for the original and the link.
- [x] `docs/howto-workflows.md` and the help topic "Workflows" describe the step. The bugs/backlog skills say that a conversion through BugDesk does this.
- [x] Tests: workflow.js (step catalogue, checkFlow, runFlow plan), server (the convert request, all three ways the original can go, the link, the failure case) and DOM (the step in the editor).

## History

- 2026-12-15 · norman_agent · status: ready -> review

## Comments

### 2026-12-15T22:00Z · norman_agent

Implemented. The step is **Convert to another type** (`convert`, category
Record) in ui/js/ticketdesk/workflow.js, with settings Into (`backlog:decision`,
shown "Backlog › Decision", every offered type of both stores), Title (a
template, the record's own title when empty), The original (`move:<status>`
for each of the type's statuses — default the type's put-down status —
`delete` or `keep`), How it ended (shown only for a status that asks) and Link
the two (none or a verb; hidden when deleted). The original and its status are
one select, because the editor's `x-ui-when` reads one field only: separate
fields would have shown the resolution under "Delete it". A resolution left
unset is `duplicate` where the status allows it, else the status's default.

A run adds `convert: {store, type, title, original, link}` to the plan and sets
the original's status and resolution like any step, so later steps still apply
to the original; planMove sends it in the record's ONE save. The bridge
(server/Program.cs `ConvertFromPatch`, called from POST /api/bugs/{id} and
/api/backlog/{id} once every other check has passed) writes the new record
first (`WriteConverted`, factored out of /api/convert), then the original with
`converted_to` and a comment, or moves it to `.bugdesk/trash/`
(`TrashConverted`). The answer carries `converted`; data.js
`announceConverted` fires `bugdesk:converted` and ref_autolink.js
`followConversions` opens the new record. The new record starts at its type's
start, always gets `converted_from`, and a backlog item keeps parent, phase,
due and points. A backlog item with children is not deleted by a conversion
(refused before anything is written).

POST /api/convert now takes `store`, `original`, `status`, `resolution` and
`link`; a caller sending no `original` gets exactly the old behaviour
(other store, put down with no resolution, `duplicates <new>` link). The page's
Convert… dialog (convert.js `convertForm`) offers any type of either store,
the original's three ways and the link, opening on the old defaults (the other
store's default type, kept and put down). Server check: RecordWorkflow.cs
`CheckConvert`, mirrored by workflow.js `convertProblems`. Mass actions (and the
Settings › Workflow mass-action box) leave out an action whose flow converts.

Docs: docs/howto-workflows.md (step table, the section on converting, config
shape, troubleshooting), docs/record-types.md, docs/howto-migrate-record-types.md,
help topics "workflows", "backlog" and "record types", skills/bugs and
skills/backlog SKILL.md (what a conversion through BugDesk does).

Tests: scripts/test-dom.mjs "Converting a record in a flow (STORY-0077)" —
step catalogue, checkFlow, planMove plans (keep+status, default, delete, keep,
twice), mass actions, the step in the flow editor, the Convert dialog and its
field visibility, the request it sends and the `bugdesk:converted` event; the
STORY-0071 convert dialog test updated for the new body.
scripts/test-server-types.mjs, project `converting` — the workflow check,
Question → Decision with status, resolution, comment and link in one request,
keep, delete (to the trash, never linked), refused converts that write
nothing (unknown or same type, bad original or link, a refused resolution, an
item with children), Bug → Story through a bug's save, and /api/convert in the
same store plus its old behaviour. npm test and npm run test:server pass.
Not checked in a browser yet.

### 2026-12-15T22:00Z · norman_agent

Review round 1, fixed:

- A convert step and a status change no longer fight. A flow that changes the
  status itself (a "Change the status" step, or the move that runs it) may
  only *Leave it as it is* or *Delete it*: checkFlow (`status_twice`) and
  RecordWorkflow.CheckConvert refuse the pair, and runFlow / planMove refuse
  it at run time for a flow saved before. planMove asks how the record ended
  unless a convert step that moved the original actually RAN (a branch that
  ends it without converting asks).
- Mass "Change status to…" leaves out a move whose flow converts
  (mass_actions.js commonTargets), as actions already were.
- "The original" has an explicit *Keep it, and put it down* (`down`) where the
  flow's types share no put-down status, and it is the default, so the link
  shows at once.
- The new record is built from the save's own text (Bug/BacklogItem.ParseText),
  so the message, comments and fields earlier steps added carry over; its
  title is joined onto one line (server and runFlow). With Delete, the
  "Add a link" note is still written, and the answer no longer carries the
  stale record. `original: status` with a save that moves nothing puts the
  original down (with its default resolution), as /api/convert does.
- If the new record cannot be written, the answer says so and nothing changes
  (tested by making the target file a directory) — criterion 6 now covers the
  failure case.
- The server ignores a resolution for a status that asks for none, as the
  editor does. The "converts X into X" check covers a flow for several types
  that includes the target.
- Convert… defaults to a *relates to* link, so an original put down as a
  duplicate is never linked to nothing; it is offered only where there is a
  type besides the record's own (convert.js canConvert).
- A record page whose action deleted it by converting leaves (bug: back;
  item: to the list), as Delete does; its save does not fail on the missing
  record.
- Skills and help: a flow's step starts at the start status, Convert… maps
  it for the project's own types; "the trash folder beside the store".

Not changed: an action whose only status change is its convert step stays an
action, not a move (no lifecycle arrow); that is on purpose.

Tests: scripts/test-dom.mjs (put-down choice, same type over several types,
status_twice, stale resolution, title on one line, branch asks, move's target
refused, commonTargets, dialog defaults and canConvert, followConversions
opening the new record and ignoring another copy's);
scripts/test-server-types.mjs (status twice refused, stale resolution saved,
shared flow refused, delete with link note and message, original put down
with no status in the patch, the write failure). npm test and npm run
test:server pass. Not checked in a browser.

### 2026-12-15T22:00Z · norman_agent

Review round 2, fixed:

- A step "Keep it, and move it to X" on a record already in X left it put
  down instead. runFlow now names the status in the convert part
  (`convert.status`), and the bridge (Program.cs `ConvertFromPatch`) keeps the
  original there; it refuses a named status the save does not leave it in, and
  puts the original down only when no status is named (an agent's call).
- A move whose flow converts and deletes no longer says "Transition failed" on
  the item page (backlog_pages.js `moveTo` stops when there is no item), and
  the bug list's right-click move no longer says "Status unchanged"
  (bug_transitions.js `moveBug` answers `{id, deleted}`).
- In a flow that already changes the status, the step opens on *Leave it as
  it is*; in a move's flow it offers only that and Delete (workflow.js
  `convertSchema`/`stepTypes` options, passed by workflow_editor.js). checkFlow
  now also shows `status_twice` for a flow a move runs, as the bridge refuses it.
- A save that retypes a record cannot also convert it into its new type
  (WriteConverted `asType`).
- Convert… moving an original to a status that is not finished (or asks for
  no resolution) clears its old resolution.
- A record is converted once: one with `converted_to` is refused, by a flow
  and by Convert…, so the line always names the one place to carry on.
- If the original cannot be written after the new record was (a read-only
  file, a rename, the trash), the new record is taken back out and the save is
  refused (`WriteOriginal`), so a failure still changes nothing.
- The dialog's extra resolution and link are kept on purpose; the spec now
  says so under "The page's Convert command".

Docs: docs/howto-workflows.md, help "workflows", skills/bugs and
skills/backlog (converted once).

Tests: scripts/test-server-types.mjs (kept in the status it already has; a
named status the save does not leave it in; retype plus convert; converted
twice by a flow and by Convert…; Convert… clearing the resolution; the
original read-only, new record taken back); scripts/test-dom.mjs (the plan
for a record already in the step's status, the step's defaults in a flow that
moves, status_twice for a move's flow, the item page's move with Delete and
moveBug's answer). npm test and npm run test:server pass. Still to check in a
browser: page navigation after a convert with Delete, and a Question →
Decision action.

### 2026-12-15T22:00Z · norman_agent

Review round 3, fixed:

- A Convert step just added stores no "The original" (FlexDesk keeps only
  what is picked), so in a move's flow or a flow with a "Change the status"
  step it was refused although the editor showed "Leave it as it is". Unset
  now means that default wherever the flow changes the status: checkFlow,
  runFlow (planMove passes `moveFlow` for a move), the outline's one line and
  the bridge's RecordWorkflow.CheckConvert all read it the same way
  (workflow.js `convertOriginal`). Left: if a "Change the status" step is
  added to an open action AFTER the editor opened, the select's default label
  still reads as it did when it opened; what runs is "Leave it as it is".
- A link left over from before "Delete it" (hidden, kept by the editor) is
  ignored, not refused, in checkFlow and on the bridge, as the run ignores it.
- A retype plus a convert whose old file cannot be deleted no longer leaves
  the renamed copy: Program.cs `RenameRecordFile` removes it again (used by
  the bug and backlog saves). TrashConverted removes its trash copy when the
  original cannot be deleted. If such a cleanup fails too, the error names the
  file left behind instead of saying nothing changed.
- Conversions run one at a time (`HoldConvertGate` around /api/convert and a
  save that converts), so two at once cannot both convert the same record.
- A record converted already offers no Convert… and no action whose flow
  converts (workflow.js `actionsFor` takes the record; pages.js,
  backlog_pages.js, data.js carries `convertedTo` on the bug list).
- runItemAction answers `{id, deleted}` when its Convert step deleted the
  item, so the board and the parent page refresh, and the item page leaves.
- Docs: docs/howto-workflows.md (unset default, converted once, leftovers).

Tests: scripts/test-dom.mjs (unset original in a set-status flow and a
move's flow: checkFlow, planMove and the mounted editor; leftover link with
Delete; actionsFor and the item page strip for a converted record;
runItemAction's delete answer); scripts/test-server-types.mjs (workflow save
with an unset original in a set-status flow and in a move's flow; retype plus
convert with an undeletable original; delete with an undeletable original,
by a flow and by Convert…, no trash copy; three conversions at once, one
made). npm test (408 DOM) and npm run test:server pass. runStatusMenuAction
is still covered only through moveBug.

### 2026-12-15T22:00Z · norman_agent

Final review, with STORY-0078: a flow whose Convert step deletes the original can no longer also have a "Run an automation" step that does not wait. That run starts after the save, on the original, which is in the trash by then, so it was lost without a trace. workflow.js checkFlow and RecordWorkflow.CheckFlow refuse it at the step; a waited run, which goes before the save, is still fine. See STORY-0078's last comment for files and tests.
