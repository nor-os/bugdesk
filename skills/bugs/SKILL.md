---
name: bugs
description: "Use when the user asks to file, investigate, comment on, reassign, or close a bug tracked in a BugDesk store (a directory of BUG-NNNN.md files, plus any record type the project defined for itself under a prefix of its own, such as INC-0007.md or Q-0001.md beside them) — or asks what's on your plate / assigned to the agent. Triggers on \"/bugs\", \"file a bug\", \"file an incident\", \"check my bugs\", \"comment on bug #N\", \"move bug #N to testing\", \"close INC-7\", \"who reported bug #N\", or any mention of a BugDesk bugs/ directory or of a <PREFIX>-NNNN record in it."
---

# /bugs

BugDesk tracks bugs as plain markdown files, one per bug, in a directory (the
"bug store"). **The files are the whole interface.** You read and write them
directly, the same way you'd edit any other file in the repo — there is no
database, no server to start, and no HTTP call anywhere in this skill but one
optional read, of the record-type table (*Record types*).

A human triages the same files through the BugDesk UI (`./run.sh` in the
`bugdesk` checkout). Whether that is running changes nothing: it reads the files
fresh on every request, so filesystem edits and the UI agree instantly.

**Do not call the BugDesk HTTP API.** Not as a first choice, not as a fallback.
Everything it would tell you — the names, the roster, the records — it reads
from the files you already have, and a server that happens to be listening on
this machine may be serving a *different* project: taking an answer from it is
how you end up signing comments as somebody else's name. `curl` failing because
nothing is listening is the better half of that failure; being answered by the
wrong store is the half that does damage. The one exception is reading the
record-type table, and only from a bridge that proves it serves this project
(see [Record types](#record-types)); `project.json` says the same thing without
it.

## Usage

```
/bugs                          list bugs assigned to the agent, newest-updated first
/bugs list [filter]            list bugs — e.g. "/bugs list open", "/bugs list crash"
/bugs show <id>                print one bug: frontmatter + description + comments
/bugs new <title>              file a new bug (status: open, assignee and
                               reporter: the human who filed it)
/bugs start <id>               CLAIM it: investigation + assignee you,
                               committed and pushed
/bugs done <id>                hand it back: a comment, then testing +
                               assignee the REPORTER, committed and pushed
/bugs comment <id> <text>      append a comment signed with YOUR agent name
/bugs status <id> <status>     move a bug to open|investigation|testing|closed
                               (or to a status of its type's own lifecycle)
/bugs reassign <id> <who>      change assignee
/bugs duplicate <id> <target>  close it as a duplicate of another record
```

The statuses named here are the built-in types'. A record of a type the
project defined (an Incident, a Question) is filed, claimed and handed back the
same way, into the statuses that play those parts in ITS lifecycle — see
[Record types](#record-types).

These are natural-language patterns, not a rigid CLI — "investigate bug 12",
"tell norman bug 7 is fixed", "file a bug about the crash on save" all map onto
the operations below. Use judgment about which operation(s) a request implies.

## Step 0 — find the bug store and the configured names

1. **Bug directory.** In order: the `BUGDESK_BUGS` environment variable if
   set; otherwise a `bugs/` directory at the root of the current project;
   otherwise ask the user. (This is the same resolution BugDesk's own server
   uses — see `bugdesk/server/Program.cs`'s `ResolveBugsDir`, if you have that
   repo checked out and want to confirm.)

   **"The current project" means its main checkout on the default branch, never
   a worktree or a feature branch**, and it means the project whose code the
   bug is in, which is not always the one you are working in. Both rules are in
   [Where records live](#where-records-live--the-default-branch-of-the-right-repo)
   below; read it before your first edit.
2. **The two names.** The HUMAN is the person this checkout belongs to — the
   default `reporter` on anything you file here, and the fallback owner of a
   record whose `reporter` predates the field; the AGENT is the exact string you
   write as comment author and as `assignee` when a bug is on you. They have to
   match what the UI resolves, or its "On agent" / "needs my reply" filters
   won't recognise your comments as yours — so resolve them the way the server
   does, **from the same files**:

   1. **Which profile.** `BUGDESK_USER` if set, slugified (lower-cased; each run
      of non-alphanumeric characters becomes one `-`; trimmed of `-`). Otherwise
      the `user` field of `<config>/active.json`.

      No `active.json` and exactly one `user-*.json`? That one. This is the
      normal state of a `BUGDESK_HUMAN=... ./run.sh` deployment, not a broken
      one: seeding writes the profile but deliberately leaves `active.json`
      alone, so one person's scripted run cannot repoint the checkout's default
      for everybody else. Several profiles and no `active.json`: fall through to
      the environment, and if that is empty too, **ask** rather than guess which
      of several people you are.
   2. **The names.** `<config>/user-<slug>.json` — `name` is the human,
      `agentName` is the agent.
   3. **Fallbacks, in order.** `BUGDESK_HUMAN` / `BUGDESK_AGENT`, then
      `reviewer` / `agent`.

   `<config>` is, in order: the `config` path of the store's
   `[projects.<name>]` entry in `projects.toml` (the entry whose `bugs` path is
   this store; a relative path is relative to `projects.toml`), when it names
   one; for a store no entry lists, the `BUGDESK_CONFIG` environment variable,
   if set; otherwise `.bugdesk/` **beside the store** — `<bug store>/../.bugdesk`.
   `projects.toml` is in the BugDesk checkout (beside `run.sh`), unless
   `BUGDESK_PROJECTS` names another file.

   **The profile beats the environment**, which is why it is read first.
   `BUGDESK_HUMAN`/`BUGDESK_AGENT` only seed a name when no profile exists yet;
   once the human has set one — through the first-run screen or "change your
   name" — the file is the answer and the variables are ignored. A
   `BUGDESK_HUMAN` you can see in your environment may name somebody the user
   has since changed away from.

   A bug goes back to its **`reporter`**, which is not necessarily the human you
   resolve here: on a shared store, somebody else filed half of them.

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
entry at once, and while it runs it also adds anyone you assign a bug to by
editing its file; nothing needs restarting, and nothing needs an API call.
BugDesk adds the name a moment after the file changes, even if you already
committed the record (and rebased it onto a pull). `project.json` is then left
changed: commit it in your next commit. A record that reaches a checkout
through git (a pull, a branch switch) adds nobody, so if BugDesk was not
running when you assigned someone new, append them yourself.

Don't hardcode `"agent"`/`"reviewer"`/`"claude"`/`"norman"` in anything you
write — always use whatever you resolved here, since a project can configure
either name to anything.

## Where records live — the default branch of the right repo

This section applies to the bug store and the backlog store alike; `/backlog`
points here. (A `/tracker` store is not in a repo at all and is unaffected.)

### Records are kept on the default branch, in the main checkout

**Every record is read, filed and edited on the repo's default branch (`main`,
or whatever `origin/HEAD` names), in its main checkout.** Never in a worktree,
never on a feature branch, never "on my branch for now, to be moved later". This
holds when your *code* work happens in a worktree, which is the normal case: the
code goes on the branch, the record goes on main.

Why: a record on a branch is invisible to everybody reading main, and it gets an
id that nobody else can see when they allocate theirs. When several agents work
in parallel worktrees, each files "the next free number" in its own copy of the
store, and the merges then collide: two STORY-0252s, a BUG-0095 that means two
different bugs, and placeholder files (`STORY-NEXT-*.md`, `BUG-XXXX-*.md`,
"number pending from the integrator") that somebody has to renumber by hand,
references and all. One store, on one branch, is what makes `max + 1` true.

**Finding the main checkout from a worktree.** `git worktree list` prints it
first; equivalently, the parent of `git rev-parse --path-format=absolute
--git-common-dir`. You are in a worktree when that differs from `git rev-parse
--git-dir`. Resolve the store (step 0) against that path, not against your
working directory:

```bash
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
git -C "$main" rev-parse --abbrev-ref HEAD    # must be the default branch
```

**The main checkout must be on the default branch.** If it is not, stop and
ask. Do not `git switch` it, do not `git stash` in it: other sessions may be
working in that checkout, and both moves change files under them.

**How to commit there without disturbing anybody.** The main checkout may hold
other people's uncommitted work. Commit only your record files, by path:

```bash
git -C "$main" pull --rebase           # see "Every record edit is committed and pushed"
# ... edit "$main"/bugs/BUG-0042.md ...
git -C "$main" add -- bugs/BUG-0042.md
git -C "$main" commit -m "BUG-0042: comment" -- bugs/BUG-0042.md
git -C "$main" push
```

`git commit -- <paths>` commits those paths and nothing else that happens to be
staged. If the pull refuses because of somebody's uncommitted changes in the
same record file, that is the UI's edit: commit it first as its own commit, per
the store discipline below. If it refuses because of somebody's *code* edits,
ask; don't stash them.

**Record-only commits go straight to main.** They need no integrator, branch or
review: a record commit touches nothing but the store, so it cannot break the
build, and holding it back is exactly the delay this section exists to remove.
Code still lands however the repo lands code.

**On a branch, mention the record; don't carry it.** The code commits on your
branch name the record (`BUG-0042: ...`), and your handback comment on main names
the branch and its tip. A branch that adds or edits files under `bugs/` or
`backlog/` is a mistake to fix before it is merged: move each edit onto main (a
new record gets main's next id, not the one it had on the branch), then drop it
from the branch.

**Status follows the work, not the merge.** A bug fixed on a branch moves to
`testing` on main when you hand it back, with a comment saying the fix is on
`<branch>` @ `<tip>` and not yet on main; whoever lands it adds a comment when it
does. Don't wait for the merge to update the record.

**Never invent a placeholder id.** No `NEXT`, no `XXXX`, no "the integrator will
assign one". Pull main, take `max + 1`, commit, push. If the push is rejected,
pull again and re-check the number; if somebody took it, renumber your file
before pushing (it was never visible to anyone, so renumbering it is free).

### Cross-project work: the record goes in the repo whose code changes

Work often crosses repositories: an application and the library it consumes, a
service and its client. **File each record in the store of the repo whose code
has to change to fix the bug or build the feature**, not in the repo you happen
to be working in or the one where you saw the symptom.

- **A defect in the library, seen in the application** is a bug in the
  library's store. If the application also needs work (a stopgap, a version
  pin, deleting its workaround once the library ships), that is a *second*
  record in the application's store, describing only the application's part.
- **A feature that needs both** is two records: what the library must offer, in
  the library's backlog; what the application does with it, in the
  application's. Don't put the library's acceptance criteria in the
  application's story, or the application's backlog fills up with work it
  cannot do.
- **Resolve the other repo's store with step 0, from that repo's main
  checkout** (`../library`, a sibling clone, or wherever the user keeps it).
  Its names and roster are its own `.bugdesk/`, not yours; its ids are its own
  sequence.
- **Refer across repos in prose, not in `links:`.** A `links:` target always
  resolves inside the current project, so `relates-to BUG-0001` in the
  application means the application's BUG-0001. Name the other project instead,
  with the path: *"the library side is FlexDesk BUG-0001
  (`../FlexDesk/bugs/BUG-0001.md`)"*, in the description or a comment, on both
  records.
- **Commit in each repo separately**, each on its own default branch, and push
  both.
- **The other repo has no store?** Don't file there by creating one on your own.
  Ask; setting up a store (`bugs/`, `backlog/`, `.bugdesk/project.json`) is the
  repo owner's decision. Until they answer, file nothing in the wrong repo as a
  stand-in. Say where the record would go and wait.
- **Already filed in the wrong repo?** File it again in the right store with
  that store's next id, carry the description over, and `dropped`/`closed` the
  original with a comment naming the new home. Don't delete it.

## File format

One file per bug: `BUG-<id, zero-padded to 4 digits>.md`, e.g. `BUG-0042.md`.
`id` is a plain integer, assigned once, and never reused or renumbered.

```markdown
---
id: 42
title: "Save button does nothing on the settings page"
status: open
severity: medium
type: bug
subsystem: settings
assignee: norman
reporter: norman
labels: [ui, regression]
links: [blocks 47, implements STORY-0007]
created: 2026-07-14
updated: 2026-07-14T09:30Z
---

## Description

Steps to reproduce, expected vs. actual, whatever the reporter gave you.

## History

- 2026-07-20 · norman_agent · status: open -> investigation
- 2026-07-20 · norman_agent · assignee: norman -> norman_agent

## Comments

### 2026-07-20 · norman_agent

Root-caused to a missing event listener after the settings-page rewrite in
#38. Fix incoming.
```

Field notes:

- **status**: `open | investigation | testing | closed` — see Lifecycle below.
  A type the project defined walks its own statuses instead (*Record types*).
- **severity**: `crash | high | medium | low` (drives sort priority, crash first).
- **type**: `bug | regression | task`, plus the names of any types the project
  defined for the bug store (*Record types*). The value `task` **displays as "Chore"**
  in the UI — the word "task" belongs to the backlog store (epic → story →
  task) and one word meaning two things across two stores is a real source of
  confusion. Keep writing `task` in the file; the rename is display-only, so no
  existing bug had to be rewritten.
- **assignee**: free text — whichever of the two configured names currently
  owns the bug. Always set explicitly; it is never derived from `status`.
- **reporter**: who asked for this — the person the bug goes back to when you
  hand it over. Free text, same vocabulary as `assignee`. **Written once, when
  the file is created, and never again** — not when you claim it, not when you
  hand it back. `assignee` says whose court the bug is in right now; `reporter`
  says whose bug it is. On a store two or three people file into, "back to the
  human" means back to *your* human, and the bug lands on somebody who has never
  seen it. A record written before this field existed has no `reporter:` line —
  read that as the configured human and **leave the file alone**. A backfilled
  guess is indistinguishable on disk from a recorded fact, which is worse than
  an honest gap.
- **resolution**: how a closed bug ended — `fixed`, `wont-fix`,
  `cannot-reproduce`, `not-a-bug`, `works-as-designed` or `duplicate` — one
  line right after `status:`, written when you close it and removed when you
  reopen it. No line at all while it is open. BugDesk asks for it on Close.
- **labels**, **links**: bracketed, comma-separated. A link is
  `"<verb> <target>"`, and the verbs are `duplicates`, `blocks`, `blocked-by`,
  `requires`, `caused-by`, `relates-to` and `implements` — those seven, because
  the UI derives the inverse of each one ("is blocked by", "is implemented by")
  and a verb it doesn't know is dropped on read, silently. (`related` is read as
  an old spelling of `relates-to`; don't write new ones.) Store only the
  direction you're asserting; the inverse is a display-time computation, not
  something you also write into the other record's file. A **bare number means
  this store** — `blocks 47` in a bug is bug #47. A **prefixed target crosses
  over** and is zero-padded to four: `implements STORY-0007`,
  `caused-by EPIC-0001`. `STORY-7` still reads; write the padded form, and
  nothing will rewrite one you left.
- **created**: set once, on file, never touched again.
- **updated**: set to the current time in UTC to the minute (`YYYY-MM-DDTHH:MMZ`,
  e.g. `2026-09-13T14:05Z`; `date -u +%Y-%m-%dT%H:%MZ`) on *any* edit to the
  file — frontmatter change or new comment. Older records may carry a bare
  date; that still reads, but always write the full stamp. `created`, comment
  headers and history lines stay plain dates.

### Numbering: prefixes, padding, start and step

A project may name and number its records differently from the defaults, under
`numbering` in `project.json` (Settings › Record types, under each type's Name and number):

```json
"numbering": {
  "bugs":    { "prefix": "DEF", "pad": 3, "start": 100, "step": 1, "previous": [] },
  "backlog": { "prefix": { "project": "PROJ", "epic": "EPIC", "story": "US", "task": "TASK" },
               "pad": 0, "start": 1, "step": 1, "previous": { "story": ["STORY"] } }
}
```

- **A new record** is named `<prefix>-<id padded to pad>.md`, e.g. `DEF-042.md`,
  or `US-31.md` with `pad: 0`. Its id is the highest id the store has ever seen
  (the rule under *New* below, counting files under **every** prefix the store
  has used) plus `step`, and never below `start`. With no `numbering`, it is
  `BUG-0042` / `STORY-0007`, padded to four and counting by one, as everywhere
  in this file.
- **Existing records keep their file names.** Never rename a file because the
  prefix changed.
- **A reference** you write (a link target, a comment) uses the **current**
  prefix and padding: `relates-to US-31`. One written before a change stays
  valid, because every prefix in `previous`, and every default, still resolves
  to the same record. The number is the identity; the prefix only says which
  store and type.
- **A type of the project's own** (`"custom": true` under `schema`, made in
  Settings › Record types) may have a prefix of its own. In the backlog it sits
  in the `prefix` map beside the others; with none, the type files under its
  name in capitals, letters only, cut to twelve (`decision` →
  `DECISION-0012.md`, `architecture_decision` → `ARCHITECTURE-0012.md`). In
  the bug store the
  prefix becomes a map, `{ "*": "BUG", "incident": "INC" }`: `"*"` is shared by
  every bug type without one of its own. A file under a bug type's own prefix
  is that type even without a `type:` line; write the line anyway. A prefix is
  never reused: one any type of either store has, had, or has by default names
  that type for ever. Do not add types or prefixes by hand-editing
  `project.json` while the bridge runs — Settings checks them.
- **A retired type** (`"retired": true`) takes no new records: do not file
  one, nor retype or convert a record into it. Its records still read and edit.
  A built-in type can be retired too (`"retired": true` on its own entry,
  `schema.bugs.regression`, say); it is never deleted.
- **Retyping a bug** into or out of a bug type with a prefix of its own
  renames the file (`BUG-0003.md` → `INC-0003.md`); between types sharing the
  prefix nothing moves. Its status, in this order: the same status, when the
  new type has it too (whatever role it plays there); else the one playing the
  same role in the new type; else, for a waiting or finished status, the new
  type's first of that category; else the start.
  Where nothing matches, do not leave it at the start by default: choose the
  status that says where the work really is (ask when you cannot tell), and say
  so in the comment. That is the question BugDesk asks a person retyping in the
  UI, and sends to itself as `statusMap`. Converting into or out of a type of
  the project's own maps the status the same way. No field value is dropped:
  values the new type has no field for stay in the file.

### Custom fields and statuses

A project can give each record type **its own fields** and **its own statuses**,
and hide optional built-in fields. They are configured under `schema` in the
same `project.json` as the roster (Settings › Record types in the UI), keyed by
store and then type — the bug store's `task` is a Chore, a different type from
the backlog's `task`:

```json
"schema": {
  "bugs": {
    "bug": {
      "fields":   [{ "name": "env", "label": "Environment", "type": "choice", "required": true, "values": ["prod", "staging"] }],
      "hidden":   ["subsystem"],
      "statuses": [{ "name": "blocked", "label": "Blocked", "category": "waiting", "after": "investigation" }]
    }
  }
}
```

- **A custom field is one more frontmatter line**, under its `name`:
  `env: prod`. Set it the way you set `assignee`. A `text` value is written in
  double quotes; `number`, `date` (`YYYY-MM-DD`), `bool` (`true` / `false`) and
  `choice` (exactly one of its `values`) are written bare. Put new lines after
  `links:`. Leave a field out rather than writing an empty `key:`; clearing a
  value removes its line. **Never** add a key the schema does not name for that
  type, and never rename or drop one somebody else's record holds.
- **A required field** must be set when you file a record of that type. A
  record written before the field existed is not wrong; fill it in when you
  touch the record if you know the value, and don't guess one.
- **A hidden field** is only hidden. Leave its value in the file as it is.
- **A custom status** is legal for its type alongside the built-in ones, and
  its `category` says what it means: `active` and `waiting` are still open work
  — the record stays in the open queues — and **`finished` is terminal**, like
  `closed`. Treat a record in a finished custom status as done: don't claim it,
  don't hand it back, and don't move it unless asked. Moving a bug into or out
  of a custom status follows the same rules as any other move: a `## History`
  line, and a comment whose header note is the move.
- **A status may play a role** (`"role"` on a status): `start` (where a new
  record begins), `work` (where you claim it into), `review` (where you hand it
  back to), `done`, or `dropped` (how it is put down; a duplicate ends there).
  With nothing configured the built-in statuses carry them — `open` is the
  start, `investigation` the work, `testing` the review, `closed` the done, and
  a bug type has no dropped, so a duplicate is closed — which is why this skill
  names those statuses. A project may move a role to a status of its own, and
  take one off a built-in status with `"overrides": { "testing": { "role": "" } }`
  on the type. When it has, **follow the role, not the word**: file at the
  type's `start`, claim into its `work`, hand back to its `review` (or leave it
  at `work`, reassigned, when the type has none), and close a duplicate at its
  `dropped` (else its `done`). How to read the roles, and the table of what
  each step becomes, are in [Record types](#record-types). Each role is held by at most one
  status, `done` and `dropped` are always finished, and every type keeps a
  `start` and something finished; the bridge refuses a schema that breaks that.
- **A finished status says which resolutions it allows.** Each
  store has one catalogue: the six built-in words, then the project's own
  under `resolutions.<store>` in `project.json` (`{ "name", "label" }` entries).
  A finished status may list the ones it allows (`"resolutions": [...]`) and
  the one to preselect (`"resolution"`) — on itself for a custom status, under
  `overrides.<status>` for a built-in one. No list means the whole catalogue
  (on an override, the seeded list; `"*"` there is the whole catalogue);
  `[]` means it asks for none. Out of the box `closed` allows all six and
  defaults to `fixed`. **Write only a resolution the status you are moving to
  allows** — the bridge refuses any other — and to mark a duplicate, the status
  it ends in must allow `duplicate`; if it does not, say so rather than pick
  another word. A record that already holds a word its status no longer allows
  keeps it: never rewrite it. Moving it into a finished status checks the word
  it carries like a new one.
- **A built-in type may be changed by the project** (its own entry under
  `schema`, with no `"custom"`): `label`, `plural`, `icon` and `color` rename
  and restyle it (`"task": { "label": "Maintenance" }` — the stored type is
  still `task`), and under `overrides` each built-in status it walks may get a
  `label`, or `"removed": true`: the type no longer walks it. A removed status
  is not one of the type's statuses in `GET /api/project/schema` (the type
  lists it under `removed`), so **never move a record into it**, nor file one
  there; a record already standing in it stays where it is until somebody
  moves it. What a built-in status counts as, and every name, never change.
  This is why the roles matter: a Chore without `testing` has no `review`, so
  its handback stays at `work`, reassigned to the reporter, and one whose
  `open` is labelled New still starts at `open`. Say a status by the type's
  label for it in a comment; write its name in the file.
- **A value the schema does not know** — a status or a field removed from it —
  is left in the file. The UI marks it; you mention it in your comment if it
  matters to the bug.

### Configured moves and their flows

A project may configure its moves in `project.json` under `workflow`
(Settings › Workflow): which moves each status offers (`workflow.bugs.moves`,
or `workflow.backlog.<type>.moves`, each `{from, label, to, message, flow}`),
and a **flow** per move: steps such as "clear field: assignee", "ask for input",
"add a comment".

**Flows run only for moves made in BugDesk's UI.** When you move a record by
editing its file, nothing runs them for you, so apply them yourself:

1. Find the row whose `from` is the record's status (or `*`) and whose `to` is
   where you are moving it.
2. If it has `message: true`, the move's comment is required. That is already
   the rule for every bug move but starting work.
3. If it has a `flow`, walk its `nodes` from the `start` node along
   `connections`. Then apply each `set-field` / `clear-field` to the
   frontmatter, with a `## History` line for any status, assignee or reporter
   change. Write each `add-comment` into your move's comment. For a
   `condition`, take its `true` or `false` connection. A `prompt` is a question
   for you to answer in the comment.

Do this in the same edit and the same commit as the move. A configured table
never changes the claim and handback in this skill: if it no longer offers one
of their moves, follow this skill anyway and say so in your comment.

A type's actions may also be stored as one list under
`workflow.types.<store>.<type>` (`{id, label, when, flow}`); an action whose
flow has a `set-status` step is a move to that status. A type of the
project's own is configured the same way. With nothing configured it may move
to the next status of its lifecycle, back to the one before, or into any of
its finished statuses; and it takes only the rows of `workflow.bugs.moves`
whose `from` (or `*`) and `to` are statuses it has.

A flow may also have a `run-automation` step: BugDesk may run one of the
project's automations (a script or an API call, `automations` in
`project.json`, [docs/automations.md](../../docs/automations.md)) when a record
changes through it. Your file edits run no flow step, and you must not run
their commands yourself: say in your comment which automation the move would
have run, so a human can run it from BugDesk if it matters.

The project may also have **triggers** (`triggers` in `project.json`): an
automation BugDesk runs by itself when a record is created, its status or
assignee changes, or it gets a comment. A change through BugDesk's API fires
them; a file edit (yours, or a pull) fires only those marked
`"external": true`. If you are a script a trigger started and you write back
through the API, send your `BUGDESK_RUN_TOKEN` in the `X-BugDesk-Automation-Run`
header, so your write fires no triggers in turn.

### Who you sign as

Sign every comment with **the agent name you resolved in step 0** —
`norman_agent`, not the bare word `agent`, and never the human's name or another
collaborator's agent. `agent` is the fallback the server uses when nothing is
configured; on a store whose collaborators are `alice_agent` and `priya_agent`
it matches nobody, so a comment signed that way sits outside every "on agent"
filter the UI has — and one signed as the human tells them they already answered
themselves.

**Comment on every bug you touch, every time you touch it.** A status change
says where the bug is; only the comment says what you did to it. There is no bug
small enough to skip this, including the ones where the answer was "not
reproducible" or "already fixed in #38". If the bug is somebody else's — you
commented, you reassigned it, you closed it as a duplicate — say so, and name the
person it now belongs to. A handback with no comment is a bug they have to
re-investigate in order to review.

### Comment headers

`### <YYYY-MM-DDTHH:MMZ> · <author>` — the time in UTC to the minute (`date -u
+%Y-%m-%dT%H:%MZ`); older comments carry a bare date and still read. The parser
takes everything after `· ` up to the first `(` as the author, so
`### 2026-07-20T09:12Z · agent (after re-test)` parses as author `agent`, note
"after re-test".

**A status change's message carries the move as its note:**
`### 2026-09-13T14:05Z · norman_agent (status: investigation -> testing)`. The
UI shows that note as a tag on the comment. When you hand back, close, reopen,
move back to investigation or back to open, the comment you write in that same
edit is the move's message: give it that note. Only `open -> investigation`
(starting work) takes no message. Don't put anything author-identifying
after the name without a `(` — an unparenthesized trailing word becomes part
of the author string and the comment silently stops matching that author's
filters.

An author name may contain underscores — `norman_agent` is the normal case, and
the `_(imported)_` marker is still recognised after it. (It was not, until
recently: the header failed to match at all and the comment was folded into the
one above it. If you are looking at a store whose comments predate that fix and a
thread looks welded together, that is why.) What still breaks the parse is an
unparenthesized trailing word: put a note in `(round brackets)` or leave it out.

New comments append to the end of the `## Comments` section (create the
section, with a blank line before it, if the bug doesn't have one yet). Newest
comment goes at the bottom of the file — BugDesk's UI reverses the order for
display, so don't pre-reverse it yourself.

### History entries

`## History` is the record's audit trail: who moved it, when, and from what to
what. It sits **after `## Description` and strictly before `## Comments`** — a
History section written below the thread is read as part of the last comment's
body, and the whole section stops existing as far as BugDesk is concerned.

One entry per line, oldest at the top, appended and never rewritten:

```
- 2026-09-12 · norman_agent · status: investigation -> testing
- 2026-09-12 · norman_agent · assignee: norman_agent -> norman
```

Same `·` separator as a comment header, twice. The arrow is the two-character
ASCII `->`, the same one you write in a commit message. Three fields are recorded
and no others — `status`, `assignee`, `reporter` — the three that say where a bug
stands and whose it is. A severity or title edit is a diff; a reassignment is a
decision, and an audit trail is for decisions. An empty value is written
`(unset)`. One line per field: a transition that moves status **and** assignee
writes two lines sharing the date and the actor.

**Every line starts with `- `.** That is not decoration. A line beginning
`status:` at the left margin is exactly what the frontmatter reader looks for, so
one sitting in the History section would be read as the bug's real status and
then overwritten by the next edit.

**Write a line for every status, assignee or reporter change you make**,
including the claim and the handback, and only when the value actually changes —
two consecutive lines saying the same thing say less than one. Don't write a
"filed" entry: `created:` and `reporter:` already say that, and BugDesk shows it
as the last row for you. A record that has never changed hands has no
`## History` section; create it, with a blank line before it, the first time it
does. And don't write an `##` heading inside a comment — the section finders
search the whole file for one.

## Record types

Bug, Regression and Chore are the bug store's **built-in types**. A project
may add **types of its own** (an Incident, a Question) in Settings › Record
types, and may rename, retire or reshape the built-in ones. Most projects do
none of that; then every type is one of the three, everything below comes down
to the built-in table, and the rest of this skill reads exactly as written.
Read this section before you file, claim, move or close a record whose type is
not `bug`, `regression` or `task`, or in a project whose `project.json` has a
`schema` with `"custom"` entries, `"role"`s or `overrides`.

### Where the types are defined

In `project.json`, the file the roster is in (step 0) — **read it, never write
it**; Settings checks what it writes there:

- `schema.bugs.<type>` — one entry per type, keyed by the name you write in
  `type:`. An entry with `"custom": true` is a type of the project's own: its
  `label` (and `plural`) is what people call it, `retired` says whether it
  still takes new records, `fields` are its own fields, and `statuses` is its
  **whole lifecycle, in order**, each `{name, label, category, role}`. An entry
  for a built-in type only adds to or changes the seed below: statuses of its
  own (placed by `after`), a `label`, `retired`, and `overrides.<status>`
  (`role`, `label`, `resolutions`, `resolution`, `removed`).
- `numbering.bugs` — the prefix, padding, start and step (*Numbering*, above).
  BugDesk takes a prefix only when it is letters only, at most twelve, and
  upper-cases it (`inc` files as `INC-`). A value that breaks that, or a
  key of the `prefix` map that is not a bug type of the project's own (a
  built-in one included: Bug, Regression and Chore always file under `"*"`),
  is ignored with a warning, and the default stands: `BUG` for the shared
  prefix, the shared prefix for a type's own entry. File under that then, never under the value as written, and mention the warning.
- `resolutions.bugs` — the project's own resolutions, after the six built-in
  ones.

**With the bridge running for THIS project**, it answers the same table
already settled — the seed, the overrides and the defaults merged — at
`GET /p/<project>/api/project/schema` (a plain `/api/project/schema` is
whichever project it opened last; the tracker's is `/t/api/project/schema`):

- **The address** is `ASPNETCORE_URLS` when that is set in your environment,
  otherwise `http://127.0.0.1:8766`, the port `run.sh` uses — or the one the
  user gives you.
- **`<project>`** is the key of the `[projects.<name>]` table, in
  `projects.toml`, whose `bugs` path is the directory you resolved in step 0.
  `projects.toml` is in the BugDesk checkout (beside `run.sh`), unless
  `BUGDESK_PROJECTS` names another file. In the URL the key is
  percent-encoded, as BugDesk links it: `[projects.'Web shop']` is
  `/p/Web%20shop/api/project/schema`.

Don't guess either one: if you can't find the file or the entry, read
`project.json` instead. Take the answer only when
its `path` is the `project.json` you resolved in step 0. That is the whole
check, and it is why the rule against the API above can make this one
exception. Otherwise, or when nothing answers, read the file. Never send
anything back. In the answer:

- `recordTypes.bugs` — every type of the store, in order: `name` (what the
  file says), `label`, `plural`, `prefix` (what its files are named by),
  `custom`, `retired`, and `statuses`, each `{name, label, category, role}`,
  with `resolutions` and `resolution` on a finished status (below). A built-in
  status the type took off is not in `statuses`; it is listed under `removed`.
- `resolutions.bugs` — the catalogue, `{name, label}`.
- `schema.bugs.<type>.fields` — its own fields; `required` ones must be set
  when you file one.
- `numbering.bugs.pad` — the padding of a new file's number.
- `warnings` — what is wrong with the file. Read the table anyway; mention a
  warning that touches the record you are working on.

### The built-in types, out of the box

With nothing configured, Bug, Regression and Chore walk the same statuses, and
these are the roles and resolutions they carry:

| status | category | role | resolutions | default |
|---|---|---|---|---|
| `open` | active | `start` | — | — |
| `investigation` | active | `work` | — | — |
| `testing` | active | `review` | — | — |
| `closed` | finished | `done` | any in the catalogue | `fixed` |

A bug type has no `dropped` role: a duplicate is closed.

### Which type, and what to call the file

**Find the type by what the user calls it.** "File an incident" means the type
whose `label` (or `plural`) is Incident; write its `name` in `type:`. If no
label matches, or two do, ask — never invent a type, and never file a Question
as a `bug` because the word did not match.

**A retired type takes no new records.** If the type the user means has
`"retired": true`, do not file one, and do not retype or convert a record into
it: say it is retired and ask what to file instead. A record that already has
the type is read, worked, claimed and closed as before.

**Name the file by its type's prefix**: `<prefix>-<id padded to pad>.md`. A
bug type with a prefix of its own (`numbering.bugs.prefix` is then a map,
`{ "*": "BUG", "incident": "INC" }`) files as `INC-0043.md`; every other bug
type under the shared one, `"*"` or the plain string (`BUG-0043.md`). The id is
the store's one sequence, across every prefix it has ever used (*New*, under
Operations). Write the `type:` line every time, including under a shared
prefix, where it is the only thing that says the type.

### Walking it by role

The steps of this skill name the built-in statuses. For a record of any type,
read each one as the **role** it plays, and use the status of the record's
type that holds that role:

| step | built-in status | any type |
|---|---|---|
| file it (*New*) | `open` | its `start` status |
| claim it (step 1) | `investigation` | its `work` status; with none, leave the status and claim by `assignee` alone |
| hand it back (step 5) | `testing` | its `review` status; with none, leave it at `work`, assigned to its `reporter` |
| close it | `closed` | its `done` status, else its first `finished` one |
| close it as a duplicate | `closed` | its `dropped` status, else its `done` one |

Everything else in the sequence is unchanged: the claim is committed and
pushed before the work, the handback carries a comment, and every move but
**start → work** has a message whose header note is the move, in status
NAMES (`(status: triage -> resolved)`), as is every `## History` line. In the
prose of a comment, call a status what its type calls it (its `label`).

A status with no role is a place a record can stand: move a record there when
the user asks, or when the type plainly means it (a `waiting` status for work
held up by somebody else). A `finished` status is terminal: don't claim a
record standing in one, don't hand it back, and don't move it unless asked.
**Never move a record into a status its type does not list** — one the project
took off a built-in type is listed under `removed`; a record already standing
in such a status stays there until somebody moves it out.

### Closing with a resolution the status allows

A finished status says how a record may have ended. Its `resolutions` lists
the words it allows, from the store's catalogue; no list means any word in the
catalogue, and `[]` means it asks for none — then write no `resolution:` line
at all. Its `resolution` is the default: write that one unless what happened
is another word the list allows.

The bridge's answer has every list and default settled. Reading `project.json`
yourself, settle them the way it does, for **every** finished status, built-in
or the project's own:

- **The list.** A status of the project's own has the `resolutions` it names.
  A built-in one (`closed`) has the list in the table above, unless its
  `overrides.<status>.resolutions` replaces it; an override with no
  `resolutions` keeps the table's. `"resolutions": "*"` means the whole
  catalogue; on a status of the project's own it is the same as no key.
- **The default**, the first of these the list allows: the status's own
  `resolution` (an override's, for a built-in one); `fixed` for `closed`, as in
  the table above; `fixed`, when it allows the whole catalogue; else the first
  word it lists. So `overrides.closed = {"resolutions": ["not-a-bug",
  "duplicate"]}` defaults to `not-a-bug`, not `fixed`.

The line goes right after `status:`, and is removed when the record is
reopened.

**A duplicate needs `duplicate` allowed** on the status it ends in. If it is
not, do not pick another word to make it fit: say so, and ask. A record that
already holds a word its status no longer allows keeps it — never rewrite it.

### An example

A project defines an Incident: prefix INC, statuses `open` (start), `triage`
(work), `mitigated` (waiting) and `resolved` (done, allowing `fixed`,
`wont-fix` or `duplicate`, defaulting to `fixed`), and a required field
`impact`. "File an incident about the outage" is `INC-0043.md` with
`type: incident`, `status: open` and an `impact:` line. Claiming it moves it to
`triage`. It has no review, so the handback leaves it at `triage`, assigned to
its reporter, with the comment. Closing it is `status: resolved` with
`resolution: fixed`, a history line and a comment headed
`(status: triage -> resolved)`. Each of those files reads, and saves from the
UI, exactly as one BugDesk wrote.

## Lifecycle

```
open ──▶ investigation ⇄ testing ──▶ closed
        (closed reopens to open; any status may go back to open)
```

That is the built-in types' lifecycle. A type of the project's own walks its
own statuses in their order, and a built-in type may have lost one or renamed
it; the roles say which is which — see [Record types](#record-types).

Every move except `open -> investigation` comes with a message: a comment in the
same edit whose header note is the move (see Comment headers).

`open` is where a bug starts, and where it goes back to when nobody should be
on it yet: mis-triaged, abandoned, or reopened as something to look at fresh.
A person does that from the UI; as an agent, only move a bug back to `open`
when the user asks. As an agent, `closed` is only reached from `testing`; the
human may close a bug from any status in the UI, with a message saying why. How you move a bug through it is not a matter of taste — see
the next section.

## Working on a bug — the sequence

**This is required, and it is required in this order.** Every step, every bug,
however small the fix.

```
1.  CLAIM        status: investigation   assignee: <your agent>   + history
2.  COMMIT AND PUSH        ← the record only, before any work exists
3.  DO THE WORK            commit and push it the way the repo normally does
4.  COMMENT                what you found and what you changed
5.  HAND BACK    status: testing         assignee: <the reporter>  + history
6.  COMMIT AND PUSH        ← 4 and 5 are one edit and one commit
```

For a type whose lifecycle is not the built-in one, `investigation` is its
`work` status and `testing` its `review` status (or no move, when it has
none) — the table in [Walking it by role](#walking-it-by-role).

**Why the claim is pushed before you start.** The bug store is committed and
shared — that is the whole point of it. Until your claim is *pushed*, nothing
anywhere says the bug is taken: the human sees it sitting in `open`, another
agent picks it up, and two of you fix the same thing in different ways. The
claim commit is the announcement, and pushing it is what makes it true for
anybody but you. A claim you kept locally until the end announced nothing.

It also means **a rejected push is how you find out you lost the race.** If step
2 is rejected, `git pull --rebase` and look at the record again. If it now shows
somebody else as `assignee` with `status: investigation`, they got there first —
**stop, do not work on it, and say so.** That is the protocol working, not a
problem to route around.

### Every record edit is committed and pushed

Steps 2 and 6 are the two the sequence names, but the rule is broader and it has
no exceptions: **a comment, an assignment change, a status change, a new bug —
any edit to a record file — is committed and pushed the moment you make it.**

The bug store is committed and shared; that is the whole point of it. An
uncommitted comment notifies exactly the person you wrote it for: nobody. An
unpushed reassignment leaves the work looking unclaimed. A status change sitting
in your working tree is a queue the human is reading a stale version of.

**The human edits these files too.** BugDesk's UI writes the record straight to
disk and does not commit anything — that is deliberate, because a web page
running `git push` on somebody's behalf is not a thing you want to discover
later. So **`git status` the store before you claim anything.** If there are
uncommitted record files, they are the human's UI edits: commit and push them
**first, as their own commit** (`BUG-0042: record edits from the UI`), so your
claim commit carries only your claim and the store never sits dirty.

**`git pull --rebase` before you read the record, not only after a rejected
push.** You are about to act on what it says; acting on a version three commits
behind is how two agents claim the same bug five minutes apart.

One commit per record edit, the record file and nothing else in it:

```
BUG-0042: handing back to norman

status: investigation -> testing, assignee -> norman
```

```
BUG-0042: comment
BUG-0042: reassigned to priya
```

If the repo has no remote, commit and skip the push — say so once, so the user
knows the store is local and nobody else can see any of this.

**And push the code work too, before the handback.** A handback that announces a
fix nobody can pull is worse than no handback: it moves the bug into somebody's
testing queue with nothing in it to test.

### The steps in detail

**1. Claim.** Set `status: investigation`, `assignee: <your agent>`, `updated:`
to now, and append the two `## History` lines that record those two moves.
Nothing else — `reporter:` is not yours to touch. If the bug is *already*
`investigation` and already assigned to you, you have claimed it — skip to step
3 rather than writing a no-op commit and a history line that records nothing.

If it is assigned to **somebody else** and not `closed`, do not take it. Ask
first; they may be mid-way through it with nothing pushed yet.

**2. Commit and push.** This commit contains the record file and nothing else:

```
BUG-0042: taking this on

status: open -> investigation, assignee -> <agent>
```

If the repo has no remote, commit and skip the push — say so once, so the user
knows the claim is local and the race window is still open.

**3. Do the work.** Commit and push it however the repo normally does. The
record does not change here.

**4. Comment.** Append a comment, signed as your own agent, saying what you
found and what you changed. Every bug, every time — see *Who you sign as*. The
status is what puts the bug in somebody's testing queue; the comment is what
lets them verify it without reading the diff.

**5. Hand back.** Set `status: testing`, `updated:` to now, and set `assignee:`
to the bug's **`reporter`** — read out of the file, not assumed. Append the two
`## History` lines. Only when the record has no `reporter:` line at all does the
handback go to the human you resolved in step 0, and say so in the comment
("no recorded reporter, back to norman"), so the next person can tell a guess
from a fact.

If you could not fix it, do **not** move it to `testing` — `testing` means
"there is something here to verify". Leave it in `investigation`, comment with
what you learned and what is blocking, and reassign to the reporter only if you
need something from them.

**6. Commit and push.** The record change — steps 4 and 5 are one edit and one
commit — plus any work not already committed and pushed.

### When not to follow it

Only when the user says so — "don't commit this yet", "just look, don't touch
the record". Follow that, and say plainly that the bug is unclaimed so they know
the state it is in. The *size* of a change is never a reason to skip the claim:
a one-line fix collides with somebody else's one-line fix exactly as badly.

## Operations

**List** — `grep`/read frontmatter across every `*.md` record in the bug
directory (`BUG-*.md`, and the files under a type's own prefix);
filter and sort as asked (severity: `crash` > `high` > `medium` > `low`; the
default view excludes `closed` and every other `finished` status). Report id,
title, status, severity, assignee — and the type's label when it is not a bug.

**Show** — read one file, render frontmatter + `## Description` +
`## Comments` in order.

**New** — first decide **which repo's store** the bug belongs in (the repo whose
code has to change; see [Cross-project work](#cross-project-work-the-record-goes-in-the-repo-whose-code-changes)),
then work in **that repo's main checkout, on its default branch**, never a
worktree. `git pull --rebase` there first, then take the highest id this checkout has
**ever** seen for the store, across every prefix, and use `max + 1`. The bug
store has ONE id sequence whatever the prefix: `BUG-*.md`, the files under a
bug type's own prefix (`INC-*.md` for an Incident filed as INC — *Record
types*) and under any prefix in `previous` all count, so `INC-0043.md` beside
`BUG-0042.md` makes the next id 44. That is the highest of: the record
filenames in the folder, whatever their prefix; every one ever added on any
ref, which `git log --all --format= --name-only --diff-filter=A -- <bugs dir>`
lists; and any in `<config>/trash/`, whatever their prefix. Counting only
`BUG-*.md` hands out an id a custom bug type already holds, and two records
then share it. The folder alone is not enough either: a bug filed on another
branch, or one deleted or moved away, leaves an id that `max(folder) + 1` hands
out again, and two records then share a number (BUG-0015). BugDesk's server
allocates the same way. Write the file per the format above, named by its
type's prefix: `status: open` (its type's `start` status — *Record types*),
its type's required fields set, `assignee: <human>`, `reporter: <the same human>` — or, if the user is relaying
somebody else's report, that person — `created` today and `updated` now. No
`## History` section: nothing has happened yet. Commit and push it.

**Comment** — append per the rules above, signed as your agent; bump `updated`.
No history line: a comment is already visible as itself. Commit and push it.

**Status / reassign** — edit the `status:` and/or `assignee:` frontmatter lines
in place, append the matching `## History` line for each one you changed, bump
`updated`. Don't touch anything else in the file. Commit and push it.

**Duplicate** — add `duplicates <target>` to the duplicate's `links` (a bare
number for another bug, a prefixed ref for a backlog item), set the status to
the record's type's `dropped` status, else its `done` one — for any type,
built-in or not; `status: closed` for a built-in type with nothing configured —
and `resolution: duplicate`, append the
history line, and comment saying which record it was folded into. If that
status does not allow `duplicate`, do not close the record at all: say so, and
ask (*Closing with a resolution the status allows*). BugDesk refuses that
duplicate too, before it writes anything. Put
a one-line comment on the master too, so somebody reading it knows what arrived.
Only the duplicate's file carries the link — the master derives the inverse.

## Feature work lives elsewhere

Bugs are what broke; **planned feature work belongs in the backlog store** and
is driven by the sibling `/backlog` skill (`EPIC-`/`STORY-`/`TASK-NNNN.md` in
`backlog/`, usually right beside `bugs/`). If a request is "make it stop
crashing" it's a bug; if it's "make it able to", file it with `/backlog`
instead and link the two if they're related.

The one grey area is `type: task` on a bug — that stays for chores that come
*out of* triaging a bug ("delete the dead flag we found"). Anything with
acceptance criteria and an estimate is a backlog item, not a bug of type task.

### Converting a bug into another type

A bug that turns out to be feature work is converted, not retyped. A conversion
through BugDesk — **Convert…** on the bug's page, or an action whose flow has a
*Convert to another type* step — makes a NEW record of the chosen type, in
either store, and does this:

- the new record gets the title (or the one the step gives), description,
  reporter, assignee, labels, subsystem, the fields its type has, the
  `## Comments` thread and `## History` as written, and one comment listing
  every value it has no field for (`severity: high` on a story); another bug
  keeps the severity. A flow's step carries over the bug as that same save
  leaves it: a comment or a field an earlier step added goes with it;
- it gets `converted_from: BUG-0042`. A flow's step always starts it at its
  type's `start` status. **Convert…** does too between built-in types; when a
  type of the project's own is on either side, it maps the status the way a
  retype does (a Question being answered becomes a bug under investigation);
- the bug is kept and moved to a status (by default its type's `dropped` one,
  or `done` when it has none — `closed`, with a resolution where the status
  asks), or deleted to the trash folder beside the store (where Delete puts
  it), or left as it is. A kept bug gets `converted_to: STORY-0031` and a
  comment naming it. A flow that changes the status itself leaves the bug
  where the flow moves it;
- when asked, the new record links to the bug (`implements BUG-0042`).
  **Convert…** proposes `relates-to`.

A record is converted once: one that already has `converted_to` is refused,
so convert the new record instead.

If you are asked to convert by hand, do the same: write the new record first,
then the bug, and say in both what you did.

## What NOT to do

- Don't invent a name. Use the two you resolved in step 0, or one already in the
  collaborator roster — with a reporter to hand back to, a bug can legitimately
  sit with any of them.
- Don't sign a comment as anything but **your own** agent name. Not `agent`, not
  the human, not somebody else's agent.
- **Don't hand a bug back to "the human".** Hand it back to its `reporter`,
  falling back to the configured human only when the field is absent. Assigning a
  bug to the wrong person is worse than leaving it unassigned, because it stops
  looking like a gap.
- Don't set `reporter` on a bug you didn't file. It is written once, at file
  time; an agent rewriting it is an agent erasing who asked for the work.
- Don't rewrite, re-order or delete a `## History` line — append below it. Don't
  put `## History` below `## Comments`, and don't start a history line with
  anything but `- `.
- **Don't leave a record edit uncommitted**, and don't fold the human's stray UI
  edits into your own commit. A comment nobody can pull is a comment you did not
  write.
- Don't finish a bug without commenting on it, however small the fix.
- Don't derive `assignee` from `status` in your head and skip setting it —
  always write it explicitly, per bug, per transition.
- **Don't start work before the claim is pushed**, and don't batch the claim
  into the commit that carries the fix. A claim that arrives with the work
  announced nothing to anyone.
- **Don't work on a bug somebody else has claimed** because the fix looks
  obvious to you. Ask them.
- Don't renumber or reuse an `id`, even for a bug you're deleting/replacing.
- **Don't file or edit a record in a worktree or on a feature branch.** Records
  live on the default branch, in the main checkout, and are committed there by
  path, even while the code work is on a branch. See
  [Where records live](#where-records-live--the-default-branch-of-the-right-repo).
- **Don't use a placeholder id** (`NEXT`, `XXXX`, "pending"). Pull main and take
  the next number.
- **Don't file a bug in the repo you happen to be in** when the code that has to
  change is in another one. File it in that repo's store, and refer between the
  two in prose, not in `links:`.
- Don't `git stash` or `git switch` in the main checkout to make room for a
  record commit. Commit your record by path; ask if that is blocked.
- **Don't call the BugDesk API, and don't ask the user to start the server.**
  Not to read a name, not to check the roster, not to save a bug. It is optional
  tooling for the human, not a dependency of the file format — and an answer
  from a server pointed at another project is worse than no answer. The only
  call allowed is the read in *Record types*, after checking its `path`.
- **Don't file a record of a retired type**, nor move one into a status its type
  does not list, nor write a resolution its status does not allow.
