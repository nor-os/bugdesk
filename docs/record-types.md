# Record types (EPIC-0063)

This is the contract that the server, the UI and the skills implement. The stories
(STORY-0064 to STORY-0073) say what a user sees. This file says what is stored,
what is sent to the UI, and the rules that hold everywhere.

## The rule above all others

**A project whose `project.json` configures nothing behaves exactly as it did
before.** It has the same types, statuses, ladders, prefixes and resolution
prompts, and every existing test passes unchanged, except where a test reads C#
source or skill text that has moved.

**Nothing ever rewrites a record.** That covers removing a field, a status or a
type, and retiring a type.

## Where it is stored: `schema` in `.bugdesk/project.json`

Type definitions live in the existing `schema.<store>.<type>` entries. The store is
`bugs` or `backlog`. Each entry is keyed by the type's machine name.

A **custom type** is an entry whose key is not a built-in type and which has
`"custom": true`. There is no new top-level `types` key, because the word is
already taken twice: by `workflow.types.<store>.<type>` (action lists) and by the
`schema.types` config payload.

```json
"schema": {
  "backlog": {
    "story": { "fields": [], "hidden": [], "statuses": [], "overrides": {} },
    "question": {
      "custom": true,
      "label": "Question", "plural": "Questions", "icon": "help", "color": "#7b61ff",
      "from": "story",
      "parents": ["epic", "story"],
      "retired": false,
      "fields": [ { "name": "asked_by", "label": "Asked by", "type": "text" } ],
      "hidden": ["points", "phase"],
      "statuses": [
        { "name": "open",      "label": "Open",      "category": "active",   "role": "start" },
        { "name": "answering", "label": "Answering", "category": "active",   "role": "work" },
        { "name": "answered",  "label": "Answered",  "category": "finished", "role": "done",
          "resolutions": ["answered", "obsolete", "duplicate"], "resolution": "answered" },
        { "name": "dropped",   "label": "Dropped",   "category": "finished", "role": "dropped" }
      ]
    }
  }
},
"resolutions": {
  "backlog": [ { "name": "answered", "label": "Answered" }, { "name": "obsolete", "label": "Obsolete" } ]
},
"numbering": { "backlog": { "prefix": { "question": "Q" } }, "bugs": { "prefix": "BUG" } }
```

### Type entry keys

| key | built-in types | custom types |
|---|---|---|
| `custom` | absent | `true` (required) |
| `label`, `plural` | optional; overrides the built-in label (STORY-0073) | `label` required; `plural` defaults to label + "s" |
| `icon` | optional override | optional; Material Symbols name, defaults to `label` |
| `color` | optional override | optional `#rrggbb` |
| `from` | — | the type it was copied from when created. Informational only: nothing is inherited live |
| `parents` | optional override of the conventional parents | list of types allowed above it, in this store; `[]` means top level. A guide for pickers, not a constraint |
| `retired` | may be `true` (STORY-0073) | may be `true` |
| `children` | optional: the types that may sit under it (STORY-0082). `[]` is none; absent is any | the same |
| `lifecycle` | `false`: as for a custom type | `false`: one finished status, no moves, not work of its own (STORY-0083) |
| `enter` | optional status rules: `{ "<status>": [{ "field": "x", "required"?: true }] }` | the same |
| `offerNew` | optional: `false` leaves it out of New (the lists' buttons, New item's Type, New child) | the same |
| `fields`, `hidden` | as today | as today. `hidden` lists the built-in fields the type does not use, from the store's Hideable list |
| `statuses` | custom statuses ADDED to the built-in ladder, placed by `after`, as today | the type's WHOLE lifecycle, in order |
| `overrides` | `{ "<builtin status>": { "label"?, "role"?, "resolutions"?, "resolution"?, "removed"? } }` (`label`, `removed`: STORY-0073, see *Built-in types are editable*) | — |

- **Type names:** `^[a-z][a-z0-9_-]{0,39}$`. A name cannot be a built-in type of
  EITHER store or a reserved word (`RecordSchema.Reserved`, plus `bugs`,
  `backlog`, `any` and `all`, which filters and flows already use for a store or
  for every type), and cannot appear twice within a store — nor in both stores:
  a custom type may not take a name the other store's custom types already have
  (a warning on the second store's entry, so the save that adds it is refused).
  A type name means one type in the whole project, as a built-in one does: New
  item, the flows' type lists and the skills name a type without its store.
  The name is fixed once the type is created.
- **A custom type's other keys** (STORY-0067). Its `label` is unique within its
  store, compared ignoring case, against the built-in labels too (the bug mask
  and every picker turn a label back into a type). `parents` names types of the
  same store, never itself; an unknown one is a warning and left out. `icon` is a
  Material Symbols name (`[a-z0-9_]`), `color` `#rrggbb`. A key the type cannot
  use is a problem: `overrides` (a custom type has no built-in statuses to
  override) and `after` on its statuses (the list's order is the lifecycle's).
  An entry with a built-in key and `"custom": true` is read as the built-in type
  with a warning; an entry with an unknown key and no `"custom": true` is left
  out with a warning that says to add it. A save is refused on any of these.
- **A custom type's statuses** may reuse a status NAME the store's built-in
  types have (`open`, `done`, `dropped`…) only with the same category, so one
  word never counts as open on one type and finished on another in a store-wide
  view. Every rule of roles (STORY-0066) and resolutions (STORY-0064) applies;
  its ladder is its statuses in order, less the one holding `dropped`.
- **Children and lifecycle** (STORY-0082, STORY-0083). `children` names types
  of the same store; an unknown one is a warning. Creating, moving and retyping
  a record under a type are refused with a message when the type does not take
  it; records already there stay. A type with `"lifecycle": false` has exactly
  one status, which is finished, and no role rules. It never holds its parent
  open, and lists, boards and counts leave it out. See
  [planning.md](planning.md). A type with `"offerNew": false` is still a type
  in every way, but New does not offer it: its records are made where they
  belong (an Allocation from its parent's table). Settings › Record types has
  it as **Offered under New**.
- **Status rules** (`enter`). For each status the type walks, the fields a
  move into it asks for, in order: a custom field of the type (not a calculated
  one) or a built-in one a person fills in (`ruleBuiltins` in the schema
  payload: bugs assignee, reporter, severity, subsystem, labels; backlog
  assignee, reporter, due, points, phase, subsystem, labels). The move's dialog
  asks for them, filled with what the record has (with the message and
  resolution when the move has a message; otherwise in a dialog of their own,
  for one record or a mass move alike). A `required` field left empty (`""`,
  `[]` or `unsorted`) refuses the move on the bridge too — "Root cause is
  required to move to done." — whoever saves it, and so does creating a record
  in that status. An edit that does not change the status is not held to it, so
  a record that got there before the rule keeps saving. An unknown status or
  field, or a calculated field, refuses the save by name. A bug closed as a
  duplicate (`duplicate_of`) is not held to the rules of Closed.
- **Calculated fields** (STORY-0081): `"type": "calculated"` with a `formula`,
  worked out when read and never written. The language, roll-ups and the circle
  check are in [planning.md](planning.md).
- **Types are kept as entries, never as code.** Built-in types are seeded in
  code (`RecordTypes`). Their key order is the order today's tests pin:
  - bugs: bug, regression, task (labelled "Chore")
  - backlog: project, epic, story, task

  Custom types follow, in file order.

### Status entry keys

| key | meaning |
|---|---|
| `name`, `label`, `category`, `after` | as today. Categories: `active`, `waiting`, `finished` |
| `role` | optional; one of `start`, `ready`, `work`, `review`, `done`, `dropped` |
| `resolutions` | optional; only on a `finished` status. The resolution names it allows, all from the store's catalogue. `[]` means it asks for no resolution. **Absent** means the whole catalogue (today's behaviour) |
| `resolution` | optional; the default, which must be in `resolutions` (or in the catalogue when `resolutions` is absent). With none, the status preselects its seeded default (a built-in's) when it allows it, else the store's (`fixed`, `wont-fix`) when it allows the whole catalogue, else the first it lists; the table always sends the default it settled on |

**Resolution rules, per status** (STORY-0064). They are checked where the table
is built, with the catalogue the same save writes:
- `resolutions` and `resolution` belong to a `finished` status only; on any other
  status (custom, or an override of a built-in that is not finished) they are a
  problem.
- every name in `resolutions` must be in the store's catalogue, and `resolution`
  must be allowed by the status; `[]` (asks none) takes no default.
- A save that breaks a rule is refused, naming the type and the status by their
  labels ("Story: Answered allows the resolution 'nope', which is not in the
  resolution catalogue …"). **Reading** one never fails: the unknown name is a
  warning and is left out, a list left with nothing is read as the whole
  catalogue (a typo must not stop a record from being closed), and a bad
  default falls back as above.

**Role rules, per type.** Each role is held by at most one status.
- A custom type needs a `start` status and at least one `finished` status.
- `done` and `dropped` must be `finished`.
- `start`, `ready`, `work` and `review` must not be `finished`.
- A save that breaks a rule is refused with a message naming the type by its
  label.
- **Reading** a project.json that breaks a rule (a hand edit) never fails: each
  broken rule is a warning, the status keeps its place and loses the role (a
  built-in status keeps its role over a custom one; among the rest, the first
  in order keeps it), and a type with no `start` begins at its first status
  that is not finished (STORY-0066).
- **Overrides** (`overrides.<builtin status>.role`) are read and checked since
  STORY-0066: `""` takes the role away, a role word gives it. The key must name
  a status the built-in type walks (an epic has no `review` to override).
  `resolutions` and `resolution` are read since STORY-0064, on a finished
  built-in status only (closed, done, dropped): an override's list replaces the
  seeded one, and its default the seeded default. An override with no list
  keeps the SEED's, so `"resolutions": "*"` says "any resolution in the
  catalogue" on a status seeded with a list of its own (`done`, which asks for
  none): spelling the catalogue out instead would stop following it when an
  entry is added or removed. On a custom status `"*"` is the same as no key. The other override keys
  (`label`, `removed`) are read since STORY-0073 (*Built-in types are editable*,
  below).

**Built-in statuses carry these roles and resolutions by default**:

| store | status | category | role | resolutions | default |
|---|---|---|---|---|---|
| bugs | open | active | start | — | — |
| bugs | investigation | active | work | — | — |
| bugs | testing | active | review | — | — |
| bugs | closed | finished | done | all (absent) | `fixed` |
| backlog | draft | active | start | — | — |
| backlog | refined | active | ready | — | — |
| backlog | in-progress | active | work | — | — |
| backlog | review | active | review | — | — |
| backlog | done | finished | done | `[]` (asks none) | — |
| backlog | dropped | finished | dropped | all (absent) | `wont-fix` |

The built-in backlog ladders stay what they are: project is draft → in-progress →
done, epic adds refined, story adds refined and review, task matches project.
`dropped` is always legal. An UNKNOWN type (a hand-edited file) still gets the
story ladder.

- **A custom status with no `resolutions` key** asks from the whole catalogue,
  defaulting to `fixed` in bugs and `wont-fix` in the backlog. That is today's
  behaviour.
- **A bug type has no `dropped` role.** A drop or a duplicate of a bug goes to its
  `done` status.

### Resolution catalogue: top-level `resolutions.<store>`

Each store's catalogue is the six built-in resolutions plus the project's own
entries, `{name, label}`. Built-in names cannot be redefined or removed. A
custom resolution's name follows the status-name rule. The filter's Resolution
enum offers the whole catalogue of its store. A malformed catalogue never takes
a page down: an entry that is not a `{name, label}` object, or a `resolutions`
that is not an object of lists by store, is skipped with a warning and the
built-in resolutions stay in effect.

### Prefixes stay in `numbering`

`numbering` owns every prefix. Each type's prefix sits beside it (Settings ›
Record types writes both in one save from the user's point of view).

- **backlog:** `numbering.backlog.prefix` is a map from type to prefix (as
  today). A custom type with no entry gets its upper-cased name, letters only,
  cut to 12 characters.
- **bugs:** `numbering.bugs.prefix` may stay a string, which then names every
  bug type (as today). It may also become a map `{ "*": "BUG", "<custom type>":
  "Q" }`. Built-in bug types always use `"*"`. A custom bug type with no entry
  uses `"*"` too, which means a shared prefix. In that case its type comes from
  frontmatter, as it does for every bug type today.
- **Clashes:** a prefix may never equal any prefix that any type of either store
  uses now, used before (`previous`), or has as a default — compared ignoring
  case, and including the default a custom backlog type gets from its name
  while that IS its prefix, so a type named `epic2` with no prefix of its own is
  refused (it would file as EPIC). A custom type's default counts only while it
  is the type's prefix, or once it was (`Carry` then keeps it under
  `previous.<type>`, unlike a built-in default, which is read for ever): a type
  created with a prefix of its own never filed under its name, so `epic-2`
  filed as EPT is fine. `Numbering.Clashes()` checks the numbering a save WOULD
  write, the replaced prefixes `Carry` keeps included, on both `POST
  /api/project/schema` and `POST /api/project/numbering`; the refusal names
  both owners ("'Q' already names the backlog's question, so it cannot also
  name …"). Each save refuses only the problems it BRINGS: a clash or a bad
  value the file already has (a hand edit, or a clash an older numbering save
  let through) is subtracted, so it never stops a save of something else — a
  field added to Story must not fail on a pad typed by hand.
- **A custom type's previous prefixes.** In the backlog a replaced prefix is
  kept under `numbering.backlog.previous.<type>`, as for a built-in type.
  `numbering.bugs.previous` stays ONE flat list: a custom bug type's replaced
  prefix (or the prefix of a bug type that was deleted) joins it, so its files
  still resolve to the bug store, and their type comes from their `type:` line.
  Because that list does not say which type gave a prefix up, NO custom bug
  type may take a prefix in it — not even the type that had it, and not a
  prefix another bug type gives up in the same save: `Carry` keeps it in the
  list and `Clashes()` refuses the save. Only the shared prefix may take an old
  bug prefix back (both mean "a bug, of the type its file says").
  A DELETED type keeps every prefix it filed under: the save that deletes it
  takes its key out of the prefix map and moves the prefix into `previous` — a
  bug type's into the flat list, a backlog type's into `previous.<type>`, which
  keeps what it had there too and so may name a type the schema no longer has.
  Deleting is only allowed when no LIVE record has the type, but its records
  may be in the trash and in git history: their ids must never be handed out
  again (RecordIds counts every prefix the numbering reads), and no other type
  may take the prefix. A type made again under the same name reads them as
  its own, as their `type:` lines say.
- **Files are never renamed** when a prefix changes, except by an explicit retype
  of a backlog item, which works as it does today, or of a bug into or out of a
  bug type with a prefix of its own (STORY-0071): `BUG-0003.md` retyped to an
  Incident filed as INC becomes `INC-0003.md`, and back. Between bug types that
  share the store's prefix nothing moves, so a project that gave no bug type a
  prefix of its own renames no bug file, as before.
- **Parsing a record** takes its type from frontmatter `type:` when that line
  names a type the table knows. Otherwise (no line, a blank one, or a name the
  table does not know) the file prefix decides, via `Numbering.Resolve`, never
  the static table. Only when neither names a known type does the record keep
  the line's own unknown name (read as the store's fallback). So a hand typo
  such as `type: widget` in STORY-0003.md still reads as a story, exactly as
  before; an unknown type is only ever seen in a file whose prefix is unknown
  too.
- **The one deliberate deviation from "behaves exactly as before":** a file
  whose `type:` line names a KNOWN type other than its prefix's (STORY-0004.md
  saying `type: task`) now reads as its `type:` line, a task, and its displayed
  ref uses that type's prefix (TASK-0004) while the file keeps its name. Before,
  the prefix always won. BugDesk never writes such a file (a retype rewrites the
  line and renames the file), so only a hand edit produces one; the skills say
  to change both together.
- **A retype renames by the file's own prefix**, not by the type the record
  reads as: the file moves when the new type differs from the record's type or
  from what its prefix names, and never onto its own name (compared ignoring
  case). Setting STORY-0004.md's `type: task` back to story rewrites the line in
  place; a file under an earlier prefix of the same type stays where it is.

## Server

- **`RecordTypes`** (new, `server/RecordTypes.cs`) is the one table: built-in
  seeds overlaid by `schema` and `numbering`. Built per request from
  `ProjectConfig` and cached by `project.json` mtime, the way `Numbering()` is
  cached. It answers:
  - the types of a store, in order, with retired types included and flagged
  - a type's label, plural, icon, color, parents, custom and retired flags, and
    prefix
  - its effective statuses, in order, each with its category, role, resolutions
    and default. A built-in type's custom statuses are placed by `after` (else a
    finished one at the end, any other before the first finished one), which is
    where schema.js `withCustomStatuses` always put them
  - its ladder (the non-`dropped` statuses in order). For a built-in type that
    is its built-in rungs only: a status the project ADDED to it is a place a
    record can be put, never a rung, so `stage` and the chevrons stay as they were
  - `StatusOf(role)`
  - `IsFinished(status)`
  - the resolution catalogue
  - the built-in field keys and hideables

  `RecordSchema.TypesOf`, `BuiltinStatuses`, `BacklogItem.Ladders`/`LadderFor`
  /`Canon`/`ClampStatus`, `Prefixes` and the static parts of `Numbering` all read
  from it or from its seed. Static seed literals may stay where tests read them
  (test-ui.mjs reads the ladder diagram in skills/backlog/SKILL.md); change
  those tests only where a literal really moves. The backlog prefix literal DID
  move: it is `RecordTypes.BacklogPrefixes` now (it was `BacklogItem.Prefixes`),
  and test-ui.mjs reads it from RecordTypes.cs.
- `RecordTypes.Current` is the table of the store a request is addressed to (the
  seed outside a request), as `Numbering.Current` is. `ProjectConfig` keeps it
  until project.json changes; because it is read per record and per sort key, the
  file's timestamp is looked at at most every 100 ms, and every write made
  through `ProjectConfig` drops it at once. The cache (and the numbering's) is
  an immutable object swapped whole, since requests read it with no lock.
- An UNKNOWN type is read as the store's fallback (story / bug) under its own
  name, with none of the project's custom statuses, its prefix as
  `Numbering.Format` writes it (a task's), and sorted with the store's last type.
  A record is never refused for its type.
- `RecordWorkflow.Check(node, RecordTypes)` takes the table (which carries the
  schema); `/api/backlog/meta` sends the table's ladders, types and prefixes —
  the configured prefixes, which it used to leave at the defaults.
- **`GET /api/project/schema`** (new) returns `{ path, recordTypes,
  resolutions, schema, numbering, warnings }`. `/api/config` sends the same
  `recordTypes` and `resolutions` inside its `schema` payload. Existing payload
  keys stay. `path` (the `project.json` the table was read from, as `GET
  /api/project` sends it) and `numbering` (the padding a file name needs, which
  the table does not carry) were added for the skills (STORY-0072): an agent
  takes the answer only when `path` is the file it resolved itself, and then
  needs nothing else to name a file. The tracker's is `/t/api/project/schema`,
  read from the tracker's own `project.json`.
  The shapes:

  ```json
  "recordTypes": { "bugs": [ <type> … ], "backlog": [ <type> … ] },
  <type>:   { "name", "label", "plural", "icon", "color", "prefix", "parents": [],
              "custom", "retired", "from", "order", "statuses": [ <status> … ], "ladder": [],
              "removed"?: [] }   // STORY-0073: built-in statuses the type no longer walks; absent when none
  <status>: { "name", "label", "category", "role",
              "resolutions"?: [],   // only on a finished status that names a list; absent = whole catalogue
              "resolution"?: "",    // the default, when there is one
              "custom"?: true, "after"?: "" }   // a status the project added to a built-in type
  "resolutions": { "bugs": [ { "name", "label", "builtin" } … ], "backlog": [ … ] }
  ```

  The table READS the project's own `resolutions.<store>` entries into the
  catalogue (a bad one is a warning).
- **`POST /api/project/schema`** saves `schema` and `resolutions` (and, when
  given, `numbering` prefixes of the project's own types) in ONE write. The
  request's `numbering` is `{ "bugs": { "<type>": "INC" }, "backlog": {
  "<type>": "Q" } }`, custom types only (a built-in type's prefix is set by
  `POST /api/project/numbering`; naming one is a 400). `""` removes a type's own
  prefix (a backlog type then files under its name in capitals, letters only,
  cut to 12; a bug type under the shared prefix). The bug store's string prefix becomes `{ "*": … }`
  the first time a bug type has its own. The answer carries the saved
  `numbering` beside the `schema`, and the record caches re-read their files
  (`Records.Reparse`), since a file's prefix may name another type now. A
  change that comes any other way (a pull, a hand edit) is caught too: each
  store's record cache compares `RecordTypes.ParseStamp` — the type names and
  the numbering — on every lookup, persists it beside its rows, and throws the
  rows away when it has moved, and a store's files are always parsed as that
  store, even outside a request. It uses `TryReadStrict`
  so it never overwrites a `project.json` that does not parse (409). Everything is
  checked as above. `resolutions` in the request is each store's OWN entries
  only, `{ bugs: [{name, label}], backlog: [...] }` — never the six built-in
  words, which would be a clash — and replaces the entries of each store it
  NAMES (other keys of an entry dropped, a store sent empty left out, the key
  removed when no store has any). A store the request does not name keeps the
  entries the file has: a page that shows one store sends that store alone. A
  request without `resolutions` leaves the catalogue as it is. A
  catalogue problem (a clash, a bad name, an unknown store) refuses the save.
  The `schema` is treated the same way: a store the request does not name keeps
  the file's entries — its fields, statuses and types of its own — so a
  backlog-only clone saving Story never deletes the bug store's types. So a page
  names EVERY store it shows, sending `{}` for one with nothing left configured
  (what the file then holds too): leaving such a store out would quietly keep
  the field, status or hidden flag the user just took off. It refuses:
  - removing a status that records still hold, built-in included, with a message
    naming the count
  - removing a type that still has records (it must be retired instead): 409,
    "Idea cannot be deleted: 2 ideas still have it as their type. Retire it
    instead — its records keep reading, and no new ones can be made."
  - removing a type of a store this server has no folder for (409): its records
    cannot be counted here
  - a type, status or resolution that clashes
- **Create.** A record of a retired type cannot be created (400,
  `RecordTypes.CreateProblem`: "Idea is retired, so no new ideas can be made.
  …"). Retyping a record INTO a retired type, and converting into one, is
  making one and is refused the same way; a record that already has the type
  reads, shows and edits as before, its other fields and its status included. New records
  start in the type's `start` status (`TypeEntry.Start`), unless the request
  names a status. Convert files the new record there too between built-in
  types; with a type of the project's own on either side it maps the status
  (see Retype below).
- **Putting a record down** — the duplicate acts and the original of a convert
  — goes to the type's `dropped` status, else its `done` one, else its first
  finished status (`TypeEntry.PutDown`). A custom bug status may hold `dropped`;
  the built-in bug types have none, so they close.
- **Status checks.** Backlog status checks use the type's effective statuses.
  Bug status and type checks stay as lenient as today for built-in types. A bug
  of a custom type is checked against that type's statuses.
- **Resolution checks.** `SetResolution` checks the resolution against the
  TARGET status's allowed list (`RecordTypes.ResolutionProblem`): the status
  and type the patch LEAVES the record in, whichever key came first. The word
  must be in the store's catalogue; on a finished status, in what it allows
  ("A story that is answered can only have ended as answered, obsolete,
  duplicate (got 'fixed')", "A task that is done asks for no resolution").
  A status that is not finished is held to the catalogue only, as before. A
  value the record ALREADY holds is never refused while the record stays where
  it is — the edit mask re-sends it on every save, and nothing rewrites a record
  — so only a change is checked: a new word, or the same word carried INTO a
  finished status (or a type) that the record was not in when the request
  began, which is checked like any other move. Carried out to a status that is
  not finished (a reopen), it is kept unchecked. An empty value removes the
  line. The duplicate acts end in the type's `dropped`
  status (or `done` when there is none, as bugs have) and need `duplicate` to be
  allowed there. When it is not allowed, the act is refused (400) before
  anything is written, naming the status and pointing at Settings › Record types.
  A convert that says nothing about the original (an older caller of
  `POST /api/convert`) writes no resolution on it, as before. One that keeps
  it in a status that asks (STORY-0077: the page's Convert…, a flow's convert
  step) writes the resolution it sends, checked against that status, or
  `duplicate` where the status allows it, else the status's own default.
- **Retype** maps the status by role, then by category, then falls back to the
  start status. A client may send `statusMap` to choose (STORY-0071). The rule is
  `RecordTypes.MapStatus(from, to, status, order?)`, answering the status and
  how it was found (`same`, `role`, `order`, `category`, `start`);
  `BacklogItem.ClampStatus` is it with the backlog's canonical order, so the
  built-in types land exactly where they always did: a built-in status whose
  role the new type lacks (a story's `review` or `refined`) still clamps DOWN
  the canonical order — a step taken only when some rung of the new ladder is
  in that order, which every built-in ladder is. Only an `active` status
  takes that step: a `finished` or `waiting` one is never clamped to an active
  rung, so a finished record is never reopened by a retype. Category matches
  only `finished` and `waiting`; an `active` status with no match goes to the
  start.
  - **`statusMap`** is `{ "<status it stands in>": "<status of the new type>" }`
    on `POST /api/backlog/{id}`, `POST /api/bugs/{id}` and `POST /api/convert`.
    It is read only when the status needs mapping (the new type lacks it); an
    entry for another status is ignored; a target the new type lacks is a 400
    before anything is written ("statusMap sends 'pondering' to 'nope', but a
    task cannot be 'nope' — its statuses are …").
  - **A bug retype** maps the status the bug STOOD in (the mask re-sends it on
    every save), and only into a type of the project's own or from a status the
    old type has: between the built-in bug types, which share every status,
    nothing needs it, and a word nobody configured stays as lenient as before.
    A status the same patch MOVES the bug to is the client's own, checked as it
    always was. The file is renamed as above.
  - **Convert** maps the original's status into the new type the same way
    (without the backlog's order: the stores have no common one) when either
    type is of the project's own, and takes `statusMap` (or files at the start)
    as a retype does — read, as there, only for a status the new type lacks.
    Between built-in types it files at the start, as always, and `statusMap` is
    ignored. A flow's "Convert to another type" step (STORY-0077) always files
    the new record at its type's start.
  - **No field value is lost.** A retype writes the fields the patch sends for
    the NEW type and leaves every other value in the file (a value for a field
    the new type lacks is still refused if sent, so the pages send only the new
    type's); a retype back finds them again. A convert carries the fields the
    new type has, lists every other value in its conversion comment, and the
    original keeps all of its own.
- **`RecordWorkflow.Check`** accepts every type of the table and checks a
  `set-field resolution` step against the statuses the flow can reach. Those are
  its `set-status` nodes, plus the move's `to`. When none can be determined,
  the step is checked against the catalogue. For each type the flow runs on,
  when it can reach any of that type's finished statuses, at least ONE of them
  must allow the word (a flow may branch to several ends); types that fail the
  same way are named in one problem. A value that inserts an answer
  (`${input.x}`) is checked when it runs, by `SetResolution`. A flow for any
  record is checked once per store, against every type of each. Only an older
  move table's rows (`bugs.moves`, `backlog.<type>.moves`) pass their `to`; a
  type's action (STORY-0030) reaches what its flow's status steps reach.
  Since STORY-0070 every key that names a type — `types`, `backlog.<type>`,
  `actions`, `massActions`, `removedDefaults` and a flow's `types` — takes a
  type of the project's own as it takes a built-in one, and a flow reads and
  sets the custom fields of the types it runs on. A problem found for ONE type
  (a type's action, a backlog type's move table, a flow checked for the row
  that runs it) names the type by its label with its article — "'Ask' is
  offered in 'in-progress', which is not a status of a question", "names the
  field 'origin', which a flow cannot set on a question", "Question › Ask" as
  the row's owner — and a custom backlog type's move to a status it lacks
  lists its statuses (it has no ladder apart from them). Checks over several
  types at once (the bug store's one table, a flow for every type of a store
  or for any record) still say "here". The bug store's older table is checked
  against every bug type, the project's own included.
- **New server tests** go in `scripts/test-server-types.mjs`, added to `npm run
  test:server`, following `test-server-config.mjs` (a real server on a temp
  store).

## UI

- **`schema.js` is the UI's copy of the table**: `recordTypes(store)`,
  `typeInfo(store, type)`, `statusesOf(store, type)` (status ENTRIES; workflow.js
  keeps its own `statusesOf` that answers names), `roleStatus(store, type,
  role)`, `resolutionsFor(store, type, status)`, `defaultResolutionFor(...)`,
  `resolutionCatalogue(store)`, plus `ladderOf`, `offeredTypes` (not retired; the
  tracker-only level only in tracker mode), `parentTypes`, `childTypes`,
  `defaultType`, `builtinStatusNames`, `storeStatusNames` and `statusLabelIn`.
  Every module that listed types, ladders, statuses or resolutions reads from
  these at CALL time, not at import, wherever practical.
- **The UI's seed** is in schema.js (types, statuses, roles, resolutions) and
  refs.js (`DEFAULT_BACKLOG_PREFIXES`, `DEFAULT_BUG_PREFIX`); nothing else in
  ui/js lists type names. It is used when no bridge sent a table (a test, an old
  bridge), with the schema's custom statuses placed into it as the bridge places
  them, and test-server-types.mjs holds it equal to the server's seed. The UI
  adds three keys of its own to each entry: `code` (bugs: the filter code),
  `trackerOnly` (backlog `project`) and `newFields` (what New item asks a new
  record of the type for; a type the seed does not hold gets its `from` type's,
  else its store's everyday type's).
- **Resolutions in the UI** (STORY-0064). `resolutionsFor` answers catalogue
  entries in the STATUS's own order; `resolutionChoices(store, type, status,
  current)` is what an edit mask's Resolution dropdown offers (what the status
  allows, plus the record's own value when it is outside that list, never
  dropped; nothing but "—" while the status is not finished). The seed settles a
  status's resolutions as the bridge does (unknown names left out, the default
  falling back the same way), with `overrides` read too; `seededStatus` gives a
  built-in status as seeded, so Settings writes an override only where the
  project differs. In workflow.js, `resolutionField(store, type, to, only?)` is
  the move dialog's field (no arguments: the six, as before); `planMove` calls
  `askMessage(prompt, offer, { store, type, to })` — `offer` keeps its shape
  `{ resolution }`, and the third argument says where the move goes so the
  dialog can draw `resolutionField`. A mass move offers what every ticked
  record's target allows. `defaultResolution` falls back to the store's word
  only for a status the table does not know. `checkFlow(graph, store, types,
  { to, moves })` mirrors `RecordWorkflow.CheckResolution` (finding code
  `resolution_not_allowed`); `moves` is `moveTargets(saved, flowId)`, the
  older move-table rows that run a named flow once the workflow is saved, so
  Settings › Workflow marks the step the bridge would refuse for their `to`. `duplicateAllowed(store, type)` hides the page's
  Duplicate button where the put-down status does not allow `duplicate`; a
  type's own action list keeps the action, its flow is flagged in Settings ›
  Workflow and the bridge refuses it. Settings › Record types has a *How a
  record ends* section: per finished status (built-in via `overrides`, custom on
  the status) any / one of these / none and the preselected one, and the store's
  own catalogue entries, saved with the schema as `saveSchema(types,
  resolutions)` only when the catalogue changed.
- **Retype and convert** (STORY-0071). schema.js `mapStatus(fromStore,
  fromType, status, toStore, toType)` is the bridge's `MapStatus`, answering `{
  status, how }` (the backlog's order only for a retype within the backlog), and
  `statusNeedsChoice(...)` is true only when it fell back to the start for a
  status the old type HAS — an unconfigured project never asks, and a status
  nobody configured goes to the start unasked, as before. `retype.js`
  `landingStatus({ fromStore, fromType, status, toStore, toType, what, ask })`
  asks then (the new type's statuses, the guess preselected) and answers `{
  status, statusMap }`, or null when cancelled. Both record pages ask when the
  Type select CHANGES (an auto-save cannot ask; cancelling puts the type back)
  and send the answer with the save as `statusMap`. While the question is open
  the page's auto-save waits (its `isDirty` is false) and a Save by hand is
  refused; once answered or cancelled, the save is scheduled again. The bug
  page asks about the status ON DISK, the only one the bridge maps: when the
  status was moved on the chevrons in the same edit nothing is asked, and a new
  type of the project's own that lacks the moved status is said at once. After
  an auto-save the pages keep the type and status the file now has (the bug
  page's chevrons follow a status the bridge mapped), so a second retype is
  asked about from there; the item page's custom
  fields follow the Type select as the bug page's do, so a value only the old
  type has is shown "not in the schema" and never sent. `convertRecord({ …,
  fromType, status, ask })` offers `typesFor(store)` — every type the other
  store offers, its own included — and asks the same question when a type of
  the project's own is on either side.
- **Children.** `childTypes(store, P)` is every type that is not retired whose FIRST parent is P,
  plus, when P is top level, every type that lists P at all (a project offers
  epics, stories and tasks; an epic offers stories). `parentTypes` is `parents`.
  After a type save the page reloads, as `tracker_setting.js` does, so values
  that must be computed at import still come out right.
- **Roles in the UI** (STORY-0066): `roleOf`, `startStatus` and `putDownStatus`
  in schema.js answer what `TypeEntry.RoleOf`, `Start` and `PutDown` answer on
  the bridge. Drop, restore, the refinement gate (`ready`), the bug moves'
  Close / Reopen / back and their message rule (start → work needs none), the
  duplicate flow's end status, a new bug's first status, the dropped chevron
  and pill, and the burndown's "out of scope" (the `dropped` role, passed to
  `burndown` as `acc.dropped`) all go through them. The bug move table
  (`BUG_TRANSITIONS`) is written in the built-in words; each target is read
  through `roleTarget`, the status of the type that plays the part that word
  plays out of the box (`closed` → `done`, `open` → `start`, `investigation` →
  `work`, `testing` → `review`), so a role moved with `overrides` moves the
  claim, the handback, Close and Reopen with it. An unfinished custom status
  that holds `start`, `work` or `review` is offered the row of the built-in
  status that plays that part (a custom `triage` holding `work` offers Hand to
  testing, Close and Back to open), then the other custom statuses, so the
  handback leaves from wherever the claim lands. A status a move already offers
  is not offered again as "Move to …" (a custom status holding `done` is Close;
  one holding `dropped` in the backlog is Drop), and a finished status, built-in
  or custom, is offered no move into another custom status: `closed` only
  Reopen, a custom one the way back and Reopen. The bug page's duplicate
  button is worded "…and close" or "…and drop" by the type's put-down status.
  Whether a record is in the open views is its status's CATEGORY, never its
  role or name. Settings › Record types gives a custom status a role (a plain
  select beside it); a schema save keeps the type's `overrides`, and since
  STORY-0073 the page edits a built-in status's role, label and removal there
  too (*Built-in types are editable*).
- **Types of the project's own in Settings › Record types** (STORY-0067). Each
  store's list ends in **New type**: the store, then *Blank* (Open with
  `start`, then Done with `done`) or *A copy of* any type of the store, which
  copies its statuses in order (a built-in type's effective ones, roles and
  resolutions included), fields, hidden fields, parents, icon and colour, and
  writes `from`. The label fills in the name (`typeSlug`), plural and prefix
  until they are typed; the name is checked on the page with
  `typeNameProblem(store, name, taken)`, as the bridge checks it. The type is
  written by the next Save, with its prefix in the same request
  (`saveSchema(types, resolutions, numbering)`); a backlog prefix equal to the
  default is not written. A copy's moves and actions are copied in a workflow
  save right after (`copyTypeWorkflow`: `backlog.<from>`, and the store's entry
  in `types`, `actions`, `massActions` and `removedDefaults`; a flow limited to
  `from` is opened to the copy too) — once, nothing follows the original. A
  deleted type's go the same way (`dropTypeWorkflow`). A custom type shows
  *Type* (name read-only, label, plural, icon, colour, parents, Retire /
  Restore, Delete with a confirm) and *Lifecycle*, its statuses as an ordered
  list with name, label, category and role, moved up and down; a built-in type
  shows its lifecycle read-only, with roles and categories, above the statuses
  the project adds. A save that adds, deletes, retires, restores or redescribes
  a type reloads the page. Retired types stay in the list, marked, and in
  `recordTypes`; `offeredTypes` leaves them out, so New item, Convert, Add
  child (`childTypes`) and the type pickers do not offer them. Whatever only
  READS or MOVES records still lists them, marked "(retired)": the backlog's
  Type filter (the bug filter lists every code), and Settings › Workflow
  (`typesHere`), so a retired type's open records can still be listed and its
  moves and actions still edited. The bug mask's Type select offers
  `bugTypeLabels(code)` — the offered types plus the record's own when it is
  retired — so an ordinary save never changes a record's type. A type deleted
  and made again under the same name before Save loses the old type's moves
  first, then takes the copy's (`dropTypeWorkflow` runs before
  `copyTypeWorkflow`).
- **Workflows of a type of the project's own** (STORY-0070). Settings ›
  Workflow lists it beside the built-in types, by its label (`typesHere`), and
  edits its actions, flows and mass actions as it does theirs; the "Offered
  in" chips and a flow's "Change the status" step show statuses by their labels.
  With no moves configured it moves along its own lifecycle
  (`lifecycle_moves.js`, which `stageActions` and `bugMoves` hand it to): from
  a status that is not finished, on to the next unfinished one, into each
  finished one (the `done` one first, the `dropped` one last as Drop) and back
  to the one before; from a finished status, Reopen (a bug type to its start,
  a backlog type to its last unfinished status), or from `dropped` Restore to
  the start. Moves are named by the role of their target (Start work, Send to
  review, Mark done, Close, Drop), else "Move to <label>". The bug store's
  older table (`bugs.moves`) is one for every bug type, but a type of the
  project's own takes only its rows that fit its lifecycle (`moveTable`,
  `rowsThatFit`): from a status it has or `*`, to a status it has; when none
  fits, it moves along its lifecycle. When some fit, every status those rows
  offer no move out of, and every unfinished status from which they never
  reach a finished one, keeps its lifecycle moves besides (`waysOut`), so a
  record is never stranded. A built-in bug type's records take the table as
  written (the bridge lets a built-in bug hold any word), but Settings ›
  Workflow shows a built-in bug type only the rows that fit it too: a row into
  or out of one built-in type's own status is no action of the others, which
  the bridge would refuse in their own lists. When no row fits a built-in bug
  type, the page shows it no moves (just its default actions), never its
  built-in ones: its records are not offered those while the table is there,
  and an edit of the type would save them as its own list. Settings › Workflow checks each
  action against its own type before saving (`actionProblems`): a status it is
  offered in, a field or a status its flow names, a resolution its ends forbid
  — named by the type's label (`typeWithArticle`), as the bridge names it. It
  checks only the types the save writes as lists of their own (as
  `withoutTypeActions` decides), as the bridge checks only what it is sent; a
  type left as it was keeps its older keys, checked as they always were. The
  bridge's refusal of a backlog status a type of the project's own lacks names
  it by its label and lists its statuses (`ItemStatusProblem`), as the bug
  side does; a built-in backlog type's refusal reads as it always did.
- **References to a bug of a type with its own prefix** use that prefix, on
  both sides: `Refs.Display`/`Refs.Format` are given the bug's type wherever
  the record is in hand (convert's `converted_from`, the duplicate sentences,
  links), and refs.js has `bugPrefixOf(type)` and `bugRef(id, type)`, which
  `formatRef` follows; `parseRef('INC-7')` answers the type the prefix names.
- **Types of the project's own wherever a built-in type shows** (STORY-0068).
  New item's types (`newItemKinds()`) and the rows it asks for (`fieldsFor`,
  over `newFields`) are read from the table when the page opens; a type's own
  fields are asked for as its settings say (required ones marked, refused
  before the request as the bridge refuses them). The command palette no
  longer files records (it is the search box since the top bar became search),
  so a Question is filed from New item and found from the palette. The Type and
  Status filters of both stores read their options when asked
  (`statusOptions(store)`: every status any type of the store has, the
  built-in ones first in their old order); the backlog's Type filter lists
  retired types marked "(retired)", the bug filter every code, so a view or a
  tile saved on a type that is later retired still loads and still lists its
  records. A tile's type boxes and its chart axes read the same options, so a
  count by status says "Waiting on them". **Labels only where the name is not
  built in:** a built-in status stays its bare name ("in-progress", unless some
  type relabels it) and a built-in bug type its bare code (`BUG`), so an
  unconfigured project's filter editor, chips and chart axes read exactly as
  before; a status or a type of the project's own is `{value, label}`. A status
  name two types call differently says every label it goes by, in table order
  ("Open / Proposed"), never only the first type's. Icons go through `recordIcon(store, type, fallback)`: a type
  of the project's own wears its own, a built-in bug type the bug icon it
  always wore, so an unconfigured project looks as it did. A search hit from
  `/api/search` carries `typeLabel`, `typeIcon`, `custom`, `statusLabel` and
  `customStatus` (the status is not one of the store's built-in vocabulary)
  besides the names; the palette draws a type of the project's own with its
  icon (a built-in one with its kind's, as before), and the palette and the
  search results show `typeLabel` for a type of the project's own and
  `statusLabel` for such a type or a status of the project's own
  (`hitStatus`), and the raw names otherwise — as an unconfigured project
  always showed them, and as an older bridge sends them. Since STORY-0073 a
  hit also carries `typeRelabelled` / `statusRelabelled` (a built-in type or
  status whose label is not the seed's), and such a hit shows its labels too
  (`hitType`, `hitStatus`). The item
  page's Type select keeps the record's own type when it is retired, marked,
  or unknown, by its name, so a saved tab of it opens and an ordinary save
  never retypes it. The help has a **Record types** topic; on a page whose
  config carries the table it ends with the project's own types
  (`projectTypesSection`), each with its store, prefix and lifecycle.
- **Tab kinds stay one per store** (`ticket`, `item`). Never add one per type. A
  record's type label and icon come from the table wherever the record is
  drawn in a list, a picker or a search. A backlog item's tab and breadcrumb
  name it by its reference under its type's prefix (`itemRef`, through the
  `item` kind's `labelOf`: Q-0002). A bug's tab keeps `#id`, whatever its type,
  as every bug is named in this UI (`displayRef`, "Incident #2 created."); only
  the lists, the picker and search spell a bug type's own prefix (INC-0002).
  The tab's icon is its kind's, because FlexDesk draws one icon per kind.
- **Bug type filter codes** stay `BUG`, `REG` and `CHORE` for the built-ins. A
  custom bug type's code is its prefix if it has its own, otherwise its
  upper-cased name; a code an earlier type already has falls back to the
  upper-cased name and then to `TYPE:<name>`, so codes (and labels) are unique
  in the store and `typeCode` → `typeLabelOf` → `machineType` gives the type
  back. The bug mask must never rewrite a custom type to `task`.
- **Styling.** Colours and pills keyed on names keep working for built-ins. A
  custom type or status gets its colour from the table (inline CSS variable) and
  its pill style from its category and role. In schema.js, `typeColorAttrs`
  gives a type's `bd-type--own` class and `--bd-type-color` style (nothing for
  a type with no valid `#rrggbb` colour), and `statusLook(store, type, status)`
  the pill a status plays: its role's (`start` → draft, `ready` → refined,
  `work` → in-progress, `review`, `done`, `dropped`), else for a status of the project's own `done`
  when finished and `waiting` (dashed) when waiting; backlog_data.js
  `statusPillClass` adds it to the status's own class.
- **Tracker mode.** The `project` type is offered for filing only in tracker
  mode, as today. Each ticketdesk copy (tracker and project) reads its own
  table.
- **Container types** (STORY-0069) are any type that some type lists in
  `parents`, plus project and epic (`containerTypes(store)` in schema.js, in the
  table's order, retired ones included). `parents` stays a guide, never a rule:
  the parent picker preselects the type's `parents` (the first allowed parent
  first), the bridge refuses only a missing parent and a cycle, and a parent of
  a type the child does not list still reads — the picker keeps the record
  already chosen whatever its type, and the item page draws its Parent row
  whenever the record has a parent, so an ordinary save keeps it.
  - **Rollup.** `finished` (backlog_data.js `markFinished`) asks no type:
    whatever hangs under a record holds it open, so a story done while a
    Question under it is open is not finished. Phase and target date are
    inherited through any ancestor (the bridge's `EffectivePhase` and
    `EffectiveDue`). A custom container type that does not hide `phase` WRITES
    its own (`authorsPhase(store, type)`; New item's `newFields` gain `phase`),
    as a project and an epic do; a built-in type keeps what it had (a story is
    a container and still inherits its phase). Refinement's parent rule exempts
    a custom type that lists no parents, as it exempts a project and an epic.
  - **Tree order** is the table's order (`TypeEntry.Order`), siblings by type
    then id: a Question under a story sorts after its tasks.
  - **Burndown scopes** generalise to `{kind: <type>, id}`; the saved
    `{kind:'epic'|'project'}` bindings keep working, because a scope is the
    RECORD, found by its id whatever its type is now; the kind only words the
    tile's settings and messages. The scope picker offers one record of each
    type in backlog_data.js `scopeTypes()`: first an epic and a project, as it
    always has (schema.js `seedContainers`), then every type OF THE PROJECT'S
    OWN that is a container or — since `parents` is not enforced — of which a
    record holds children in the store as loaded (a Decision holding tasks
    nobody listed it for). A built-in type keeps what it had: a story (a
    container by the table) and a task (holding a record filed under it by
    hand) are not offered, so an unconfigured project's Scope select is
    exactly the old one — All records, One epic, One phase, One project, in
    that order, with the types of the project's own after them. A tile's
    SAVED kind is always offered, even once its type no longer qualifies (its
    Decision holds nothing now, its type was removed, its record retyped), and
    its picker lists the saved record whatever its type is now, so a Save that
    changes something else never widens the scope to All records. The pickers
    of the two seed kinds keep their names, `bd_epic_<source>` and
    `bd_project_<source>`; a type of the project's own gets
    `bd_scope_<type>_<source>`, because its name is the project's choice and
    `filter`, `field`, `split`, `value`, `sort` or `types` would otherwise be
    another field of the same form. A dropped record leaves the scope by its
    type's `dropped` ROLE (`acc.dropped`), not by the word.
  - **The read-only Phase field** of a type that inherits its phase names the
    record it comes from ("Inherited from DEC-0005"), the nearest ancestor
    with a phase, as the bridge's `EffectivePhase` reads it, not "the owning
    project or epic".
- **Settings › Workflow reads the table for its tree** (STORY-0074). Its left
  column nests source, store and type; each type wears the icon the table
  names and its colour when it is a `#rrggbb` (workflow_editor.js `typesHere`
  carries `icon` and `color`, read from that copy's own table, so the
  tracker's types wear the tracker's), and the lifecycle strip above a type's
  actions draws its statuses by their labels in the table's order. Nothing of
  it is stored: no `project.json` key and no payload changed, and a Save
  writes the same workflow as before for the same edits.

## Built-in types are editable (STORY-0073)

This section is the whole of STORY-0073's contract. norman decided the
built-in types are editable (2026-12-14, confirmed 2026-12-15): they become
editable like the project's own, within what records and the open views rely on. Everything here is a key
a project WRITES; a project that writes none of them reads exactly as before.

**What a built-in type's entry may say** (`schema.<store>.<builtin type>`, no
`"custom"`):

- `label`, `plural`, `icon`, `color`: what it is called and how it looks.
  Each is optional and blank means the seed's own; a `label` with no `plural`
  makes the plural label + "s". The label is unique within the store against
  every type's effective label (a Chore labelled Bug is refused), as a custom
  type's is. Checked as a custom type's are (a bad icon or colour is a warning
  and left out). The stored type never changes: a Chore labelled Maintenance
  is still `type: task`, its filter code still CHORE, its New item kind id
  its label in lower case (`maintenance`).
- `parents`: the conventional parents, replacing the seed's (types of the
  same store, never itself; an unknown one is a warning and left out). Read
  on the bridge and in the UI's seed; Settings does not edit it yet, and a
  save keeps one written by hand.
- `retired: true`: no new records of it, by any route (`CreateProblem`, as
  for a custom type), and it leaves New item, Add child and the pickers; its
  records still read, show and edit, and the bug mask's Type select and the
  item page keep a record's own retired type. A built-in type is NEVER
  deleted: its seed is in the code, so an entry without `retired` is simply
  the seed again. Retiring every type of a store is a type problem ("Every
  bug type is retired …"), so a save is refused.

**What an override may say about a built-in status** the type walks, besides
`role`, `resolutions` and `resolution`:

- `label`: what the status is called in THIS type. Another type keeps the
  seed's. The status keeps its name.
- `removed: true`: the type no longer walks it. It is left out of the type's
  `statuses` and its `ladder`, and listed under the type's `removed` in the
  payload (only when there is one, so an unconfigured table is unchanged).
  The role rules then hold over what is left: a Chore without `testing`
  simply has no `review`; one without `open` must give `start` to another
  status or the save is refused ("Chore has no start status …"). `after`
  naming a removed status falls back to the default placement. Removing
  `dropped` from a backlog type leaves it no Drop; its put-down is `done`.
- `category` is refused (a warning, so a save fails): what a built-in status
  COUNTS AS never changes, because the store's open views, pills and the
  skills read it, and one word must not be open on one type and finished on
  another. A different category is a status of the project's own.
- Reordering a type's BUILT-IN statuses is not offered: its ladder stays the
  seed's order less what it removed. Its custom statuses are placed by
  `after`, as before.

**Nothing rewrites a record.**

- `POST /api/project/schema` refuses (409) taking a built-in status off a
  type while records of that type stand in it, naming the type and the
  status by their labels and the count: "Chore: Testing cannot be removed —
  1 chore still holds it. Move it to another status first, or keep the
  status." Only what the save REMOVES is counted, so a status removed earlier
  that a record came to hold since (a pull, a hand edit) stops no other
  change. Using a status again is never refused.
- It also refuses (409) taking away a status or a type that a trigger names
  (Settings › Automations, docs/automations.md section 4), naming the
  trigger. Change or remove the trigger first. A trigger that a hand edit
  had already broken does not block the save.
- A record that stands in a removed status anyway still reads. A backlog
  item re-sent with the status it already holds saves (the page re-sends it
  on every save); moving any item INTO a removed status is refused as any
  status the type lacks is ("a story cannot be 'review' — its lifecycle is
  draft → refined → in-progress → done"). A built-in bug type stays as
  lenient as before for every word except one it removed: moving a bug into
  that is a 400 ("A chore cannot be 'testing' any more — it was taken off
  the type in Settings › Record types. Its statuses are …"), and a bug
  already there stays. The UI marks such a status on the record's page
  (`statusKnown` is false for a status its type removed) and offers the
  moves out of it.

**Everything that named a built-in type or status reads the table**, so a
relabelled or retired built-in behaves as consistently as a type of the
project's own:

- New item's kinds and fields (`newItemKinds`, `fieldsFor` over `newFields`),
  Add child (`childTypes`), the Type selects and convert all read
  `offeredTypes` and the table's labels; the epic and project special cases
  key on the type's NAME, which never changes.
- The bug move table (`BUG_TRANSITIONS`) is read through the type's own
  statuses (bug_transitions.js `bugMoves`): a move into a status the type
  does not walk is left out (no "Hand to testing" for a Chore without
  testing), a relabelled target names the move by the type's label ("Back to
  New"), and a bug standing in a removed status is still offered its row.
  The backlog's `stageActions` walks the table's ladder and roles, so a story
  without `review` is never sent to review. `builtin_moves.js` builds on
  both, so "Customise the moves" starts from the same rows.
- The bug page's chevrons are the type's ladder, as the type calls each rung
  (pages.js `stageItems`, escaped: a label is project text), redrawn on a
  retype; `Bug.Stage` already indexes the type's ladder. A status's label is
  its type's (data.js `humanizeStatus(status, type)`, backlog_data.js
  `humanizeItemStatus(status, type)`), and every caller with the record in
  hand passes its type — pills, chevrons, the status field, comment tags,
  status lines, mass actions, dashboards, `stageActions` (whose fixed button
  words, "Mark refined", give way to "Move to Ready" for a relabelled rung).
  Without a type a built-in status reads as the SEED calls it
  (`statusLabelIn`), never as whichever type comes first, so one type's
  relabel never leaks onto another's records. `machineStatus` finds a label
  any type uses, and the queue's Status filter takes the row's raw status
  rather than reading its label back.
- Configured moves follow the removal too: a row of the bug store's table,
  a backlog type's own table, or an action of a type's own list that moves
  INTO a status the type took off is not offered (workflow.js `moveTable`,
  `movesFor`) — the rows stay in the workflow as written, and come back if
  the status is used again; a row OUT of one stays, so a record left there
  can leave. No save is refused for them: the workflow's checks, on the bridge
  (`RecordWorkflow.Statuses`) and on the page (workflow.js `knownStatusesOf`,
  used by `checkFlow` and workflow_page.js `actionProblems`), count a status
  the type took off as one it may name — a move's `from`/`to`, an action's
  `when`, a flow's "Change the status" step — so a workflow saved before the
  removal still saves after it. The pickers offer only what the type walks.
- A removed built-in status still COUNTS AS what it always did when a record
  holds it (`TypeEntry.Known`, schema.js `knownStatus`): finished or open as
  before (`IsFinished`, `BacklogItem.Done`, the UI's `statusCategory`), and a
  retype maps it by its seeded role (unless another status of the type now
  plays it) and its category — a dropped task in a removed `dropped` retyped
  to a Question lands in its finished status, not its start. Moving and
  `Allows` read the type's walked statuses alone.
- Add child names no fallback type: with every child type retired it is
  disabled (the New button of the Children box too). A built-in bug type given an icon of its own wears it in the lists
  (`recordIcon`); one still wearing its seed's wears the bug, as always.
- The skills: claim goes to the type's `work`, handback to its `review`; a
  built-in type with its review removed hands back as the skill's table does
  for the type that has none in its store (a backlog task: `done`; a bug
  type: stays at `work`, reassigned). Agents never move a record into a
  removed status and never file one of a retired type.

**Settings › Record types** shows every built-in type with a *Type* section
(name read-only, label, plural, icon and colour as overrides with the seed's
values as placeholders, Retire / Restore, no Delete) and, below the read-only
lifecycle, *Built-in statuses*: per status its name, a label (placeholder:
the seed's), what it counts as (fixed), a role select, and Remove / Use again.
Only what differs from the seed is written — a label typed back to the seed's,
a role given back to its seeded holder, a status used again, leave no key —
so a type put back as it was writes nothing. A save that relabels, retires or
removes reloads the page (`typesKey`); one that only changes roles or
resolutions does not, as before.

## Skills

`skills/bugs/SKILL.md` and `skills/backlog/SKILL.md` get a *Record types*
section. It says:
- where types are defined: `schema` in `project.json`, and
  `GET /api/project/schema` when the bridge runs
- the built-in roles and resolutions table above, since an unconfigured project
  has no entries
- how to name a file (by prefix)
- that claim goes to `work`, handback to `review` (or stays at `work` when the
  type has no review), a new record starts at `start`, and refinement applies
  when the type has a `ready` status. The built-in types keep the handback the
  backlog skill's table pins: a task, which has no review, goes to `done`, and
  an epic is not handed back; "stays at `work`" is for a type that table does
  not list
- which resolutions a finished status allows

`skills/tracker/SKILL.md` writes backlog records too, so it carries a short
note on roles (since STORY-0066): a new ticket is filed at its type's `start`
and a dropped one goes to its type's `dropped`, pointing at `/backlog` for the
rest. Since STORY-0072 it has a short *Record types* section of its own: the
tracker's types are in ITS `project.json` (`<config>/project.json`, beside the
tickets) and at `GET /t/api/project/schema`.

**The skills and the API** (STORY-0072). The skills forbid calling the BugDesk
API, because a bridge on the machine may serve another project. The one
exception is the schema read: an agent may take `GET
/p/<project>/api/project/schema` (or `/t/api/…`) only when the answer's `path`
is the `project.json` it resolved in step 0, and otherwise reads that file.
The skills say where the bridge is (`ASPNETCORE_URLS`, else
`http://127.0.0.1:8766`, else the address the user gives) and which
`[projects.<name>]` entry of `projects.toml` (in the BugDesk checkout, or
`BUGDESK_PROJECTS`) is `<project>`: the one whose store path is the agent's.
An agent that cannot find either reads the file rather than guess. Reading the
file, it settles the defaults itself, as the table does:
- a custom backlog type's prefix is its name in capitals, letters only, cut to
  12 (`Numbering.DefaultPrefixOf`);
- for **every** finished status, built-in or custom, the list is the status's
  own, or for a built-in status the seed's unless an override replaces it, with
  `"*"` meaning the whole catalogue; the default is the first that the list
  allows of: the status's own `resolution`, the seeded default, the store's
  word when the list is the whole catalogue, and the first word it lists
  (`RecordTypes.Settle`).

test-server-types.mjs holds both rules to the bridge's table. The agent never
writes through the API. A retype whose status matches nothing is chosen by the
agent and said in its comment (`statusMap` is the UI's way of saying the same).

Each *Record types* section ends with a table, *Walking it by role*, mapping
the steps of the skill onto roles: file → `start`; claim → `work` (none: the
assignee alone); hand back → `review`, else as above; close → `done`, else the
first finished status; a duplicate → `dropped`, else `done`, for every type,
built-in or not (the skills' *Duplicate* operations say the same); where that
status does not allow `duplicate`, the skills put nothing down and ask, as the
bridge refuses the act. A retype maps the status as `RecordTypes.MapStatus`
does: kept when the new type has it, else by role, else (backlog) down the
canonical order, else by category, else the start. Step 0 takes `<config>`
from a `config` key in `projects.toml` first, as `Stores.Plan` does; a prefix
`Numbering.Parse` would refuse is not used; and `<project>` in the schema URL
is percent-encoded. The table of
built-in roles and resolutions in each section is held to the UI's seed by
test-ui.mjs. Each skill's frontmatter description (bugs, backlog and tracker)
names a custom prefix (`INC-0007`, `Q-0001`, `DECISION-0002`) and "a
<PREFIX>-NNNN record", so a record of a type of the project's own still
triggers it.

A file an agent writes must survive the UI's next save as it is. The server
test does what the item and bug pages send: the form's keys, and the custom
`fields` their collect() finds changed. It then does it again with every
custom value posted back as the form shows it, so each value goes through
`ApplyFields`. The type, status, assignee, resolution and every custom line
must come through unchanged.

Literals the tests pin stay as they are.
