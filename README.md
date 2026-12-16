# BugDesk

A local, markdown-backed bug tracker **and backlog** built to end the
coordination/authorship problem of shared GitHub Issues: bugs and feature work
are plain markdown files that an AI coding agent edits directly and a human
triages through a tiling UI — no API round-trip, no `gh`-token authorship
ambiguity, git-tracked alongside the code they describe.

It also runs as a **[tracker](#tracker-mode)** (`./run.sh --tracker`) — a
follow-up list for work you have handed to other people, with target dates and
a dashboard of what is late.

![BugDesk's queue view: a filterable bug list with priority/status/assignee columns, a filter rail on the left, and a team inspector on the right](screenshot.png)

```
bugdesk/
  server/    C# bridge (.NET 10 minimal API): serves ui/ + JSON API over both stores
  ui/        Tiling shell + bug/backlog UI, depending on the FlexDesk package
  skills/    /bugs, /backlog and /tracker — Claude Code skills that teach an agent the formats
  scripts/   sync-flexdesk.mjs — refresh ui/vendor/flexdesk/ from the npm package
  examples/  sample bugs and backlog items for --seed
  run.sh     dotnet run wrapper (Linux/macOS/WSL)
  run.ps1    Windows launcher: the desktop window, or the server alone with --browser
```

## Two stores

| | bugs | backlog |
|---|---|---|
| what it holds | what broke | what you meant to build |
| files | `BUG-NNNN.md` | `PROJ-`/`EPIC-`/`STORY-`/`TASK-NNNN.md` |
| default location | `./bugs` | `./backlog`, beside the bug store |
| override | `BUGDESK_BUGS` | `BUGDESK_BACKLOG` |
| lifecycle | open → investigation ⇄ testing → closed | per type — see below |
| distinguishing fields | severity, subsystem | parent, phase, points, acceptance criteria, target date |
| type | `bug`, `regression`, `chore` | `project`, `epic`, `story`, `task` |
| skill | [`/bugs`](skills/bugs/SKILL.md) | [`/backlog`](skills/backlog/SKILL.md), [`/tracker`](skills/tracker/SKILL.md) |

Both are directories of markdown files — a YAML-frontmatter block plus
`## Description`, `## History` and `## Comments` sections (the backlog adds
`## Acceptance criteria`). That is the source of truth; the server only reads
and writes those files. Point `BUGDESK_BUGS` at a `bugs/` directory tracked
inside your own project's repo and the backlog follows automatically as its
sibling, so both histories live alongside the code.

Keeping them apart is deliberate: a bug has a severity and a reproduction, an
item has a size and an acceptance criterion, and one record type carrying both
makes every field optional for half the rows.

### The backlog hierarchy

```
EPIC-0001  Auth rewrite            phase: foundation
 ├ STORY-0007  Log in with SSO     parent: 1
 │  ├ TASK-0031  wire OIDC client  parent: 7
 │  └ TASK-0032  session cookie    parent: 7
 └ STORY-0008  Revoke propagation  parent: 1
```

IDs are **one sequence shared by all four prefixes**, which is what makes
`parent: 7` unambiguous without also naming a type — and what lets a bug point
at backlog work with `links: [relates-to STORY-7]`.

`PROJ` is the fourth level, above epics. It is offered in the Type select only
in [tracker mode](#tracker-mode), but it is a legal record everywhere: a store
written by a tracker opens correctly in a plain backlog, and vice versa.

A **phase** is a milestone label carried on an *epic* (`phase: foundation`);
stories and tasks inherit it from their nearest ancestor. So a work package
moves between phases by editing one line in one file, and "what's left in the
foundation phase" is answerable without stamping the same string onto every
descendant.

`refined` is the one status with a definition rather than a convention — an
item is refined when it has acceptance criteria, an estimate and a parent. The
UI lists exactly which of those checks a `draft` still fails, and
[`skills/backlog/REFINEMENT.md`](skills/backlog/REFINEMENT.md) applies the same
five rules. They are defined once, in
`ui/js/ticketdesk/backlog_data.js`'s `REFINEMENT_RULES`.

**Descriptions are editable in place** — read as rendered markdown, edited in
the same composer the create mask uses, with the same paste-a-screenshot
support. An open editor counts as unsaved work, so an incoming change from
somewhere else asks before replacing it rather than discarding a paragraph
mid-sentence.

**Pasted URLs are linked and shortened.** A record accumulates links — a PR, a
build, a vendor's ticket — and one of them can be wider than the tile it sits
in. A bare URL becomes a link whose text drops the scheme and elides the middle
of a long path (`build.example.com/jobs/…/report.html`), with the full URL in
the title. A link you gave a label to keeps its label. Titles are **not**
fetched: that would mean the browser reaching out to every host mentioned in
every record, and a quiet promise that reading a bug report tells somebody's
server you read it.

**Acceptance criteria are a checklist you tick**, not markdown you hand-edit —
add, rename, remove and tick rows in place, with the markdown editor one click
away for bulk edits. Each change is one addressed operation on one line rather
than a rewrite of the section, so a sentence of context or a nested sub-bullet
that the checklist never parsed survives the first time anyone ticks a box.

## Run

```bash
./run.sh --help                       # every option and environment variable
./run.sh                              # http://127.0.0.1:8766, ./bugs + ./backlog
./run.sh --seed                       # + pre-seed empty stores with the examples
./run.sh --tracker                    # TRACKER mode — its own store, auto port
./run.sh --tracker --project acme     # ...naming the tracker explicitly
./run.sh --tracker --seed             # + an example project with dated work on it
./run.sh --bugs-dir /path/to/bugs     # backlog follows as its sibling
./run.sh --bugs-dir /a/bugs --backlog-dir /b/backlog   # or place them separately
BUGDESK_BUGS=/path/to/bugs ./run.sh   # the same, as an environment variable
BUGDESK_USER=alice ./run.sh           # pick a profile without the first-run prompt
BUGDESK_HUMAN=alice BUGDESK_AGENT=claude ./run.sh   # seed a profile, skip the prompt
```

On Windows, `run.ps1` is the same wrapper for PowerShell (5.1 or 7). By default it
opens BugDesk in its own window: the desktop app (see `docs/desktop.md`), built
from the checkout, on the same stores and projects. `--browser` runs the server
alone, as `run.sh` does:

```powershell
.\run.ps1 --help              # every option and environment variable
.\run.ps1                     # its own window, .\bugs + .\backlog
.\run.ps1 --browser           # http://127.0.0.1:8766 in a browser instead
.\run.ps1 --seed              # + pre-seed empty stores with the examples
.\run.ps1 --tracker           # TRACKER mode (always in the browser)
.\run.ps1 --bugs-dir C:\path\to\bugs     # backlog follows as its sibling
$env:BUGDESK_BUGS='C:\path\to\bugs'; .\run.ps1
$env:BUGDESK_HUMAN='alice'; $env:BUGDESK_AGENT='claude'; .\run.ps1
```

Both stores can be set by flag (`--bugs-dir`, `--backlog-dir`, in either the
space or the `=` spelling) or by variable (`BUGDESK_BUGS`, `BUGDESK_BACKLOG`).
**The flag wins**, because it is typed for this one run while a variable may
have been exported hours ago — and setting the bug store alone moves the backlog
with it, since the backlog default is its sibling. The server understands the
same two flags, so `dotnet run --project server -- --bugs-dir …` behaves
identically to the wrappers.

Neither script changes your working directory. They hand the server's path to
`dotnet run --project` rather than `cd`-ing into `server/` first, so the shell
you started from is the shell you come back to when you stop the server. That
matters most in PowerShell, where a location change made inside a script
outlives it — `.\run.ps1` used to leave you sitting in `server\`. It also keeps
`--tracker` honest, since the directory you ran from is what names the tracker.

`--seed` copies the samples from `examples/` into the stores the first time. It
seeds each store **independently** and never touches one that already has
records, so it's safe to leave in your usual command — and a repo that already
tracks bugs but has no backlog yet still gets seeded backlog examples.

Requires a .NET SDK at least as new as the project's target (10.0; tested on
10.0.100 and 10.0.112). `run.sh` and `run.ps1` look for one rather than
assuming where it is installed. They ask each `dotnet` on PATH, then
`DOTNET_ROOT`, then the per-user install (`%LOCALAPPDATA%\Microsoft\dotnet` and
`%USERPROFILE%\.dotnet` on Windows, `~/.dotnet` elsewhere), then the system
install, with `dotnet --list-sdks`. The first with a new enough SDK runs the
server, and the startup line names it. No build step for the UI — it is ES
modules served straight off disk through an import map.

## Projects

**One BugDesk serves every repo you work on.** Which ones, and where their stores
are, is `projects.toml` in the BugDesk checkout — git-ignored, because the
folders it names are this machine's:

```toml
[user]
name = "alice"                        # who you are, in every project and the tracker

[tracker]                             # the one global tracker; omit it for none
path = 'C:\Users\alice\AppData\Roaming\BugDesk\tracker'
# enabled = false                     # keep the path, hide the Tracker section

[projects.bugdesk]
bugs    = 'C:\repos\bugdesk\bugs'
backlog = 'C:\repos\bugdesk\backlog'

[projects.tables]                     # a backlog only: no Bugs page there
backlog = 'C:\repos\tables\backlog'
```

The first run writes it for you, with the store BugDesk was started on as the
first project, so upgrading moves nothing. Edit it by hand whenever you like:
BugDesk re-reads it when it changes, and an edit that does not parse is named
by line while the last version that did stays in force. Paths may be relative
to the file; single quotes keep Windows backslashes as typed. `--bugs-dir` and
`BUGDESK_BUGS` still work — a store named that way that the file does not list
is served for that run, without being written in.

Two more keys per project, both optional:

```toml
[projects.tables]
backlog     = 'C:\repos\tables\backlog'
config      = 'C:\Users\alice\AppData\Roaming\MyHost\tables'   # the settings folder
attachments = 'C:\repos\tables\backlog\attachments'
```

- `config` is the project's **settings folder**: the shared `project.json`
  (roster, record types, workflow, numbering, alerts, dashboards) and the
  per-user files beside it. Unset, it is `.bugdesk/` in the checkout. Set, it
  is the whole answer: BugDesk reads and writes `<config>/project.json` and
  nothing in the checkout — not `.bugdesk/project.json`, not a legacy root
  `bugdesk.json`. A folder outside the repository is not committed (the Changes
  pane leaves it out). `GET /api/project` reports the `path` in force.
- `attachments` is where pasted images go. Unset, `attachments/` in the bugs
  folder (else the backlog folder).

**Each project has its own address**, `/p/<name>/`, and `/` opens the one you
used last. Switching project is a navigation, so the back button returns and two
tabs can sit on two projects.

**The project field in the status bar**, beside your name, says which one you are in. Click it (or
press **Ctrl+P**) and type into the dropdown: the first match is selected,
Enter goes there. The same list adds a
project (the last row, or Enter on a name that matches nothing — typing the bugs
folder fills in the backlog beside it) and removes one (the bin on a row, or
Shift+Delete). Both only edit `projects.toml`; removing a project never touches
its folders.

**The tracker is global.** With `[tracker]` set, every project page has a
**Tracker** section after Bugs and Backlog — tinted teal and set apart, since it
belongs to no project — with the dashboard, the tickets and the new-ticket mask,
exactly as in [tracker mode](#tracker-mode). Its records are the tracker's own:
its STORY-0002 is not the project's, and each opens from its own section. While
it is in front the project field reads *n/a*. Ctrl+K searches both, and marks the
tracker's results. `enabled = false` under `[tracker]` hides the section (and
its API) from project pages while keeping the path; `--tracker` still opens it
on its own.

Somebody who does not follow work up through the tracker can switch it off for
themselves: **Settings › You › Behaviour › Tracker**. That choice is personal,
kept with your personal dashboards in BugDesk's state folder and the same in
every project, and BugDesk reloads to apply it. The chip and its F-key go (the
later chips move up), and so do the tracker's dashboards, its search results and
its help topic; a dashboard tile over tracker records says it is switched off.
Nothing is deleted, and switching it back on restores everything.
`enabled = false` in `projects.toml` stays the machine-wide off underneath.

## Who you are

**Your name is set once, in `projects.toml`'s `[user]`, and used everywhere** —
in every project and in the tracker. If the file names nobody yet, the name a
checkout's profile already has is adopted into it; with neither, BugDesk asks.
The per-store profiles below still exist and still hold that store's filters
and layout, and the `/bugs` and `/backlog` skills still read the active one; they
simply follow the file's name.

**The first time you open BugDesk it asks for your name.** Everything in the
two stores is shared and committed, which is the point; everything about the
person reading them is not. Your name, your saved filters and your window
layout go into a git-ignored file beside the stores, so several people can work
the same repo without overwriting each other on every pull:

```
your-project/
  bugs/BUG-0001.md          tracked
  backlog/EPIC-0001.md      tracked
  .bugdesk/
    .gitignore              ignores everything in here EXCEPT project.json, so
                            the rule itself says which half is shared — and your
                            project's own .gitignore never needs an entry
    project.json            TRACKED — the collaborator roster (see below)
    active.json             which profile this checkout is using
    user-alice.json         alice's name, filters and settings
    user-bob.json           bob's
    state-alice/            alice's tile layout and desktops
```

**One directory, two halves, and the `.gitignore` is what tells them apart.**
`project.json` is the team's and is committed; everything else is yours and is
not. The split matters — two people sharing a repo must agree on who exists and
must *not* overwrite each other's identity — but it used to be expressed as a
`bugdesk.json` at the project root next to a `.bugdesk/` directory, which reads
as two names for one thing. It is now stated at the point where it actually has
an effect.

Override the location with `BUGDESK_CONFIG`. Two people sharing one checkout
can each start their own server with `BUGDESK_USER=<name>`, which selects a
profile for that process without repointing `active.json`.

**This file beats the environment.** `BUGDESK_HUMAN`/`BUGDESK_AGENT` seed it
when there is none — see [Authorship](#authorship) — and stop mattering once
there is.

Who you are is shown in the **bottom-left corner** at all times — in a repo
several people share, that is the one piece of state you want to be able to
check before commenting as somebody else. Clicking it opens
**Settings › Profile**, where the name is editable; changing it
switches BugDesk to that person's profile (creating it if the name is new),
along with their saved filters, and writes through to the profile on disk so
`/api/config` and the UI can never disagree about who you are.

## Live updates

The markdown files are the source of truth precisely so **other things write
them** — a `git pull`, an agent working through the `/bugs` skill, somebody's
editor. The bridge watches both store directories and pushes changes to every
open browser over Server-Sent Events (`GET /api/events`), so the UI is never
looking at a store that has moved on without it.

| what changed | what happens |
|---|---|
| a record, anywhere | the queue and the backlog tree repaint |
| the record you have open, **no unsaved edits** | it refreshes silently |
| the record you have open, **unsaved edits** | you are asked: *discard mine and reload*, or *keep my edits* (the next save overwrites) |
| the record you have open, **deleted on disk** | you are told; saving writes the file again |

Discarding your edits to show you somebody else's is not a decision to make on
your behalf, and neither is silently overwriting theirs — so when there is
something to lose, the page says so and both choices are one click.

**Your own saves never announce themselves.** Every write BugDesk makes also
trips the watcher, so the bridge records the SHA-256 of what it wrote and treats
a file that still hashes to that value as its own echo. A timing window would
have been the obvious fix and the wrong one: a slow disk turns it into a race.

A burst is coalesced over a 250 ms quiet period — a `git pull` rewriting twenty
files should be one repaint, not twenty — and the stream sends a comment
heartbeat every 25 s so proxies do not drop it as idle.

## Collaborators

`.bugdesk/project.json` is who can be assigned work here. It is the one file in
that directory that is **committed**:

```json
{
  "collaborators": [
    { "name": "norman", "agent": "norman_agent", "added": "2026-09-10" },
    { "name": "alice",  "agent": "alice_agent",  "added": "2026-09-12" }
  ]
}
```

It is the deliberate opposite of the per-user profiles beside it: those are
private because two people must not overwrite each other's identity; this one is
shared because they have to agree on who exists. Every assignee picker and both
filter catalogues read it.

**Upgrading.** This used to be `bugdesk.json` at the project root. That path
still wins when a file is there, so nothing breaks and nothing moves under you.
To adopt the new layout:

```bash
git mv bugdesk.json .bugdesk/project.json
```

BugDesk also appends the `!project.json` rule to an existing `.bugdesk/.gitignore`
on startup, so the moved file is committable — without that it would be written,
look fine locally, and silently never reach anyone else's checkout.

The list maintains itself: setting your name adds you, **assigning a record to
a name that is not on it adds that person**, and the `/bugs` and `/backlog`
skills add the people they find in the git history.

The assignment can come from anywhere: a picker, a mass action, a flow, a
convert, or an agent editing the file while BugDesk runs. The name is added
once, with the day it was added. Agent names and the ways of writing "nobody"
(empty, `-`, `none`, `null`, `~`) are never added. An agent may commit the
record straight away, and even rebase it onto a pull; the name is still added.

With commit after save on, the new name goes into the record's commit when
git tracks project.json and it had no other uncommitted change; otherwise
project.json is left for you to commit. A change that arrives through git (a
pull, a merge, a branch switch, a reset, a rebase) adds nobody: whoever made
it added the person on their side. Git changes that leave a file matching no
commit (`git stash pop`, `git checkout other -- file`, `git restore --source`)
look like an edit, and do add the assignee.

Every assignee picker, filter and Team window offers the new name without a
reload; a Team editor with unsaved changes keeps them, adds the new person to
them, and says so.

Removing someone leaves their records alone. They come back only when a
record is next assigned to them: saving a record whose assignee did not change
never adds anyone. The roster update never blocks or fails the record's own
save.

Edit the list directly (add, rename, change an agent name, remove) from
**Settings › Team**, the hamburger menu's **BugDesk › Team…**, or the
change-your-name dialog. A project whose `projects.toml` entry names a `config` folder reads
`<config>/project.json` and nothing else. `GET /api/project` reports the
resolved `path`, which is the quickest way to see which file the running UI has
in force; an agent works it out from the same rules, in the same order.

Each person's agent name is **derived** as `<name>_agent`. It is not a decision
worth making per project, and two people whose assistants both sign as `agent`
cannot be told apart in a comment thread.

**Not in tracker mode.** A tracker records work handed to *people* — colleagues,
vendors, counterparts — and none of them has an assistant in that store, so no
`<name>_agent` is created or offered. An agent entry beside every person would
be a row in every picker that can never legitimately be chosen. The `/tracker`
skill still signs its comments as an agent; it is just not somebody you assign
work to.

## Authorship

BugDesk assumes exactly two roles — a human who files/triages/tests through
this UI, and an agent who investigates and builds — but neither name is fixed.
Resolution order, highest first:

| source | notes |
|---|---|
| a trusted host's header | only with `BUGDESK_TRUSTED_USER_HEADER` set and BugDesk on loopback: the signed-in user a host in front of BugDesk names per request. See [Behind a host's sign-in](#behind-a-hosts-sign-in). |
| the per-user profile | `.bugdesk/user-<name>.json` — what the first-run screen and "change your name" write. **The normal case, and the authority.** |
| `BUGDESK_HUMAN` / `BUGDESK_AGENT` | environment. A **seed**, not an override: used when there is no profile yet, and a profile is written from it on the spot — which is what **suppresses the first-run prompt** for a scripted deployment. |
| `reviewer` / `agent` | generic fallback |

**The profile wins, and that is the whole point of it.** The order used to run
the other way, with no way out: with `BUGDESK_HUMAN` exported in a shell
profile, "change your name" wrote a file the server then ignored on every boot,
for ever. An environment variable is how a process is *started*; a config file
is what the user *changed*, and the more recent, more deliberate statement is
the one that counts.

Seeding deliberately does **not** write `active.json`, exactly as `BUGDESK_USER`
does not: one `BUGDESK_HUMAN=bob ./run.sh` must not silently repoint the
checkout's default for everyone else. Changing the name in the UI is an explicit
act, and that does persist.

The one thing an environment variable could do that a file cannot — give two
people sharing one checkout a different identity per process — is what
**`BUGDESK_USER`** is for, and it still works: it selects a profile for that
process only.

The server exposes the resolved pair via `GET /api/config`; the UI fetches it
before anything else renders, so every default assignee, comment placeholder
and filter ("On me", "On \<agent\>", "Needs my reply") reflects it. Every
comment is a `### YYYY-MM-DD · <author>` block — that is the whole point of the
format: you always know who said what, without depending on GitHub's issue
authorship or a `gh` token.

**`assignee` says whose court a record is in; `reporter` says whose *list* it is
on.** One field can only answer one of those questions, and `assignee` moves
every time the work does — so by the time a bug is back in `testing`, nothing in
the file remembers who asked for it. An agent hands work back to the record's
**`reporter`**, never to "the human": on a store several people share, "the
human" resolves to whoever the *agent's own* profile names, and a record handed
to the wrong person is worse than one handed to nobody, because it stops looking
like a gap.

`reporter` is written once, when the record is filed, and defaults to the
configured human; the detail page offers it beside Assignee for the case where
you are filing on somebody else's behalf. An **absent** `reporter:` reads as the
configured human and the file is left alone — nothing backfills it, in either
store. A backfilled reporter is a guess written as a fact, and the read-time
fallback costs nothing.

Because the name comes from a profile rather than the environment, **an agent
must not assume `BUGDESK_HUMAN` tells it anything** — it may be unset, or set to
somebody the user has since changed away from. The skills read the profile off
disk instead, in the server's own order: `BUGDESK_USER` or `.bugdesk/active.json`
for the slug, then `.bugdesk/user-<slug>.json` for the pair, then the
environment, then the defaults.

**The skills never call this server**, and none of them needs it running. Every
answer it could give is in the files they already have — and a server listening
on this machine may be serving a *different* project, so asking it is not a
harmless shortcut: it is how an agent ends up signing as somebody else.

## API

Same-origin JSON, backed by the markdown files:

| method | path | purpose |
|---|---|---|
| GET  | `/api/bugs` | list (summaries, sorted by priority) |
| GET  | `/api/bugs/{id}` | one bug: frontmatter + description + parsed comments + history |
| POST | `/api/bugs` | create; the id is assigned server-side |
| POST | `/api/bugs/{id}` | update frontmatter (status/severity/assignee/reporter/subsystem/labels/resolution/…); `addLinks` merges links and comments on their targets |
| POST | `/api/bugs/{id}/comments` | append a `### date · author` comment |
| POST | `/api/bugs/{id}/duplicate-of` | close this bug as a duplicate of another record — link, status, history and both comments in one request |
| GET  | `/api/meta` | aggregate counts by status/subsystem/assignee/severity |
| GET  | `/api/backlog` | list, already in **tree order** (epic, its stories, their tasks) |
| GET  | `/api/backlog/{id}` | one item + ancestors + children + criteria + comments + history |
| POST | `/api/backlog` | create; id assigned server-side, parent validated |
| POST | `/api/backlog/{id}` | update frontmatter, `## Description` or `## Acceptance criteria`; takes `resolution` and `addLinks` as the bug route does |
| POST | `/api/backlog/{id}/comments` | append a comment |
| POST | `/api/backlog/{id}/criteria` | tick / add / edit / remove one acceptance criterion |
| POST | `/api/backlog/{id}/duplicate-of` | the same act for an item — it **drops** rather than closes |
| GET  | `/api/backlog/meta` | counts by status/type/assignee, the phase vocabulary, the file prefixes, how many items carry a target date, and the per-type lifecycle ladders |
| GET  | `/api/config` | the **mode** (`bugs`/`tracker`), resolved names, whether a profile exists, the profiles there are |
| POST | `/api/config/user` | adopt a profile by name (what the first-run screen posts) |
| GET/POST | `/api/user/settings` | the UI's own preference bag, stored in the profile |
| GET/POST | `/api/filters` | the user's saved queue filters — **per profile** |
| GET  | `/api/project` | the shared config: the collaborator roster and the flat assignee list |
| POST | `/api/project/collaborators` | replace the roster (what the Settings editor saves) |
| POST | `/api/project/collaborator` | add or update one person, without sending the whole roster |
| GET  | `/api/project/schema` | the record-type table: every type of each store with its label, prefix, icon, parents and statuses (with their categories, roles and resolutions), each store's resolution catalogue, the schema it was built from, and any warnings — see `docs/record-types.md` |
| POST | `/api/attachments` | upload one image (base64), returns its `/attachments/…` URL |
| GET  | `/api/search` | fulltext across both stores — titles, descriptions, criteria and comments — ranked, with a snippet (`limit` up to 1000) |
| DELETE | `/api/backlog/{id}` | delete a record to `trash/`; `?children=cascade\|promote` decides what happens to what was under it |
| GET  | `/api/events` | Server-Sent Events: records changed on disk by anything but BugDesk |

**`reporter` and `history` ride on the record**, not on endpoints of their own.
A summary from `GET /api/bugs` carries `reporter` and a `history` **count**; the
full record from `GET /api/bugs/{id}` carries `reporter` and a `history` array
of `{date, actor, field, from, to, note}` — exactly the shape `comments` already
has, so a record and its trail arrive together and cannot disagree about what
happened. `field` is `status`, `assignee`, `reporter`, or `""` for a line that
is free text; `from` and `to` are `""` for an unset value, because the `(unset)`
spelling exists to keep a diff readable and has no business in JSON. Backlog
items carry `history` the same way, and have carried `reporter` since tracker
mode. A write may name an `actor`, which is who the history line is attributed
to; it is never stored as a field.

**The `duplicate-of` routes** take
`{"target": "STORY-7" | 52 | "#52", "actor": "", "comment": ""}`. `target` is
required and accepts anything a `links:` token accepts, prefix matching is
case-insensitive, `actor` defaults to the configured human, and `comment`
replaces the generated sentence on the record being closed — never the one left
on the master, which has to say what arrived. A success answers with the whole
updated record plus `target:{store, id, ref, title}`, so the page repaints every
pane with no follow-up GET. `WIDGET-1` is a 400 (not a reference at all);
`STORY-9` parses and comes back 404 if there is no item 9.

**Git is for record files only, and only when asked.** `/api/git` lists the
store's uncommitted records (the Changes pane), its branch, how far it is ahead,
and its remotes; `/api/git/commit` and `/api/git/push` commit and push record
files by path, never anything else. No history anywhere is derived from
`git log` — the `## History` section is the record's own. Unless the project
turns on commit after save (Settings › Git), a record you edit in the UI sits
uncommitted in the working tree, for you or for an agent to commit.

**A store that is not backed up says so** (STORY-0049). When BugDesk opens, a
store outside any git repository — the tracker, by default — gets a sticky
warning with **Initialize git** (`POST /api/git/init`, `git init` in the folder
the store sits in), and a store in a repository with **no remote at all** gets
another with **Add remote…** (`POST /api/git/remote {"url"}`, added as
`origin`; a URL with spaces or a leading `-` is refused). A branch that merely
has no upstream is not warned about; the Changes pane still says "No remote
branch". BugDesk never runs `git init` or adds a remote by itself. **Don't warn
again** hides that warning for that store and that person, saved in their state
for the store (`git-warnings.json` beside the layout, not project.json), until
the condition changes: once the store is fine, or in the other condition, the
dismissal is forgotten and a recurrence warns again.

Every other `/api/<method>` returns `{ok:true,result:{ok:true}}` so the shell
boots and renders its empty states.

Tree order is computed **server-side** on purpose: an item's depth is a
function of the whole store, so doing it in the client means every consumer
re-derives it and gets to disagree about orphans and cycles.

## Bug lifecycle

Four states. `assignee` is **explicit** — set by whoever last touched the bug
(the UI's reassign control, or the agent moving it along) — never derived from
`status`, so there's always a clear "whose court is this in."

```
open ──▶ investigation ⇄ testing ──▶ closed
        (closed reopens to open; any status may go back to open)
```

**A move comes with its message.** Every move except starting investigation asks
for a message: why it is closed or reopened, what to test, what still fails, why
it goes back to open. The bug page's Action buttons and the queue's right-click
menu open the same dialog, and the message is saved as a comment in the same
write as the status change, tagged with it in the comment header:
`### 2026-09-13T14:05Z · norman (status: testing -> closed)`. If you commented on
the bug in the last five minutes, that comment is the message and no dialog
opens; the bridge tags it instead.

> **For the future.** Which moves need a message, the five-minute window, and the
> link between a move and its message are workflow policy. On a platform with a
> workflow engine, the engine should orchestrate them and BugDesk should only store
> the result. Today they live in `ui/js/ticketdesk/bug_transitions.js` and the
> bridge's `POST /api/bugs/{id}`, as a note in a comment header the format already
> had: the smallest thing that works.

| status | stage | typical owner | meaning |
|---|---|---|---|
| `open` | 0 | human | first entry; every later stage can go back to it |
| `investigation` | 1 | agent | on the agent to investigate and fix |
| `testing` | 2 | human | on the human to verify the fix |
| `closed` | 3 | human | verified and done |

The queue's left rail filters on the fields the summary API exposes — notably
**"Needs my reply"** = bugs whose last comment was the agent's
(`lastCommentAuthor == <agentAuthor>`), so the human hasn't responded yet.

**Every move is recorded in the file.** A `## History` section, above
`## Comments`, carries one append-only line per transition —
`- 2026-09-12 · norman_agent · status: investigation -> testing` — and the
detail page shows it in a **History** tab beside Comments. Both stores have one.

Three fields are tracked and no others: `status`, `assignee` and `reporter`. A
retitle or a severity bump is a diff, and an audit trail that records everything
is one nobody reads; these three are the ones somebody *decided*. There is no
stored "filed" line either — the row at the bottom of the tab is derived from
`created` and `reporter`, so writing one by hand only produces a duplicate. The
line grammar (the leading `- `, the two `·` separators, the ASCII `->`,
`(unset)` for an empty side) is spelled out in
[`skills/bugs/SKILL.md`](skills/bugs/SKILL.md), which is what an agent writing
the file directly reads; a line that does not fit it is shown as free text
rather than dropped.

## Relationships

A record's `links:` list holds `<verb> <target>` tokens, and a target may name a
record in **either** store:

```yaml
links: [duplicates 12, implements STORY-0007, blocked-by BUG-0052]
```

| verb | shown on the other record as |
|---|---|
| `duplicates` | is duplicated by |
| `blocks` | is blocked by |
| `blocked-by` | blocks |
| `requires` | is required by |
| `caused-by` | causes |
| `relates-to` | relates to |
| `implements` | is implemented by |

`related` is accepted on read as an older spelling of `relates-to` and is never
written back.

**A bare number means this file's own store.** `blocks 47` in a bug is bug #47;
the same token in a story is item 47. A crossing target carries the target's
prefix, zero-padded to four — `STORY-0007` — and an unpadded `STORY-7` parses
fine and is never rewritten where it sits. The prefix is display sugar plus a
store discriminator: backlog ids are one sequence shared by all four prefixes,
so `STORY-7` and `EPIC-7` are the same item. Identity is `{store, id}`, and
every write re-derives the prefix from the record it resolved rather than from
what was typed, because retyping a story to a task would otherwise leave
`STORY-` printed in every file that mentioned it.

**Only the direction you wrote is stored.** The inverse row on the other record
is computed when the page is drawn, so there is no second file to keep in step
and no way for the two halves of a relationship to disagree. Any page that shows
links loads the other store first, once, so an inbound cross-store row does not
depend on which store you happened to open earlier.

**Mark as duplicate and close** is on both detail pages. Pick the master in the
cross-store picker and one save does the whole act: add the `duplicates`
link, close this record (`closed` for a bug, `dropped` for an item), set
`resolution: duplicate`, append the status line to `## History`, comment here
saying what it was folded into, and comment on the master saying what arrived.
The master gets a comment rather than a reverse link, for the reason above — and
that comment is the half people skipped when they did this by hand, which is the
half that tells its reader the two reports were merged.

It is every type's **default action** (STORY-0050), a flow like the moves'
(*Ask for input* answering with a record, *Add a link* with a comment for the
master, *Set a field* resolution, *Add a comment*, *Change the status*), listed
in Settings › Workflow, where a project can rename, change or remove it. A
type whose action list was saved before it existed gets it added; removing it
there is remembered as `workflow.removedDefaults.<store>.<type>` in
project.json, so it stays away. The `duplicate-of` routes below still do the
same act in one request, for agents and scripts.

**Add a link** in any flow sends `addLinks: [{verb, target, note?}]` with the
record's save: `verb` is one of the seven link verbs, `target` any reference;
the server resolves each target first and refuses the whole save (400, nothing
written) for an unknown verb, a record that does not exist, or the record
itself. The tokens are merged into `links`, never replacing them, and each
`note` is appended as a comment on that target after the record is written.

## Resolutions

A finished record says how it ended in one frontmatter line, `resolution:`
(both stores; no line while it has not ended). The word comes from the
store's catalogue: the six built-in ones — `fixed`, `wont-fix`,
`cannot-reproduce`, `not-a-bug`, `works-as-designed` and `duplicate` — then
any the project adds under `resolutions.<store>` in its `project.json`.

Each finished status says which of those words it allows and which it
preselects. Out of the box `closed` and `dropped` allow the whole catalogue,
defaulting to Fixed and Won't fix, and `done` asks for none. A project can
narrow or widen a built-in status's list and change its default
(`overrides.<status>.resolutions` and `.resolution`), and gives its own
finished statuses theirs, in Settings › Record types. Closing a bug, dropping
an item, or moving either into a finished status that allows a word asks for
it in the move's message dialog, its default first; a move into a status that
asks for none does not ask, and a move out of a finished status removes the
line. A new word that is not in the catalogue, or that the status the record
ends in does not allow, is refused before anything is written, and marking a
record a duplicate needs `duplicate` allowed on the status it ends in. A word a
record already holds is kept as it is, even when its status no longer allows
it.

A flow that sets or clears `resolution` itself is not asked. The field is on
both record pages and in both filter editors, and a flow can set it, clear it
and test it. A type can hide it in Settings › Record types; its moves then do
not ask for it either. The whole contract is in
[docs/record-types.md](docs/record-types.md).

## Finished work gets out of the way

A store accumulates closed records for ever. After a year they are most of it,
and a surface that lists them alongside live work buries the handful of things
you were actually looking for. So closed work — `done` and `dropped`, and a
`closed` bug — is **hidden by default on the surfaces you go to in order to act
on something**, and reachable on the ones you go to in order to look something
up:

| surface | closed work |
|---|---|
| the **search dialog** (parent, add-a-child, tracker Search) | hidden, with a **Closed** chip that brings it back. The count says how many were held back, so the chip is discoverable exactly when it would help |
| the **search page** | not searched, with an **Include closed** checkbox. Asking for `closed` in the Status field still wins — somebody who typed it means it |
| the left rail's **Projects** / **Work packages** tree | finished ones are not listed, and the badges count open items only |
| the rail's **Done** / **Closed** view | unchanged. It is the one place whose whole job is to answer "what did we finish" |
| **Everything** | unchanged |

The item a field currently points at is never hidden, whatever its status —
a picker that cannot show you what the field holds is a picker that makes the
field look empty.

## Who has what

The right-hand Inspector lists everyone with work in the store you are looking
at, weighted by what is still in flight. **Clicking a name opens that person's
open work in the main tile** — the same set the row's own count is of, so the
number and the list it opens can never disagree about what it meant. It follows
the top nav like the left rail does, so it opens tickets from the ticket list
and bugs from the bug queue, never the store you are not looking at.

## Filters

Both stores share FlexDesk's filter model (bound in
`ui/js/ticketdesk/filter_engine.js`): a JSON expression tree of AND/OR groups
over clauses, with FlexDesk's filter dialog, a live preview and saved filters.
What differs is the **field catalogue** each is bound
to — there is no severity in a backlog, and there is no hierarchy in a bug
queue:

| | fields |
|---|---|
| bugs | id, priority, severity, status, type, summary, subsystem, assignee, labels, created, updated, comments, last comment by/on |
| backlog | reference, type, status, title, **phase**, **epic**, **project**, **parent**, **depth**, assignee, **reporter**, **target date**, **due** (the derived standing), estimate, subsystem, labels, children, criteria met/total, created, updated, comments, last comment by |

Two of the backlog's fields exist only because of the hierarchy, and they are
what make the tree navigable by *query* rather than only by scrolling:
`epic` is the owning epic of any item however deep, so `Epic is EPIC-0001`
selects a whole work package; `project` is the same one level up; `depth`
expresses "only top-level things" without naming types.

The **builtin views differ by mode** — a manager chasing work does not groom a
backlog, so the tracker's rail leads with Overdue and drops "Needs refinement"
— but the **field catalogue does not**, so a filter saved in one mode keeps
resolving in the other.

A saved filter is a **view**, and there are three kinds, as there are for
dashboards: the **builtin** views above, **project views** and **personal
views**. Project views are shared: they live under `views` in the committed
`.bugdesk/project.json` (`/api/project/views`), saved one at a time like the
project dashboards, so a change shows in the Changes pane and reaches everyone
who pulls. Personal views (once "My filters") live in your per-user profile,
because two people on one repo have different questions to ask of the same
records. Either can be **copied** to the other kind; the original stays, and
the copy gets a new id and a name nobody there has. Every view carries a
**scope**, so the two rails never list each other's.

## The left rail

One panel serving both stores, and **which rail you get follows the top nav** —
there is no switch in the rail itself. A panel kind can only be registered once,
so the alternative was picking a winner; tabs would have been a second,
competing answer to a question the top bar has already answered, free to
contradict it (BACKLOG lit above, bug filters below). The chip and the rail read
the same `activeTopNavKind(wm)`, so they cannot disagree.

Both sides carry **Views** (the builtins), **Project views** and **Personal
views** (`ui/js/ticketdesk/view_rail.js`); the Backlog side adds **Work
packages** — phases and their epics as a navigable tree. In tracker mode that
last section is **Projects** instead, each with its overdue count: one section
either way, because the store's shape is what you navigate there and the shape
differs by mode. The Tracker dashboard gets the same rail — it is a view over
the same store, so its saved filters belong one click away. Clicking an epic scopes
the board to that whole subtree, which is the same ad-hoc `epic is …`
expression the tree's own "Show only this work package" produces.

Every section's rail starts with its **dashboards** (STORY-0046): the project
dashboards (committed, in `.bugdesk/project.json`) and then your personal ones
(your profile, every project and the tracker alike). There is no Dashboards
chip and no F-key for one: a dashboard belongs to a section, through its
`section` key (`bugs`, `backlog`, `tracker`, or `all`), and opens in the main
area under that section's chip. A dashboard is listed in the section it was
created in; one without a `section`, saved before the key existed, is listed in
all of them. Create, rename, copy to the other list (project ↔ personal) and
delete them from the rail; the tiles are edited on the dashboard itself. A
dashboard stays in the section it was created in: there is nothing to move
between a project's dashboards and the tracker's.

Above them sits **Home**: the section's home dashboard (STORY-0048), the page
its chip opens. Bugs and Backlog land on a home rather than on the queue or the
board, which are one rail click away (a filter opens the queue, the **Backlog**
view the board), and Home brings the home back. Each home is built into BugDesk
(`ui/js/dashboards/homes.js`), the Tracker's included (see the Tracker section):

| home | its default tiles |
|---|---|
| **Bugs** | Open bugs by severity · Opened and closed per week (the last 12 weeks) · On me or my agent · Needs my reply · In testing |
| **Backlog** | In progress · In review · Ready to start (refined) · Waiting for refinement · Progress per epic (stories and tasks, stacked by status category) |

Change a home and it is saved as an override in the project's
`.bugdesk/project.json` (`home-bugs`, `home-backlog`), where it replaces the
default for everyone on the project; **Reset to default** deletes it. An
override names no person: "On me or my agent" is the `on-us` view, which every
page resolves to whoever is looking. The chips' kinds are `bugs-home` and
`backlog-home`; the queue and the board keep `queues` and `backlog`, so filter
routes and saved tabs still open them, and a layout saved before the change has
its Bugs and Backlog page tabs renamed as it is read.

Apart from dashboards, the rail navigates; it does not create.

## Filing something

There is one dialog, and one Type select spanning both stores:

```
New item ▸ Type:  Bug · Regression · Chore         →  bugs/BUG-NNNN.md
                  [Project ·] Epic · Story · Task  →  backlog/{PROJ,EPIC,STORY,TASK}-NNNN.md
```

**The form follows the Type.** A bug is asked for a severity, a story for a
parent and an estimate, a project for the phase its descendants inherit — and
in tracker mode every backlog type is also asked for a target date. Whether a
Parent row appears at all is derived from the hierarchy rules rather than listed
per type, which is why an epic is offered one in tracker mode (there are
projects to hold it) and not outside it (there are none).

**New Item** in the top bar opens it with nothing preselected — you say what the
thing is, and that decides which store it lands in. Two per-store buttons asked
you to choose a store before saying what you were filing, which is backwards:
the store is a property of the thing.

Each page also files its own kind, next to **Save as view**, so the button
sits beside the list the new record will appear in:

| page | buttons |
|---|---|
| Bugs | **Bug** — opens the full mask, with a markdown editor and link staging |
| Backlog | **[Project ·] Epic · Story · Task** — the page, preselected and titled for the type |

## Search

**The top bar's centre is the search field, and Ctrl+K puts the caret in it:** global fulltext search (the results hang from the field as you type), across both stores and over what is
actually *in* the files — the title and the reference, yes, but also the
description, the acceptance criteria and every comment. That last one is the
point: the thing you remember about a bug three weeks later is usually a phrase
somebody wrote in a thread, not its summary line.

**Enter opens every match as a page.** With nothing picked in the dropdown, Enter
opens a table of all the matches (up to 1000): reference, store, type, title,
status, assignee, where it matched and the snippet, sortable, paged and
exportable, a row opening its record like a row of the queue. Pick a result with
the arrow keys first and Enter opens that record instead.

Each result says **where** it matched and shows a snippet of it, with your terms
marked. A list of titles cannot tell three bugs about "the importer" apart; the
one you want is the one whose comment mentions the timeout, and the row says so.

Terms are ANDed but need not share a field — one may be in the title and the
other in a comment, which is how people actually narrow a search. A reference
beats a title beats a body beats a comment, and ties break on most recently
updated.

The matching happens on the **bridge** (`GET /api/search?q=`), because the list
endpoints return summaries: a client-side search can only ever match the columns
it was given. Every record is read and scanned per query — a store is a few
hundred markdown files a human triages by hand, and when that stops being true
the endpoint is where an index goes.

**Ctrl+F finds text in the open item** — the focused tile, whatever it shows. The
matches are marked in place, Enter and Shift+Enter step through them, Esc closes
it and takes the marks off. It is the other half of search: Ctrl+K is *which
record*, Ctrl+F is *where in this one*. Only text on screen is searched, not what
is typed into a field.

## Opening things without losing your place

Every list opens records by replacing something — the row takes over the tile
you were in, or arrives as a tab in front of it. That is right for working
through a queue and wrong for the thing triage mostly *is*: two records side by
side, a bug and the story it blocks, somebody's overdue list and the one item
you are about to ask them about.

Two gestures for that, in the bug queue, the ticket list and the Tracker
dashboard alike — and every cell of a row is a drag handle, so you do not have
to aim for a particular column:

| gesture | what happens |
|---|---|
| **drag a row onto any tile** | that tile displays the record. Every tile that can take it is outlined while you drag; panels are not offered, because dropping a bug onto the filter rail means nothing |
| **Ctrl-click a row** (⌘ on a Mac) | opens it **without taking the list off screen** — a floating window by default, or a genuinely background tab that waits for you. Set which in **Settings › Behaviour** |

Neither replaces the plain click, because neither is discoverable on its own.
**Shift-click is left alone**: it is the table's range-select and the one
selection gesture with nowhere else to go.

Dragging a row out of BugDesk entirely — into an editor, a chat window, a commit
message — pastes its reference (`BUG-0042`), which is the only thing an outside
program could usefully do with it.

## Hierarchy

The backlog is a tree and reads like one:

```
▼ EPIC-0001  Auth rewrite
  ├─▼ STORY-0007  Log in with SSO
  │   ├── TASK-0031  wire OIDC client
  │   └── TASK-0032  session cookie
  └─▶ STORY-0008  Revoke propagation   +2
```

- **Guide lines and a fold caret** on every row with children. What's folded is
  saved to your profile, so a big epic stays folded between sessions, and a
  folded row shows how much it is hiding.
- **A filtered tree keeps ancestors as context**, dimmed. A story that matches
  is meaningless floating at the root with nothing saying which epic it belongs
  to — and an *unparented* story reads as a problem precisely because every
  other row sits under something.
- **The tile breadcrumb is the ancestry**: opening a task shows
  `Backlog › EPIC-0001 › STORY-0007 › TASK-0031`, each crumb navigable.

## Backlog lifecycle

The status **vocabulary** is shared by all three types. The **ladder** each one
walks is not:

```
PROJECT draft ──────────────▶ in-progress ──────────────▶ done
EPIC    draft ──▶ refined ──▶ in-progress ──────────────▶ done
STORY   draft ──▶ refined ──▶ in-progress ──▶ review ──▶ done
TASK    draft ──────────────▶ in-progress ──────────────▶ done

(any state) ──▶ dropped        done ──▶ reopen to the previous state
```

| status | meaning |
|---|---|
| `draft` | captured, not yet worth starting |
| `refined` | criteria, estimate, a place in the tree — **anyone can pick it up** |
| `in-progress` | someone is on it (`assignee` says who) |
| `review` | built; criteria being checked by someone other than the builder |
| `done` | criteria met |
| `dropped` | decided against. Off every ladder; the file stays, with a comment saying why. |

**An epic is never `review`** — an epic is not reviewed as a unit, its stories
are, one at a time. **A task is never `refined`** — it goes straight from draft
to in progress. That is about the ladder, not the criteria: **a task does not
inherit its parent's acceptance criteria**, it has its own or none. **A project
is neither `refined` nor `review`** — it is a container, and what "done" means
for it is that the work inside it is done. Sharing the
vocabulary keeps one status enum in the filter editor and one set of pills in
the CSS; varying the ladder is what stops either surface offering a transition
that means nothing.

The bridge enforces it: a status the type's ladder does not contain is rejected
with the ladder in the error, and retyping an item onto a shorter ladder clamps
its status **downward** — a story in `review` demoted to a task becomes an
`in-progress` task, never a `done` one, because nobody decided it was done.

## Record types and workflows

A project can add types of its own (a Question with open, answering,
answered and dropped; a Decision copied from Story), give statuses roles
and resolutions, and relabel, trim or retire the built-in types, all in
Settings › Record types. What each type can do from each status — its
moves and actions, the flows they run, and the mass actions — is set in
Settings › Workflow. Both are saved in `.bugdesk/project.json`; the help
(**?**) has a topic for each.

- [docs/record-types.md](docs/record-types.md) — the contract: the
  `schema`, `resolutions` and `numbering` keys, how a record is read, and
  how a retype or a convert maps its status.
- [docs/howto-migrate-record-types.md](docs/howto-migrate-record-types.md)
  — moving an existing project onto types of its own: roles for the
  statuses you added, a new type and retyping records into it (one at a
  time: there is no bulk retype), prefixes, retiring and deleting.
- [docs/howto-workflows.md](docs/howto-workflows.md) — creating and
  adapting workflows: actions and flows in Settings › Workflow, a worked
  Question example, a copied type, what to fix when statuses change, mass
  actions, the `workflow` keys, and how the agents follow them.
- [docs/automations.md](docs/automations.md) — scripts and API calls a
  flow's *Run an automation* step runs, or a trigger runs when a record is
  created, changes status or assignee, or gets a comment (Settings ›
  Automations): defining them, allowing a script (or a secret) on a machine,
  the security model, the `BUGDESK_*` variables a script gets, and examples.

## Tracker mode

```bash
./run.sh --tracker          # or BUGDESK_MODE=tracker ./run.sh
```

A different job, over the same files. The bug queue and the backlog are things
you work **in**: you pick something up, change it, close it. A tracker is
something you work **from** — a record of work you have handed to other people,
most of whom never open this checkout and some of whom have no idea it exists.

**Nobody else updates it.** Everything in it arrived because you, or an agent on
your behalf, put it there after a meeting, an email or a message. That is the
fact the whole mode is designed around, and it is why the dashboard leads with
what the tracker *cannot* tell you as prominently as with what it can.

**It is not a mode of a repo — it is a different app over the same file format.**

| | changes |
|---|---|
| where it lives | **not in your repo.** `[tracker] path` in [`projects.toml`](#projects); without one, `~/.bugdesk/<project>/` (`%APPDATA%\BugDesk\<project>\` on Windows), one folder per tracked project |
| port | **picked automatically** — the next free one from 8766 |
| top nav | **TRACKER, and only Tracker.** No Bugs, no Tickets: everything is reached from the dashboard |
| types | adds **`project`** above epics; drops the bug types, since there is no bug store |
| assignees | **people only** — no `<name>_agent` is created or offered |
| fields | **`due`** (target date) and **`reporter`** on every record |
| board | a **Due** column, sorted chronologically, painted as a pill |
| left rail | **Projects** instead of Work packages; views lead with Overdue |
| skill | [`/tracker`](skills/tracker/SKILL.md) |

### Where the files are

```
~/.bugdesk/                       %APPDATA%\BugDesk\ on Windows
  acme-migration/                 one folder per tracked project
    tickets/                      PROJ-/EPIC-/STORY-/TASK-NNNN.md
    attachments/
    config/                       who you are, the roster, your window layout
  client-beta/
    ...
```

**Not in a repo, and that is the point.** A tracker is a record of work handed
to other people: it is not about the code in any checkout, most of the people in
it have never seen that checkout, and committing it would put private notes
about colleagues into a shared history. `bugs/` and `backlog/` inside a project
are the wrong home for it in every respect — including the names.

So a tracker has **no history and no backup** until you give it a repository of
its own. BugDesk does not do that by itself; it warns when it opens, and the
warning's **Initialize git** runs `git init` in the tracker's folder (and
**Add remote…** then gives it somewhere to push). See the API section.

With a `[tracker] path` in [`projects.toml`](#projects), `--tracker` opens that
one — the same tracker every project page shows as its Tracker section — and
`--project <name>` still picks another. Without one, the project is named by
the **directory you start the tracker from**, so
`cd ~/work/acme-migration && bugdesk --tracker` gets you that tracker and
nothing else. Override with `--project <name>` or `BUGDESK_TRACKER_PROJECT`;
move the root with `BUGDESK_TRACKER_HOME`.

**The port is picked automatically** in tracker mode: a tracker is a personal
tool you open when you want it, usually alongside a BugDesk already running on a
repo, so a fixed port would collide with the thing you were already using. An
explicit `ASPNETCORE_URLS` is still honoured — the automatic choice only fills a
gap, it does not override a decision.

**BugDesk answers only to its own names** (both modes): `localhost` and
`*.localhost`, an IP address, and this machine's name (and that name with
`.local`). A request for any other name is refused with 421, so a web page
that points its own name at your machine (DNS rebinding) cannot reach it.
**Upgrading:** if you reach BugDesk by another name — a reverse proxy, a NAS
or Docker host name, a LAN alias — that used to work and now gets 421, add the
name to `BUGDESK_ALLOWED_HOSTS` (comma-separated; `*` for any); the 421 page
and the server's log say so too. Behind a host's secret (`BUGDESK_HOST_SECRET`)
the host decides, and the name is not checked.

**A request from another site cannot change anything.** Every request that is
not a read — a record saved, the workflow, an automation — is refused (403)
when the browser says it came from a page that is not BugDesk's own
(`Sec-Fetch-Site`, `Origin`). Scripts and the skills send neither, and are
not affected.

### One section, not three

The top bar carries **Tracker and nothing else**. Tickets and the bug queue are
not top-level entries: a tracker has no bug store at all, and the ticket list is
something you reach *from* the dashboard rather than a competing place to be.

That is also why **clicking a row keeps you on the tracker**. The ticket opens
as a **tab in the dashboard's own tile** — the dashboard stays, one tab-click
away — and the ticket page sits *under* Tracker in the section hierarchy, so the
lit chip and the left rail do not change under you. You clicked a late ticket to
see who had it; losing the list of everything else that was late is not a
reasonable price.

Not a split, either: two half-width tiles means a ticket whose description wraps
every four words. **Open beside the dashboard** is in the right-click menu for when
you do want them side by side — a deliberate choice rather than the default.

### The project level

```
PROJ-0001  Q4 vendor migration          due: 2026-12-15
 ├ STORY-0002  Finance feed cutover     assignee: priya  due: 2026-09-05
 │  └ TASK-0003  DPA to legal
 ├ STORY-0004  Operations feed cutover  assignee: sam    due: 2026-10-01
 └ TASK-0005   Confirm analytics owner  assignee:        due:
```

**A story or a task may hang directly off a project** — `TASK-0005` above does.
Most tracked work is one or two levels deep, and an epic that exists only to
hold one task is a record nobody reads, so the level in between is optional
rather than required. The picker preselects the conventional level and loosens
in one click.

A project is a **container**, so it is never `refined` and never in `review`:
it has no acceptance criteria of its own, and its stories are what get
reviewed, one at a time. Its ladder is `draft → in-progress → done`, and the
bridge rejects anything else with the ladder in the error.

### Target dates

`due: 2026-09-05`, or **empty**. An empty one is **inherited** from the nearest
dated ancestor, exactly as `phase` is — a task under a story due on the 14th is
due on the 14th, and the dashboard does not report it as undated. Nothing is ever
copied down, because a copy stops tracking the original the moment it moves.

**The inherited date shows in the field itself**, badged `inherited`, and it is
writable: type over it and it becomes this record's own, clear it and it goes
back to inheriting. The badge goes the moment you edit, because those are the
same date with different futures — an inherited one moves when the parent does.

Saving a record you did not touch the date on **keeps it inheriting**. Adopting
the value on screen just because the page was saved would quietly stop the item
tracking its parent, with nothing on screen having said so.

Both of those — `inherited`, and `after PROJ-0001` when a date overruns its
parent — are small pills on the same line as the input, not notes underneath it.
They are about that field, and reading as a separate paragraph about the record
is not what they mean.

**A sub-item due after its parent is flagged, not refused.** Plans slip one
piece at a time, and forbidding it would only make people put in dates they do
not mean. But it always means the parent's date is already wrong and nobody has
moved it — whoever is watching the parent still thinks it lands on the 14th. Empty is a real state, not a missing value: it
means nobody has committed to a date, which is exactly what a tracker exists to
surface. The bridge rejects anything that is not `YYYY-MM-DD` rather than
storing it — a date that cannot be parsed can never be overdue, so it would sit
in the one blind spot this tool must not have.

"Overdue" is computed **in the browser**, from the reader's own today. A server
answering with *its* today is wrong the moment a tab is left open past midnight
or someone is in another timezone. It is one definition
(`dueState` in `ui/js/ticketdesk/backlog_data.js`) read by the dashboard, the
Due column and the `dueState` filter field, so the three cannot disagree.

Two states are deliberately **not** on the schedule:

- **`none`** — no date. Not "on time": unanswerable, and given its own section.
- **`done`** — closed. A date that passed after the work was delivered must not
  burn red forever.

### `reporter` — what makes "what I assigned" answerable

`assignee` says whose court something is in. `reporter` says whose *list* it is
on. Without the second field, "what did I hand out" has no answer at all — so
every record created in BugDesk stamps `reporter` with the configured human
name, and the dashboard offers **Everyone / Assigned by me / Out with others**.

It is a scope rather than the default because records written before the field
existed carry none, and a dashboard that silently hid all of them would look
like a tracker with nothing in it.

### The dashboard

The Tracker home is a standard dashboard (STORY-0047): the same grid, tiles and
tile settings as every other one, built from FlexDesk's list and people tiles.
Its default is built into BugDesk (`ui/js/dashboards/homes.js`). Move, add,
remove or configure a tile and the changed home is saved as an override in the
**tracker's** `.bugdesk/project.json` (id `home-tracker`, `"home": "tracker"`),
where it replaces the default for everyone who uses this tracker; **Reset to
default** in its header deletes the override. The override is never listed in a
rail. **Everyone / Assigned by me / Out with others** at the top narrows every
tile, and every list a click opens, to the whole store, to what you are the
reporter of, or to what is assigned to somebody else.

Four tiles by default, in the order a manager reads them:

| tile | what it answers |
|---|---|
| **Overdue** | worst first, **with a name on every row** — "3 overdue" is a number you nod at, "Priya, 9 days late, the finance sign-off" is one you act on |
| **Due in the next 7 days** | what is about to become the first section |
| **Who has what** | one row per person, sorted by overdue count then by how late their worst item is — the list is read top-down and stopped at, so the order *is* the priority. Unassigned work is a row here called "Nobody" |
| **Needs a name or a date** | open work with no assignee or no target date — the holes in the tracker itself |

The last one is the point. A tool that reports only on the work it knows about
is most confident exactly where it is least complete, and an undated item is
invisible to every other question on the page.

Every row opens the item as a tab beside the home; **Open as a list** opens the
same set as a filtered list; right-click gives open beside, open in a window,
"everything on this person", "everything in this project", copy reference and
delete. A person opens the list of what is on them.

### Deleting

A tracker is one person's follow-up list, so a mis-filed ticket is noise rather
than history — and unlike a backlog, **it is not in a repo**, so `dropped` is not
the only sensible answer and `git checkout` is not available if you regret one.

Delete is offered **in tracker mode only**: on the ticket page, and from the
right-click menu on the Tracker dashboard and the ticket list. In a shared
backlog the answer is still `dropped`, with a comment saying why — the decision
not to build something is worth keeping, and somebody will ask about it later.

**Deleting something with work under it asks first**, because there are two
defensible answers and no safe default:

| | |
|---|---|
| **keep what is under it** | the descendants take the deleted item's own parent, so the tree closes over the gap instead of scattering its children to the root |
| **delete everything** | the item and its whole subtree, named in the confirmation before it goes |

The bridge refuses a bare `DELETE` of anything with descendants (409, with the
count) precisely so that question cannot be skipped by accident.

**Nothing is unlinked.** The files move to `trash/` inside BugDesk's own config
directory — `~/.bugdesk/<project>/config/trash/` for a tracker, `.bugdesk/trash/`
in a repo — which is out of git's way in both cases, and out of the *store*
directory, which the file watcher is pointed at.

### Keeping it current with an agent

The [`/tracker`](skills/tracker/SKILL.md) skill teaches an agent the format, and
[`INTAKE.md`](skills/tracker/INTAKE.md) is the operation the mode exists for:

```
/tracker intake <meeting minutes | email thread | chat export | standup notes>
```

It extracts statements about tracked work, matches them to items, **shows you
the whole changeset before writing anything**, and records a provenance comment
on every item it touches — quoting the source, dated to the *source's* date, and
saying what it could not resolve.

The rules that matter are the refusals, and they are in the skill because an
agent writing a lot of records at once from prose, about people who are not
there to correct it, is the most dangerous thing in this repo:

- **Never invent a target date.** Not to fill a gap, not because one seems
  reasonable. An empty `due` is information.
- **Never move a date without a comment saying why.** The slip history is
  usually the real finding.
- **A missed date with no replacement stays missed.** Moving it forward to keep
  the tracker tidy deletes the fact you needed.
- **If the source does not say it, it did not happen.** "The migration went
  well" is a comment, not a `done`.
- **Silence is a finding** — an item nobody mentioned gets reported to you, not
  commented on.

## Claude Code integration

BugDesk ships three skills that teach Claude the file formats, the lifecycles,
and how to read/write the stores directly. They use **the files and nothing
else** — not "no server required", but no HTTP call at all, including for the
names and the roster, which they resolve from the same profile and config files
the server reads:

- [`skills/bugs/SKILL.md`](skills/bugs/SKILL.md) — `/bugs`
- [`skills/backlog/SKILL.md`](skills/backlog/SKILL.md) — `/backlog`, including
  `/backlog refine`, whose playbook is
  [`REFINEMENT.md`](skills/backlog/REFINEMENT.md)
- [`skills/tracker/SKILL.md`](skills/tracker/SKILL.md) — `/tracker`, including
  the source→update pass in [`INTAKE.md`](skills/tracker/INTAKE.md)

### The working sequence

Both `/bugs` and `/backlog` follow the same **claim-first sequence**, and it is
required rather than suggested:

```
[refine first, if it isn't refined]   backlog only — and it is a gate, not a nicety
claim      status + assignee -> the agent
commit and push                       ← the record alone, before any work exists
do the work
hand back  status + assignee -> the human, with a comment
commit and push
```

**The claim is pushed before the work starts** because the stores are committed
and shared. Until it is pushed, nothing says the item is taken — it sits in
`open` or `refined` (which explicitly means *anyone can pick this up*) and
somebody else does. The claim commit is the announcement, and a rejected push is
how the agent finds out it lost the race rather than discovering it in a merge
conflict three hours later.

Refinement gets its own commit ahead of the claim, because an agent that writes
its own acceptance criteria and then satisfies them has marked its own homework.
Pushing them first, on their own, is the human's moment to correct them.

**BugDesk itself never commits anything**, in either mode: the server does not
shell out to git, so every record edit — yours in the UI, the agent's in the
file — is left in the working tree. That is why `/bugs` and `/backlog` open with
`git status` on the store and commit whatever they find there **as its own
commit** before claiming anything: without that sweep, your afternoon of triage
rides along inside the agent's claim commit, and neither of you can see who
changed what afterwards. Everything the skills do after that — a comment, an
assignment, a status change, a new record — is committed and pushed the moment
it is made.

Install them into whichever project Claude will be working in (not necessarily
this repo — BugDesk is usually a sibling tool pointed at your project's own
stores via `BUGDESK_BUGS`):

```bash
# available in every project:
ln -s "$(pwd)/skills/bugs"    ~/.claude/skills/bugs
ln -s "$(pwd)/skills/backlog" ~/.claude/skills/backlog
ln -s "$(pwd)/skills/tracker" ~/.claude/skills/tracker

# or scoped to one project:
mkdir -p /path/to/your-project/.claude/skills
ln -s "$(pwd)/skills/bugs"    /path/to/your-project/.claude/skills/bugs
ln -s "$(pwd)/skills/backlog" /path/to/your-project/.claude/skills/backlog
ln -s "$(pwd)/skills/tracker" /path/to/your-project/.claude/skills/tracker
```

The skills work on the files alone — BugDesk does not have to be running, and
they will not call it if it is. They read the same per-user profile the UI
writes (`.bugdesk/user-<slug>.json`), so the two agree on who the agent is
without any configuration; `BUGDESK_AGENT` only matters in a checkout where
nobody has ever set a name.

## FlexDesk

`ui/` depends on [FlexDesk](https://github.com/nor-os/FlexDesk) for its
kernel — event bus, settings store, state machine, the content registry, the
host port, taxonomy/entity-catalog plumbing.

The dependency is **pinned in `package.json` and vendored** into
`ui/vendor/flexdesk/`, which is committed. Both halves are deliberate: npm
decides *which* bytes, and `ui/vendor/` holds them because the UI has no build
step — `index.html` loads ES modules straight off disk through an import map,
and `node_modules/` is not on the served tree.

```bash
npm install                # fetch the pinned flexdesk
npm run sync:flexdesk      # copy its dist/ into ui/vendor/flexdesk/ + stamp VERSION
npm run check:flexdesk     # verify the vendored copy matches, change nothing
```

`check:flexdesk` exists because a stale vendor directory is otherwise
invisible: the app boots perfectly well on last release's code.

The window manager is FlexDesk's own (`WindowManager` from `@flexdesk/wm`), not
a copy: the local fork that used to live in `ui/js/tiling/wm.js` is gone. What
stays in `ui/js/tiling/` is BugDesk's side of the boundary — the taxonomy of its
kinds (`kind_taxonomy.js`), the shell glue that builds the page around the WM
(`install.js`: top bar, desktops, the WM options BugDesk switches on), its own
Ctrl+K palette (`command_palette.js`), Back-button handling (`history_nav.js`)
and the project switcher (`project_switcher.js`).

## Embedding BugDesk

Another FlexDesk application (AI Desk, for one) can show BugDesk's own pages —
the bug list, the ticket mask, the backlog board and item, the New item page,
the filter rail — in its own tiles and floating windows, one project per copy,
side by side, against a stock BugDesk server. Nothing is forked or proxied into
shape; the host imports the modules from the project's own URL.

### Loading a copy

```js
// Behind the host's proxy, BugDesk's /p/alpha/ is at /bugdesk/p/alpha/.
const alpha = await (await import('/bugdesk/p/alpha/js/ticketdesk/embed.js'))
    .createBugDeskEmbed({ eventBus, kindPrefix: 'bugdesk:alpha/' });
```

Each project prefix is its own module graph — a different URL is a different
module instance — so each copy has its own records, config, saved filters and
event stream. **A copy works out where it lives from its own URL**
(`import.meta.url`): its API is `<root>/api` (here `/bugdesk/p/alpha/api/`),
the live stream `<root>/api/events`, the tracker's API `/t/api` of the same
server (here `/bugdesk/t/api`). With no `window.__BUGDESK_CONFIG__` on the page,
importing the copy **fetches its config from its own `api/config` before any
module that reads it is evaluated** (a top-level await in
`ui/js/core/page_config.js`), so the import resolves only once the copy knows
who it is; if that request fails, the import fails with the address that did.
On BugDesk's own pages none of this changes: the API is relative and the
config is the one `index.html` publishes.

The host must not set `window.__BUGDESK_CONFIG__`: its presence means "this is
BugDesk's own page".

**Settings outside the checkout.** A host that manages a project's settings
itself (and must not leave uncommitted changes in the project's repository)
names a folder of its own as the project's `config` in the `projects.toml` it
passes with `BUGDESK_PROJECTS` (see [Projects](#projects)). BugDesk then keeps
that project's `project.json` and per-user files there, and the host's writes
through `POST /api/project/*` land there too. Check `GET /api/project` › `path`
to see that it took.

**Only the host on the port.** A host that runs BugDesk as a sidecar on a
loopback port and puts its own sign-in in its proxy (AI Desk does) leaves the
port itself open to every local process, which could read and write records
there without passing the host's checks. Set `BUGDESK_HOST_SECRET` and BugDesk
answers only requests that carry the same value in an `X-BugDesk-Host-Secret`
header: every other request, with the header missing or wrong, gets `401` and
`{ "ok": false, "error": … }` and nothing else, whether it asks for the API,
the `api/events` stream or the UI's own pages and scripts. With the right value
BugDesk behaves exactly as without the setting. Unset or empty, nothing
changes. The value is never logged or returned (not in `api/config` either);
at start-up the log says once that host-secret mode is on. The host's side:

- generate a fresh, unguessable secret for each start (32 random bytes, say);
- pass it to BugDesk in `BUGDESK_HOST_SECRET` at start, never on the command
  line, where other local users can read it;
- add `X-BugDesk-Host-Secret` to every request its proxy forwards, the event
  stream included, and to its own calls (a readiness probe on `api/projects`);
- strip any `X-BugDesk-Host-Secret` a browser sent before adding its own;
- keep the browser's `Host`, or set `X-Forwarded-Host` to the address the
  browser used (`desk.example.com`): every write from a page carries an
  `Origin`, and BugDesk refuses one whose `Origin` matches neither, with `403`
  (a request from another site). A proxy that rewrites `Host` and does not set
  `X-Forwarded-Host` loses every save from the embedded UI.

The check runs before anything else, so a header that names the user (a
trusted user header, STORY-0058) is only ever read from a request that proved
it came through the host.

### The entry points

| import from `<root>/js/…` | export | what it is |
|---|---|---|
| `ticketdesk/embed.js` | `createBugDeskEmbed({ eventBus, kindPrefix, logger })` → `Promise<embed>` | loads both stores, then builds every kind below; the convenient way in |
| `ticketdesk/pages.js` | `createTicketDeskContent({ eventBus, kindPrefix })` → `{ kind: factory }`; `filtersLoaded()` | the bug pages: `queues`, `ticket`, `home`, `panel:left`, `panel:right`, `panel:bottom`; a promise for the saved filters it started loading |
| `ticketdesk/backlog_pages.js` | `createBacklogContent({ eventBus, kindPrefix })` | `backlog` (board / list), `item` |
| `ticketdesk/new_item.js` | `createNewItemContent({ eventBus, kindPrefix })` | `new-item` |
| `ticketdesk/live.js` | `installLiveUpdates({ eventBus, logger })` | the copy's SSE stream |
| `tiling/kind_taxonomy.js` | `embedKinds()`, `namespaceWm(wm)` | taxonomy entries for the host; the WM as the copy's pages see it |

Used directly, `pages.js`'s content needs the copy's stores loaded first
(`loadData()` from `data.js`, `loadBacklog()` from `backlog_data.js`), as
`tiling/install.js` does for BugDesk's own page. `createBugDeskEmbed` does that
and returns:

| member | |
|---|---|
| `content` | `{ '<prefix><kind>': factory }` for the host's `createContentRegistry` |
| `kinds` | the same kinds as `createTaxonomy({ kinds })` entries, `topNav` and record ancestors namespaced; merge them into the host's taxonomy (re-point the sections `<prefix>bugs-home` / `<prefix>backlog-home` / `<prefix>home` at the host's own if it likes) |
| `kind(name)` | a BugDesk kind as the host's WM knows it: `kind('ticket')` → `'bugdesk:alpha/ticket'`, `kind('panel:left')` → `'panel:bugdesk:alpha/left'` |
| `event(name)` | a store event as it appears on the host's bus: `bugs:changed`, `backlog:changed`, `store:changed`, `project:changed`, `git:changed`, `filters:changed` |
| `filters()` | `{ bugs: [...], backlog: [...] }` — the rail's builtin and saved filters, `{ key, label, icon, builtin, count }`, counted now. The saved filters are loaded before `createBugDeskEmbed` resolves. Redraw on `event('bugs:changed')`, `event('backlog:changed')` and `event('filters:changed')` (a saved filter added, renamed or deleted) |
| `start({ wm })` | after the host's WM exists: opens `<root>/api/events`, and installs the record-link click and record drop handlers (document-level, each copy answers only for its own); idempotent, returns `{ stop() }` |
| `reload()` | re-read both stores (the stream does this by itself) |
| `config`, `root`, `apiBase`, `apiUrl(path)` | what the copy found out about itself |

### Opening BugDesk's pages in the host

Through the host's FlexDesk `WindowManager`, with the namespaced kind:

| page | kind | props |
|---|---|---|
| bug list | `kind('queues')` | `{ filter: 'active' }` — a builtin key (`needs-reply`, `active`, `all`, `open`, `investigation`, `testing`, `snoozed`, `closed`) or a saved filter's id; or `{ expr, label }` for an unsaved one |
| ticket mask | `kind('ticket')` | `{ id: '#42', label: '#42' }`; `{ mode: 'new' }` files a bug, `{ mode: 'search' }` searches |
| backlog board / list | `kind('backlog')` | `{ filter: 'board' }` (or `active`, `mine`, `all`, …, a saved id), `{ expr, label, flat: true }` |
| backlog item | `kind('item')` | `{ id: '7', label: 'STORY-0007' }` |
| New item | `kind('new-item')` | `{ kind: 'bug' \| 'story' \| …, parent }` |
| filter rail | `kind('panel:left')` | `{ section: 'bugs' \| 'backlog', dashboards: false }` — pinned to one store, without the Dashboards group |

e.g. `wm.openInPrimary(alpha.kind('queues'), { filter: 'active', label: 'Active' })`,
or `wm.navigate(alpha.kind('ticket'), { id: '#42' }, { dest: 'window' })` for a
floating window. Inside, the pages navigate by themselves — a row opens its
ticket in a tab, a crumb walks up — always under their own project's names.

### Namespacing kinds

BugDesk's kinds are plain words (`queues`, `ticket`, `backlog`, `item`), its
saved layouts name them, and they do not change. Two projects in one shell would
register the same words, so a host passes **`kindPrefix`**, and every kind the
copy registers — and every kind its pages open — is `<kindPrefix><kind>`,
except the panels: FlexDesk's WM knows a panel only by the leading `panel:` of
its kind, so the prefix goes after that marker — `panel:<kindPrefix>left`,
`…right`, `…bottom` — and an embedded filter rail stays chrome (never the
"primary" tile its own clicks would replace, no split buttons). The
pages are handed a window manager that adds the prefix to each kind it is asked
to open (`namespaceWm`), and BugDesk's own taxonomy for their breadcrumbs, so
nothing inside the copy is renamed. The same prefix scopes the copy's store
events on the host's bus (`<kindPrefix>bugs:changed`, `…backlog:changed`,
`…store:changed`, `…project:changed`, `…git:changed`), so one project's change
never reloads or claims another's open record. Set it once per copy and keep
it stable: a host's saved layouts store the namespaced kinds, and a second,
different prefix for the same copy is refused. With one project and no prefix
the kinds are BugDesk's own words.

### What the host provides

- **FlexDesk 0.18.1**, under the import map names BugDesk uses
  (`@flexdesk/core`, `/wm`, `/widgets`, `/host`, `/tiles`, `/charts`, `/canvas`,
  `/flow`, `/git`). The copy's bare imports resolve through the host's map, so the
  copy shares the host's FlexDesk — one `WindowManager`, one settings store, one
  tooltip service. Use the version `ui/vendor/flexdesk/VERSION` names.
- **An event bus** (`EventBus` from `@flexdesk/core`), the one the host's WM is
  built with: the pages emit `toast:show` and `notification:show` (the host's
  `NotificationCenter` shows them) and follow `wm:changed`.
- **A stock `WindowManager`** passing `ctx.wm` to its content (FlexDesk does).
  The pages call `navigate`, `navigateUp`, `openInPrimary`,
  `openInTabFromContext` and read `desktops.active().tree`. BugDesk switches on
  `backToOpenList`, `floatActiveTab`, `promoteInPlace` and `snapPromotion`
  (`tiling/install.js`); the pages work without them, but Backspace and
  floating behave as they do in BugDesk only with them. Optional in `ctx`:
  `tableStore` (`createTableStateStore`), which keeps a list's sort and columns
  across tab switches.
- **Material Symbols Outlined** (the `material-symbols-outlined` class): every
  icon in the pages is a ligature of it.
- **Tokens and styles.** FlexDesk's `tokens.css` and `flexdesk.css`, then
  BugDesk's component stylesheets from the BugDesk server (any project prefix;
  the files are the same): `css/tokens.css`, `css/components/controls.css`,
  `css/components/containers.css`, `css/bugdesk_controls.css`,
  `css/tiling/tile.css`, `css/ticketdesk.css`, `css/ticketdesk_filters.css`,
  `css/ticketdesk_md.css`, `css/backlog.css`. Not `base.css` or
  `main_new.css`: they style BugDesk's page itself. A copy injects no styles.
  **Three of these are global, not scoped to BugDesk's pages:** `css/tokens.css`
  and `css/bugdesk_controls.css` set `:root` tokens, and `css/tiling/tile.css`
  styles every `.twm-*` tile, splitter and tab of the host's WM (it is BugDesk's
  tile chrome). Load them before the host's own theme so the host's tokens and
  tile chrome win, or leave `tile.css` out and accept the stock FlexDesk tile
  chrome around BugDesk's pages; the rest only style BugDesk's own classes.
- **`/attachments/` routed to BugDesk.** Images in records are written as
  root-relative `/attachments/<name>` and stay that way; the server finds the
  file in whichever store has it.
- **A configured user.** An embedded copy cannot show the first-run name
  prompt: start BugDesk with `BUGDESK_USER`, or a `[user]` in projects.toml, or
  comments are signed `reviewer`. A host with its own sign-in can also name the
  signed-in user per request — see [Behind a host's sign-in](#behind-a-hosts-sign-in).
- Optional: an element `#sim-status`, where the pages write their one-line
  status ("Saved #42"); without it those lines go nowhere.

What a copy does **not** bring along is BugDesk's page chrome: the top bar,
the project switcher (it navigates the whole window to another `/p/<name>/`,
and keeps its page-relative `api/`), the Ctrl+K palette, the Settings page (an
embedded snooze notice names Settings › Record types instead of opening it), the
alert rules, the Changes pane's git warnings and the dashboards (including the
section homes `bugs-home` / `backlog-home`, whose kinds `embedKinds()` still
lists so the taxonomy's pointers resolve). Those are `tiling/install.js`'s, for
BugDesk's own page.

### Behind a host's sign-in

BugDesk has one user per process. A host that puts its own sign-in in front of
BugDesk (AI Desk's `/bugdesk/` proxy) can name the signed-in user **per
request** instead, so records, filters and settings are that person's rather
than the process user's:

```sh
BUGDESK_TRUSTED_USER_HEADER=X-AIDesk-User   # the header the host sets
```

With it set, a request carrying `X-AIDesk-User: ada` is ada's:

- `GET /api/config` answers `humanAuthor: "ada"` and `agentAuthor:
  "ada_agent"` (or the agent ada's profile names), `user: "ada"`;
- what the UI writes defaults to ada: the comment author, the `## History`
  actor, the default `reporter` and `assignee` of a new bug or backlog item;
- ada's saved filters, settings and layout live in her own
  `user-ada.json` / `state-ada/` beside the process user's, created on her
  first save. Two people behind one host never see each other's, and neither
  changes the process user's profile or `active.json`;
- `POST /api/config/user` is refused (409): who ada is is the host's business.
- the header alone does **not** add ada to the project's roster
  (`collaborators`): it names who is asking, not who belongs to the project.
  She is added, like anybody, once a record is assigned to her, and that
  includes a new record she files herself, whose assignee defaults to her
  (see [Collaborators](#collaborators)).

The header's value is the user's name exactly: `oidc_x` and `oidc-x` are two
people with two profiles, where two names typed at the name prompt that differ
only in case or punctuation are one. A request without the header, or with an
empty one, is the process user, as without the setting. A value BugDesk cannot
file under a name (over 128 characters, a control character, the header twice)
is refused with 400.

**Loopback only.** Anybody who can reach BugDesk's port can send any header. The
header is honoured only while every address BugDesk listens on is loopback
(`127.0.0.1`, `::1`, `localhost`); listening anywhere else (`0.0.0.0`, `*`, a
LAN address), BugDesk ignores it and says so once at start-up, naming the
setting.

**The host's duty.** The host must **strip every incoming copy of the header**
from the browser's request and set its own, from its own session — otherwise
any signed-in user can name any other. And since any process on the machine can
reach a loopback port, a host that relies on the attribution should also keep
other local processes out with `BUGDESK_HOST_SECRET` (**Only the host on the
port**, under [Loading a copy](#loading-a-copy)); that check runs before the
header is read.

## Changelog

See [`CHANGELOG.md`](CHANGELOG.md).

## License

MIT — see [`LICENSE`](LICENSE). Third-party code vendored under `ui/vendor/`
(FlexDesk, CodeMirror, KaTeX, Monaco, Plotly, Material Symbols, …) keeps its
own license; see [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
