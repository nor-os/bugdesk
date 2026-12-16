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

Edit all of it in Settings › Team: Team fields, Roles, Teams, and each person's
values.

## Effort rows

An allocation or booking files its periods as a section of its own:

```markdown
## Effort

- 2027-01: 5
- 2027-02: 8
```

A period is a day (`2027-01-05`), a month (`2027-01`) or a year (`2027`). One
record uses one grain, chosen once, together with its first period. A period
appears once at most. The record's page edits the section as a grid, and so
does `POST /api/backlog/{id}/effort` (`{ rows: [{ period, amount }],
expectUpdated? }`).

**Log effort** on an epic, story or task (`POST /api/backlog/{id}/log-effort`,
`{ assignee, period, amount }`) adds the amount to that person's booking under
it, in the period's grain. The first time, it files the booking.

## Capacity

The Backlog rail's **Capacity** page has one row per person (then roles, teams
and the unassigned) and one column per month. A cell shows the planned effort in
days against the person's Capacity for that month. Day rows count in their
month, and a year row is spread evenly over its twelve months. A cell over
capacity is red. Tentative allocations can be left out, and a click on a cell
lists the allocations behind it.

## CSV

`GET /api/backlog/effort.csv` (or **CSV** in a record's Allocations, which is
`?root=<id>`) returns one line per effort row, UTF-8 with a BOM. The columns are
`record, type, kind (planned/actual), title, parent, parent_title, epic,
assignee, commitment, period, start, effort, rate, cost, currency`.
