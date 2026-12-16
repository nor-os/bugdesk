---
id: 76
type: story
title: "Team adds whoever a record is assigned to"
status: review
parent:
phase:
assignee: norman
reporter: norman
due:
points: 3
subsystem: server, ui
labels: [team, collaborators]
links: [relates-to STORY-0032]
created: 2026-12-15
updated: 2026-12-15T23:30Z
---

## Description

norman, 2026-12-15: "Team: should auto-update as soon as one ticket is assigned to a person not in Team".

The roster is `collaborators` in `.bugdesk/project.json` (server/ProjectConfig.cs). A record can be assigned to any name: typed in the UI, set by a flow or mass action, or written into the file by an agent. Today a name not on the roster stays off it until someone adds it under Settings › Team, and the Team window says "Reload BugDesk for the assignee lists to pick it up".

Whenever a record is assigned to a name that is neither a collaborator's name nor a collaborator's agent (compared case-insensitively, trimmed), BugDesk adds that name to the roster, with `added: <today>` and no agent. It does this when the assignee changes, or when a new record arrives already assigned, and as soon as it sees it: on a write through BugDesk (edit, create, mass action, flow, convert) and on a change to a record file it picks up from disk (an agent editing the file). It does not do it on the first scan when a project opens, or for a deleted record.

## Acceptance criteria

- [x] Assigning a record to a new name, by any of those routes, adds that name to `collaborators` in project.json once (no duplicates, case-insensitive). The record's own write is never blocked or failed by the roster update.
- [x] A name that is a collaborator's agent is not added as a person.
- [x] Empty, `-` or whitespace assignees are ignored.
- [x] Open Team windows, the Settings › Team page and every assignee picker show the new name without a reload: the server announces the change on the event stream, and the UI reloads the roster. An unsaved edit in the Team editor is not overwritten; it shows a notice instead.
- [x] Removing someone from Team still leaves their records alone. A removed name comes back only when a record is next assigned to it: saving a record whose assignee did not change never adds anyone.
- [x] Server tests cover the API route, the file route, the agent-name case and the no-duplicates rule.

## History

- 2026-12-15 · norman_agent · status: ready -> review

## Comments

### 2026-12-15T22:00Z · norman_agent

Implemented. The bridge now grows the roster itself, in one place for every route. server/TeamGrowth.cs remembers each record's assignee (keyed by folder and number, so a retype's rename is not a new assignment). It is told about every write BugDesk makes (Store.WriteRecord, which edits, creates, mass actions, flows and convert all go through) and about every outside change the watcher picks up (a new `Changed` event on StoreWatcher, raised before the browsers hear about it). When the assignee changes, or a record it has never seen arrives assigned, it calls ProjectConfig.AddPerson, which appends `{ name, added }` (no agent) unless the name is already a collaborator or a collaborator's agent (its `agent` field, or the derived `<name>_agent` where an entry has none), case-insensitively. Empty, `-` and blank assignees are ignored, and so is any `*_agent` name (and the bare `agent`): an assistant is never a person. The opening scan only fills the memory, and a deletion adds nobody and forgets nothing, so a record restored from the trash is not a new assignment. AddPerson never writes over a project.json that does not parse, and every failure is logged and dropped after the record's own write.

The change is announced as a `team` event (collaborators and assignees) on /api/events; saving Team (POST /api/project/collaborators) and POST /api/project/collaborator announce it too, and BugDesk notes its own project.json write so it is not also reported as an outside change. In the UI, live.js takes the event (and re-reads the roster when project.json changes on disk) into data.js's new `applyRoster`, which fills COLLABORATORS and ASSIGNEES in place, so every picker built on assigneeChoices/assigneeOptions offers the name at once, and the status line says who was added. The Team window and Settings › Team reload on `team:changed`; with unsaved edits they keep them and show a notice saying who was added and how to see the new list. The "Reload BugDesk for the assignee lists to pick it up" toast is now "Team saved.", and a save applies the returned roster in that window too. The assignee pickers in the New item page and a backlog item no longer add the name the moment it is picked (rememberAssignee); the bridge adds it when the record is saved, so picking and backing out adds nobody. The reporter picker still adds as before.

Files: server/TeamGrowth.cs (new), server/ProjectConfig.cs (AddPerson; Write returns the text written), server/Stores.cs, server/StoreWatcher.cs, server/Program.cs (the two roster endpoints announce), ui/js/ticketdesk/live.js, data.js, collaborators.js, new_item.js, backlog_pages.js, ui/js/core/settings.js, ui/js/help/help_service.js, ui/css/settings_page.css, README.md (Collaborators), skills/bugs and skills/backlog SKILL.md.

Tests: scripts/test-server-team.mjs (new, in `npm run test:server`, 13 tests against the real server): the opening scan adds nobody; the API route (edit, bug and backlog create, convert) adds once with a date and no agent; no duplicates across case and records; a collaborator's agent and any `*_agent` name are not added; empty, `-` and blank are ignored; an unchanged assignee adds nothing and a removed name comes back only on its next assignment; the file route (an edited file, a new file, a deleted and restored file); the `team` event on the stream; a roster that cannot be written never fails the save. scripts/test-dom.mjs: applyRoster fills the pickers' lists in place, and Settings › Team reloads on a change but keeps unsaved edits and shows the notice.

Noticed, not changed (not this story): StoreRegistry.Sync calls ProjectConfig.Upsert on every request when the user's name is not on the roster, and Upsert writes over a project.json that does not parse, so a hand-broken project.json loses its roster.

### 2026-12-15T22:00Z · norman_agent

Review round 1 fixed. What changed from the comment above:

- Every assignee list now follows the roster without a reload, so criterion 4 holds as written. The bug page's Assignee and Reporter selects are refilled in place on `team:changed`, keeping the current (possibly unsaved) pick (pages.js). The filter fields' assignee, reporter and "last comment by" options are getters, read when used (filters.js, backlog_filters.js). TEAM is rebuilt from the last counts on every roster change, and the Inspector redraws (data.js `buildTeam`, pages.js).
- A Team editor with unsaved edits now ADDS the person BugDesk just added to the unsaved list and says so, so Save no longer takes them off again. A Team saved in another window is not merged, and the notice says that saving replaces it. The notice names the person, never their derived `_agent` (live.js keeps people only in `newNames`).
- A project.json that does not parse is never written over: Upsert (the per-request name sync, and POST /api/project/collaborator) and SetCollaborators (Team save) read it strictly and refuse. The two endpoints answer 409. A name assigned while it is broken is remembered and added as soon as the file parses again (on its next change, or on any later save).
- BugDesk notes its own roster writes (Team save, the single-person add, the name sync), so each is announced once as `team` and not again as an outside change. The comment above claimed this already; it was true only for the automatic add.
- Changes that come in through git add nobody: when git is mid-operation (index.lock, MERGE_HEAD, REBASE_HEAD, rebase-merge/apply, CHERRY_PICK_HEAD, REVERT_HEAD), or when the file now matches HEAD (a pull, a checkout or a finished rebase). The memory still follows, so later saves compare correctly. With commit after save on, project.json goes into the record's commit when the save added someone and the file was otherwise clean (GitService.Commit takes the roster path; Store keeps a flag for retype saves that commit separately). The skills say to commit project.json with a record, and to append a name yourself when BugDesk was not running.
- Races: a BugDesk save compares the file's old and new text (WriteRecord reads the old one), so it never waits for the opening scan or races it. Only a brand-new record saved during the scan awaits it, without blocking a thread. The scan skips files written after it started, and the watcher subscribes before it starts. A failed add (unparseable, read-only or locked project.json) goes into a retry list instead of being lost.
- The opening scan also reads `.bugdesk/trash` (newest first, record name after the timestamp), so a record restored after a restart is not a new assignment.
- `assignee: 'vic'` adds vic, without the quotes.
- README's Collaborators section is split into short paragraphs, and the help text says that changes from git add nobody.

Kept on purpose, beyond the spec: no `*_agent` name and no bare `agent` is ever added, even when no collaborator owns that agent name. A person called `bob_agent` would be a row nobody can use. The lead may want to confirm this with the user.

Known limit: an outside edit made while the opening scan runs, to a record whose assignee did not change but is no longer on the team, re-adds that person (the scan left the file out, so it looks never seen). The window is the first seconds after a project opens.

Files: server/TeamGrowth.cs, server/ProjectConfig.cs, server/Stores.cs, server/GitService.cs, server/Program.cs, ui/js/ticketdesk/pages.js, data.js, live.js, collaborators.js, filters.js, backlog_filters.js, ui/js/help/help_service.js, README.md, skills/bugs and skills/backlog SKILL.md.

Tests: scripts/test-server-team.mjs now has 20 real-server tests. Added: flow- and mass-action-shaped patches; a single-quoted assignee; a broken project.json that survives a record save, the name sync, a Team save and a single add (409), followed by the name added once the file is fixed; a retry after a read-only roster; a Team save announced once, with no outside-change event for project.json; a trashed record from before startup restored by hand; a pull that brings a record assigned to someone new adds nobody and leaves project.json clean; commit after save carries project.json in the record's commit. scripts/test-dom.mjs adds: live.js's `team` event fills ASSIGNEES, both filter models, TEAM and the status line, and names the person without the agent; a `store` event for project re-reads the roster; the Team window refreshes, merges into unsaved edits and stops following when closed; the bug page's Assignee and Reporter pickers gain the name and keep an unsaved pick; Settings › Team merges an automatic add and leaves a Team save from elsewhere unmerged.

### 2026-12-15T22:00Z · norman_agent

Review round 2 fixed. What changed:

- A save can no longer answer 500 after its file was written. Whether the save would commit is now asked inside TeamGrowth.Wrote's own guard (a lazy check, only when the name looks new). project.json is read sharing the file with writers and deleters, with a short retry on a lock (ProjectConfig.ReadShared, used by every read), and written atomically: a temporary file renamed over it, falling back to a write in place when another program holds the file. The watcher ignores the temporary name on either side of a rename. This also stops the 500s on unrelated requests (StoreRegistry.Sync reads the roster on every request).
- An agent that edits a record and commits it at once now adds the name. "Matches HEAD" counts as git's doing only when the commit that last changed the file is not a plain local `git commit` made since the record was last seen (HEAD's reflog says how each commit arrived: commit, pull, checkout, rebase, reset). Putting back the committed copy of a record (`git checkout -- file`, Discard) is still not an assignment.
- An index.lock alone no longer means "git's doing": every git status takes it for a moment. The change is looked at again every 250 ms while the lock stays (up to about 5 s), and the memory is left alone meanwhile, so the name is not lost. Merges, rebases, cherry-picks and reverts in progress are still git's. BugDesk's own git calls run with GIT_OPTIONAL_LOCKS=0, so its status calls take no lock.
- project.json changing while git is busy, locked, or back to HEAD's copy does not trigger the retry of queued names; the next record change does.
- The "commit project.json with this record" flag is now kept per record file, with the text BugDesk wrote. Only that record's commit (now, or the settle commit after auto-saves) takes it, and only if project.json still says exactly that. Another record's commit never does, and a Settings or hand edit made in between keeps project.json out.
- `null`, `~` and `none` (the filters' value for nobody) are not added as people.
- A record the opening scan left out because it was written while the scan ran is compared with HEAD's copy on first sight, so an outside edit in the first seconds that keeps the assignee no longer brings back somebody removed from Team (where the record is committed).
- Text: README says the name goes into the record's commit only when project.json had no other change, lists the "nobody" spellings, and says an agent may commit at once. The Team help says "while BugDesk is running". The Team notice is two sentences ("Saving now replaces the team with your list. To see the new list, discard your changes." / "…cancel and open Team again."). The skills say the name is added also when the record is committed straight away, and that project.json is then left for the next commit.

Still kept on purpose: no `*_agent` name or bare `agent` is added, even when no collaborator owns it. This goes beyond the spec and needs the user's answer.

Files: server/TeamGrowth.cs, server/ProjectConfig.cs (Text, ReadShared, WriteAtomically), server/Stores.cs, server/StoreWatcher.cs (rename filter), server/GitService.cs (Busy without index.lock, Locked, AtHead, CommittedHereSince, GIT_OPTIONAL_LOCKS), ui/js/ticketdesk/collaborators.js, ui/js/help/help_service.js, README.md, skills/bugs and skills/backlog SKILL.md, scripts/test-dom.mjs, scripts/test-server-team.mjs.

Tests: scripts/test-server-team.mjs has 26 tests. New: null, `~` and none are not people; 8 rounds of 8 parallel saves that each add somebody, with GET /api/project running meanwhile, all answer 200 and add everyone once; an auto-saved assignment's project.json goes into that record's settle commit and not another record's commit, and stays out when project.json was hand-edited in between; an agent's edit committed at once, and a new record committed at once, both add (with HEAD holding records); an index.lock held during an agent's edit delays the add and does not lose it; `git checkout -- file` back to the committed assignee adds nobody. scripts/test-dom.mjs checks the new notice wording. npm test and npm run test:server pass.

### 2026-12-15T22:00Z · norman_agent

Review round 3 fixed. What changed:

- An outside assignment overtaken by a BugDesk save of the same record is no longer lost (an autosave, a comment through the API, a mass action or a flow inside the watcher's quiet time, or while git holds the index). When the file BugDesk is about to overwrite names a different assignee than the memory holds, that text is judged on the spot, as the watcher would have judged it (TeamGrowth.Unreported). While the index is locked, the same overwritten text is judged again later, not the file, which by then is BugDesk's own.
- "Committed here" no longer leans on a one-second margin alone. The commit is found by what it put in the file (its blob, and its parent's differs), and a checkout, reset or revert in HEAD's reflog after it rules it out. So switching branches away and back right after a commit does not bring back a removed person, and an agent's commit followed by `git pull --rebase` (or a pull or merge) still counts as the agent's edit.
- A merge, rebase, cherry-pick or revert under way no longer decides at once: like a locked index, the file is looked at again every 250 ms for about five seconds, so an agent's commit rewritten by a rebase is judged once the rebase ends. A `git merge --squash` waiting for its commit (SQUASH_MSG) now counts as git at work. `git stash pop`, `git checkout other -- file` and `git restore --source` still look like an edit; README says so.
- project.json goes into a record's commit only when git tracks it. An ignored project.json (as in a checkout whose .gitignore excludes `.bugdesk/`) used to fail the record's whole commit (GitService.Tracked).
- The check that project.json still holds what BugDesk wrote, and the commit, now hold the roster's own lock (ProjectConfig.Exclusive), so a parallel add of another name cannot slip into the record's commit.
- The watcher's sightings are queued and judged one at a time on a worker of their own, so the browsers hear of a pull without waiting for git, and two judgements of one record never run side by side. A record whose new assignee is already on the team, or is nobody, is not taken to git at all.
- The opening scan can no longer end in a fault that stopped the roster growing for the rest of the session.
- Text: README's Collaborators paragraphs are rewrapped and split; the X-AIDesk-User section now says the header alone does not add ada, but a record assigned to her does, including a new one she files (its assignee defaults to her). The Team help is split into short paragraphs. Both skills say: "BugDesk adds the name a moment after the file changes, even if you already committed the record … commit it in your next commit."

Still open, for the user to decide: no `*_agent` name and no bare `agent` is ever added, and neither are `none`, `null` and `~`, even though the spec names only empty, `-` and blank. Not tested: an outside edit during the opening scan compared with HEAD's copy (the timing window cannot be made certain from outside the server).

Files: server/TeamGrowth.cs, server/GitService.cs (Tracked, CommittedHereSince, BlobAt, Busy), server/Stores.cs, server/ProjectConfig.cs (Exclusive), server/StoreWatcher.cs (comment), README.md, ui/js/help/help_service.js, skills/bugs/SKILL.md, skills/backlog/SKILL.md, scripts/test-server-team.mjs.

Tests: scripts/test-server-team.mjs has 34 tests. New: an agent's edit followed at once by a BugDesk save, by a comment through the API, and by a save while the index is locked all add the name (all three failed before the fix); a lock held longer than five seconds is taken as stale; switching branches away and back right after a commit, and a reset back to a commit naming somebody removed, add nobody; an agent's commit followed by a rebase adds the name; an ignored project.json does not fail the record's commit (failed before the fix).

### 2026-12-15T22:00Z · norman_agent

Final review raised: a conversion writes a new record carrying the original's assignee, and Team adds that person even if they were removed from Team (the original still naming them). Not changed: the Description lists convert among the writes that add a new record's assignee, and test-server-team.mjs "convert: the new record arrives assigned, so its assignee is added" checks exactly that. For norman to decide: should a conversion count as a new assignment, or carry the original's assignee without adding anybody?

### 2026-12-15T23:30Z · norman_agent

Final review, second pass: changed after all. A conversion's new record now carries the original's assignee rather than counting as a new assignment: TeamGrowth.Wrote compares a new file that has `converted_from` with the original's remembered assignee, so somebody removed from Team stays removed, and assigning the new record afterwards adds them as any assignment does. A conversion that also changes the assignee still adds the new name. This follows the Description's own rule that removing someone from Team must stick; the "convert" in its list of routes still holds for a conversion that assigns somebody new. Undo is one block in server/TeamGrowth.cs if norman wants the other reading.

Tests: scripts/test-server-team.mjs "convert: the new record carries the original's assignee, which brings back nobody removed" replaces the test that checked the opposite (34 tests).

### 2026-12-15T23:30Z · norman_agent

Review round, fixed:

- A queued watcher sighting could put an older assignee back in the memory after a BugDesk save had judged newer text, so somebody removed from Team could come back. A sighting now first checks the file still says what the watcher read, and remembers its assignee only if no BugDesk write of the record came in between.
- When a convert's original could not be written, the new record was taken back but the roster's memory was not, and the answer said "nothing changed" although its assignee had been added to Team. TeamGrowth.TakenBack now resets the memory (also after a failed retype rename), and the answer names the person: "…was taken back; dana was added to Team by it and is still there". The person is not taken off Team again: somebody may have been given work meanwhile.

Files: server/TeamGrowth.cs, server/Program.cs (WriteOriginal, RenameRecordFile), scripts/test-server-team.mjs.

Tests: test-server-team.mjs "convert: a new record taken back says whom it added to Team".
