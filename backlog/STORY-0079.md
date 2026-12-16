---
id: 79
type: story
title: "Automations fire on record events: created, status changed, assigned, commented"
status: review
parent: 17
phase:
assignee: norman
reporter: norman
due:
points: 5
subsystem: server, ui
labels: [automation, events]
links: [relates-to STORY-0078]
created: 2026-12-15
updated: 2026-12-16T00:10Z
---

## Description

The second half of norman's "automation triggers" (2026-12-15), decided the same day: an automation (STORY-0078) can also fire on its own, when something happens to a record, not only from a flow step.

### Triggers (project.json `triggers`)

Each trigger has:
- an `id`;
- the `event`: `created`, `status-changed`, `assignee-changed` or `commented`;
- a `store` and `types` (any, or a list);
- for `status-changed`, optional `from` and `to` statuses;
- the `automation` it runs, and its `params` (templates);
- `enabled`.

A template can read `${event.name}`, `${event.from}` and `${event.to}` as well as the record.

### When they fire

- On a change BugDesk makes itself: the UI, the API (an agent going through it), a flow, a mass action, a convert. The server compares the record before and after the write and fires each matching trigger once, after the write has succeeded, without waiting.
- A change to a record file that BugDesk only picks up from disk (an agent editing the file, a `git pull`) fires a trigger only if it says so (`external: true`, off by default). A pull of fifty records would otherwise fire fifty times. The opening scan never fires anything.
- **Loop guard**: a run gets `BUGDESK_RUN_ID` (STORY-0078) and a secret `BUGDESK_RUN_TOKEN`. A write to the API that carries the token in `X-BugDesk-Automation-Run` fires no triggers (the id is shown to everybody in Recent runs, so it does not count). A trigger fires at most 30 times a minute per project, and runs past that are logged as skipped.
- A trigger whose automation is a script runs only when that script is allowed on this machine (STORY-0078). Otherwise the run is logged as not allowed, at most once every 10 minutes per trigger (confirmed by norman, 2026-12-16), and not at all with `BUGDESK_AUTOMATIONS=off`.

### Settings

Settings › Automations lists the triggers under the automations. Triggers can be added, edited, switched off and deleted there, with the same checks the server applies on save (the event is known, the statuses belong to the types, the automation exists).

## Acceptance criteria

- [x] Each of the four events fires its matching triggers on a write through BugDesk, once, after the save, and passes the event's details to the automation.
- [x] Filters by store, type, from and to work. A trigger that is switched off never fires.
- [x] File changes picked up from disk fire only triggers with `external: true`. The opening scan fires nothing.
- [x] The loop guard and the rate limit hold (tested).
- [x] Settings › Automations edits triggers, and docs/automations.md and the help topic describe them.
- [x] Server tests cover each event, the filters, the external switch and the loop guard.

## History

- 2026-12-15 · norman_agent · status: ready -> review

## Comments

### 2026-12-15T22:00Z · norman_agent

Implemented. Triggers live under `triggers` in project.json, beside `automations`: `{id, event, store?, types?, from?, to?, automation, params?, enabled?, external?}`. They are saved with the automations by the same POST /api/project/automations (`{automations, triggers}`), so a trigger and the automation it runs are checked together; a save without `triggers` keeps the file's and refuses taking away an automation one of them runs.

Server:
- server/Triggers.cs (new). `Triggers`: reading, `Check` (id pattern and uniqueness; event one of created, status-changed, assignee-changed, commented; store bugs/backlog/any and one the project has; types of that store; from/to only for status-changed and statuses some chosen type has; the automation exists; params are templates over `record` and `event`; enabled/external booleans; "any" written as nothing), `Matches`, the loop guard's registry of run ids (a run id counts for 15 minutes after it starts; a made-up one counts for nothing) and the rate limit (30 trigger runs per minute per project). `RecordEvents`, one per store: remembers each record's status, assignee and comment count by store and number (not path, so a retype is not a new record); the opening scan only fills that memory (files written after it started are left to whoever wrote them). `Wrote(path, before, after)` is called by Store.WriteRecord after every record write (UI, API, flows, mass actions, convert, duplicate-of, criteria); `Saw` by the watcher for outside changes. Both compare and emit created / status-changed / assignee-changed / commented, with from/to (created: to = status; commented: to = the comment's author). An outside edit BugDesk writes over before the watcher reports it is reported as external from Wrote, as TeamGrowth does for the roster.
- server/Stores.cs: Store.Events, wired in Assemble beside TeamGrowth (listening before its scan), awaited in WriteRecord after the roster hook; Req.AutomationRun (AsyncLocal) set from the `X-BugDesk-Automation-Run` header by the routing middleware in Program.cs.
- server/Program.cs: `RecordEvents.Handler` → `FireTriggers` on a background task: enabled triggers of that event (external ones only for a change from disk) matched on store, type (the record's as parsed now), from and to; the record read as it is after the write (gone: nothing fires); params rendered; each run through ExecuteAutomation (so allowance, BUGDESK_AUTOMATIONS=off, the queue, the log and the `automation` event are STORY-0078's). Past the rate limit, or for an automation the file no longer has, the run is logged (`skipped`, "skipped (rate limit) …"; `failed`) and announced. ExecuteAutomation notes every run id for the loop guard. GET /api/automations also returns `triggers` and `triggersPerMinute`.
- server/Automations.cs: `${event.name}`, `${event.from}`, `${event.to}`, `${event.trigger}` in scripts and API calls (checked on save); RunInput gets EventFrom/EventTo/Trigger; scripts get BUGDESK_EVENT_FROM, BUGDESK_EVENT_TO, BUGDESK_TRIGGER; the stdin JSON and the default API body get `eventFrom`, `eventTo`, `trigger`; the run log keeps `trigger`, `eventFrom`, `eventTo`.

UI: Settings › Automations (ui/js/ticketdesk/automations_page.js) lists the triggers under the automations as cards with a sentence ("When a bug's status changes from open to testing, run Tell QA"), its params, Off / Outside changes too tags, Switch off/on, Edit and remove; Add a trigger opens a form (event, store, types, from/to statuses following the store and types, automation, params, external, on). The bridge's checks are mirrored in `triggerProblems` and shown on the card as soon as the draft breaks one. One Save covers automations and triggers. Recent runs names the trigger and shows Skipped. live.js raises no alert for a rate-limited skip. ui/css/automations.css styles the cards.

Docs: docs/automations.md section 4 "Triggers: when a record changes" (shape, checks, what the run gets, when they fire, external, loop guard, rate limit, allowing), the template table, the stdin JSON and the variables; help topic "Automations" (ui/js/help/help_service.js) has a Triggers section; README link line; skills/bugs and skills/backlog say a file edit fires only external triggers and how a script writes back without firing again.

Tests: scripts/test-server-triggers.mjs (new, added to `npm run test:server`, 15 tests on the real server with a node script that writes down its argv, BUGDESK_* variables and stdin): save checks and refusals; created (once, params rendered, event in argv/env/stdin, logged with its trigger); status-changed with from/to filters; store and type filters; assignee-changed; commented (bugs and backlog, author as `to`); one save firing two events; enabled:false; a not-allowed script logged as not allowed; a file edited on disk fires only the external trigger; a file added on disk fires an external created; the loop guard (a script writing back with its BUGDESK_RUN_ID fires nothing, a made-up run id fires); restart with every event as an external trigger fires nothing on opening; 35 comments → 30 runs and 5 logged skipped. scripts/test-dom.mjs: 2 tests (describeTrigger / triggerProblems / newTriggerId; the page lists, switches off, removes and saves triggers with the automations). The separate test file rather than test-server-automations.mjs keeps the rate limit's per-process count clear of that file's many runs.

### 2026-12-15T22:00Z · norman_agent

Review round 1 fixed.

- Not allowed here: FireTriggers (server/Program.cs) now checks BUGDESK_AUTOMATIONS=off and the allowance before the rate limit, and before the record is read. Off: nothing, not even listed. Not allowed (or changed): never counted against the 30 a minute, listed in Recent runs at most once every 10 minutes per trigger (Triggers.SayNow), and live.js raises no alert for a trigger run that ended not-allowed. Triggers are shared, so "not allowed on this machine" is often meant; docs and help say so.
- Triggers start once the request has ended (PendingEvents in server/Triggers.cs, opened and flushed by the routing middleware). A convert whose original cannot be written takes the new record back; RecordEvents.TakenBack drops its held events and forgets it, so its `created` never fires and a later record given its number is new. A retype whose old file could not go puts the memory back to the old file.
- RecordEvents.Wrote no longer waits for the opening scan: a new file is compared after the scan, in the background.
- Store.WriteRecord holds a per-file gate from reading "before" to telling the roster and the triggers, so two overlapping saves of one record no longer report a made-up external change.
- Loop guard: the run id is stamped when the process really starts (not when queued). While a run about a record is going, and 3 s after, an outside edit of that record fires no triggers (Triggers.RunningOn), so a script that edits its own record's file cannot start itself again.
- Behind a host: a trigger run is logged with the user whose save set it off (RecordChange.By); a trigger run with no user is shown to nobody in GET /api/automations/runs.
- Changes now reach FireTriggers a batch at a time per store (RecordEvents.Enqueue/Drain); the backlog is read once per batch, and only after the store, event, from/to and allowance filters leave something to run.
- POST /api/project/automations writes automations and triggers in one project.json write (ProjectConfig.SetKeys).
- UI (automations_page.js): the stores offered and checked come from the project's real hasBugs/hasBacklog (triggerStores); the sentence uses "an" before a vowel and a type's label when it says more than its name; the params hint names ${event.trigger}. A trigger stranded by a later schema change shows its problem on its card when the page opens (triggerProblems runs against the current record types); the schema save does not refuse it.
- Docs: convert fires `commented` on the original (BugDesk's "Converted to …" note) as well as `created` and `status-changed`; the stdin example shows the status after the change; file edits, the 15 minutes, not-allowed and who sees output are described. Help names BUGDESK_TRIGGER and the not-allowed behaviour; skills/tracker says which triggers its edits fire and how a script writes back.

Tests: scripts/test-server-triggers.mjs now 18 (new: a mass action fires once per record; a convert fires created, status-changed and commented once each; a run editing its own record's file does not refire; a not-allowed trigger is listed once, not per change, and uses none of the 30 while an allowed trigger takes all 30). scripts/test-dom.mjs: "an epic", a label, and a bugs-only project offering and checking only the bug store. npm test and npm run test:server green.

### 2026-12-15T22:00Z · norman_agent

Review round 2 fixed.

- Saves no longer fail while triggers read the record (the critical one). FireTriggers reads the record it runs on under that file's write gate (Store.ReadingRecords, server/Stores.cs): a save that arrives during the read waits for it. As a safeguard, Store.WriteRecord retries a write for up to a second on a Windows sharing violation (WriteRetrying), and every record read in the save endpoints goes through Store.ReadRecordText, which does the same. The new parallel-saves test showed that two overlapping saves of one record could already fail with 500 in the endpoint's own read (Program.cs, the record update), with or without triggers; that is fixed by the same retrying read.
- `commented`: the memory keeps the last comment's author and time too. A comment is new when there are more of them, or when the last one is by someone else or of a later time (an edit that replaced a comment). Editing a comment's text, or taking the last one out, is not a comment. docs/automations.md says so.
- A comparison put off until the opening scan ends now checks the record was not taken back meanwhile (a per-record count kept by RecordEvents.TakenBack), so it can no longer put a taken-back record back into the memory.
- Record-type saves (POST /api/project/schema) that would take away a status or a type a trigger names are refused (409), with the trigger named; a trigger already broken by a hand edit does not block the save.
- Loop guard token: a write names its run by a secret BUGDESK_RUN_TOKEN (an HMAC of the run id with a key only the server process knows), not by the run id, which Recent runs and the `automation` event show to everybody. The token is never logged or announced. Docs, help, skills/bugs, skills/tracker and the page's help text say BUGDESK_RUN_TOKEN.
- A trigger whose automation is gone (a merge can leave one) is listed at most once every 10 minutes per trigger, with its alert, instead of on every change.
- File-edit loop guard: an outside change is now judged by when it was made (the file's time, stamped on the change when the watcher sees it), not when it is handled, so a slow batch cannot let a script's own edit through. And an outside edit made while an automation is running fires no trigger that runs that same automation, on any record, so a script that edits another record's file cannot set itself off through it. A ring of two different automations editing each other's records by file is only stopped by the rate limit; the docs say so.
- Settings › Automations sentence: a type's label is looked up in the trigger's own store (a backlog "task" is a task, not the bug store's Chore), starts in lower case inside the sentence unless it begins with an abbreviation ("a QA task"), and "a" goes before a "you" sound ("a use case").

Not done here, for the main session:
- The Description's last "When they fire" bullet still says a not-allowed run "is logged as not allowed"; the code lists it at most once every 10 minutes per trigger, and not at all with BUGDESK_AUTOMATIONS=off (round 1). That change needs norman's OK before the Description is changed.
- server/Automations.cs is untracked, so whether its round-1 rewrite lost another item's concurrent edit cannot be shown by git. It builds, and the STORY-0078 tests pass, but it should be compared with what STORY-0078 expects before committing.

Files: server/Triggers.cs, server/Stores.cs, server/Program.cs (FireTriggers, ExecuteAutomation, schema save, record reads), server/Automations.cs (BUGDESK_RUN_TOKEN), ui/js/ticketdesk/automations_page.js, ui/js/help/help_service.js, docs/automations.md, skills/bugs/SKILL.md, skills/tracker/SKILL.md.

Tests: scripts/test-server-triggers.mjs now 22: the writer script writes back with its token, and one using the run's public id fires as any other; a file edit that replaces the last comment is a comment, a text-only change is not; a schema save that removes a status or a type a trigger names is refused, and goes through once the trigger is changed; 100 quick comments on one record with a trigger set all return 200 and are reported exactly 100 times; 20 parallel assignee changes of one record all return 200 and report a from/to chain with no gap from the first assignee to the last (run 48 more times in a loop while fixing, with no failure). scripts/test-dom.mjs: the store-specific label, lower case, and "a use case".

### 2026-12-15T22:00Z · norman_agent

Review round 3 fixed.

- Lost updates (the major one, older than triggers): a save that reads a record, changes it and writes it back now holds that record's write gate from the read to the write. New in server/Stores.cs: `Store.HoldRecord(path)` (a `RecordHold`, passed to `WriteRecord(..., held:)`, let go before writing any other record so two saves can never wait on each other) and `Store.UpdateRecord(path, edit)` for the simple cases. Used by the bug and backlog update endpoints, both comment endpoints and both comment-edit endpoints, both duplicate-of acts (the master's note too), the criteria endpoint, a promote's reparenting, /api/convert's original, and the link notes. WriteRecord's own "before" read and the triggers' opening scan now retry on a sharing violation (Store.ReadRecordText), so an old record can no longer look new.
- File-edit loop guard (server/Triggers.cs): an outside edit counts as a run's when EITHER the file's time OR the time the watcher saw it falls in the run, with 2 s of room before the run started as well as after it ended, so a coarse (FAT), copied or skewed (WSL) file time no longer lets a script's own edit through. Every stretch that ended in the last 2 minutes is kept per record and per automation, not only the last one, so an edit handled late is still matched to its own run. RecordChange carries `Seen`.
- The cross-record guard's skips are listed in Recent runs as Skipped, "skipped (loop guard)", at most once every 10 minutes per trigger, without an alert (the record's own guard, the script's own edit, is not listed).
- Rate limit: a run that had its turn but ended busy, off or not-allowed gives the turn back (Triggers.GiveTurnBack), as the docs say.
- Run tokens are kept per project (Triggers.NoteRun/IsRecentRun take the project): a token switches off triggers only in its own project.
- Settings › Automations: `article()` goes by sound: "an unassigned …", "a unit", "an hour", "a one-off", "a European".
- Docs: docs/automations.md section 4 now says a record-type save that removes a status or a type a trigger names is refused, that a trigger left pointing at a missing automation is listed as failed with an alert at most once every 10 minutes, the per-project token, the two clocks of the file-edit guard, the listed loop-guard skips and the turn given back; docs/record-types.md lists the trigger refusal with the other schema-save refusals; the help topic mentions both.

Still for norman / the main session:
- The Description's last "When they fire" bullet says a not-allowed run "is logged as not allowed". The code lists it at most once every 10 minutes per trigger, and not at all with BUGDESK_AUTOMATIONS=off (docs and help say so). That needs norman's decision before either side is changed; neither was changed here.
- server/Automations.cs is untracked; whether a concurrent STORY-0078 edit was lost in round 1 cannot be shown by git. test-server-automations passes; compare it with STORY-0078 before committing. The round-2 bulk rewrites of server/Triggers.cs and scripts/test-server-triggers.mjs touched only this story's own new files.
- Not tested: the deferred Judge's taken-back check (needs a save during the opening scan of a large store) and the busy give-back (needs more than the machine's queue of waiting runs).

Files: server/Stores.cs, server/Program.cs, server/Triggers.cs, ui/js/ticketdesk/automations_page.js, ui/js/help/help_service.js, docs/automations.md, docs/record-types.md, scripts/test-server-triggers.mjs, scripts/test-dom.mjs.

Tests: scripts/test-server-triggers.mjs now 26 (new: 30 comments and 15 moves of one bug in parallel all return 200, every comment is in the file and each move starts where the one before ended; parallel comments and moves across four backlog records under backlog triggers all succeed and are all kept; a run editing another record's file does not start itself through it and the skip is listed; a hand-edited trigger pointing at a missing automation is listed as failed once for two changes). scripts/test-dom.mjs: `article()` cases. npm test and npm run test:server green.

### 2026-12-15T22:00Z · norman_agent

Final review: a possible deadlock between the triggers and a retype. The triggers read the backlog under Store.ReadingRecords, which took every record's write gate in sorted order and waited without limit. A save that retypes holds the old file's gate and then waits for the new name's (RenameRecordFile), not in that order. With both names in one batch (STORY-0005 changed, retyped to TASK-0005, then retyped back), the reader and the save could each hold one gate and wait for the other for good, and no trigger of that store would fire again until a restart. ReadingRecords now waits at most half a second for each gate; if one does not come, it lets go of all it holds and tries again a moment later, so the save gets through. After ten tries it reads without the gates (a read only, and file reads already retry while a file is being written).

Files: server/Stores.cs. Tests: the existing trigger suites (parallel moves and comments, retypes) in scripts/test-server-triggers.mjs; the crossing itself depends on timing and is not reproduced by a test.

Still open for norman, not changed: the Description says a run of a script that is not allowed "is logged as not allowed"; the code lists it at most once every 10 minutes per trigger, and not at all with BUGDESK_AUTOMATIONS=off (docs/automations.md and the help describe the code). He decides whether the spec or the code changes.

### 2026-12-15T23:30Z · norman_agent

Final review, second pass: the retype deadlock is now ruled out by construction rather than by timeouts. Store.ReadingRecords never waits while it holds a gate: it waits only for the first one, takes the rest only if they are free at once, and otherwise lets go of all of them and waits for the busy one alone before trying again. So it can never be part of a wait that goes round, whatever order a save takes its gates in (a retype's old then new name, a conversion's original then new record). After ten tries it still reads without them.

Tests: scripts/test-server-triggers.mjs "retypes back and forth while backlog triggers read the record never hang a save" (fifteen rounds of a move, two opposite retypes and a comment at once, each answer within 20 s, and a trigger still goes afterwards). The crossing depends on timing: in two runs against the old code it did not hang either, so it guards the case rather than proving it.

### 2026-12-15T23:30Z · norman_agent

Review round, fixed:

- While the opening scan ran, a new record's comparison was put off, but a second save of it was judged at once: triggers saw the status change, then `created`, then the same change again as external. Now every comparison queues behind the ones put off, in write order, until they are done.
- A save told the triggers only after the roster, which can wait on git longer than the watcher's quiet time; an outside edit seen meanwhile was compared with a memory that had not heard of the save, and reported backwards. The triggers are now told straight after the write.
- Deleting a bug or a backlog item now takes the record's write gate (one record at a time for a cascade) and checks the file is still there. A delete in the middle of a save could be undone by that save writing the file back.
- A save that holds a record (patch, duplicate-of, comment edit, criteria, a retype's rename, convert's original) now commits once it lets go of the record, as UpdateRecord already did: the hold runs the commit when it is let go. Other saves of the record no longer wait for git.

Files: server/Triggers.cs, server/Stores.cs (WriteRecord order, RecordHold.AfterRelease, CommitAfterSave with a hold), server/Program.cs (delete endpoints, RenameRecordFile), scripts/test-server-triggers.mjs.

Tests: test-server-triggers.mjs "a delete at the same moment as saves of the record never leaves it back in the store". The scan-ordering and the roster-order races depend on timing inside one process and have no test over HTTP.

### 2026-12-16T00:10Z · norman_agent

norman kept the once-every-10-minutes logging of runs that are not allowed (2026-12-16); the Description now says so.
