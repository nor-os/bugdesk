# Planning: allocations, effort and cost (EPIC-0080)

Planning lets a project say **who works on what, how much and when**, and what
that costs. It does this in the backlog, with records and with fields a project
can change like any other:

- **Calculated fields** (STORY-0081): a field type whose value is a formula over
  the record, its children, its effort rows and its assignee. It is worked out
  when read and never written into a file.
- **Children rules** (STORY-0082): a type may name the types that can sit under
  it.
- **Types without a lifecycle** (STORY-0083): one status, no moves. Such a record
  follows the record it sits under and is not work of its own.
- **Team fields, roles and teams** (STORY-0084, STORY-0085): a day rate or a
  capacity on each person, valid from one date to another. Roles and teams stand
  in for a person not picked yet.
- **Settings › Planning** (STORY-0086): the currency, the effort unit, and the
  button that sets the project up.
- **Allocation** and **Booking** (STORY-0087, STORY-0088): planned and actual
  effort, period by period.
- **Capacity** (STORY-0089) and **CSV export** (STORY-0090).

A project that never turns planning on has none of it: no new type, no new
field, nothing different in any file.

## Turning it on

Settings › Planning › **Turn planning on** writes to `.bugdesk/project.json`:

```json
"planning": { "currency": "EUR", "unit": "day", "hoursPerDay": 8 }
```

It also adds what is missing, and only that. A project that already has one of
these keeps its own:

| where | what |
|---|---|
| `schema.backlog.allocation` | the **Allocation** type: under projects, epics, stories and tasks; takes no children; `lifecycle: false`, one finished status `planned`. Fields: Commitment (tentative/confirmed), Entered by (day/month/year), First period, and calculated Effort, Day rate and Cost |
| `schema.backlog.booking` | the **Booking** type, the same for effort actually spent: status `logged`, calculated Actual and Actual cost |
| `schema.backlog.{project,epic,story,task}` | calculated **Effort**, **Cost**, **Actual**, **Actual cost** and **Remaining** |
| `numbering.backlog.prefix` | `ALLOC` and `BOOK` |
| `team.fields` | **Day rate** and **Capacity (days a month)**, both dated |

All of this belongs to the project from then on. Change it or remove it in
Record types and Team.

## Calculated fields

A calculated field is a custom field with `"type": "calculated"` and a
`formula`:

```json
{ "name": "cost", "label": "Cost", "type": "calculated",
  "formula": "SUM(DAYS([Rows].[Amount]) * [Assignee].[Day rate])" }
```

The language follows the formulas of `../Tables` (its docs/18-expressions.md):

- **Fields in brackets**, by name or label: `[Points]`, `[Day rate]`,
  `[Status]`. A record's built-in fields can be read too: id, title, status,
  type, assignee, points, due, created and updated.
- **Lookups** through a link: `[Assignee].[Day rate]`, `[Parent].[Effort]`.
  An assignee's value is the one valid on the date being worked out. In a
  roll-up over effort rows that is the row's first day, so a rate that changes
  mid-year costs each month at its own rate.
- **Roll-ups** over a collection, with an optional filter: `SUM`, `COUNT`, `AVG`,
  `MIN`, `MAX`. The collections are:
  - `[Children]`: every record directly under this one.
  - `[Rows]`: this record's effort rows, with `[Amount]`, `[Period]`, `[Start]`
    and `[End]`.
  - a type, by name or plural: `SUM([Allocations].[Effort])`,
    `COUNT([Tasks], [Status] = "done")`.

  An unqualified field inside a roll-up is read from the element first, then
  from the record.
- **Operators**: `+ - * /`, `&` (joins text), `= <> < <= > >=`, `AND`, `OR`,
  `NOT`.
- **Functions**: `IF(c, a, b)`, `COALESCE(a, b, …)`, `ROUND(x, n)`, `ABS(x)`,
  `ISBLANK(x)`, `DAYS(x)` (effort in the project's unit, as days), `TODAY()`.

**Roll-ups are nested.** A story's Effort sums its allocations and its tasks'
Effort, and an epic sums its stories'. Each level is worked out once, children
first. A blank counts as 0 in arithmetic. Dividing by 0 gives a blank. A formula
that cannot be worked out on a record gives a blank there, and the page says why
next to the field.

**Values are worked out when read** and cached against the store's files: the
cache is rebuilt when any record's file changes, and once a day for `TODAY()`.
A page, a flow or a convert never writes a calculated field. The bridge refuses
any value sent for one, and keeps nothing stored for it.

Settings › Record types checks a formula as you type it (`POST
/api/formula/check`). A save is refused when calculated fields read each other in
a circle (`effort → remaining → effort`), and the message names the circle.

## Children and lifecycle

Two keys on a type's entry:

```json
"allocation": { "custom": true, "children": [], "lifecycle": false, … },
"epic":       { "children": ["story", "task", "allocation", "booking"] }
```

- `children` lists the types that may sit under it. `[]` means nothing; no key
  means any type, as before. Creating, moving and retyping a record follow it,
  and the message says why a record cannot go somewhere. Records already under a
  type stay where they are.
- `lifecycle: false` means exactly one status, which is finished, and no role
  rules. Such a record never holds its parent open. Lists, boards, rail counts
  and the Inspector leave it out. Its parent's page shows it.

## The team

`team` in `project.json` holds the fields every person, role and team can have,
and the roles and teams themselves. A person's values sit on their roster entry:

```json
"team": {
  "fields": [{ "name": "day_rate", "label": "Day rate", "type": "number", "dated": true }],
  "roles":  [{ "name": "developer", "label": "Developer", "fields": { "day_rate": [{ "value": "700" }] } }],
  "teams":  []
},
"collaborators": [
  { "name": "alice", "roles": ["developer"],
    "fields": { "day_rate": [{ "value": "800", "from": "2026-01-01", "to": "2026-12-31" },
                             { "value": "850", "from": "2027-01-01" }] } }
]
```

- A **dated** field is a list of values, each `from`/`to` (both optional,
  inclusive). The ranges may not overlap.
- A person's value comes from **their own entry, else their first role's, else
  their first team's**.
- `role:developer` and `team:platform` can be **assigned** like a person. Its
  values stand in until somebody is picked. A placeholder never joins the
  roster.

Edit all of it in Settings › Team, in four tabs, in the order a team is set up:

- **Team fields**: label, name, type, and whether it changes over time.
- **Roles** and **Teams**: a table, a line per role or team, with its name,
  what a record holds when assigned to it (`role:developer`), how many people
  have it, and a column per team field.
- **People**: the roster as one table: name, agent, roles, teams and a column
  per team field. A value a person has not got shows dimmed, read from their
  first role, then their first team. Find narrows it by name, role or team; a
  column header sorts it.

The three tables edit in their cells, as the allocation table does: click a
cell or move to it with the arrows, type to edit it (or F2, Enter,
double-click); Enter keeps it and moves down, Tab moves right, Esc drops it.
A choice or yes/no opens its list on click; roles and teams are ticked in a
small panel. A dated value with one period is typed in place; one with more
opens its periods (value, from, to). Delete clears a cell, Ctrl+V pastes from a
spreadsheet (a column of names pasted into the open last line adds those
people), Ctrl+Z takes back. The last line is always open: type a name there to
add a person, role or team. Save sends the team and the roster; a roster entry
keeps every key the page does not edit.

## Effort rows

An allocation or booking files its periods as a section of its own:

```markdown
## Effort

- 2027-01: 5
- 2027-02: 8
```

A period is a day (`2027-01-05`), a month (`2027-01`) or a year (`2027`). One
record uses one grain (`grain`), and a period appears once at most.

An allocation's or booking's own page is only what it is: its fields, its
**Effort** as a list (a line per period, the amount typed in place, × takes it
off, a line at the foot adds one; each change saves at once), and its History.
It has no refinement, acceptance criteria, description or comments.
`POST /api/backlog/{id}/effort` (`{ rows: [{ period, amount }], expectUpdated? }`)
replaces the list.

### The allocation table

An epic, story or task plans its allocations in ONE table: a line per
allocation (who, tentative or confirmed) and a column per period. A table is
one grain and one first period, picked at its top (**By** and **from**, a
calendar); every line takes both. The cells edit like the grid mode of Tables:

| | |
|---|---|
| click, Shift+click, drag | select a cell or a range |
| arrows, Tab, Enter | move; Shift+arrows grow the range |
| type a number, F2, double-click | edit the cell; Enter keeps it and moves down, Esc drops it |
| Ctrl+Enter while editing | that value into every selected cell |
| Delete | clear the range |
| drag the range's corner square | fill in any direction: one value is copied, a step (2, 4) is continued, anything else repeats; Ctrl copies; dragged past the last period, the table grows new periods |
| Ctrl+R, Ctrl+D | fill right, fill down |
| Ctrl+C, Ctrl+V | copy and paste tab-separated cells (Excel, Sheets) |
| Ctrl+Z | take back the last change |

**Who** and **Status** are picked inside their cell: click Who (or start
typing on it) and type part of a name, role or team, then Enter or click; a
name not on the list can be used as it is typed. Click Status for a dropdown
of tentative and confirmed.

The allocation's own fields are columns between Status and the periods: every
field the project added to the Allocation type, past the planning ones
(commitment, grain, start, effort, rate, cost). Click a cell to set it: a
choice or a yes/no from a list, text, a number or a date typed (the column's
values so far are offered as you type). A calculated field shows its value.
**+** at the end of those columns adds one: a name and a field type (text,
number, date, yes/no, or choice with its values). It is a field on the type
at once, as if added in Settings › Record types
(`POST /api/project/schema/field`, `{ store, type, field: { name, label, type, values } }`);
its values are saved with the table.

The last line is always open: pick someone in its Who cell, or type an amount
into it, and it becomes a line, with a new open line under it. Shorthands above
the table: **Confirm all**, **All tentative**, **Clear**. A coarser grain adds the cells up
(months into a year). A finer one spreads each amount evenly, to the
hundredth: a year over its twelve months, a month over its working days
(Monday to Friday), so every total stays what it was; Ctrl+Z takes it back.
A line already entered coarser than the table is shown but locked. Nothing is written until **Save**, which sends the whole
table in one request, `POST /api/backlog/{id}/allocations`:

```json
{ "grain": "month", "start": "2027-01",
  "lines": [{ "id": 4, "assignee": "alice", "commitment": "confirmed", "expectUpdated": "…",
              "rows": [{ "period": "2027-01", "amount": 5 }], "fields": { "location": "onsite" } },
            { "assignee": "role:dev", "commitment": "tentative", "rows": [] }],
  "remove": [5] }
```

`fields` carries only the values the table changed, checked as any save of
the record checks them. A line without `id` files a new allocation; `remove` sends one to the trash.
Every line is checked before any is written, and a line whose `updated` moved
on is a conflict (409), not an overwrite.

### Logging what was spent

**Log effort** on an epic, story or task (`POST /api/backlog/{id}/log-effort`,
`{ assignee, period, amount }`) adds the amount to that person's booking under
it, in the period's grain. The first time, it files the booking.

**Book effort…** in the application menu (☰) is the booking assistant: one
person's bookings on every record at once. A line per record they can book on
(the open ones assigned to them whose type takes a booking, and any already
holding one of theirs in the window), a column per day of the week, month of
the year, or year. The cells edit as in the allocation table. **Same as before**
copies the previous week into this one where a cell is empty, and **Add** books
on a record that is not listed. **Save** sets every changed cell:
`POST /api/backlog/bookings` with `{ assignee, grain, cells: [{ id, period,
amount }] }`. An amount is set, not added, a 0 takes the period off, and a
booking left with nothing goes to the trash. `GET /api/backlog/bookings?assignee=
&grain=&from=&to=` is what the page reads.

Allocation and Booking are not offered under **New** (`"offerNew": false`):
their records are made from the table and the assistant.

### Views over allocations

Lists and boards leave allocations and bookings out, with two ways in:

- **From the record they plan.** Every field of the Allocation type (and of
  Booking) is also a filter field on the records, **Allocation › <field>**: the
  values the allocations filed directly under it hold there, as a set. So
  `Allocation › Booking ID is not empty` is every ticket with at least one
  allocation carrying a Booking ID, and `contains B-4711` the ones carrying
  that one. Shown as a tree, the matches sit under their epics and fold.
- **The allocations themselves.** A view with `Type is Allocation` (or `one
  of`, outside an inverted group) lists them; every other view still leaves
  them out. Their own fields are filters (`Booking ID is not empty`) and
  columns (the header's right-click menu).

The view editor's **Show as** keeps the view's layout: **Tree** (the default)
or **Flat list**, the matches alone with a **Parent** column, the reference of
the record each one sits under. A view's `layout: "flat"` is stored with it;
none is the tree.

## Capacity

The Backlog rail's **Capacity** page has one row per person (then the roles,
teams and the unassigned, under **Not picked yet**) and one column per month.
A cell is the planned effort in days; day rows count in their month, and a year
row is spread evenly over its twelve months. Cells are shaded by how full the
month is against the person's Capacity, and red when over. Hover a cell for
the exact figures.

It is made for large teams:

- The table scrolls inside the page; the month header, the **Everyone** total
  and the names stay in view.
- Above it: days planned of the team's capacity, how many people are over
  capacity, the days still free, and the head count. **People over capacity**
  and **days free** narrow the table to those people.
- **Find** a person by name, role or team. **Group** by team or role (the
  default is team): each group folds and has its own totals and an "n over"
  mark. **Sort** by name, busiest first or most room first, by the **Load**
  column: planned against capacity over the months shown. **Show** everyone,
  only those over capacity, with work planned, or with room.
- A click on a cell, or on a name, opens a side panel with the allocations
  behind it, largest first, each opening its record; a name shows the whole
  window month by month. Esc closes it.
- Tentative allocations can be left out. The window, grouping, sort and folded
  groups are remembered in the browser.

## CSV

`GET /api/backlog/effort.csv` (or **CSV** in a record's Allocations, which is
`?root=<id>`) returns one line per effort row, UTF-8 with a BOM. The columns are
`record, type, kind (planned/actual), title, parent, parent_title, epic,
assignee, commitment, period, start, effort, rate, cost, currency`.
