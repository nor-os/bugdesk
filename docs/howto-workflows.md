# How to create and adapt workflows

A workflow says what a record of each type can do: which moves it is offered
in each status, and what happens on the side when it moves (a question asked,
a field set, a comment written, a link added). This how-to covers the model,
the **Settings › Workflow** page, two recipes (a workflow for a new Question
type, and one copied with a type), what to do when a type's statuses change,
mass actions, the `project.json` shape, and how the agents follow a
workflow. Record types themselves (statuses, roles, resolutions) are in
[record-types.md](record-types.md); this page assumes you have made the type
already.

## 1. The model

### A type has actions; an action runs a flow

Each record type has a list of **actions**. An action is:

- a name, such as **Claim** or **Answer**;
- where it is **offered**: in any status, or only in the statuses you tick;
- the **flow** it runs: a short list of steps.

A flow that has a **Change the status** step makes the action a **move**: the
record goes to that status. A flow without one is a plain action (a comment,
a field set) that leaves the status alone. The page marks the two apart: in
the list of actions a move shows "→ answered", a plain action "no status
change"; on the type's lifecycle (section 2) a move is an arrow (a badge
when it is offered in any status), a plain action a badge.

Flows are **named and shared**. They are kept in one list, and an action
names its flow by id. Change a flow and every action that runs it changes
too.

### What a type does when nothing is configured

A project with no `workflow` key moves exactly as BugDesk always has:

- **Built-in bug types** (Bug, Regression, Chore) use the bug moves:

  | From | Moves |
  |---|---|
  | open | Start investigation, Close |
  | investigation | Hand to testing, Close, Back to open |
  | testing | Back to investigation, Close, Back to open |
  | closed | Reopen |

  Every move but **Start investigation** asks for a message. A status the
  project added to the type is offered as "Move to …" from every status that
  is not finished. The moves follow the roles: if your own `triage` holds the
  `work` role (taken from investigation), the move that was Start
  investigation goes to triage instead, and is called **Start triage**.

- **Built-in backlog types** walk their ladder: **Mark refined**, **Start
  work**, **Send to review**, **Mark done**, the matching "Back to …" moves,
  **Drop** from any unfinished status, **Reopen** from done and **Restore to
  draft** from dropped. A move into `refined` is shown but greyed out until
  the item passes the refinement checks. Backlog moves ask for no message.

- **A type of the project's own** moves along its lifecycle, by the order
  and roles of its statuses:
  - from a status that is not finished: on to the next unfinished one, into
    each finished one (the `done` one first, the `dropped` one last, as
    **Drop**), and back to the one before;
  - from a finished status: **Reopen** (a bug type to its start, a backlog
    type to its last unfinished status);
  - from the status holding `dropped`: **Restore to …** its start.

  Each move is named by the role of its target. *label* is the target's
  label in lower case, *Label* the label as written:

  | Target's role | Backlog type | Bug type |
  |---|---|---|
  | `ready` | Mark *label* | Mark *label* |
  | `work` | Start work | Start *label* |
  | `review` | Send to *label* | Hand to *label* |
  | `done` | Mark *label* | Close |
  | `dropped` | Drop | Drop |
  | none, finished | Mark *label* | Close as *label* |
  | none, not finished | Move to *Label* | Move to *Label* |

  A step back is "Back to *label*".

Every type also has one **default action**: **Mark as duplicate and close**
(bug types) or **Mark as duplicate and drop** (backlog types). It is offered
in every unfinished status, asks for the record it duplicates, links it
`duplicates`, sets the resolution to `duplicate`, comments on both records
and ends the record in its type's `dropped` status (or `done`, where there is
none, as bug types have).

So a Question with the statuses open → answering → answered, plus dropped,
is offered out of the box:

| In | Offered |
|---|---|
| open | Start work, Mark answered, Drop, Mark as duplicate and drop |
| answering | Mark answered, Back to open, Drop, Mark as duplicate and drop |
| answered | Reopen (to answering) |
| dropped | Restore to open |

A type that nobody configured **keeps following its statuses**: add a status
or move a role in Settings › Record types and its moves change with it. Once
you give a type a list of its own, the list is what it does: it picks up no
new status and no role change. Change only the types you need to.

### Where it is stored

Everything is under `workflow` in the committed `.bugdesk/project.json`:

| Key | What it holds |
|---|---|
| `types.<store>.<type>` | a type's whole list of actions, `{id, label, when, flow}`, once the project changed it |
| `flows` | the named flows, `{id, label, store, types?, flow}` |
| `massActions.<store>.<type>` | what a selection of several records of the type offers |
| `removedDefaults.<store>.<type>` | the default actions (today only `duplicate`) the type's list left out on purpose |

The store is `bugs` or `backlog`. A type is named by its machine name
(`question`), never its label.

**Older keys are still read.** A project written before action lists may
have:

- `bugs.moves`: one move table for every bug type, rows `{from, label, to,
  message, flow}`. `from: "*"` offers the row from every status but its
  target. A bug type of the project's own takes only the rows that fit its
  statuses (from one of its statuses or `*`, to one of its statuses); where
  none fit it moves along its lifecycle, and where some fit, a status those
  rows leave stranded keeps its lifecycle moves too.
- `backlog.<type>.moves`: a backlog type's own move table, the same rows.
- `actions.<store>.<type>`: custom actions offered beside the moves.
- a flow stored inside a row instead of named by id.

Settings › Workflow shows all of these as action lists. When you change a
type there, Save writes that type as `types.<store>.<type>` and drops its
older keys; a type you did not change keeps what it had. The bug store's one
`bugs.moves` table stays while any bug type is left unchanged, but a bug type
with its own list no longer reads it. A flow stored inside a row is lifted out
into a named flow on the next save.

## 2. Settings › Workflow, step by step

Open **Settings › Workflow** (under *This project*). The page has three
columns:

1. **The record types**, as a tree: the store (*Bugs*, *Backlog*; *Tickets*
   in a tracker), then its types, each with its icon and colour from
   Settings › Record types and, on the right, its number of actions ("7
   actions" when you hover the number: it counts actions, not records).
   Click a store to fold or unfold it. A type with a problem (one a Save
   found) shows an error mark, and so does every store and source above
   it, folded or not; going
   to the problem (the buttons in the list of problems, or a "Used by" link)
   unfolds what hides it. A retired type is listed as "Question
   (retired)": it makes no new records, but its records still move. Under a
   line below the types, with a library icon, is **Shared flows**: every
   named flow, with their number ("12 flows" when you hover it). A flow is
   not a type: it is a library entry that actions borrow.
2. **The selected type's actions** ("Actions on a question"), with **Add
   action**, and its **Mass actions** below. Each action's row says where
   it is offered and where it goes ("In open, answering → dropped", or "·
   no status change"), with its flow chip under it (see *Attach a flow*).
3. **The selected action**, edited in place, with its flow under it.

Above the actions, when a type is selected, is its **Lifecycle** ("— each
arrow is an action, from where it is offered to where it goes"):

- The type's statuses are chevrons, in order and by their labels; finished
  ones are tinted.
- Each action that moves a record is an arrow under them, with the
  action's name on the line above it. A name too long for its arrow is cut;
  hover for the whole of it. A **dot** marks each status it is offered in; the **head**
  is the status it goes to, pointing right for a move forward, left for a
  move back, and down when the action is offered on both sides of its
  target. A move back (offered only after its target, as Reopen and Back
  to … are) is amber. Arrows that span a chevron in common go on separate
  rows, so none hides another's end. Hover an arrow for "Claim: from Open
  to Answering".
- An action there is no arrow for is a **badge** in the row below, "In any
  status, or no status change:". A badge with a lightning icon changes no
  status; one with "any → Answered" is offered in any status and goes to
  Answered; one with "→ Answered" is offered only where it already goes, or
  goes to a status the type no longer walks.

Click an arrow or a badge to select its action; the selected one is
highlighted, in the strip as in the list. The lifecycle is only a picture of
the list: nothing in it is saved. Shared flows has none.

On a project page that shows the global tracker, the tree starts with two
sources, **This project** and **Tracker**, each with its own stores, types
and **Shared flows**; click a source to fold it. The Tracker is folded
until you open it, until you go to one of its types or flows, or until it
holds a problem. A fold stays as you left it while you move around the
page, and with your unsaved changes when you leave and come back.

Nothing is written until you press **Save** in the page's bar (**Discard
changes** throws your edits away). Unsaved changes are kept if you leave the
page and come back. The page's foot says it: "Only what differs from the
built-in way is saved."

### Pick a type

Click the type. The middle column shows every action it has now: for a type
nobody configured, the moves described above, grouped one action per name
and target (the bug's **Close** is one action offered in open, investigation
and testing), then the default duplicate action.

### Add, rename, reorder or remove an action

- **Add action** adds "New action", offered in any status, with an empty flow
  of its own named after it. Type its name in **Name**; until you save, its
  id and its flow's name follow what you type.
- Right-click an action for **Open**, **Move up**, **Move down**,
  **Duplicate**, **Edit its flow in Shared flows** and **Delete**. The order is the
  order the record's page offers them in.
- **Remove** (top right of the action) deletes it. A mass action that named
  it goes with it.

An action's id is fixed once saved; its name is not.

### Choose where it is offered

**Offered in** has a chip per status of the type, by its label, plus **any
status**. Tick the statuses it should appear in. With nothing ticked it is
offered in any status. A move is never offered in the status it goes to.

### Require a message

There is no "message" switch on an action. Put an **Ask for the comment**
step in its flow. When the flow reaches that step, the record's page asks for
a comment, and saves it on the record with the move. On a bug, the last
comment you wrote counts instead, if it is less than five minutes old; a
backlog item always asks. Give the step a **Question** ("What is the
answer?") to say what to write. The built-in bug moves come into the page
this way: **Close** is a flow of *Ask for the comment* (Close message: what
fixed it, or why it is closed), then *Change status to closed*.

### Attach a flow

Each action's row names its flow in a chip:

- "Close" when only this action runs the flow (hover: "Runs the flow
  “Close”, which no other action runs");
- "Close · shared ×3", amber, when three actions run it (hover: "Runs the
  flow “Close”, which 3 actions share");
- a red "no flow" when it runs none.

**Runs**, in the action's detail, picks the flow. It lists every flow that
is available to this type, each with its number of steps and a word: "this
one" for the flow the action runs now, "used by 2" for one that two actions
run, "unused" for one that none does. Last comes **New flow…**, which makes
a flow named after the action; type a name that no flow has and it offers
New flow “*name*” instead. A new flow is made for this store and this type
only. Runs cannot be set back to no flow; to stop an action doing anything,
remove it. Switching an action to another flow leaves the other actions
that ran the old one as they were. An action whose flow is gone says "This
action runs no flow yet: pick one above, or make one."

Under **Runs** the page says who runs the flow:

- Only this action: one line, "Only this action runs “Close”."
- Shared: a banner, "Used by 3 actions:", then one link per action ("Bug ›
  Close", "Chore › Close", …; this one is marked, in bold). A link selects
  that type and action, and unfolds its source and store if they are
  folded. Under the links the banner says "A change to its steps
  changes them all.", beside the button **Make a copy for this action
  only**. That gives this action a copy of the flow, named after its type
  ("Close (Chore)", or "Close (Chore › Wrap up)" when the action's name
  differs from the flow's), placed after the original and available to this
  type only (a flow for any record stays one). The other actions keep the
  original, and the banner turns into the one line. Read the banner before
  you edit a shared flow: a change to its steps changes them all.

The flow's block under the action shows:

- **Name**: the flow's own name, which several actions may share.
- **For**: *Any record*, *Bugs* or *Backlog*, when the page shows more than
  one store. A flow for one store may use that store's fields and statuses;
  one for *Any record* only what every record has. A flow that actions of one
  store run can only be for that store or for any record.
- **Available to**: which of the store's types may run it. A type whose
  action runs it is ticked and locked. All ticked means every type, now and
  later.

Under **Shared flows** (below the types) the same blocks are listed on their
own, headed "Shared flows" ("Shared flows — This project" or "— Tracker"
when the page shows both), with **New flow**, a search box ("Find a flow")
and, per flow, its records and types and its number of steps. Under each
flow, **Used by** is a row of chips, one per action that runs it; a chip
selects that type and action, unfolding its store if need be. A flow that no
action runs has no chips and is marked *unused* beside its name. Opened
here, a flow's block also lists its users ("Used by 2 actions:", the same
chips, "— a change here changes them all."), or, for an unused one,
*unused* and "No action runs this flow yet." A flow made with **New flow**
here is named after what is in the search box (or "New flow"), and starts
as *Any record* when the page shows both stores; set **For**
before you add a *Change the status* step. Right-click a flow for **Open**,
**Rename**, **Duplicate** and **Delete**. A flow that an action still runs
cannot be deleted ("Delete — used by 2", and its **Remove** button is
greyed out); point those actions at another flow first.

From an action, the right-click **Edit its flow in Shared flows** opens
Shared flows with that action's flow selected. Edit it in either place: it
is the same flow.

### The flow editor

The flow is an outline, read top to bottom from **When the action runs**.
Add a step from the outline's menu; each step shows its settings beside it.
Problems are drawn on the step as you edit, in the strip above the outline,
with a way to go to the step.

| Step | What it does | What it needs |
|---|---|---|
| **Start** | where the flow begins (shown as *When the action runs*) | nothing; every flow has one |
| **End** (*Stop here*) | stops; what was collected so far is saved | nothing |
| **If … otherwise** | runs the steps under **Then** when the record matches, those under **Otherwise** when it does not | **Field**, **Test** (is, is not, contains, is empty, is not empty), and a **Value** for the first three |
| **Ask for the comment** | asks for the move's comment | optionally a **Question** |
| **Ask for input** | asks a question | **Question**; **Answer**: *Text*, *A choice* (with **Choices**) or *A record* (the record picker, over both stores); **An answer is required** |
| **Set a field** | sets a field | **Field**, **Value** |
| **Clear a field** | empties a field | **Field** |
| **Add a comment** | adds a comment to the record | **Comment**; optionally a **Tag**, shown on the comment |
| **Add a link** | links the record to another one, and may comment there | **Link** (duplicates, blocks, is blocked by, requires, is caused by, relates to, implements), **To**, optionally **Comment on that record** |
| **Change the status** | moves the record when the flow is done | **To**: one of the type's statuses |
| **Convert to another type** | makes a new record of another type from this one, and deals with the original | **Into** (any type of either store, shown as *Backlog › Decision*); optionally **Title**, **The original**, **How it ended**, **Link the two** (see below) |
| **Run an automation** | runs a script or an API call from Settings › Automations, after the save or waiting for it | **Automation**; optionally **Params** (each a template) and **Wait for it**. See [automations.md](automations.md) |

**Values from earlier steps.** Beside a text setting, the **{ }** button
inserts *Answers* (from the questions asked before this step, on every path,
and the comment an *Ask for the comment* step took) and fields of *This
record* (its fields, *Id* and *Reference*). They are
stored as `${input.<step id>}` and `${record.<field>}`; a record question
also gives `${input.<step id>.title}`. You never need to type them.

**What a flow can set.** On a bug: assignee, severity, subsystem, labels,
title, resolution and the type's own fields. On a backlog item: assignee,
phase, target date, estimate, subsystem, labels, title, resolution and the
type's own fields. A condition may also read status, type and reporter. A flow
cannot set `status` with *Set a field* (that is *Change the status*), nor
`type`: no flow changes a record's type. It can make a NEW record of another
type, with *Convert to another type*.

**Convert to another type.** A Question that was settled becomes a Decision;
a bug that is feature work becomes a story. The new record gets the title
(the **Title** setting, the original's own title when left empty), the
description, reporter, assignee, labels, subsystem, the fields its type has,
the comments and the history, and one comment listing every value it has no
field for. It is made from the original as the same save leaves it, so what
the steps BEFORE it added — the action's message, a comment, an answer put in
a field — goes with it. A backlog item converted into another backlog type
keeps its parent, phase, target date and estimate. The new record starts at
its type's start status and records where it came from (`converted_from`).
**The original** is one of:

- *Keep it, and move it to …* a status of its own type. *Keep it, and put it
  down* (offered, and the default, when the flow's types put a record down in
  different statuses) is each type's dropped status, or its done status when
  it has none (a bug is closed). When that status asks how the record ended, **How it ended** says
  it; left unset, *duplicate* where the status allows it, else the status's
  own default. A record that is already in that status stays there, with
  that resolution. The original records where it went (`converted_to`), so
  both pages show a banner.
- *Delete it*: the file goes to the trash folder beside the store, as Delete
  puts it, still saying where it went. An item with items under it cannot be
  deleted this way: keep it, or move them first.
- *Leave it as it is*: only `converted_to` and a comment are added.

A flow that changes the status itself — a move's flow, or one with a *Change
the status* step — already says where the original goes. Its Convert step
must then *Leave it as it is* (or *Delete it*): two steps setting the status
would fight, and the editor and the bridge both refuse the pair. Added to
such a flow, the step opens on *Leave it as it is*; in a move's flow it offers
only that and *Delete it*. A step left on that default is read the same way
by the editor, the run and the bridge: in a flow that changes the status, an
unset *The original* leaves it as it is.

A record is converted once. One that has `converted_to` already is refused,
by a flow and by Convert… alike: carry on with the new record, and convert
that one if it has to change again. Its page no longer offers Convert…, nor
an action whose flow converts. Two conversions of the same record at the
same moment are taken one after the other, so the second is refused too.

**Link the two** adds a link from the new record to the original (*the new
record implements the original*, say); none by default, and none when the
original is deleted. The steps after it still apply to the original — a
comment, a field — and the whole action is still one save: the new record is
written first, then the original. If the new record cannot be written,
nothing changes; if the original then cannot be written (a read-only file,
say), the new record is taken back out again, so nothing changes either. (In
the rare case that a leftover file cannot be cleaned up either — a copy left
by a rename or in the trash — the error names it, to delete by hand. Git
keeps the new record's add and its removal as two commits.) The
new record then opens; when the original was deleted,
its page leaves for the list, as Delete does. Mass actions never offer an
action, or a move, whose flow converts: each record becomes a new one, to be
looked at one by one.

The record page's **Convert…** offers the same choices. It opens on the
original kept and put down (ended as a *duplicate* where that status allows
it), with a *relates to* link from the new record. An original moved back to
a status that is not finished loses its old resolution. Where a type of the
project's own is involved, it maps the new record's status
the way a retype does (a flow's step always starts it at the start status).

**All or nothing.** The flow runs in the page and only collects what it
would change. The move is then one save: status, fields, comments and links
together. Cancelling any question leaves the record as it was. A flow may not
loop back on itself.

### The resolution

A move from an unfinished status into a **finished** one asks how the record
ended, offering what that status allows, its default preselected. With an
*Ask for the comment* step, the resolution is asked in the same dialog as the
comment; without one (or when a recent comment on a bug stood in for it), a
small "*action* — how did it end?" dialog asks after the flow. It is not
asked when:

- the flow sets or clears `resolution` itself;
- the status asks for no resolution (backlog `done`);
- the type hides Resolution in Settings › Record types.

A move from a finished status into an unfinished one clears the resolution,
unless the flow sets or clears it itself or the type hides Resolution. A **Set a field**
step that sets the resolution must use a word that one of the finished
statuses the flow can reach allows; the editor and the bridge both check it.

### Save

**Save** checks every action first: a name, a flow that still exists and is
available to the type, statuses the type has, and each flow's steps. Problems
are listed at the top, each with a button that opens the action or flow.
Then the bridge checks the whole workflow again and refuses all of it on any
problem (section 9). When it is saved the page says "Workflow saved to
project.json. Reload BugDesk for every page to use it." Commit
`.bugdesk/project.json` to share it.

## 3. Recipe: a workflow for a new Question type

The Question type (backlog, from [record-types.md](record-types.md)) has:

| Status | Category | Role | Resolutions |
|---|---|---|---|
| open | active | start | |
| answering | active | work | |
| answered | finished | done | answered, obsolete, duplicate; default answered |
| dropped | finished | dropped | any |

and a field of its own, `asked_by`. We want: **Claim** (pick who answers,
move to answering), **Answer** (write the answer, with a resolution),
**Drop**, **Drop as duplicate**, **Back to open** and **Reopen**.

1. Open **Settings › Workflow** and click **Question**. It shows the
   lifecycle moves, in this order: Start work, Mark answered, Drop, Back to
   open, Reopen, Restore to open, Mark as duplicate and drop.
2. **Remove what you will replace.** Select *Start work*, *Mark answered*
   and *Restore to open* in turn and press **Remove**. Keep *Back to open*,
   *Drop* and *Reopen*; we adapt them below.
3. **Claim.** Press **Add action** and name it `Claim`. Under **Offered in**
   tick *Open* only. Its flow (also called Claim) is empty. Add:
   - *Ask for input*: Question "Who answers it?", Answer *Text*;
   - *Set a field*: Field *Assignee*, Value: press **{ }** and pick the
     answer "Who answers it?";
   - *Change the status*: To *Answering*.
4. **Answer.** **Add action**, name it `Answer`, offered in *Answering*.
   Flow:
   - *Ask for the comment*: Question "What is the answer?";
   - *Change the status*: To *Answered*.

   Answered is finished and allows answered, obsolete and duplicate, so the
   comment dialog also asks **Resolution**, with *Answered* preselected. To
   always end as answered without asking, add *Set a field*: Resolution,
   Value `answered` before the status step.
5. **Drop.** Select *Drop*. It is offered in *Open* and *Answering*
   already. Its flow may be shared: every backlog type whose Drop goes to a
   status named `dropped` usually gets the same "Drop" flow on this page: its
   chip reads "Drop · shared ×3" or so, and the "Used by" banner under
   **Runs** names the others. Press **Make a copy for this action only**:
   the action now runs "Drop (Question)", available to the Question alone,
   which already ends in *Change the status*: To *Dropped*; add *Ask for
   the comment* (Question "Why is it dropped?") before that step. (Or open
   **Runs**, type `Drop a question`, pick New flow “Drop a question”, and
   give the empty flow both steps.) If the line under **Runs** says "Only
   this action runs “Drop”.", just add the step. Dropped allows any
   resolution, so the dialog asks, with *Won't fix* preselected.
6. **Drop as duplicate.** Select *Mark as duplicate and drop* and rename it
   `Drop as duplicate`. Its flow already does the work: *Ask for input* (A
   record, "What is this a duplicate of?"), *Add a link* (duplicates, to that
   record, with a comment there), *Set a field* (Resolution = duplicate),
   *Add a comment*, *Change the status* (To *Dropped*). Renaming keeps its id
   `duplicate`, so it is still the type's default action. If you delete it
   instead, the save remembers that under `removedDefaults` and it stays
   away.
7. **Back to open and Reopen.** Select *Back to open* (offered in
   Answering), open its **Runs**, type `Question to open` and pick New flow
   “Question to open”; give it one step, *Change the status*: To *Open*.
   Select *Reopen* (offered in *Answered*), tick *Dropped* too, and pick
   *Question to open* in **Runs** (it says "used by 1"). Two actions now
   share one flow: both rows show "Question to open · shared ×2", and the
   banner under **Runs** says "Used by 2 actions:" with a link to each.
   Reopen now goes to Open, not Answering. Reopening clears the resolution
   on its own.
8. **Check the lifecycle** above the actions. Claim is an arrow from Open to
   Answering, Answer one from Answering to Answered, Drop and Drop as
   duplicate arrows from Open and Answering to Dropped; Back to open (from
   Answering) and Reopen (from Answered and Dropped) are amber arrows back
   to Open. No badge is left: every action is offered in named statuses and
   changes the status. Click an arrow to jump to its action.
9. **Save.**

Section 7 shows the same workflow as JSON, written by hand with tidier ids.

## 4. Recipe: copy a workflow with a type, then adapt it

When you make a type as a copy of another in **Settings › Record types**
(press **New type** under the Backlog list, then choose *A copy of Story*
under **Start from**), the same Save copies
the original's workflow to the copy: its action list (`types`), its older
move table (a backlog type's) and custom actions, its mass actions and its removed defaults. A
flow limited to the original is made available to the copy too. It is copied
**once**: later changes to Story do not reach the copy.

If the original had nothing configured, nothing is copied, and the copy moves
along its own lifecycle (section 1). A copy of Story keeps Story's statuses
and roles, so it reads much like a story, but not exactly: a lifecycle move
goes into each finished status from every unfinished one (a Decision in
draft is offered **Mark done**, a story is not).

If the workflow half of that save fails, Settings › Record types says "The
record types were saved, but their moves and actions were not: … Save again,
or fix it in Settings › Workflow."

**Adapting a Decision copied from Story.** Say you then shape the Decision:
label *draft* "Proposed", remove *refined* and *review* (move any decisions
out of them first, section 5), add `superseded` to the backlog's resolutions
under *How a record ends*, and add a finished `superseded` status that allows
only that resolution.

- If Story had no workflow of its own, there is nothing to adapt: the
  Decision follows its new statuses. From Proposed and from In progress it
  is offered Mark done, Mark superseded and Drop; from Proposed, Start work;
  from In progress, Back to proposed.
- If Story had its own list, the Decision has a copy of it. Open Settings ›
  Workflow, click **Decision**, and look for the actions that go to or are
  offered in `refined` or `review` (Mark refined, Send to review, Back to
  review…). Remove them, or change their flow's *Change the status* step.
  Add a **Supersede** action (offered in the unfinished statuses, flow:
  *Ask for the comment*, *Change the status* To *Superseded*); the dialog
  will offer only *superseded*.
- Check the duplicate action. It ends in the Decision's `dropped` status,
  which must allow `duplicate`. If you narrowed `dropped`'s resolutions, the
  record pages stop offering the built-in duplicate button, and a duplicate
  action stored in the Decision's list (or a stored duplicate flow available
  to it) makes the bridge refuse the next Save of Settings › Workflow
  (section 9). Widen the status in Settings › Record types, or remove the
  action.
- Flows the copy shares with Story (the "Used by" banner under **Runs** names
  both) change for both. Before you change one for the Decision alone, see section 5.

## 5. Adapting a workflow when statuses change

**Renaming.** A saved status keeps its name for good; only its label
changes. The workflow stores names, so a new label needs nothing. Action
names you typed ("Send to review") do not follow a label: rename them
yourself. Moves of a type nobody configured are named from the labels, so
they follow.

**Adding a status.** A type with its own list gets no move into or out of a
new status until you add one. Actions offered in *any status* are offered
there too.

**Removing a built-in status from a built-in type** (Remove in Settings ›
Record types, say *testing* from Chore). The workflow rows that name it stay
as written, and no save is refused for them:

- a move **into** it is hidden, and comes back when you **Use again**;
- a move **out of** it stays, so a record still standing there can leave;
- the *Offered in* chips and the *To* lists no longer offer it.

**Removing a status from a type of the project's own** is different. Its
lifecycle is its list, so the status is gone. First move the records out:
the schema save refuses "'review' is held by 2 decision records; move them to
another status first." Then fix the workflow, because rows that name it are
not hidden:

- An action that moves into it is still offered, and the bridge refuses the
  move: "A decision cannot be 'review' — its statuses are draft,
  in-progress, done, dropped, superseded".
- Every later Save of Settings › Workflow is refused until it is fixed, for
  any type, because the bridge checks the whole workflow.

What you will see on Save, and what to do:

| Message | Fix |
|---|---|
| Decision › Send to review: It is offered in “review”, which is not a status of a decision. | The *Offered in* chips no longer show `review`, so tick **any status**, then tick the statuses you want; that drops the old one. |
| Decision › Send to review: It runs “Send to review”: “review” is not a status of a decision. | Change the flow's *Change the status* step, or remove the action. |
| Send to review: 1 thing to fix in its steps — see the list above the flow. | Open the flow under **Shared flows** and fix the step marked there. |

The bridge says the same in its own words, for example "'Decision › Send to
review' through 'Send to review': step 'status' moves to 'review', which is
not a status of a decision."

**Older move tables.** A `backlog.<type>.moves` row (a Decision copied from
a Story that had one) is not listed per action but checked the same way:
"'Send to review' goes to 'review', which is not a status of a decision
(draft, in-progress, done, dropped, superseded)." Open the type in Settings ›
Workflow, remove or change the action that row became, and Save: the type
is then written as its own list.

**Flows shared by several types.** A flow is checked against every type it is
available to, and again for each action that runs it, against that action's
type. A *Change the status* to `review` in a flow available to Story and
Decision passes on its own (Story has review) and fails for the Decision's
action. To change it for one type only, select the Decision's action and
press **Make a copy for this action only** under **Runs**, then fix the
copy. The copy is available to the Decision alone, and the other actions
keep the original. Done by hand, that is:

1. Under **Shared flows**, right-click the flow and **Duplicate** it.
2. In the Decision's action, set **Runs** to the copy, and fix the copy.
3. In the original, untick *Decision* under **Available to** (it is locked
   while a Decision action still runs it).

If more than one Decision action runs the flow, the button copies it for the
selected action only, so pressing it in each gives each its own copy; to
share one copy between them, use the steps above, or make the copy from one
action and pick it under **Runs** in the others.

**Flows for any record** (*For: Any record*) are offered to every action in
both stores. They can only use what both
stores have: assignee, subsystem, labels, title and resolution to set, and
status, type and reporter besides to read. A *Change the status* step must
name a status that both stores have, so a status change belongs in a flow for
one store. Settings › Workflow shows no **Available to** for them. They are
checked against every type of both stores.

## 6. Mass actions

Press **Select** above a list and tick several records: a bar above the
list offers the **mass actions** every ticked record's type offers. A
right-click over two or more selected rows offers the same in its menu:

- **Change assignee**: one person, on every record.
- **Change status to…**: only the statuses every ticked record can move to
  from where it is, by its own moves. A message or a resolution is asked
  once, and the resolution list offers only what every record's target
  allows.
- a **plain action** of the type (one with no *Change the status* step),
  where every ticked record is offered it.

A flow's questions are asked once and the answers reused, but the flow runs
per record, so a condition reads each record's own fields. Every record's
change is worked out before anything is saved: a cancelled question saves
nothing. The saves then go one by one; one that fails is named, and the rest
still land.

A plain action whose flow has an *Ask for the comment* step cannot run on
several records: it ends as "cancelled, nothing changed". For a mass action,
ask with *Ask for input* and write the answer with *Add a comment*.

In Settings › Workflow, the box **Mass actions — offered when several
questions are ticked** under the type's actions lists *Change assignee*,
*Change status to…* and each plain action. Moves are not listed: they are
reached through *Change status to…*. A type with the first two ticked (the
default) writes nothing.

There is no mass action, and no flow step, that changes a record's type.
Retype records one by one, with the Type select on each record's page (or
**Convert…** to make a new record of any type, in either store, from one).
An action whose flow has a *Convert to another type* step is not offered as
a mass action, and is not listed in the box; nor is a move whose flow has one
among *Change status to…*'s targets. The same goes for an action or a move
whose flow has a *Run an automation* step that waits: it would run once per
record before anything is saved (see [automations.md](automations.md)).

## 7. The `project.json` shape

This is the Question's workflow from section 3, plus a plain action, **Ask
the asker**, used as a mass action. It is written by hand: the page would
store the same actions but with ids made from the names (`claim`,
`drop-a-question`, …), and the renamed duplicate action would keep running
the shared "Mark as duplicate and drop" flow instead of a flow of its own. It assumes the `schema` and
`resolutions` of the Question in [record-types.md](record-types.md) (the
`question` type with its `asked_by` field and the `answered` and `obsolete`
resolutions). The bridge accepts it as it stands.

```json
"workflow": {
  "types": {
    "backlog": {
      "question": [
        { "id": "claim",        "label": "Claim",             "when": ["open"],                "flow": "claim-question" },
        { "id": "answer",       "label": "Answer",            "when": ["answering"],           "flow": "answer-question" },
        { "id": "back-to-open", "label": "Back to open",      "when": ["answering"],           "flow": "question-to-open" },
        { "id": "drop",         "label": "Drop",              "when": ["open", "answering"],   "flow": "drop-question" },
        { "id": "duplicate",    "label": "Drop as duplicate", "when": ["open", "answering"],   "flow": "question-duplicate" },
        { "id": "reopen",       "label": "Reopen",            "when": ["answered", "dropped"], "flow": "question-to-open" },
        { "id": "ask-asker",    "label": "Ask the asker",     "when": ["open", "answering"],   "flow": "ask-the-asker" }
      ]
    }
  },
  "flows": [
    {
      "id": "claim-question", "label": "Claim", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",  "type": "start",      "label": "Start",                      "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "who",    "type": "prompt",     "label": "Who answers it?",            "config": { "question": "Who answers it?", "kind": "text", "required": true }, "position": { "x": 0, "y": 0 } },
          { "id": "assign", "type": "set-field",  "label": "Assign it",                  "config": { "field": "assignee", "value": "${input.who}" }, "position": { "x": 0, "y": 0 } },
          { "id": "status", "type": "set-status", "label": "Change status to answering", "config": { "status": "answering" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start",  "sourcePort": "out", "target": "who",    "targetPort": "in" },
          { "source": "who",    "sourcePort": "out", "target": "assign", "targetPort": "in" },
          { "source": "assign", "sourcePort": "out", "target": "status", "targetPort": "in" }
        ]
      }
    },
    {
      "id": "answer-question", "label": "Answer", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",   "type": "start",           "label": "Start",                     "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "message", "type": "require-message", "label": "Ask for the comment",       "config": { "prompt": "What is the answer?" }, "position": { "x": 0, "y": 0 } },
          { "id": "status",  "type": "set-status",      "label": "Change status to answered", "config": { "status": "answered" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start",   "sourcePort": "out", "target": "message", "targetPort": "in" },
          { "source": "message", "sourcePort": "out", "target": "status",  "targetPort": "in" }
        ]
      }
    },
    {
      "id": "drop-question", "label": "Drop a question", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",   "type": "start",           "label": "Start",                    "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "message", "type": "require-message", "label": "Ask for the comment",      "config": { "prompt": "Why is it dropped?" }, "position": { "x": 0, "y": 0 } },
          { "id": "status",  "type": "set-status",      "label": "Change status to dropped", "config": { "status": "dropped" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start",   "sourcePort": "out", "target": "message", "targetPort": "in" },
          { "source": "message", "sourcePort": "out", "target": "status",  "targetPort": "in" }
        ]
      }
    },
    {
      "id": "question-to-open", "label": "Question to open", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",  "type": "start",      "label": "Start",                 "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "status", "type": "set-status", "label": "Change status to open", "config": { "status": "open" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start", "sourcePort": "out", "target": "status", "targetPort": "in" }
        ]
      }
    },
    {
      "id": "question-duplicate", "label": "Drop as duplicate", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",      "type": "start",       "label": "Start",                       "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "master",     "type": "prompt",      "label": "Pick the master",             "config": { "question": "What is this a duplicate of?", "kind": "record", "required": true }, "position": { "x": 0, "y": 0 } },
          { "id": "link",       "type": "add-link",    "label": "Link it as a duplicate",      "config": { "verb": "duplicates", "target": "${input.master}", "note": "${record.ref} was dropped as a duplicate of this." }, "position": { "x": 0, "y": 0 } },
          { "id": "resolution", "type": "set-field",   "label": "Resolution: duplicate",       "config": { "field": "resolution", "value": "duplicate" }, "position": { "x": 0, "y": 0 } },
          { "id": "say",        "type": "add-comment", "label": "Say what it was folded into", "config": { "body": "Dropped as a duplicate of ${input.master} — ${input.master.title}." }, "position": { "x": 0, "y": 0 } },
          { "id": "status",     "type": "set-status",  "label": "Change status to dropped",    "config": { "status": "dropped" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start",      "sourcePort": "out", "target": "master",     "targetPort": "in" },
          { "source": "master",     "sourcePort": "out", "target": "link",       "targetPort": "in" },
          { "source": "link",       "sourcePort": "out", "target": "resolution", "targetPort": "in" },
          { "source": "resolution", "sourcePort": "out", "target": "say",        "targetPort": "in" },
          { "source": "say",        "sourcePort": "out", "target": "status",     "targetPort": "in" }
        ]
      }
    },
    {
      "id": "ask-the-asker", "label": "Ask the asker", "store": "backlog", "types": ["question"],
      "flow": {
        "nodes": [
          { "id": "start",     "type": "start",       "label": "Start",                "config": {}, "position": { "x": 0, "y": 0 } },
          { "id": "what",      "type": "prompt",      "label": "What do you need?",    "config": { "question": "What do you need from the asker?", "kind": "text", "required": true }, "position": { "x": 0, "y": 0 } },
          { "id": "asked",     "type": "condition",   "label": "Do we know who asked?", "config": { "field": "asked_by", "op": "is_not_empty" }, "position": { "x": 0, "y": 0 } },
          { "id": "to-asker",  "type": "add-comment", "label": "Ask them",             "config": { "body": "Question for ${record.asked_by}: ${input.what}", "tag": "waiting" }, "position": { "x": 0, "y": 0 } },
          { "id": "to-anyone", "type": "add-comment", "label": "Ask whoever asked",    "config": { "body": "Whoever asked this: ${input.what}", "tag": "waiting" }, "position": { "x": 0, "y": 0 } }
        ],
        "connections": [
          { "source": "start", "sourcePort": "out",   "target": "what",      "targetPort": "in" },
          { "source": "what",  "sourcePort": "out",   "target": "asked",     "targetPort": "in" },
          { "source": "asked", "sourcePort": "true",  "target": "to-asker",  "targetPort": "in" },
          { "source": "asked", "sourcePort": "false", "target": "to-anyone", "targetPort": "in" }
        ]
      }
    }
  ],
  "massActions": {
    "backlog": { "question": ["assignee", "status", "action:ask-asker"] }
  }
}
```

The rules the bridge holds it to:

- **Ids.** An action id and a flow id start with a letter or digit and use
  only `a-z`, `0-9` and `-` (at most 64 characters). Action ids are unique
  within a type, flow ids within the workflow.
- **Actions.** `label` is required. `when` lists statuses of the type, or
  `"*"`; left out, the action is offered in any status. `flow` names a flow
  in `flows` (a graph stored in its place is still read), whose `store` is
  the action's store or `"any"`, and whose `types`, if given, include the
  action's type.
- **Flows.** `label` is required. `store` is `bugs`, `backlog` or `any`.
  `types` is optional: left out, the flow is available to every type of its
  store. `flow` is a graph: `nodes` (`id`, `type`, `label`, `config`;
  `position` is written by BugDesk and not checked) and `connections`
  (`source`, `sourcePort`, `target`, `targetPort`). Ports are `out` and `in`;
  an *If … otherwise* leaves by `true` and `false`. A branch arm that leads
  nowhere ends the flow there.
- **Steps.** `type` is one of `start`, `end`, `condition`,
  `require-message`, `prompt`, `set-field`, `clear-field`, `add-comment`,
  `set-status`, `add-link`, `convert`, `run-automation`. Their `config`:

  | type | config |
  |---|---|
  | `condition` | `field`, `op` (`is`, `is_not`, `contains`, `is_empty`, `is_not_empty`), `value` |
  | `require-message` | `prompt` |
  | `prompt` | `question`, `kind` (`text`, `choice`, `record`), `choices` (for `choice`, not empty), `required` |
  | `set-field` | `field`, `value` |
  | `clear-field` | `field` |
  | `add-comment` | `body`, `tag` |
  | `set-status` | `status` |
  | `add-link` | `verb` (`duplicates`, `blocks`, `blocked-by`, `requires`, `caused-by`, `relates-to`, `implements`), `target` (not empty), `note` |
  | `convert` | `into` (`<store>:<type>`, e.g. `backlog:decision`; required), `title` (a template), `original` (`move:<status>`, `down` for each type's put-down status, `delete` or `keep`; unset is `down`, or `keep` in a move's flow or a flow with a `set-status` step, where only `keep` or `delete` are allowed), `resolution` (for a `move:` into a status that asks), `link` (empty, or a verb as for `add-link`; not with `delete`) |
  | `run-automation` | `automation` (required: the `id` of one of the project's `automations`), `params` (a map of name to template, over `record`, `param` and `input`), `wait` (`true` or `false`; unset is `false`; without waiting, not in a flow whose `convert` step deletes the original). See [automations.md](automations.md), section 3 |

- **Mass actions.** Each entry is `"assignee"`, `"status"` or
  `"action:<id>"` of an action in the type's list, each once. The bridge
  takes any id in the list, but only an action with no *Change the status*
  step, no *Convert to another type* step and no *Run an automation* step
  that waits is ever offered.
- **Removed defaults.** `"removedDefaults": { "backlog": { "question":
  ["duplicate"] } }` says the type's list leaves the duplicate action out on
  purpose. The page writes it when you delete that action.
- Every key that names a type takes a type of the project's own as it takes
  a built-in one, by its machine name.

You may edit `project.json` by hand. The bridge does not check a hand edit
until the workflow is next saved: by Settings › Workflow, or by a Settings ›
Record types save that copies or deletes a type. That save checks the whole
workflow and is refused until every problem is fixed.

## 8. How the agents follow it

The `/bugs` and `/backlog` skills move records by editing their files, so
**no flow runs for them**. The skills tell the agent to apply the flow
itself (*Configured moves and their flows* in
[skills/bugs/SKILL.md](../skills/bugs/SKILL.md); the backlog skill points
there):

1. Find the move from the record's status (or `*`) to where it is going: a
   row of an older move table, or an action of the type's list whose flow has
   a `set-status` step to that status.
2. If the row has `message: true`, the comment is required.
3. Walk the flow's `nodes` from `start` along `connections`: apply each
   `set-field` and `clear-field` to the frontmatter (with a `## History`
   line for a status, assignee or reporter change), put each `add-comment` into the
   move's comment, follow a `condition`'s `true` or `false` connection, and
   answer a `prompt` in the comment.
4. Do it in the same edit and commit as the move.

The skills keep their own claim and handback, by role: claim to the type's
`work` status, hand back to its `review` status (or leave it at `work`,
reassigned, when the type has none), close into `done` with a resolution that
status allows.
A configured workflow never changes those; if it no longer offers one of
those moves, the agent follows the skill and says so in its comment. With
nothing configured, the skills move a type of the project's own as the page
does: to the next status, back to the one before, or into a finished one.
Agents never move a record into a status its type took off, and never file
one of a retired type.

What this means for you:

- Put the statuses your actions use in the roles the skills use. If your
  **Claim** goes to `answering`, `answering` should hold `work`, or the agent
  will claim somewhere else.
- Write *Ask for input* questions that make sense as a line in a comment.
- Keep the steps an agent can do by hand. Agents mark a duplicate with the
  skill's own duplicate operation (`/bugs duplicate`, `/backlog duplicate`), not
  through your duplicate action, so keep that action's end status allowing
  `duplicate`.

## 9. Troubleshooting

**The page stops the save.** These come from Settings › Workflow before
anything is sent, each after the place it is about:

| Message | Meaning |
|---|---|
| Every action needs a name. | an action with an empty Name |
| It runs a flow that is gone: pick another. | the flow was deleted or renamed by hand |
| It runs “Claim”, which is not available to a question. | the flow's **Available to** leaves the type out |
| It is offered in “review”, which is not a status of a question. | a stale status in **Offered in** (section 5) |
| It runs “Send to review”: “review” is not a status of a decision. | the flow names something the type lacks |
| Every flow needs a name. | a flow with an empty Name |
| 2 things to fix in its steps — see the list above the flow. | open the flow; its problems are on the steps |

In the flow editor itself, a step may say: "Choose the field.", "Choose the
status.", "A choice needs something to choose from.", "Say which record to
link to.", "“severity” is not a field a flow can set on a question.",
"“review” is not a status of a decision.", "${input.who} names a step that
is not in this flow.", "Answered does not allow “fixed” for a question:
it allows answered, obsolete, duplicate.", or, on *Convert to another type*:
"Choose the type to convert into.", "This converts a question into a
question. Choose another type.", "This flow changes the status already.
Choose “Leave it as it is” to keep the original where the flow moves it, or
delete it."

**The bridge refuses the save.** `POST /api/project/workflow` checks the
whole workflow and refuses all of it (400) on any problem. The page lists
each with a button to its action or flow. The messages, with examples:

| Message | Fix |
|---|---|
| 'Claim' is offered in 'review', which is not a status of a question. | fix **Offered in** |
| an action of a question needs a name. | name it |
| two actions of a question have the id 'claim'. | ids must differ; rename one by hand in `project.json` |
| 'Claim it': the action id 'Claim It' must start with a letter or digit and use only a-z, 0-9 and -. | a hand-edited id |
| 'Question › Claim' uses the flow 'claim-q', which does not exist. | point **Runs** at a flow that exists |
| 'Question › Claim' uses 'Close', a flow for bugs, not backlog. | pick a flow for the backlog or for any record |
| 'Question › Claim' uses 'Answer', which is available to Story only. | tick the type under **Available to**, or pick another flow |
| 'Question › Claim' through 'Claim': step 'assign' names the field 'severity', which a flow cannot set on a question. | set a field the type has |
| 'Question › Ask the asker' through 'Ask the asker': condition 'asked' reads 'origin', which is not a field of a question. | read a field the type has |
| 'Decision › Send to review' through 'Send to review': step 'status' moves to 'review', which is not a status of a decision. | section 5 |
| 'Question › Answer' through 'Answer': step 'res' sets the resolution to 'fixed', which Answered does not allow (it allows answered, obsolete, duplicate) for a question. | set an allowed word, or widen the status in Settings › Record types |
| … sets the resolution to 'duplicate', but Done asks for no resolution for a story. | the flow ends in a status that takes no resolution |
| … sets the resolution to 'nope', which is not one of … (the store's catalogue) | add the word under *How a record ends*, or use a catalogue word |
| … prompt 'pick' offers a choice with nothing to choose. | add **Choices** |
| … step 'link' adds a link to nothing; give it the record to point at. | fill in **To** |
| … step 'link' adds a 'dupes' link, which is not a link (duplicates, blocks, blocked-by, requires, caused-by, relates-to, implements). | a hand-edited verb |
| … step 'make' converts into nothing; choose the type. / … converts into 'backlog:idea', which is not a type here. | choose **Into** |
| … step 'make' converts a question into a question. | a flow converts into a type it is not for |
| … step 'make' moves the original, but the flow changes its status too; choose 'Leave it as it is' to keep it where the flow moves it. | set **The original** to *Leave it as it is* or *Delete it* |
| … step 'make' moves the original to 'proposed', which is not a status of a question. | pick one of the type's statuses under **The original** |
| … step 'x' is a 'loop', which BugDesk cannot run. | a hand-edited step type |
| a flow needs a name. / two flows have the id 'drop'. | name it / rename one id by hand |
| 'Answer' is available to 'idea', which is not a type of backlog. | the flow names a type that is gone |
| unknown backlog type 'idea'. | a key names a deleted type; deleting a type in Settings › Record types removes its keys, a hand edit does not |
| 'Send to review' goes to 'review', which is not a status of a decision (draft, in-progress, done, dropped, superseded). | an older move-table row (section 5) |
| 'Close' goes to 'closed', but its flow changes the status to 'testing'. | an older row whose flow moves somewhere else |
| 'blocked' is not a custom action of a question. / 'status' is listed twice. | fix `massActions` |
| 'priority' is not a mass action (assignee, status or action:&lt;id&gt;). | only those three kinds exist |

**A move is refused on the record's page.** The workflow can be valid and the
move still refused, because the record checks run on every save:

- "A decision cannot be 'review' — its statuses are draft, in-progress,
  done, dropped, superseded": the action moves into a status the type no
  longer has. Fix the action (section 5).
- "A question that is answered can only have ended as answered, obsolete,
  duplicate (got 'fixed')": the resolution is not one the target status
  allows; usually a *Set a field* with an inserted answer, which is only
  checked when it runs.
- "A chore cannot be 'testing' any more — it was taken off the type in
  Settings › Record types. …": a move into a removed built-in status, from a
  hand edit or an agent.

**An action does not show up.** It is not offered in the record's status, it
moves into the status the record is already in, or it moves into a built-in
status the type took off. A plain action is listed with the actions, a move
with the moves.

**Change status to… is greyed out.** Hover it: "No status every selected
record can move to from where it is" or "Bugs and backlog items have no
status in common". Tick fewer records, or records in the same status. **A
plain action is missing from the bar**: it shows only when every ticked
record's type lists it under mass actions and every record is offered it in
its status.

**Other pages still behave the old way.** Reload BugDesk after a save, as the
message says. In a project that shows the global tracker, Settings ›
Workflow also lists *Tracker*, folded, with the tracker's types and its own
**Shared flows**; those are saved in the tracker's own `project.json`.
