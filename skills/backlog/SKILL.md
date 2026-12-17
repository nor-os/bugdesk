---
name: backlog
description: "Use when the user asks to plan, break down, refine, pick up, or close out feature work tracked in a BugDesk backlog (a directory of EPIC-/STORY-/TASK-NNNN.md files, plus any record type the project defined for itself under a prefix of its own, such as Q-0001.md or DECISION-0002.md beside them) — or asks what's next, what's in a phase, or what's on their plate. Triggers on \"/backlog\", \"/backlog refine\", \"plan the next phase\", \"break this epic into stories\", \"what's ready to work on\", \"groom the backlog\", \"file a question\", \"record a decision\", \"close Q-12\", or any mention of a BugDesk backlog/ directory, an epic, a work package, a story, or a <PREFIX>-NNNN record in that directory."
---

# /backlog

BugDesk tracks feature work as plain markdown files, one per item, in a
directory (the "backlog store") — the same idea as the bug store the `/bugs`
skill drives, over a second directory and a different lifecycle. **The files are
the whole interface.** You read and write them directly: no database, no server
to start, and no HTTP call anywhere in this skill but one optional read, of the
record-type table (*Record types*).

A human plans and triages the same files through the BugDesk UI (`./run.sh` in
the `bugdesk` checkout, Backlog tab). Whether that is running changes nothing —
it reads the files fresh on every request, so filesystem edits and the UI agree
instantly.

**Do not call the BugDesk HTTP API.** Not as a first choice, not as a fallback.
Everything it would tell you — the names, the roster, the records — it reads
from the files you already have, and a server that happens to be listening on
this machine may be serving a *different* project: taking an answer from it is
how you end up assigning work under somebody else's name. `curl` failing because
nothing is listening is the better half of that failure; being answered by the
wrong store is the half that does damage. The one exception is reading the
record-type table, and only from a bridge that proves it serves this project
(see [Record types](#record-types)); `project.json` says the same thing without
it.

**Bugs are what broke. The backlog is what you meant to build.** Keep them in
their own stores: a bug has a severity and a reproduction, an item has a size
and an acceptance criterion, and cramming both into one record makes every
field optional for half the rows.

## Usage

```
/backlog                          what's ready to work on, and what's in flight
/backlog list [filter]            list items — "/backlog list draft", "/backlog list phase foundation"
/backlog show <ref>               print one item: frontmatter + description + criteria + comments
/backlog new <type> <title>       file an epic / story / task
/backlog plan <phase>             lay out a phase: its epics, and what each still needs
/backlog breakdown <epic>         split a work package into stories (and stories into tasks)
/backlog refine [ref|phase]       run refinement (epics + stories) — see REFINEMENT.md
/backlog start <ref>              CLAIM it: in-progress + assignee you, committed and pushed
/backlog done <ref>               hand it back: review or done + the REPORTER, committed and pushed
/backlog comment <ref> <text>     append a comment signed with YOUR agent name
/backlog status <ref> <status>    move along the lifecycle
/backlog assign <ref> <who>       change assignee
/backlog duplicate <ref> <target> drop it as a duplicate of another record
```

The types and statuses named here are the built-in ones. A record of a type
the project defined (a Question, a Decision) is filed, claimed and handed back
the same way, into the statuses that play those parts in ITS lifecycle — see
[Record types](#record-types).

These are natural-language patterns, not a rigid CLI — "what should I work on
next", "split the auth epic into stories", "this story is done", "groom the
foundation phase" all map onto the operations below. Use judgment about which
operation(s) a request implies.

## Step 0 — find the store and the configured names

1. **Backlog directory.** In order: the `BUGDESK_BACKLOG` environment variable
   if set; otherwise a `backlog/` directory *beside* the bug store (so if bugs
   are at `<project>/bugs`, the backlog is at `<project>/backlog`); otherwise a
   `backlog/` at the root of the current project; otherwise ask. This is the
   same resolution BugDesk's own server uses — see `ResolveBacklogDir` in
   `bugdesk/server/Program.cs` if you have that repo checked out.

   **"The current project" means its main checkout on the default branch, never
   a worktree or a feature branch**, and it means the project whose code the
   item changes, which is not always the one you are working in. See
   [Where records live](#where-records-live) below before your first edit.
2. **The two names.** Identical to `/bugs`, and resolved the same way the
   server does — **from the same files**. The HUMAN is the person this checkout
   belongs to — the default `reporter` on anything you file here, and the
   fallback owner of a record whose `reporter` predates the field; the AGENT is
   the exact string you sign comments with and write as `assignee` when an item
   is on you. They have to match what the UI resolves, or its "On agent" /
   "needs my reply" filters won't recognise your comments as yours.

   1. **Which profile.** `BUGDESK_USER` if set, slugified (lower-cased; each run
      of non-alphanumeric characters becomes one `-`; trimmed of `-`). Otherwise
      the `user` field of `<config>/active.json`.

      No `active.json` and exactly one `user-*.json`? That one. This is the
      normal state of a `BUGDESK_HUMAN=... ./run.sh` deployment, not a broken
      one: seeding writes the profile but deliberately leaves `active.json`
      alone, so one person's scripted run cannot repoint the checkout's default
      for everybody else. Several profiles and no `active.json`: fall through to
      the environment, and if that is empty too, **ask**.
   2. **The names.** `<config>/user-<slug>.json` — `name` is the human,
      `agentName` is the agent.
   3. **Fallbacks, in order.** `BUGDESK_HUMAN` / `BUGDESK_AGENT`, then
      `reviewer` / `agent`.

   `<config>` is, in order: the `config` path of the project's
   `[projects.<name>]` entry in `projects.toml` (the entry whose `backlog`
   path is this store; a relative path is relative to `projects.toml`), when it
   names one; for a store no entry lists, `BUGDESK_CONFIG`, if set; otherwise
   `.bugdesk/` beside the stores — `<bug store>/../.bugdesk`, which is the same
   directory whether you came in through the bug store or the backlog.
   `projects.toml` is in the BugDesk checkout (beside `run.sh`), unless
   `BUGDESK_PROJECTS` names another file.

   **The profile beats the environment**, which is why it is read first.
   `BUGDESK_HUMAN`/`BUGDESK_AGENT` only seed a name when no profile exists yet;
   once the human has set one — through the first-run screen or "change your
   name" — the file is the answer and the variables are ignored. A
   `BUGDESK_HUMAN` you can see in your environment may name somebody the user
   has since changed away from.

   An item goes back to its **`reporter`**, which is not necessarily the human
   you resolve here: on a shared store, somebody else filed half of them.

   Never write into `.bugdesk/` yourself — the profiles are the human's, and
   they are git-ignored precisely so they stay that way. (`project.json` is the
   exception; see below.)

### The collaborator roster

`.bugdesk/project.json`, **committed**, lists everyone who can be
assigned work here:

```json
{
  "collaborators": [
    { "name": "norman", "agent": "norman_agent", "added": "2026-09-10" },
    { "name": "alice",  "agent": "alice_agent",  "added": "2026-09-12" }
  ]
}
```

**Where it lives.** In order, exactly as the server resolves it: when
`<config>` came from a `config` key in `projects.toml` or from
`BUGDESK_CONFIG` (step 0), `<config>/project.json` and nothing else; otherwise
`bugdesk.json` beside the store (`<store>/../bugdesk.json`) if that file exists
— repos set up before this moved have it committed at the project root, and it
still wins; otherwise `<config>/project.json`, which is the one file in `.bugdesk/` that is committed
(its `.gitignore` ignores everything else there — names, filters, layouts, which
are per-person).

Read it before you assign anything: `assignee` must be one of these names or one
of their agents, or the UI's pickers and "On me" filters will not recognise it.
A missing or malformed file is an empty roster, not an error — same as the
server treats it.

**Keep it current.** If you are working with someone whose name is not on the
list — a name from `git log`, or a person the user mentions — **append them to
the file**. The agent name is derived as `<name>_agent` unless one is given;
don't invent a different convention. A person is matched case-insensitively, so
"Alice" and "alice" are one entry, not two. A running BugDesk shows the new
entry at once, and while it runs it also adds anyone you assign an item to by
editing its file; nothing needs restarting, and nothing needs an API call.
BugDesk adds the name a moment after the file changes, even if you already
committed the item (and rebased it onto a pull). `project.json` is then left
changed: commit it in your next commit. An item that reaches a checkout
through git (a pull, a branch switch) adds nobody, so if BugDesk was not
running when you assigned someone new, append them yourself.

Don't hardcode `"agent"` / `"reviewer"` / a person's name in anything you
write — always use whatever you resolved here.

## Where records live

The rules are the same as for bugs, and the full text, including the commands,
is in [`/bugs`](../bugs/SKILL.md), section *Where records live — the default
branch of the right repo*. In short:

- **Backlog items are filed, refined, claimed, commented and handed back on the
  default branch, in the main checkout.** Never in a worktree, never on a
  feature branch, even while the code for the item is built in one. From a
  worktree, the main checkout is the first entry of `git worktree list`; if it is
  not on the default branch, stop and ask rather than switching it.
- **Commit your record files by path** (`git commit -m "..." -- backlog/STORY-0007.md`),
  so nobody's uncommitted work in that checkout is swept into your commit, and
  never `git stash` there. Record-only commits go straight to main; code lands
  however the repo lands code.
- **The refine, claim and handback commits of the sequence below are all made
  on main.** The claim is only an announcement if the people reading main can
  see it. The work itself is on your branch, and the handback comment names that
  branch and its tip.
- **No placeholder ids** (`STORY-NEXT-*`, `XXXX`, "number pending from the
  integrator"). Pull main and take `max + 1`. That is the only number that
  cannot collide, because main is the only place records live.
- **Cross-project work: each item goes in the backlog of the repo whose code it
  changes.** A feature that needs a library to offer something and an
  application to use it is two items: the library's part in the library's
  backlog, the application's part in the application's. Resolve the other store
  with step 0 from that repo's main checkout, refer between the two **in prose
  with the project's name and path** (*"FlexDesk STORY-0004,
  `../FlexDesk/backlog/STORY-0004.md`"*), never in `links:` (a link always
  resolves in the current project), and commit in each repo separately. If the
  right repo has no store, ask before creating one.
- **Already on a branch, or in the wrong repo?** Re-file it on the right main
  with that store's next id, then drop the stray copy with a comment naming the
  new home. Don't delete it.

## File format

One file per item. The prefix carries the type; the number is the id:

```
backlog/
  PROJ-0001.md      only in tracker mode — see below
  EPIC-0004.md
  STORY-0007.md
  TASK-0031.md
```

**IDs are one sequence shared by all four prefixes.** The next id is
`max(existing id across every prefix) + 1`, never "next story number". That is
what makes `parent: 7` unambiguous without also naming a type.

**`PROJ` is a fourth level above epics.** BugDesk offers it only in *tracker*
mode — a follow-up tracker for work handed to other people, driven by the
sibling [`/tracker`](../tracker/SKILL.md) skill — but it is a legal record in
any store, so you may meet one here. Read it, respect it as an ancestor, and
leave the tracker's own conventions (target dates, `reporter`) to that skill.
Note the prefix is `PROJ`, not `PROJECT`: never derive a reference by
upper-casing the type.

```markdown
---
id: 7
type: story
title: "Log in with the company SSO provider"
status: refined
parent: 1
phase:
assignee: norman_agent
reporter: norman
points: 5
subsystem: auth
labels: [security]
links: [blocked-by STORY-9, relates-to BUG-0042]
created: 2026-09-02
updated: 2026-09-10T16:42Z
---

## Description

Why this is worth building, and for whom. Not an implementation plan — the
plan belongs in the tasks underneath it.

## Acceptance criteria

- [ ] An unauthenticated user hitting /app is redirected to the IdP
- [ ] A successful callback creates a session and lands on the last page
- [x] Revoking the grant at the IdP logs the user out within 60s

## History

- 2026-09-10 · norman_agent · status: draft -> refined
- 2026-09-12 · norman_agent · assignee: norman -> norman_agent

## Comments

### 2026-09-10 · norman_agent

Refined: 3 criteria, 5 points, parented to EPIC-0001.
```

Field notes:

- **type**: `epic | story | task` (plus `project`, in a tracker store), plus
  the names of any types the project defined (*Record types*). Must
  agree with the filename prefix. If they ever disagree, **the `type:` line
  wins** when it names a known type (that is what the server does); only a line
  that is missing or names no known type leaves the prefix to decide. So to
  change a type, change both: retype through BugDesk, which rewrites the line
  and renames the file, or `git mv` the file to the new prefix in the same
  edit. Never "fix" a mismatch by guessing — ask which was meant.
- **status**: `draft | refined | in-progress | review | done`, plus the
  off-ladder terminal `dropped`. **Which of these an item may hold depends on
  its type** — see Lifecycle. A type the project defined walks its own
  statuses instead (*Record types*).
- **parent**: another item's numeric id, or empty. Stories hang off epics,
  tasks off stories (or directly off an epic when a task needs no story around
  it). Epics have no parent. Both `parent: 7` and `parent: STORY-7` parse, but
  **write the bare number** — that is the canonical form.
- **phase**: a milestone label, authored **on epics only**. Stories and tasks
  inherit it through their ancestors; leave their `phase:` empty rather than
  copying the string down, or the two will drift and the copy will win in
  exactly the report you care about. (See Phases below.)
- **reporter**: who asked for this — the person the item goes back to when you
  hand it over, as distinct from `assignee`, which says whose court it is in
  right now. Written once, when the file is created, and never again; an item
  with no `reporter:` line predates the field, so read it as the configured
  human and leave the file alone rather than backfilling a guess. The canonical
  definition is in [`/tracker`](../tracker/SKILL.md) — the field means the same
  thing in all three stores.
- **due**: a target date, `YYYY-MM-DD`, or empty. **Inherited** from the nearest
  dated ancestor when empty, exactly as `phase` is — a task under a story due on
  the 14th is due on the 14th. Set one on the item to override it; clear it to go
  back to inheriting. **Do not copy a parent's date down** onto its children: the
  copy stops tracking the moment the parent moves, and it wins in exactly the
  report you care about. A sub-item dated LATER than its parent is allowed and is
  flagged in the UI — it means the parent's date is already wrong and nobody has
  moved it yet, which is worth a comment.
- **points**: a relative estimate, free text (`1`, `3`, `M`, whatever the
  project uses). Empty means *not estimated* — a real state, distinct from `0`,
  and one of the refinement checks.
- **resolution**: how a dropped item ended — `wont-fix`, `duplicate`,
  `not-a-bug`, `works-as-designed`, `cannot-reproduce` or `fixed` — one line
  right after `status:`, written when you drop it and removed when you restore
  it. A `done` item needs none: done already says how it ended. A finished
  status of the project's own says which words it allows (*Record types*).
- **labels**, **links**: bracketed, comma-separated. A link is
  `"<verb> <target>"`, and the verbs are `duplicates`, `blocks`, `blocked-by`,
  `requires`, `caused-by`, `relates-to` and `implements` — those seven, because
  the UI derives the inverse of each one ("is blocked by", "is implemented by")
  and a verb it doesn't know is dropped on read, silently. (`related` is read as
  an old spelling of `relates-to`; don't write new ones.) Store only the
  direction you're asserting; the inverse is derived at display time, never
  written into the other file. A **bare number means this store** —
  `blocked-by 9` in a backlog item is item 9. A **prefixed target crosses over**
  and is zero-padded to four: `blocks BUG-0042`, `relates-to EPIC-0001`.
  `STORY-9` still reads; write the padded form, and nothing will rewrite one you
  left.
- **created**: set once, on file, never touched again.
- **updated**: set to the current time in UTC to the minute (`YYYY-MM-DDTHH:MMZ`,
  e.g. `2026-09-13T14:05Z`; `date -u +%Y-%m-%dT%H:%MZ`) on *any* edit —
  frontmatter, criteria, or a new comment. Older records may carry a bare date;
  that still reads, but always write the full stamp. `created`, comment headers
  and history lines stay plain dates.

### Sections

`## Description` and `## Comments` behave exactly as in `/bugs`.
`## Acceptance criteria` is new and is the point of the whole format: a
markdown task list, **one checkable outcome per line**, written from the
outside (what someone can observe) rather than the inside (what you'll change).
`- [x]` marks a met criterion; the UI counts them and shows `2/3`.

An item that hasn't been refined yet carries the placeholder
`_(not refined yet)_` there. Replace it wholesale — don't append below it.

### Comment headers

`### <YYYY-MM-DDTHH:MMZ> · <author>` (UTC to the minute; older bare dates still
read), and the parser takes everything after `· ` up to
the first `(` as the author — same rule, same trap, and the same identity rule
as [`/bugs`](../bugs/SKILL.md), including the rule about signing with your own
agent name rather than the bare word `agent`. New comments append to the bottom
of `## Comments`.

History entries: same grammar, same placement — see [`/bugs`](../bugs/SKILL.md).

### Numbering

A project may set its own prefixes (`STORY` → `US`, say), padding, first number
and increment under `numbering` in `project.json`. Name new items, and write
references, the way [`/bugs`](../bugs/SKILL.md) describes in *Numbering:
prefixes, padding, start and step*. Existing files keep their names, and the
shared id sequence and the "highest ever seen" rule are unchanged; the next id
is that highest plus `step`, and never below `start`. A type of the project's
own (Settings › Record types) shares the sequence too, under its own prefix or,
with none, its name in capitals, letters only, cut to twelve (`question` →
`QUESTION-0031.md`, `architecture_decision` → `ARCHITECTURE-0031.md`); a retired
one takes no new items. `/bugs` says more under the same heading.

### Custom fields and statuses

A project can give each backlog type its own fields and statuses and hide
optional built-in fields (`phase`, `due`, `points`, `subsystem`, `labels`,
`links`), in `project.json` under `schema.backlog.<type>`. The rules are the
bug store's, and they are written once, in [`/bugs`](../bugs/SKILL.md), section
*Custom fields and statuses*. In short: a custom field is one more frontmatter
line, only for the fields the schema names for that type; a hidden field keeps
its value; a custom status is legal for its type, and one whose `category` is
`finished` is terminal like `done`. When the type hides `points`, refinement
does not ask for an estimate.

A status may also play a **role**, the same words as in `/bugs`: `start`,
`ready`, `work`, `review`, `done` and `dropped`. With nothing configured they
are the built-in statuses — `draft`, `refined`, `in-progress`, `review`, `done`
and `dropped` — which is why this skill names them. When a project gives a role
to a status of its own (or takes one off a built-in status with `overrides`),
follow the role, not the word: a new item starts at the type's `start`, you
claim into its `work`, hand back to its `review` (a type with no review: the
table below; a type the table does not list stays at `work`, reassigned to its
reporter), refinement applies to a type that has a `ready` status, and a
duplicate is dropped into its `dropped`. How to read the roles, and the table
of what each step becomes, are in [Record types](#record-types).

The **built-in types are the project's to change** too: a story may be called
a User story, retired, or relabel or remove a built-in status under
`overrides` (`"review": { "removed": true }`). A removed status is no longer
one of the type's statuses — never move an item into it, and a story without
`review` is handed back the way the table below hands back a task. The names
in the files never change; `/bugs` says more under *Custom fields and
statuses*.

Each **finished status says which resolutions it allows** (`resolutions` and
the default `resolution` on the status, or under `overrides` for `done` and
`dropped`), from the store's catalogue: the six built-in words plus the
project's own `resolutions.backlog`. Out of the box `dropped` allows all six and
defaults to `wont-fix`, and `done` asks for none. Write only a resolution the
status you move to allows; a duplicate needs `duplicate` on the status it is
dropped into. The rules are in [`/bugs`](../bugs/SKILL.md), *Custom fields and
statuses*.

A field of type `calculated` (STORY-0081) has a `formula`, and BugDesk works
its value out when it is read. **Never write a calculated field into a file.**
BugDesk ignores any value for it. A type may name the `children` it takes; do
not file or move a record under a type that does not take it. A type with
`"lifecycle": false` has one status and no moves: file a record of it in that
status, and never move it.

**Planning** (EPIC-0080, [docs/planning.md](../../docs/planning.md)), where a
project has turned it on:
- An **allocation** says who works on its parent (an epic, story, task or
  project) and how much, period by period. Its fields:
  - `grain`: day, month or year
  - `start`: the first period
  - `commitment`: tentative or confirmed

  Every allocation under one record shares the record's table: the same
  `grain` and `start`. Add one in that grain, or change them all together.

  It has an `## Effort` section, one line per period, in that grain:
  `- 2027-01: 5` (month), `- 2027-01-05: 1` (day), `- 2027: 120` (year). Each
  period appears once.
- Allocations and bookings have no description, acceptance criteria or
  comments, and are never refined.
- A **booking** is the same for effort actually spent. To log effort, add the
  amount to the period's line of that person's booking under the record. If it
  has none, file one with the record as its parent, the same `grain`, and the
  person as assignee.
- The assignee may be a person, or a role or team that stands in for one:
  `role:developer`, `team:platform`. A placeholder is never added to the roster.
- The parent's Effort, Cost, Actual and Remaining are calculated fields: never
  write them.

A type may also have **configured moves with flows** (`workflow.backlog.<type>`).
Flows run only for moves made in BugDesk. When you move an item by editing its
file, apply the move's flow yourself; how is in [`/bugs`](../bugs/SKILL.md),
*Configured moves and their flows*. BugDesk may also run the project's
automations (scripts or API calls, [docs/automations.md](../../docs/automations.md))
when a record changes through it, from a flow step or a trigger; your file
edits run no flow step, and fire only the triggers marked `"external": true`
(see `/bugs`). You do not run their commands yourself.

## Hierarchy

```
EPIC-0001  Auth rewrite            phase: foundation
 ├ STORY-0007  Log in with SSO     parent: 1
 │  ├ TASK-0031  wire OIDC client  parent: 7
 │  └ TASK-0032  session cookie    parent: 7
 └ STORY-0008  Revoke propagation  parent: 1
```

- An **epic** is a *work package*: a coherent chunk of value with a beginning
  and an end. If you can't say what shipping it changes for someone, it's a
  bucket, not an epic.
- A **story** is one outcome, small enough to have acceptance criteria that
  fit on a screen.
- A **task** is a step. It may carry acceptance criteria of its own, and it
  **does not inherit its story's** — write them when what "done" means for the
  step is worth stating, and leave them off when it is obvious.

A project may define **types of its own** (a Question, a Decision) in
`project.json`. Each lists the types it usually hangs under in `parents` (in
`GET /api/project/schema`, first is usual). That is a guide, not a rule: any
existing item may be a parent, as long as the tree has no cycle. A type that
holds others works like an epic. It is finished only when everything under it
is, what is under it inherits its `phase` and `due`, and a type of the
project's own that other types list as a parent carries its own `phase:` as an
epic does. Siblings are listed in the order the types are defined: the built-in
types first.

## Phases

A phase is a **milestone label on an epic** (`phase: foundation`), not a record
type. Stories and tasks inherit it from whichever ancestor sets it. So:

- To put work in a phase, set `phase:` on its **epic**.
- To ask "what's left in phase X", walk every item whose *effective* phase is
  X — its own, or the nearest ancestor's.
- To move a work package between phases, edit **one** line in one file.

`/backlog plan <phase>` is the read side of this: list the phase's epics, their
stories, what's done, and — most usefully — what is still `draft`, since that
is the work nobody can start.

## Record types

Project, epic, story and task are the backlog's **built-in types**. A project
may add **types of its own** (a Question, a Decision) in Settings › Record
types, and may rename, retire or reshape the built-in ones. Most projects do
none of that; then everything below comes down to the built-in table, and the
rest of this skill reads exactly as written. Read this section before you
file, refine, claim, move or close an item whose type is not one of the four,
or in a project whose `project.json` has a `schema` with `"custom"` entries,
`"role"`s or `overrides`.

### Where the types are defined

In `project.json`, the file the roster is in (step 0) — **read it, never write
it**; Settings checks what it writes there:

- `schema.backlog.<type>` — one entry per type, keyed by the name you write in
  `type:`. An entry with `"custom": true` is a type of the project's own: its
  `label` (and `plural`) is what people call it, `parents` the types it
  usually hangs under, `retired` whether it still takes new items, `fields` its
  own fields, `hidden` the built-in fields it does not use, and `statuses` its
  **whole lifecycle, in order**, each `{name, label, category, role}`. An entry
  for a built-in type only adds to or changes the seed below: statuses of its
  own (placed by `after`), a `label`, `retired`, and `overrides.<status>`
  (`role`, `label`, `resolutions`, `resolution`, `removed`).
- `numbering.backlog` — `prefix` maps a type to its prefix; a type of the
  project's own with no entry files under its name in capitals, letters only,
  cut to twelve (`decision` → `DECISION`, `architecture_decision` →
  `ARCHITECTURE`) — never the whole name when it is longer: BugDesk looks a
  file up by the cut prefix and would not find it. BugDesk takes a prefix
  only when it is letters only, at most twelve, and upper-cases it (`q`
  files as `Q-`). A value that breaks that, or a key that is not a type of the
  backlog, is ignored with a warning, and the default stands: file under the
  default then, never under the value as written, and mention the warning.
  When the bridge answers (below), its `prefix` is the one to use. Padding,
  start and step as in *Numbering*.
- `resolutions.backlog` — the project's own resolutions, after the six
  built-in ones.

**With the bridge running for THIS project**, it answers the same table
already settled — the seed, the overrides and the defaults merged — at
`GET /p/<project>/api/project/schema` (a plain `/api/project/schema` is
whichever project it opened last; a tracker's is `/t/api/project/schema`):

- **The address** is `ASPNETCORE_URLS` when that is set in your environment,
  otherwise `http://127.0.0.1:8766`, the port `run.sh` uses — or the one the
  user gives you.
- **`<project>`** is the key of the `[projects.<name>]` table, in
  `projects.toml`, whose `backlog` path is the directory you resolved in
  step 0. `projects.toml` is in the BugDesk checkout (beside `run.sh`), unless
  `BUGDESK_PROJECTS` names another file. In the URL the key is
  percent-encoded, as BugDesk links it: `[projects.'Web shop']` is
  `/p/Web%20shop/api/project/schema`.

Don't guess either one: if you can't find the file or the entry, read
`project.json` instead. Take the answer only when
its `path` is the `project.json` you resolved in step 0. That is the whole
check, and it is why the rule against the API above can make this one
exception. Otherwise, or when nothing answers, read the file. Never send
anything back. In the answer:

- `recordTypes.backlog` — every type of the store, in order: `name` (what the
  file says), `label`, `plural`, `prefix` (what its files are named by, the
  default already filled in), `parents`, `custom`, `retired`, and `statuses`,
  each `{name, label, category, role}`, with `resolutions` and `resolution` on
  a finished status (below). A built-in status the type took off is not in
  `statuses`; it is listed under `removed`.
- `resolutions.backlog` — the catalogue, `{name, label}`.
- `schema.backlog.<type>.fields` — its own fields; `required` ones must be set
  when you file one. `hidden` lists the built-in fields it does not use.
- `numbering.backlog.pad` — the padding of a new file's number.
- `warnings` — what is wrong with the file. Read the table anyway; mention a
  warning that touches the item you are working on.

### The built-in types, out of the box

With nothing configured, the backlog's statuses carry these roles and
resolutions (which of them each built-in type walks is in *Lifecycle*):

| status | category | role | resolutions | default |
|---|---|---|---|---|
| `draft` | active | `start` | — | — |
| `refined` | active | `ready` | — | — |
| `in-progress` | active | `work` | — | — |
| `review` | active | `review` | — | — |
| `done` | finished | `done` | none (`[]`) | — |
| `dropped` | finished | `dropped` | any in the catalogue | `wont-fix` |

### Which type, and what to call the file

**Find the type by what the user calls it.** "Record a decision" means the
type whose `label` (or `plural`) is Decision; write its `name` in `type:`. If
no label matches, or two do, ask — never invent a type, and never file a
Question as a `story` because the word did not match.

**A retired type takes no new items.** If the type the user means has
`"retired": true`, do not file one, and do not retype an item into it (nor
convert a bug into it): say it is retired and ask what to file instead. An
item that already has the type is read, worked, claimed and closed as before.

**Name the file by its type's prefix**: `<prefix>-<id padded to pad>.md` —
`Q-0031.md` for a Question whose prefix is Q, `DECISION-0032.md` for a
Decision with no prefix of its own. The id is the backlog's one sequence,
across every prefix it has ever used (*New*, under Operations). Write the
`type:` line every time.

**Hang it where its type goes.** `parents` lists the types it usually sits
under, the usual one first; set `parent:` to such an item when you know it. It
is a guide, not a rule (*Hierarchy*); a type whose `parents` is `[]` is top
level, like an epic.

### Walking it by role

The steps of this skill name the built-in statuses. For an item of any type,
read each one as the **role** it plays, and use the status of the item's type
that holds that role:

| step | built-in status | any type |
|---|---|---|
| file it (*New*) | `draft` | its `start` status |
| refine it (step 0) | `refined` | its `ready` status, after the checks in REFINEMENT.md; a type with no `ready` status is not refined, and is claimed straight from its start |
| claim it (step 1) | `in-progress` | its `work` status; with none, leave the status and claim by `assignee` alone |
| hand it back (step 5) | `review` (story), `done` (task) | its `review` status. With none: a built-in type as the handback table says for a task (`done`); a type of the project's own stays at `work`, assigned to its `reporter` |
| finish it | `done` | its `done` status, else its first `finished` one |
| drop it, or as a duplicate | `dropped` | its `dropped` status, else its `done` one |

An epic is still not handed back by hand, whatever its roles. Everything else
in the sequence is unchanged: refinement and the claim are each committed and
pushed before the work, the handback carries a comment, and `## History`
lines and comment-header notes name statuses by their NAMES
(`(status: answering -> checking)`). In the prose of a comment, call a status
what its type calls it (its `label`).

A status with no role is a place an item can stand: move an item there when
the user asks, or when the type plainly means it (a `waiting` status for work
held up by somebody else). A `finished` status is terminal: don't claim an item
standing in one, don't hand it back, and don't move it unless asked. **Never
move an item into a status its type does not list** — one the project took off
a built-in type is listed under `removed`; an item already standing in such a
status stays there until somebody moves it out.

### Closing with a resolution the status allows

A finished status says how an item may have ended. Its `resolutions` lists the
words it allows, from the store's catalogue; no list means any word in the
catalogue, and `[]` means it asks for none — then write no `resolution:` line
at all (that is `done`, out of the box). Its `resolution` is the default:
write that one unless what happened is another word the list allows.

The bridge's answer has every list and default settled. Reading `project.json`
yourself, settle them the way it does, for **every** finished status, built-in
or the project's own:

- **The list.** A status of the project's own has the `resolutions` it names.
  A built-in one has the list in the table above, unless its
  `overrides.<status>.resolutions` replaces it; an override with no
  `resolutions` keeps the table's. `"resolutions": "*"` means the whole
  catalogue (on an override of `done`, that turns "asks for none" into "any
  word"); on a status of the project's own it is the same as no key.
- **The default**, the first of these the list allows: the status's own
  `resolution` (an override's, for a built-in one); the default in the table
  above, for a built-in status; `wont-fix`, when it allows the whole catalogue;
  else the first word it lists. So `overrides.dropped = {"resolutions":
  ["duplicate", "obsolete"]}` defaults to `duplicate`, not `wont-fix`.

The line goes right after `status:`, and is removed when the item is restored
or reopened.

**A duplicate needs `duplicate` allowed** on the status it is dropped into. If
it is not, do not pick another word to make it fit: say so, and ask. An item
that already holds a word its status no longer allows keeps it — never rewrite
it.

### An example

A project defines a Question (prefix Q; statuses `open` start, `answering`
work, `checking` review, `answered` done — allowing `answered`, `obsolete` or
`duplicate`, defaulting to `answered` — and `dropped` dropped; a required field
`asked_by`) and a Decision (no prefix of its own; `proposed` start, `debating`
work, `agreed` done, `rejected` dropped). "File a question about the IdP" is
`Q-0031.md` with `type: question`, `status: open` and an `asked_by:` line.
Claiming it moves it to `answering`, the handback to `checking`, assigned to
its reporter; closing it is `status: answered` with `resolution: answered`.
"Record a decision" is `DECISION-0032.md` at `proposed`; it is claimed into
`debating`, and having no review it stays there on the handback, assigned to
its reporter. Each of those files reads, and saves from the UI, exactly as one
BugDesk wrote.

## Lifecycle

The status **vocabulary** is shared by every type. The **ladder** each type
walks is not:

```
PROJECT draft ──────────────▶ in-progress ──────────────▶ done
EPIC    draft ──▶ refined ──▶ in-progress ──────────────▶ done
STORY   draft ──▶ refined ──▶ in-progress ──▶ review ──▶ done
TASK    draft ──────────────▶ in-progress ──────────────▶ done

(any state) ──▶ dropped        done ──▶ reopen to the previous state
```

Those are the built-in types' ladders. A type of the project's own walks its
own statuses in their order, and a built-in type may have lost a status or
renamed it; the roles say which is which — see [Record types](#record-types).

| status | meaning |
|---|---|
| `draft` | captured, not yet worth starting — no criteria, maybe no parent |
| `refined` | ready: criteria, estimate, a place in the tree. **Anyone can pick it up.** |
| `in-progress` | someone is on it (`assignee` says who) |
| `review` | built; criteria being checked by someone other than the builder |
| `done` | criteria met |
| `dropped` | decided against. Off every ladder; keep the file and say why in a comment. |

**An epic is never `review`.** An epic is not reviewed as a unit — its stories
are, one at a time. A status nobody can act on is worse than no status. **A
project is neither `refined` nor `review`**, for both reasons at once: it is a
container with no acceptance criteria of its own, and what gets reviewed is the
work inside it.

**A task is never `refined`.** It goes from `draft` straight to `in-progress`,
so `/backlog refine` **skips tasks** — there is no transition to run them
through.

**But a task does NOT inherit its parent's acceptance criteria.** It has its own,
or none. Nothing anywhere copies or resolves a parent's criteria onto a task, so
treating a task as covered by them means treating it as covered by a list that
describes something else. Write criteria on a task when what "done" means for it
is worth writing down, and leave them off when it is obvious — an unticked box
on a task is as real as one on a story.

**You are writing the file, so this is yours to enforce.** BugDesk enforces it
too — the UI rejects a status the type's ladder does not contain, and names the
ladder in the error — but nothing stands between your editor and the file, so a
`refined` task is one you wrote. Retyping an item onto a shorter ladder CLAMPS
its status **downward**: a story in `review` demoted to a task becomes an
`in-progress` task, never a `done` one, because nobody decided it was done.
Every retype maps the status in this order, which for the built-in types is
exactly that clamp: the same status, when the new type has it too (whatever
role it plays there — a custom status included); else the status playing the
same role (a Question `answering`, which is `work`, becomes an `in-progress`
story); else, for `draft`, `refined`, `in-progress` or `review`, the latest
status the new type has that comes no later in the built-in order `draft`,
`refined`, `in-progress`, `review`; else a finished or waiting one to the new type's first of
that category; else its start. Where nothing matches, do not leave it at the
start by default: choose the status that says where the work really is (ask
when you cannot tell) and say so in the comment — the question BugDesk asks a
person retyping in the UI, and sends to itself as `statusMap`. A retype renames
the file to the new type's prefix (`git mv`, in the same edit as the `type:`
line) and leaves every field value the new type has no field for in the file.

`refined` is the only transition with a **precondition** — see REFINEMENT.md.
Every other move is a judgment call. Never delete an item to cancel it; drop
it, with a comment giving the reason. A deleted file loses the decision.

## Working on an item — the sequence

**This is required, and it is required in this order.** Every step, every item.

```
0.  REFINE FIRST    if it is not refined yet — and it is not optional
      COMMIT AND PUSH
1.  CLAIM           status: in-progress   assignee: <your agent>   + history
2.  COMMIT AND PUSH         ← the record only, before any work exists
3.  DO THE WORK             commit and push it the way the repo normally does
4.  COMMENT                 what you built and what you ticked
5.  HAND BACK       status + assignee: per the table below      + history
6.  COMMIT AND PUSH         ← 4 and 5 are one edit and one commit
```

For a type whose lifecycle is not the built-in one, `refined` is its `ready`
status, `in-progress` its `work` status, and the handback its `review` status
— the table in [Walking it by role](#walking-it-by-role).

**Why the claim is pushed before you start.** The backlog is committed and
shared — that is the whole point of it. Until your claim is *pushed*, nothing
anywhere says the item is taken: it sits in `refined`, which explicitly means
*anyone can pick this up*, and somebody does. The claim commit is the
announcement, and pushing it is what makes it true for anybody but you.

It also means **a rejected push is how you find out you lost the race.** If a
push is rejected, `git pull --rebase` and re-read the record. If it now shows
somebody else as `assignee` with `status: in-progress`, they got there first —
**stop, do not work on it, and say so.**

### 0. Refinement is a gate, not a nicety

**An item that is not refined does not get worked on.** Refine it first, as its
own step, with its own commit — and only then claim it.

| the item | the gate |
|---|---|
| **epic** or **story** in `draft` | refine it: [REFINEMENT.md](REFINEMENT.md), then `status: refined` |
| **task** in `draft` | a task never passes through `refined`, so there is nothing to gate on the task itself. **The gate is on its parent story:** tasks written against an unrefined story are a plan for work nobody has agreed on yet, so refine the parent first. If the task has no parent at all, that is the problem to resolve before working. (This is a rule about the PLAN, not about inheritance — a task's acceptance criteria are its own.) |
| **project** | not worked on directly. Work on the things inside it. |
| **a type of the project's own** | refine it into its `ready` status when it has one, as a story; with none, there is no gate on it ([Record types](#record-types)) |

The bridge will *let* you go straight from `draft` to `in-progress` — the ladder
check tests membership, not adjacency — so nothing stops you but this rule.
Follow it anyway. Acceptance criteria are the definition of done, and work
started before anybody wrote them is work whose completion is a matter of
opinion.

**Refinement gets its own commit, pushed on its own**, ahead of the claim:

```
STORY-0007: refined

3 acceptance criteria, 5 points, parented to EPIC-0001
```

Separate because it is a different kind of decision from doing the work, and it
is the one the human is most likely to want to change. **Say what you wrote** —
if they are there, that is their moment to correct the criteria, before you have
built anything against them. An agent that writes its own acceptance criteria
and then satisfies them has marked its own homework; pushing them first, on
their own, is what keeps that honest.

If you cannot refine it — the outcome is unclear, nobody has said what done
means — **stop and ask.** Do not refine it into something plausible so the
sequence can continue.

### 1–2. Claim, commit, push

Set `status: in-progress`, `assignee: <your agent>`, `updated:` to now, and
append the two `## History` lines that record those two moves. Nothing else —
`reporter:` is not yours to touch. Commit the record on its own and push it:

```
STORY-0007: taking this on

status: refined -> in-progress, assignee -> <agent>
```

Already `in-progress` and already yours? You have claimed it — skip to the work
rather than writing a no-op commit. Assigned to **somebody else** and not
finished? Do not take it; ask.

If the repo has no remote, commit and skip the push — say so once, so the user
knows the claim is local and the race window is still open.

### 3–6. Work, comment, hand back, push

Read the acceptance criteria before you write any code: they are the definition
of done and they are frequently more specific than the description. As outcomes
start to hold, tick them (`- [ ]` → `- [x]`) — in place, one criterion per line,
leaving the surrounding text alone, because the human ticks the very same boxes
through the UI's checklist.

Where it goes when you are finished:

| type | status | assignee | why |
|---|---|---|---|
| **story** | `review` | the item's `reporter` | they asked for it; they decide it's done |
| **task** | `done` | the item's `reporter` | ditto — falling back to the configured human when the field is absent |
| **epic** | — | — | an epic is not finished by hand |
| **any other type** | its `review` status, else (a type of its own) it stays at `work` | the item's `reporter` | see [Walking it by role](#walking-it-by-role) |

**Finishing the last task under a story? Move the story on too.** A story whose
tasks are all `done` but which is still sitting in `in-progress` is a story
nobody is going to review, and the tree stops meaning anything.

**Any criterion still unticked means the item is not done.** Either finish it,
or say in a comment why the criterion changed and get it amended — do not hand
back an item whose definition of done you quietly moved.

Always **append a comment** with the handback: what you built, what you ticked,
and anything you decided along the way. The status routes it; the comment is
what lets the reviewer verify it without reading the diff.

**Read the `reporter` out of the file** rather than assuming it — that is where
the item goes back to, and only an item with no `reporter:` line at all falls
back to the human you resolved in step 0, which is worth saying in the comment
so the next reader can tell a guess from a fact. Append a `## History` line for
the status move and another for the assignee move.

The comment, the ticks, the status, the assignee and the history lines are one
edit and one commit:

```
STORY-0007: handing back to norman for review

status: in-progress -> review, assignee -> norman
```

Every record edit is committed and pushed as you make it, and the human's UI
edits are committed first. The rule and its reasoning are in
[`/bugs`](../bugs/SKILL.md) — same store discipline, same commits.

### When not to follow it

Only when the user says so — "don't commit this yet", "just draft it". Follow
that, and say plainly that the item is unclaimed so they know the state it is
in. The *size* of a change is never a reason to skip the claim.

## Operations

**List / what's next** — read the frontmatter of every `EPIC-*.md`,
`STORY-*.md`, `TASK-*.md`, and of the files under any other prefix in the
folder (a type of the project's own; leave out its `finished` items as you
leave out `done` ones). Default answer to a bare `/backlog`: items that are
`refined` (ready to start; for a type of the project's own, in its `ready`
status, or its `start` when it has none) and items that are `in-progress` (or
in their type's `work` status: already moving,
with who's on them). Sort epics before their stories before their tasks.
Report `<REF> <title> — <status>, <points>, <assignee>`.

**Show** — one file, rendered in order: frontmatter, description, acceptance
criteria (with the met/total count), comments.

**New** — first decide **which repo's backlog** the item belongs in (the repo
whose code it changes; see [Where records live](#where-records-live)), then work
in **that repo's main checkout, on its default branch**, never a worktree.
`git pull --rebase` there first, then take the highest id this checkout has
**ever** seen across every prefix and use `max + 1`: the filenames in the
folder, every one ever added on any ref
(`git log --all --format= --name-only --diff-filter=A -- <backlog dir>`), and
any in `<config>/trash/`. See `/bugs` for why the folder alone hands out ids
twice. Write the
file per the format above, named by its type's prefix, with `status: draft`
(its type's `start` status — *Record types*), its type's required fields set,
`created` today, `updated` now, and a `parent` if you know it. A brand-new item is `draft` even if you happen to
write good criteria for it immediately — promote it with the refine step, so
the refinement checks actually run.

**Breakdown** — the core epic operation. Read the epic's description, propose
stories that each deliver something observable, and for each one you're told to
create: file a story with `parent: <epic id>`, then refine it. Do **not**
create tasks under a story until the story is refined — tasks written against
an unrefined story are a plan for work nobody has agreed on yet.

**Refine** — see [REFINEMENT.md](REFINEMENT.md). This is the operation the
skill exists for. Epics and stories only; tasks have no `refined` state.

**Start** — the claim step of the sequence above: refine first if it is not
refined, then `status: in-progress`, `assignee: <you>`, a `## History` line for
each of the two, committed and **pushed before you begin**.

**Done** — the handback step of the sequence above: tick what now holds, move to
`review` (a story) or `done` (a task), reassign to the item's **`reporter`**,
append the two `## History` lines, comment, commit and push.

**Duplicate** — add `duplicates <target>` to the duplicate's `links` (a bare
number for another backlog item, a prefixed ref for a bug), set
`status: dropped` (for any type, its `dropped` status, else its `done` one) and
`resolution: duplicate`, append the history line, and comment saying which
record it was folded into. Put a one-line comment on the master too. If that
status does not allow `duplicate`, do not drop the item at all: say so, and ask
(*Closing with a resolution the status allows*). BugDesk refuses that duplicate
too, before it writes anything. `dropped`, not `done`: `done` would claim the
work was finished when nothing was built. A type whose `dropped` the project
removed (`overrides.dropped.removed`) puts a duplicate down in `done`, which
out of the box asks for no resolution, so there a duplicate cannot be recorded
until `done` allows `duplicate`: say so, and ask. Only the duplicate's file
carries the link — the master derives the inverse.

**Comment / status / assign** — as in `/bugs`: append per the header rule, edit
the frontmatter line in place, append a `## History` line for a `status`,
`assignee` or `reporter` change, and bump `updated`.

## Linking a bug to backlog work

A bug that turns out to be missing feature work, or a story that is being held
up by a defect, links across the two stores with a prefixed target:

```yaml
# in BUG-0042.md
links: [implements STORY-0007]

# in STORY-0007.md
links: [blocks BUG-0042]
```

`implements` is the verb for "this bug is really the missing feature work in
that story"; `blocks` and `blocked-by` are for a defect holding work up. Bare
numeric targets mean the *same* store; prefixed ones cross over and are
zero-padded to four. Only ever write the direction you're asserting — the two
lines above are two different assertions about the same pair, not one assertion
written twice, so a record only needs whichever one is true of it.

## Converting an item into another type

A Question that was settled may become a Decision, a story that is really a
defect a bug. A conversion through BugDesk — **Convert…** on the item's page, or
an action whose flow has a *Convert to another type* step — makes a NEW record
of the chosen type, in either store, and does this:

- the new record gets the title (or the one the step gives), description,
  reporter, assignee, labels, subsystem, the fields its type has, the
  `## Comments` thread and `## History` as written, and one comment listing
  every value it has no field for; another backlog item also keeps the
  original's `parent`, `phase`, `due` and `points`. A flow's step carries over
  the original as that same save leaves it: a comment or a field an earlier
  step added goes with it;
- it gets `converted_from: <original>`. A flow's step always starts it at its
  type's `start` status. **Convert…** does too between built-in types; when a
  type of the project's own is on either side, it maps the status the way a
  retype does;
- the original is kept and moved to a status (by default its type's `dropped`
  one, or `done` when it has none, with a resolution where the status asks), or
  deleted to the trash folder beside the store (where Delete puts it), or left
  as it is. A kept original gets `converted_to: <new>` and a comment naming it.
  A flow that changes the status itself leaves the original where the flow
  moves it;
- when asked, the new record links to the original (`relates-to 12`,
  `implements BUG-0042`). **Convert…** proposes `relates-to`.

A record is converted once: one that already has `converted_to` is refused,
so convert the new record instead.

Retyping (changing `type:` in place) is not converting: a retype keeps the
record and its id. If you are asked to convert by hand, do the same: write the
new record first, then the original, and say in both what you did.

## What NOT to do

- Don't put bugs in the backlog store or features in the bug store. If a
  request is "make it stop crashing", it's a bug; if it's "make it able to",
  it's backlog.
- Don't copy an epic's `phase` or a parent's `due` down onto its descendants.
  Both are inherited, and a copy stops tracking the original the moment it moves.
- Don't treat a task as covered by its parent's acceptance criteria. It has its
  own, or none.
- **Don't hand an item back to "the human".** Hand it back to its `reporter`,
  falling back to the configured human only when the field is absent. Assigning
  work to the wrong person is worse than leaving it unassigned, because it stops
  looking like a gap.
- Don't set `reporter` on an item you didn't file. It is written once, at file
  time; an agent rewriting it is an agent erasing who asked for the work.
- Don't sign a comment as anything but **your own** agent name. Not `agent`, not
  the human, not somebody else's agent.
- Don't rewrite, re-order or delete a `## History` line — append below it. Don't
  put `## History` below `## Comments`, and don't start a history line with
  anything but `- `.
- Don't write a history line for a points, title or criteria edit. Three fields
  are recorded — `status`, `assignee`, `reporter` — and everything else is a
  diff.
- **Don't leave a record edit uncommitted**, and don't fold the human's stray UI
  edits into your own commit. A comment nobody can pull is a comment you did not
  write.
- Don't close a duplicate as `done`. `dropped` is the terminal for work that
  never happened. The one exception is a type whose `dropped` the project
  removed: its duplicates go to `done`, and only when `done` allows
  `duplicate` (*Duplicate*, under Operations).
- Don't renumber or reuse an `id`, even for an item you're dropping — and
  remember the sequence is shared across all three prefixes.
- **Don't file, refine, claim or hand back an item in a worktree or on a
  feature branch.** Records live on the default branch, in the main checkout,
  committed there by path, while the code is built on the branch.
- **Don't use a placeholder id** (`NEXT`, `XXXX`, "pending"). Pull main and take
  the next number.
- **Don't put another repo's work in this backlog.** File the library's part in
  the library's store and the application's part here, and refer between them
  in prose, not in `links:`.
- Don't create tasks under an unrefined story, or stories under an epic you
  haven't read.
- **Don't start work before the claim is pushed**, and don't batch the claim
  into the commit that carries the work. A claim that arrives with the work
  announced nothing to anyone.
- **Don't work around the refinement gate** by going `draft` → `in-progress`.
  The bridge allows it; this skill does not.
- **Don't refine an item into something plausible** so you can get on with it.
  If nobody has said what done means, ask.
- Don't mark something `refined` that doesn't pass the checks in
  REFINEMENT.md. The UI shows the user exactly which checks failed, so a status
  you can't justify is visible immediately.
- Don't try to put an epic in `review` or a task in `refined`. The UI rejects
  both, and the attempt means the item is the wrong type for the work it
  describes.
- Don't tick an acceptance criterion you haven't verified.
- **Don't call the BugDesk API, and don't ask the user to start the server.**
  Not to read a name, not to check the roster, not to save an item. It is
  optional tooling for the human, not a dependency of the file format — and an
  answer from a server pointed at another project is worse than no answer. The
  only call allowed is the read in *Record types*, after checking its `path`.
- **Don't file an item of a retired type**, nor move one into a status its type
  does not list, nor write a resolution its status does not allow.
