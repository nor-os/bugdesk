# How to move an existing project onto record types

This guide is for a project that has used BugDesk with the built-in types
(Bug, Regression and Chore; Project, Epic, Story and Task), maybe with
custom fields and added statuses in `schema`, and wants to use record types:
types of its own, roles, resolutions per status, and changes to the built-in
types. Nothing happens to your project until you configure something, and
nothing ever rewrites a record for you. You change `project.json`, and you
move records on purpose, one at a time or with an agent. Each task below
gives the Settings way first, then the same change in `.bugdesk/project.json`,
then what an agent does. The full contract is in
[record-types.md](record-types.md).

## 1. What changes when you upgrade

Nothing, until you configure something. A `project.json` that says nothing
about record types reads exactly as before: the same types, statuses,
ladders, prefixes and resolution prompts.

What you already have reads like this:

- **Built-in statuses get roles.** Each built-in status now plays a part. The
  bug store's `open` is `start`, `investigation` is `work`, `testing` is
  `review` and `closed` is `done`. The backlog's `draft` is `start`, `refined`
  is `ready`, `in-progress` is `work`, `review` is `review`, `done` is `done`
  and `dropped` is `dropped`. The moves, New item and the agent find statuses
  by these roles, so with nothing changed they land where they always did.
- **Statuses you added to a built-in type** (`schema.<store>.<type>.statuses`)
  keep their place. They are put after the status named in `after`. With no
  `after`, a finished one goes at the end and any other goes before the first
  finished one. They have **no role** until you give them one (task 2). They
  are places a record can be put, not rungs: the chevrons and the ladder stay
  the built-in ones.
- **Resolutions.** Each store has a catalogue: the six built-in words
  (`fixed`, `wont-fix`, `cannot-reproduce`, `not-a-bug`, `works-as-designed`,
  `duplicate`), then any you add under `resolutions.<store>`. Out of the box
  `closed` and `dropped` allow the whole catalogue, with Fixed and Won't fix
  preselected, and `done` asks for none. A finished status you added asks for
  the whole catalogue, preselecting `fixed` in the bugs and `wont-fix` in the
  backlog. A record keeps the resolution it already has, even where its status
  no longer allows it. Only a new word, or a move into a finished status, is
  checked.
- **Moves you configured** (`workflow.bugs.moves`, `workflow.backlog.<type>.moves`,
  and actions under `workflow.types`) read as written for the built-in types.
  The workflow is checked only when it is saved. A flow step that sets
  `resolution` is now checked against the finished statuses the flow can
  reach, so an old flow that sets a word a status does not allow (for
  example `fixed` on a move to a backlog `done`) saves only once you fix it.
- **Custom fields** stay where they are, on the types that have them.
- **One deliberate change.** A file whose `type:` line names a known type
  other than the one its prefix names now reads as its `type:` line. A
  hand-edited `STORY-0004.md` that says `type: task` is a task now, shown as
  TASK-0004, and the file keeps its name. Before, the prefix won. BugDesk never
  writes such a file; only a hand edit makes one. If you have any, decide which
  type was meant and make the file name and the line agree.

**Warnings.** A problem in `project.json` never takes a page down. Settings ›
Record types shows it in a box headed "The schema in project.json has
problems, and those entries are not in effect", and
`GET /api/project/schema` lists it under `warnings`. Read the warnings once
after you upgrade (task 7). A hand-edited `numbering` is the exception: a
value BugDesk cannot use (a prefix with a digit, a padding of 9) is not
listed anywhere. It is skipped, and the default stands.

## 2. Give your added statuses roles and resolutions

Say your Chores have an added `triage` status where the work really happens,
and your Stories have an added finished `wontdo`.

**In Settings**

1. Open Settings › Record types, then Bugs › Chore.
2. Under *Custom statuses*, set `triage`'s **Role** to *Work — being worked
   on*.
3. A role is held by at most one status, and a built-in status keeps its role
   over one you added. So under *Built-in statuses*, set `investigation`'s
   Role to *No role* in the same save.
4. Open Backlog › Story. Under *How a record ends*, find Won't do. Choose
   *Asks for one of these* and tick the words, or *Asks for none*. Pick the
   **Preselected** one.
5. A word that is not in the catalogue yet: under *Resolutions of every
   backlog type*, press **Add resolution** and give it a name and a label.
6. Press Save. A save that changes only the statuses, roles or resolutions of
   a built-in type does not reload the page. The toast says "Reload BugDesk
   for every page to use it"; do that.

**In project.json**

```json
"schema": {
  "bugs": {
    "task": {
      "statuses": [
        { "name": "triage", "label": "Triage", "category": "active", "after": "open", "role": "work" }
      ],
      "overrides": { "investigation": { "role": "" } }
    }
  },
  "backlog": {
    "story": {
      "statuses": [
        { "name": "wontdo", "label": "Won't do", "category": "finished",
          "resolutions": ["wont-fix", "obsolete", "duplicate"], "resolution": "obsolete" }
      ]
    }
  }
},
"resolutions": {
  "backlog": [ { "name": "obsolete", "label": "Obsolete" } ]
}
```

- `"role": ""` in an override takes a built-in status's role away.
- `resolutions` and `resolution` go on a `finished` status only. `[]` means
  it asks for none. No key means the whole catalogue. On a built-in status
  (in `overrides`), `"resolutions": "*"` means the whole catalogue.
- To change a built-in status's resolutions, use its override:
  `"overrides": { "dropped": { "resolutions": ["wont-fix", "obsolete"] } }`.

The roles follow rules. Each role is held by at most one status. `done` and
`dropped` must be finished. `start`, `ready`, `work` and `review` must not be.
Every type needs a `start` status and at least one finished status. A save
that breaks a rule is refused. A hand edit that breaks one is a warning: the
status keeps its place and loses the role.

**With an agent.** An agent never writes `project.json`; the skills tell it to
read the file and leave it alone. Once the roles are set, it follows them: it
claims into the type's `work` status (so into `triage` above), hands back to
its `review`, and closes into a status the type's resolutions allow.

## 3. Turn a set of records into a new type

Say some Stories are really questions, and they carry the label `question`.
You want a Question type with the statuses Open, Answering, Answered and
Dropped, filed as `Q-0012.md`.

### Create the type

**In Settings**

1. Settings › Record types. Under Backlog, press **New type**.
2. **Start from**: *Blank: Open, then Done*, or *A copy of Story*. A copy takes
   Story's statuses in order (with their roles and resolutions, and the
   statuses you added to Story), its fields, hidden fields, parents, icon and
   colour. Its moves and actions are copied once too. Nothing follows the
   original afterwards. Use a copy when the new type should behave like the
   old one, say a Decision copied from Story.
3. Type the **Label**, Question. It fills in the Name (`question`), the Plural
   (Questions) and the Prefix (`QUESTION`). Change the Prefix to `Q`. The Name
   is fixed once you press Create type: records hold it in their `type:` line.
4. Press **Create type**, then shape the *Lifecycle*. For a blank type, rename
   Done to `answered` before the first Save (a saved status keeps its name),
   add `answering` (Active, role Work) and `dropped` (Finished, role Dropped),
   and order them with the arrows.
5. Under *How a record ends*, choose what Answered asks for. Words that are
   not in the catalogue yet (`answered`, `obsolete`) are added under
   *Resolutions of every backlog type* first, as in task 2.
6. Press Save. The page reloads.

**In project.json**

```json
"schema": {
  "backlog": {
    "question": {
      "custom": true,
      "label": "Question", "plural": "Questions", "icon": "help",
      "parents": ["epic", "story"],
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
"numbering": { "backlog": { "prefix": { "question": "Q" } } }
```

- `"custom": true` is required. Without it the entry is ignored, with a
  warning.
- A custom type's `statuses` are its whole lifecycle, in order. Leave out
  `after` and `overrides`. On a custom type, both are ignored with a warning
  (and a request to `POST /api/project/schema` that carries them is
  refused). The next save from Settings writes the type without them.
- A status may reuse a name the store's built-in types have (`dropped`, `done`)
  only with the same category.
- The name may not be a built-in type of either store, a reserved word, or a
  type the other store already has.
- With no `numbering` entry, a backlog type files under its name in capitals,
  letters only, cut to 12 (`QUESTION`).
- A hand edit does not copy moves and actions. Settings › Workflow lists the
  new type; give it moves there, or let it move along its own lifecycle, which
  it does when none are configured.

**With an agent.** An agent does not create types. Create the type in
Settings, then let the agent retype the records (below).

### Retype the records

The record keeps its id. Only its type, possibly its status, and its file name
change.

**One by one, on the page.** Open the story, change its **Type** select to
Question, and save (or let auto-save do it). If BugDesk cannot tell where the
status goes, it asks first, in a dialog titled like "STORY-0012 as a Question:
which status?". Choose a status and press Continue. Cancel puts the type back.

**There is no bulk retype.** The mass actions are Change assignee, Change
status to… and your own custom actions, and a flow cannot set the type: a
*Set a field* step offers only fields like assignee, labels, title and
resolution. So retype on each record's page, or have an agent or a script do
it in the files.

**With an agent, or by hand.** Find the records (a backlog filter on Labels
lists them). For each file:

1. Change `type: story` to `type: question`.
2. Set the status as the mapping below says. Where nothing matches, choose the
   status that says where the work is, and say so in a comment.
3. Rename the file to the new prefix in the same change:
   `git mv backlog/STORY-0012.md backlog/Q-0012.md`. The number stays.
4. Leave every other value in the file.

If the file is not renamed, it still reads as a Question, because the `type:`
line wins, but anyone scanning the folder by prefix is misled. Rename it.

### Where the status goes

BugDesk maps the status in this order:

1. **Same name.** The new type has the status: it stays (`dropped` stays
   `dropped`).
2. **Role.** The status that plays the same role in the new type: `draft`
   (start) becomes `open`, `in-progress` (work) becomes `answering`, `done`
   (done) becomes `answered`.
3. **Built-in order** (backlog retypes only). An active built-in status clamps
   down to the nearest rung of the new type's ladder that comes no later in
   draft, refined, in-progress, review. A story in `review` retyped to a task
   becomes an `in-progress` task. A Question has no such rung, so this step
   does nothing here.
4. **Category.** A finished or waiting status goes to the new type's first
   status of the same category. An active one is never matched this way.
5. **Start.** Otherwise the new type's start. This is a guess, so the page asks
   (`refined` or `review` into a Question), and sends your answer with the save
   as `statusMap`, for example `{ "refined": "open" }`.

A finished record is never reopened by a retype. An unconfigured project is
never asked.

### Fields the new type lacks

Nothing is dropped. Values for fields the Question has are kept and shown.
Values for fields it does not have stay in the file; the page shows them
marked *not in the schema* and never sends them. Retype the record back and
they show again. A required field of the new type is asked for only when a
record is created; an edit refuses a required field only when it clears it.

### Files and references

- **Backlog**: the file is renamed to the new type's prefix
  (`STORY-0012.md` becomes `Q-0012.md`).
- **Bugs**: the file is renamed only into or out of a bug type with a prefix
  of its own (`BUG-0003.md` becomes `INC-0003.md`). Between types that share
  the bug prefix, nothing moves.
- When the project commits after save (Settings › Git › Commit after save,
  or Commit on save in the Changes tab), a retype you save yourself is one
  commit: the new file and the old one's removal. An auto-save commits later
  (when you leave the record, or after five quiet minutes), and that commit
  holds the new file only: commit the old file's removal from the Changes
  tab, where it is still listed.
- **References keep working.** The number is the record's identity, and STORY
  still names the backlog, so `STORY-0012` written in a comment, a description
  or a bug's link still finds the record. Links between backlog items are
  stored as bare numbers and need nothing. No text is rewritten.

### To the other store: convert

A story that should be a bug type (an Incident, say) is **converted**, not
retyped: Convert to bug… on its page. The new record gets a new id in the
other store, the original is put down and linked to it, and the comments and
history move with it. Values the new type has no field for are listed in a
comment the convert adds at the end of the new record's thread, after the
comments carried over. Between two built-in types the new record starts at
its type's start. When a type of the project's own is on either side, the
status is mapped as above, without the built-in order step, and the page
asks when nothing matches.

## 4. Relabel or retire a built-in type instead

If every record of a built-in type already is what you mean, change the
built-in type instead of making a new one. Nothing is retyped and no file is
renamed. A Chore can be called Maintenance; an unused Regression can be
retired; a Chore can stop using Testing.

**In Settings**

1. Settings › Record types › Bugs › Chore. Under *Type*, type the Label
   (Maintenance), and the Plural, icon and colour if you like. Empty boxes
   mean the built-in ones.
2. Under *Built-in statuses*, rename a status, change its role, or press
   **Remove** to stop using it. **Use again** brings it back. Its name and
   what it counts as never change.
3. To retire Regression, open it and press **Retire**. A built-in type has no
   Delete.
4. Press Save. The page reloads when a label, a plural, an icon, a colour, a
   removed status or the retired flag changed. After a change of role alone
   it does not; reload BugDesk yourself.

**In project.json**

```json
"schema": {
  "bugs": {
    "task": {
      "label": "Maintenance",
      "overrides": { "testing": { "removed": true }, "open": { "label": "New" } }
    },
    "regression": { "retired": true }
  }
}
```

- The stored type never changes: a Maintenance record is still `type: task`,
  and its filter code is still CHORE.
- An override may set `label`, `role`, `resolutions`, `resolution` and
  `removed`. `category` is refused: a built-in status always counts as what it
  did. For another category, add a status of your own.
- Removing a status keeps the role rules: a Chore without `open` must give
  `start` to another status, or the save is refused.
- Retiring every type of a store is refused.

### Removing a built-in status that records hold

The save is refused while records of the type stand in the status:

> Chore: Testing cannot be removed — 1 chore still holds it. Move it to another status first, or keep the status.

Move them first. List the chores in Testing, press **Select** in the page's
bar, tick them, and use **Change status to…** to move them all at once. It
offers only a status every ticked record has a move to from where it stands.
Then remove the status. A record that reaches a removed status anyway (a pull,
a hand edit) still reads and saves where it is, and its page offers the moves
out. Nothing can be moved into it.

**With an agent.** It never writes `project.json`. It follows the table: it
never moves a record into a removed status and never files a record of a
retired type.

## 5. Change a type's prefix

**In Settings.** Open the type, then *Name and number* › **Prefix**. Letters
only, at most 12. A built-in type's prefix is saved with the numbering; a
custom type's is saved with the schema. For a custom backlog type, an empty
box means its name in capitals. For a custom bug type, it means the shared bug
prefix.

**In project.json**

```json
"numbering": {
  "backlog": { "prefix": { "story": "US", "question": "Q" }, "previous": { "question": ["QUESTION"] } },
  "bugs":    { "prefix": { "*": "BUG", "incident": "INC" }, "previous": [] }
}
```

Here the Question filed as `QUESTION` first and was moved to `Q` later, so
`QUESTION` is under `previous`. A type created with `Q` from the start, as in
task 3, never filed under `QUESTION`, and nothing is listed. The `incident`
entry needs a custom bug type called `incident` in `schema`.

What a prefix change does:

- **No file is renamed.** Old records keep their names. New ones take the new
  prefix. The page says it: "existing records keep their names, and references
  to them keep working".
- **The old prefix stays readable.** A Settings save puts the replaced prefix
  under `previous`: `previous.<type>` in the backlog, one flat list in the
  bugs. Built-in defaults (BUG, PROJ, EPIC, STORY, TASK) are always read and
  never listed. If you edit `numbering` by hand, add the old prefix to
  `previous` yourself. Without it, the backlog files under the old prefix
  still list and open (by their `type:` line), but a reference typed with it
  (`US-0012`) no longer finds its record, an auto-save's commit no longer
  finds the file, and ids under it in the trash or in git history stop
  counting toward the next id. A bug file under a forgotten prefix still
  shows in the lists, but its page cannot load it.
- **The number sequence does not change.** Ids go on from the highest ever
  used in the store, across every prefix.
- **A prefix is never reused.** No prefix may name two types, or both stores:
  not one a type uses now, used before, or has by default. Giving the Question
  `STORY`, or `US` once Story has used it, is refused. In the bugs, no custom
  bug type may take a prefix in `bugs.previous`, not even the type that gave
  it up. Only the shared prefix (`"*"`) may take an old bug prefix back.
- A built-in bug type never has a prefix of its own; it always files under
  `"*"`. The bug store's string prefix becomes a map `{ "*": … }` the first
  time a custom bug type gets its own.

**With an agent.** It names new files by the type's current prefix and the
store's padding, from `GET .../api/project/schema` when the bridge serves this
project, else from the file. It never uses a prefix BugDesk would refuse.

## 6. Retire or delete an old type

**Retire** when the type has records. A retired type:

- files nothing new. New item, Add child, Convert and the Type selects do not
  offer it, and retyping or converting a record into it is refused.
- keeps its records. They read, show, edit, move and close as before.
- stays in the filters and tiles, marked *(retired)*, so saved views still
  work. Settings › Workflow still lists it.
- comes back with **Restore**.

**Delete** only a type of the project's own that no record has. The Delete
button asks first, and the save is refused while records have the type:
retype them first (task 3), or retire the type instead. Records in the trash
do not count. Deleting:

- takes the type out of `schema`, and its moves and actions out of the
  workflow;
- keeps every prefix it filed under, in `previous`, so its ids are never
  handed out again and no other type can take the prefix;
- lets a type made again under the same name read its old records as its own.

A built-in type cannot be deleted, only retired.

**In project.json.** Retire with `"retired": true` on the type's entry.
Delete by removing the entry, but do that in Settings. By hand, nothing is
moved to `previous`: a prefix left under `numbering.<store>.prefix` is still
read, but one taken out with the entry is forgotten, and so is the default
(`QUESTION`) of a type that filed under its name. The workflow also keeps the
type's moves and actions, and a workflow save that still names the type is
refused ("unknown backlog type 'question'."), so take its entries out of
`workflow` too. A
record of a type the table no longer knows still reads, as a story (or a
bug) under its unknown type name.

## 7. Check the result

1. **Settings › Record types.** No warnings box at the top. Open each type you
   changed and read its lifecycle: every status has the category and role you
   meant.
2. **The table.** `GET /api/project/schema`, or
   `/p/<project>/api/project/schema` when the bridge serves several projects
   (`/t/api/project/schema` for the tracker). Check that `path` is the
   `project.json` you edited, that `warnings` is empty, and that
   `recordTypes.<store>` shows each type with the `prefix`, `retired` flag
   and `statuses` you meant: each status with its `category` and `role`, and
   on a finished one its default `resolution` and its `resolutions` (left
   out when it allows the whole catalogue, `[]` when it asks for none). A
   built-in status a type stopped using is listed under the type's
   `removed`. Compare `numbering` with what you wrote: a value BugDesk could
   not use shows as its default there, and is not in `warnings`.
3. **The records.** Open a few retyped ones. The status is right, values the
   type lacks are shown *not in the schema*, and an old reference such as
   `STORY-0012` still opens the record.
4. **Share it.** `project.json` is shared by everyone on the project, and
   BugDesk does not commit it: the Changes tab commits records only, and
   names `project.json` under "Also changed, not a record". Commit
   `.bugdesk/project.json` yourself, together with the retyped and renamed
   records. When the others pull, their bridge re-reads the file and the
   records by itself, but an open page keeps the types it loaded: each of
   them reloads BugDesk once. If your team runs its own checks over the
   record files, run them now.

## Checklist

- [ ] Read the warnings in Settings › Record types after the upgrade.
- [ ] Fix any file whose `type:` line and prefix disagree.
- [ ] Give added statuses roles; take a role off a built-in status first when
      it holds the one you want.
- [ ] Say what each finished status asks for; add new words to the catalogue.
- [ ] Create new types in Settings (blank or copy) with a prefix of their own.
- [ ] Retype the records, one by one or with an agent; rename files with
      `git mv`.
- [ ] Move records out of any built-in status you remove, then remove it.
- [ ] Retire types that still have records; delete only empty custom types.
- [ ] Change prefixes in Settings, not by hand.
- [ ] `GET /api/project/schema`: `warnings` is empty.
- [ ] Commit `project.json` with the records.

## Troubleshooting

These are BugDesk's own messages. Words in angle brackets are filled in with
your types, statuses and counts.

**Deleting a type**

- `Question cannot be deleted: 2 questions still have it as their type. Retire it instead — its records keep reading, and no new ones can be made.`
  Retype the records first, or retire the type.
- `<Label> cannot be deleted here: this project has no backlog folder, so its records cannot be counted. Delete it where the backlog are, or retire it.`
  (or `bugs folder` … `where the bugs are`) Open the project that has the
  store's folder.

**Removing a status**

- `Chore: Testing cannot be removed — 1 chore still holds it. Move it to another status first, or keep the status.`
  A built-in status. Move the records with Change status to…, then remove it.
- `'answering' is held by 3 question records; move them to another status first.`
  A status you added, or one of a custom type's. Same fix.

**Roles**

- `Question has no start status. Give one status the role start: it is where a new question begins.`
- `Question has no finished status. Give it at least one status in the finished category, or a question could never end.`
- `Chore: Investigation and Triage both have the role work; each role is held by at most one status.`
  Set the built-in status's role to No role in the same save.
- `Question: Answering cannot have the role done, because only a finished status can end a record.`
- `Question: Answered is finished, so it cannot have the role work; only done and dropped belong to a finished status.`

**Resolutions**

- `Question: Answered allows the resolution 'nope', which is not in the resolution catalogue. Add it to the catalogue first, or take it off the status.`
- `Question: Answered preselects the resolution 'fixed', which it does not allow.`
- `Story: Done asks for no resolution, so it cannot preselect 'fixed'.`
- `A question that is answered can only have ended as answered, obsolete, duplicate (got 'fixed')`
  A move or edit sent a word the target status does not allow.
- `a question is marked a duplicate by moving it to Dropped, and Dropped does not allow the resolution duplicate. Add duplicate to Dropped's resolutions in Settings › Record types.`

**Types and names**

- `schema.backlog.question: unknown backlog type 'question'; ignored. A type of the project's own says "custom": true.`
- `schema.bugs.story: 'story' is a built-in type; a custom type cannot take its name. Ignored.`
  A hand-written custom type named after a built-in type of the other store.
  (Under its own store, `schema.backlog.story` with `"custom": true` gives
  `schema.backlog.story: 'story' is a built-in type, so it cannot be custom; "custom" is ignored.`)
- `schema.<store>.<name>: '<name>' is a reserved word; a custom type cannot take it as its name. Ignored.`
- In the New type form, the same rules read `'story' is a built-in type; a type of your own needs a name of its own.`,
  `'<name>' is a reserved word; pick another name.` and
  `The backlog already has a type called 'question'; a type name means one type in the whole project.`
- `schema.<store>.question: the <other store> store already has a type called 'question'; a type name means one type in the whole project, so give this one a name of its own.`
- `schema.backlog.question: the label 'Story' is already a built-in type's; give it a label of its own.`
- `schema.backlog.question.done: 'done' is a built-in status, which counts as finished; a type that uses the name keeps what it counts as. Give the status a name of its own.`
  (when the custom status gives `done` another category)
- `schema.bugs.task.overrides.testing: a built-in status keeps what it counts as; "category" is ignored. Add a status of your own for another category.`
- `Every backlog type is retired, so nothing new could be filed there. Keep one of them.`

**Retired types**

- `Question is retired, so no new questions can be made. Its records still read and edit; restore it in Settings › Record types to make one.`
  Filing, retyping or converting into a retired type. Restore it, or pick
  another type.

**Retyping and moving**

- `statusMap sends 'pondering' to 'nope', but a task cannot be 'nope' — its statuses are draft, in-progress, done, dropped`
  The chosen status is not one of the new type's.
- `A question cannot be 'review' — its statuses are open, answering, answered, dropped`
  A move into a status a custom backlog type does not have.
- `a story cannot be 'review' — its lifecycle is draft → refined → in-progress → done`
  A move into a status a built-in backlog type does not walk, removed ones
  included.
- `A chore cannot be 'testing' any more — it was taken off the type in Settings › Record types. Its statuses are open, investigation, closed`
- `'asked_by' is not a field of story records.`
  A field value sent for a type that does not have the field. The pages never
  send one; a script must send only the new type's fields.

**Prefixes**

- `'<PREFIX>' already names <type> records, so it cannot also name <type> records. A prefix is never reused: records written under it must keep meaning what they meant.`
  Pick a prefix no type uses, used, or has by default. The bug store's shared
  prefix is named first, as `bugs`. The types come after it in alphabetical
  order (backlog types before bug types), not in the order they took the
  prefix, so the type you just changed may be the one named first. With more
  than two owners, the rest are joined by "or". Giving the Question `STORY`
  reads `'STORY' already names question records, so it cannot also name story records. …`
- `backlog.prefix.question: 'Q1' is not a usable prefix — letters only, at most 12.`
- `numbering.backlog: 'story' is not a backlog type of the project's own; a built-in type's prefix is set under Name and number.`
- `bugs.prefix: 'task' is a built-in bug type, which is filed under the shared prefix "*".`

**Workflow** (Settings › Workflow, after a type or a status changed)

- `'Ask' is offered in 'in-progress', which is not a status of a question.`
- `'<move>' goes to 'review', which is not a status of a question (open, answering, answered, dropped).`
- `'<move or action>': step '<id>' sets the resolution to 'fixed', but Done asks for no resolution for a story.`
  A flow run by a named flow is quoted as `'<move>' through '<flow>'`.
- `unknown backlog type 'question'.` (or `unknown bugs type 'question'.`)
  The workflow still has moves or actions of a type that was taken out of
  `schema` by hand. Take them out of `workflow` too.
