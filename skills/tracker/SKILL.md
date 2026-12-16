---
name: tracker
description: "Use when the user asks to track, chase, or update work they have assigned to other people in a BugDesk tracker (a directory of PROJ-/EPIC-/STORY-/TASK-NNNN.md files with target dates, plus any record type the tracker defines for itself under a prefix of its own, such as Q-0001.md or DECISION-0002.md) — or asks what is overdue, what is due this week, or what somebody owes them. Also triggers when the user pastes meeting minutes, an email, a chat log or standup notes and wants the tracker updated from them. Triggers on \"/tracker\", \"/tracker intake\", \"what's overdue\", \"what did I assign to X\", \"update the tracker from these minutes\", \"chase list\", or any mention of a BugDesk tracker, a PROJ- record, a <PREFIX>-NNNN record in it, or a target date on a tracked item."
---

# /tracker

BugDesk in **tracker mode** is a follow-up tracker: a record of work the user
has handed to other people. It is the same markdown store the `/backlog` skill
drives — one file per item, no database, no server — read and written directly.
**Do not call the BugDesk HTTP API**: everything it would tell you comes from
the files, and a server listening on this machine may be serving a different
project entirely, which in a tracker means writing about the wrong people.
The one exception is reading the record-type table from a bridge that proves it
serves this tracker (*Record types*, under Lifecycle).

**What makes it different is who is not in the room.** The people this work is
assigned to mostly have no access to this checkout and often do not know it
exists. Nobody else updates these files. Everything in them arrived because the
user, or you on the user's behalf, put it there after a meeting, an email or a
message. That single fact drives every rule below.

```
/tracker                              what is overdue, and what is due this week
/tracker list [filter]                "/tracker list on priya", "/tracker list project PROJ-1"
/tracker show <ref>                   one item in full
/tracker new <type> <title>           file a project / epic / story / task
/tracker assign <ref> <who> [by <date>]
/tracker due <ref> <date>             set or move a target date
/tracker chase                        who to chase, what to say, grouped by person
/tracker intake <source>              update the tracker from minutes / an email / a chat
/tracker status <ref> <status>        move along the lifecycle
/tracker comment <ref> <text>         append a comment as the agent
/tracker done <ref>                   close it out
```

`intake` is the operation this skill exists for — see
[INTAKE.md](INTAKE.md) before running one.

## Step 0 — find the store and the configured names

1. **Store directory.** A tracker does **not** live in a code repo. Its records
   are under the user's own BugDesk directory, one folder per tracked project:

   ```
   ~/.bugdesk/<project>/tickets/          Linux and macOS
   %APPDATA%\BugDesk\<project>\tickets\    Windows
   ```

   In order: `BUGDESK_BACKLOG` if set; otherwise `<root>/<project>/tickets`,
   where the root is `BUGDESK_TRACKER_HOME` or the default above, and
   `<project>` is `BUGDESK_TRACKER_PROJECT` or the name of the directory the
   tracker was started from; otherwise **ask** — do not guess which project the
   user means when several exist. Listing `<root>` shows you the candidates;
   asking costs one question and writing into the wrong person's tracker costs
   considerably more.

   **Why it is not in the repo**: a tracker is a record of work handed to other
   people. It is not about the code in any checkout, most of the people in it
   have never seen that checkout, and committing it would put private notes
   about colleagues into a shared history.

   The files themselves are the same format as a backlog store, so `/backlog`
   can read them — but the *location* differs, and so does the workflow.
2. **The two names**, resolved the way the server does — from the files, in
   `<config>`, which for a tracker is `BUGDESK_CONFIG` if set and otherwise
   `<root>/<project>/config` (beside the tickets, not in any repo):

   1. **Which profile.** `BUGDESK_USER` if set, slugified (lower-cased; each run
      of non-alphanumeric characters becomes one `-`; trimmed of `-`). Otherwise
      the `user` field of `<config>/active.json`. No `active.json` and exactly
      one `user-*.json`? That one — a `BUGDESK_HUMAN=...` start writes the
      profile and deliberately leaves `active.json` alone. Several profiles and
      no pointer: fall through to the environment, then **ask**.
   2. **The names.** `<config>/user-<slug>.json` — `name` is the human,
      `agentName` is the agent.
   3. **Fallbacks, in order.** `BUGDESK_HUMAN` / `BUGDESK_AGENT`, then
      `reviewer` / `agent`.

   **The profile beats the environment**, which is why it is read first. The
   variables only seed a name when no profile exists yet; once the human has set
   one — through the first-run screen or "change your name" — the file is the
   answer, and a `BUGDESK_HUMAN` you can see in your environment may name
   somebody the user has since changed away from.

   Never write into the config directory yourself — the profiles are the
   human's. (`project.json` is the exception; see below.)
3. **Confirm you are in a tracker, not a repo's backlog.** Nothing on disk
   records the mode — it is a launch flag (`--tracker`, `BUGDESK_MODE`) — so
   read the store instead. A tracker store sits **outside any checkout**, under
   the BugDesk directory above; its roster entries have **empty `agent` fields**
   (tracker mode derives no `<name>_agent`, because the people in it have no
   assistant here); and `PROJ-` records only exist where somebody has been
   offered the Project type.

   A `backlog/` directory inside a git repo is the other mode, whatever the
   records look like: the format is shared (`project`, `due` and `reporter` are
   legal everywhere), but the dashboard and the Project type are not in that UI.
   If that is what you are pointed at, say so once rather than writing records
   the user cannot see.

### The collaborator roster

`.bugdesk/project.json`, **committed**, is who can be assigned work:

```json
{ "collaborators": [ { "name": "priya", "agent": "priya_agent", "added": "2026-09-10" } ] }
```

**Where it lives.** `<project>/bugdesk.json` if that file exists (a tracker
set up before the roster moved), otherwise `<project>/config/project.json`,
beside the tickets — see the layout above.
Nothing here is committed anywhere, because a tracker is not in a repo; the
committed/ignored split that `.bugdesk/` makes in a code project has nothing to
divide here. A missing or malformed file is an empty roster, not an error.

In a tracker this list is mostly **people, not agents** — colleagues, vendors,
counterparts, and their `agent` field stays empty. Add anyone you assign to who
is not on it by **appending to the file**; a running UI picks it up on its next
reload. Matching is case-insensitive, so "Priya" and "priya" are one entry.

## File format

```
~/.bugdesk/acme-migration/
  tickets/
    PROJ-0001.md      project
    EPIC-0004.md      epic
    STORY-0007.md     story
    TASK-0031.md      task
  attachments/        images pasted into a description or comment
  config/             who you are, the collaborator roster, your window layout
```

**IDs are one sequence shared by all four prefixes.** The next id is
`max(existing id across every prefix) + 1`, never "next task number".

Note the prefix: a project is **`PROJ`**, not `PROJECT`. Never derive a
reference by upper-casing the type.

```markdown
---
id: 7
type: story
title: "Finance feed cut over to the new vendor"
status: in-progress
parent: 1
phase:
assignee: priya
reporter: norman
due: 2026-09-05
points: 5
subsystem: vendors
labels: [external]
links: []
created: 2026-09-01
updated: 2026-09-09T11:15Z
---

## Description

## Acceptance criteria

- [ ] Sign-off from the finance controller

## History

- 2026-09-01 · norman_agent · assignee: (unset) -> priya
- 2026-09-09 · norman_agent · status: draft -> in-progress

## Comments

### 2026-09-09 · norman_agent

From the 2026-09-09 standup — Priya: "reconciliation passed, waiting on the
controller." No new date given.
```

The two fields that make this a tracker rather than a backlog:

- **due** — the target date, `YYYY-MM-DD`, or **empty**. Empty is a real state,
  not a missing value: it means nobody has committed to a date, which is
  precisely what the dashboard surfaces. **Never fill in a plausible date to
  make a record look complete.**

  An empty `due` is **inherited** from the nearest dated ancestor, exactly as
  `phase` is — a task under a story due on the 14th is due on the 14th, so the
  dashboard does not report it as undated. Set one on the item to override;
  clear it to go back to inheriting. **Do not copy a parent's date down**: the
  copy stops tracking the moment the parent moves. A sub-item dated LATER than
  its parent is allowed and is flagged — it means the parent's date is already
  wrong and nobody has moved it, which is worth a comment and usually worth
  raising. **Write nothing but `YYYY-MM-DD` or an empty value**: the UI rejects
  anything else rather than storing it, because a date that cannot be parsed can
  never be overdue — it would sit in the one blind spot the tool must not have,
  and a file you wrote by hand is exactly where such a date would come from.
- **reporter** — who is following it up, as opposed to `assignee`, who is doing
  it. Set it to the human name from step 0 for anything you file on the user's
  behalf. This is what makes "what did I assign" answerable at all; records
  written before it existed carry none, and that is fine. This is the field
  [`/bugs`](../bugs/SKILL.md) and [`/backlog`](../backlog/SKILL.md) reassign to
  on a handback — same meaning in all three stores.

Everything else behaves exactly as in `/backlog`: `type` must agree with the
filename prefix (if they disagree, **the `type:` line wins** when it names a
known type, so change both together), `parent` is a bare number, `created`
is set once, `updated` is set to the current UTC time to the minute
(`YYYY-MM-DDTHH:MMZ`) on *any* edit, and comment headers are
`### YYYY-MM-DDTHH:MMZ · author` (UTC to the minute).

`## History` is the same too — same line grammar, the same three tracked fields
(`status`, `assignee`, `reporter`), and the same placement strictly above
`## Comments`; the definition lives in [`/bugs`](../bugs/SKILL.md). A tracker is
the same record format as the other two stores, so a reader who has seen one has
seen all three. Here it earns its keep twice over: it is the only place that
records when a date holder changed hands, and nothing else about this store is
under version control.

A tracker's `project.json` may also give its ticket types their own fields and
statuses (`schema.backlog.<type>`). Read them the way [`/bugs`](../bugs/SKILL.md)
describes, section *Custom fields and statuses*: a custom field is one more
frontmatter line, and a status whose `category` is `finished` is terminal.

## Hierarchy

```
PROJ-0001  Q4 vendor migration          due: 2026-12-15
 ├ STORY-0002  Finance feed cutover     parent: 1   assignee: priya  due: 2026-09-05
 │  └ TASK-0003  DPA to legal           parent: 2
 ├ STORY-0004  Operations feed cutover  parent: 1   assignee: sam    due: 2026-10-01
 └ TASK-0005   Confirm analytics owner  parent: 1   assignee:        due:
```

- A **project** is the thing you are tracking as a whole — a migration, a
  launch, an audit. It sits at the top and has no parent.
- **A story or a task may hang directly off a project.** Do not manufacture an
  epic to sit in between. Most tracked work is one or two levels deep, and an
  epic that exists only to hold one task is a record nobody reads.
- An **epic** is worth creating when a project has a chunk of work with several
  stories under it and its own owner.

The bridge enforces only that a parent **exists** and that the graph stays
**acyclic**. It does not enforce type pairs, so an arrangement you find in a
store is legitimate even if it skips a level.

## Lifecycle

```
PROJECT draft ──────────────▶ in-progress ──────────────▶ done
EPIC    draft ──▶ refined ──▶ in-progress ──────────────▶ done
STORY   draft ──▶ refined ──▶ in-progress ──▶ review ──▶ done
TASK    draft ──────────────▶ in-progress ──────────────▶ done

(any state) ──▶ dropped
```

**A project is never `refined` and never `review`.** It is a container: it has
no acceptance criteria of its own to refine, and its stories are what get
reviewed, one at a time. The UI rejects both with the ladder in the error;
writing the file yourself, you are the only check there is.

In a tracker, `refined` matters much less than it does in a backlog — you are
not grooming work for yourself, you are recording what somebody agreed to do.
`draft` means "raised, not yet agreed"; `in-progress` means "they are on it".

These are the built-in words. A project can give a status of its own a
**role** — `start`, `ready`, `work`, `review`, `done`, `dropped` — or take one
off a built-in status with `overrides`; then follow the role, not the word, as
[`/backlog`](../backlog/SKILL.md) describes: a new item starts at its type's
`start`, and a dropped one goes to its type's `dropped`. With nothing
configured those are `draft` and `dropped`, as above.

### Record types

A tracker may define **types of its own** (a Question to chase, a Decision
somebody owes the user) and may rename or retire the built-in ones. They are
read exactly as *Record types* in [`/backlog`](../backlog/SKILL.md) says —
where they are defined, what to call the file, which status each step goes to,
which resolutions a finished status allows — with two differences:

- **Where they are defined**: `schema.backlog.<type>` in the tracker's own
  `project.json`, `<config>/project.json` (step 0 — beside the tickets, not in
  any repo). Prefixes are in its `numbering.backlog`, its own resolutions in
  `resolutions.backlog`.
- **From the bridge**: a running BugDesk serves the tracker's table at
  `GET /t/api/project/schema`, on `ASPNETCORE_URLS` when that is set in your
  environment, otherwise `http://127.0.0.1:8766`. A BugDesk started as a
  tracker on its own takes the next free port from 8766 and prints it at
  startup, so there use the address the user gives you, and don't guess one.
  Take its answer only when its `path` is that same `project.json`; otherwise,
  or when nothing answers, read the file. Its `recordTypes.backlog` lists
  each type's `label`, `prefix`, `retired` flag and `statuses` with their
  `role`, `category` and, on a finished one, its `resolutions`.

Find the type by what the user calls it ("chase the open questions" is the type
labelled Question); file one at its type's `start` status, under its type's
prefix (`Q-0031.md`; with no prefix of its own, its name in capitals, letters
only, cut to twelve: `DECISION-0032.md`), with its required fields; **never file one of a retired type** — say so
and ask what to file instead. "They are on it" is the type's `work` status,
finished is its `done` (with a resolution its status allows, or none where it
asks none), and dropped its `dropped`. A `finished` status of any type is off
the schedule, as `done` and `dropped` are.

BugDesk may also run the tracker's automations (scripts or API calls,
[docs/automations.md](../../docs/automations.md)) when a record changes through
it, from a flow step or a **trigger** (`triggers` in the tracker's
`project.json`: an automation run when a record is created, its status or
assignee changes, or it gets a comment). Your file edits run no flow step, and
fire only the triggers marked `"external": true`. You do not run their commands
yourself. If you are a script a trigger started and you write back, do it
through the API with your `BUGDESK_RUN_TOKEN` in the `X-BugDesk-Automation-Run`
header, so your write fires no triggers in turn; how is in
[`/bugs`](../bugs/SKILL.md).

## Target dates

The date is a **commitment somebody made**, not your estimate of when the work
will land. That distinction is the whole value of the field:

- Set `due` when a person names a date. Record who and when in a comment.
- If a date slips, **move it and say why in a comment** — never overwrite it
  silently. The comment thread is the only record of how many times something
  has moved, and that pattern is usually the real finding.
- If somebody misses a date and gives no new one, **leave the old date in
  place**. It stays overdue, which is accurate. Replacing it with a guess makes
  the tracker report good news it has no basis for.
- If nobody has committed to a date, leave `due` empty. The dashboard has a
  section for exactly this.

`done` and `dropped` items are off the schedule entirely — a date that passed
after the work was delivered is not a problem.

## Operations

**What is overdue / due** — read the frontmatter of every `PROJ-*.md`,
`EPIC-*.md`, `STORY-*.md`, `TASK-*.md`, and the files under any prefix of a
type of the tracker's own. An item is overdue when it has a `due`
in the past *and* its status is not `done` or `dropped` (nor any other
`finished` status of its type). Report worst-first,
**with the assignee's name in every line** — "3 items overdue" is a number
someone nods at; "Priya — finance sign-off, 9 days late" is one they act on.

**Chase** — group open work by assignee and, for each person, give the user
something they could actually send: what is late, by how long, and what was
last said about it (the most recent comment). Do not draft the message unless
asked; give them the facts it would be built from.

**New** — scan every prefix for the max `id`, use `max + 1`. Write the file per
the format above, named by its type's prefix, with `status: draft` (the type's `start` status, when a
project has moved that role), `created` today, `updated` now, `reporter`
set to the human, and `parent` if you know it. Set `due` **only** if a date was
actually given.

**Assign** — set `assignee`, add the person to the roster if they are new,
and bump `updated`. If the assignment came with a date, set `due` too.

**Intake** — see [INTAKE.md](INTAKE.md).

**Comment / status / done** — as in [`/backlog`](../backlog/SKILL.md), with one
exception: **nothing here is committed or pushed.** A tracker is not in a repo,
and the commit-and-push discipline `/bugs` and `/backlog` describe exists to
announce a claim to other people working the same store. There is nobody else on
this one. Write the file and stop.

Otherwise it is the same: append per the header rule, edit the frontmatter line
in place, append a `## History` line for a `status`, `assignee` or `reporter`
change, bump `updated`. Tick acceptance criteria only for outcomes somebody has
actually reported.

## What NOT to do

- **Don't invent a target date.** Not to fill a gap, not to make a record look
  refined, not because one "seems reasonable". An empty `due` is information.
- **Don't move a date without a comment saying why.** The slip history is the
  finding.
- **Don't mark something in-progress or done because it sounds like it should
  be.** In a tracker you are recording what other people said, and they are not
  here to correct you. If the source does not say it, it did not happen — file
  a comment recording what you actually heard instead.
- **Don't attribute a status to a person who did not give one.** "No update
  from Sam this week" is a real and useful entry.
- Don't create an epic just to have somewhere to put one task.
- Don't renumber or reuse an `id`; the sequence is shared across all four
  prefixes.
- Don't put bugs in this store — a defect in the user's own code belongs in the
  bug store, with `/bugs`.
- Don't try to put a project in `refined` or `review`. The UI rejects both.
- **Don't call the BugDesk API, and don't ask the user to start the server.**
  Not to read a name, not to check the roster, not to save a record. It is
  optional tooling for the human, not a dependency of the file format — and in a
  tracker, an answer from a server pointed at another project means writing
  about the wrong people. The only call allowed is the read in *Record types*,
  after checking its `path`.
- Don't file a record of a retired type, nor move one into a status its type
  does not list.
