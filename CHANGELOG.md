# Changelog

Notable changes to BugDesk. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added

- **Views over allocations.** A backlog view can ask about the allocations under a record: every field of the Allocation type is also a filter field **Allocation › <field>** on the record it sits under, so `Allocation › Booking ID is not empty` lists the tickets with an allocation that has one. A view that names the type (`Type is Allocation`) lists the allocations themselves. The view editor has **Show as: Tree / Flat list**, kept with the view; a flat list has no folding and shows a **Parent** column (hidden in the tree, offered in the column chooser).
- **A view keeps its columns.** Pick them under **Columns** in the view editor, or arrange the table and press **Keep these columns**: the view stores the column keys in order and opens with them for everyone, a project view included. Without them it opens with the defaults, as before. Backlog columns can now be moved from the header menu.
- **Parent title column.** Beside **Parent** (the reference), a backlog view can show the parent's title; it is a filter field too. Remembered column layouts start over once, because the set of columns changed.
- **Levels open.** A tree view can open folded to a depth: **Levels open** in the view editor (All, 1–6) is kept with the view; the page bar's **Levels** picker changes it for the page; a folded row still opens with a click.
- **Groups and totals.** A flat-list backlog view can be grouped by a column (**Group by** in the view editor, or the page bar's **Group**), each group a header that folds, with its count; **Totals** (sum, average, minimum, maximum) adds up every number column per group and in a Total row last.
- **Formula columns in views.** A backlog view can have columns of its own, each a formula worked out from every record (**Formula columns** in the view editor, with the formula editor). Kept with the view, shared with a project view; worked out by the bridge whenever the view is shown (`POST /api/backlog/formulas`).
- **More formula functions**, as `../Tables` names them: text (`LEFT`, `MID`, `LEN`, `UPPER`, `SUBSTITUTE`, `FIND`…), dates (`YEAR`, `QUARTER`, `YEARMONTH`, `DATEADD`, `DATEDIFF`, `FORMATDATE`…), numbers (`CEILING`, `FLOOR`, `POWER`, `SQRT`, `MOD`, `SIGN`), logic (`AND`, `OR`, `SWITCH`, `BLANK`), conversions, and the roll-ups `MEDIAN` and `COUNT_DISTINCT`; `MIN`/`MAX` of plain values.
- **Calculated fields on bugs.** A bug type's calculated field is worked out from the bug's own values and fields and the team behind its assignee or reporter, wherever the bug is sent.
- **Record types in tabs.** Settings › Record types shows a type as **General** (name, icon, colour, number and the prefixes it used before, read-only), **Fields**, **Hierarchy** (Sits under, Takes under it, Lifecycle, Offered under New), **Statuses** (with how a record ends) and **Status rules**. A built-in type can now sit under types of the project's choosing (**Built-in** puts its own back) and walk no lifecycle, as a custom type can.
- **Status rules.** For each status, the fields a move into it asks for, each optionally **Required**: say a Root cause to close, an Assignee to start. The move's dialog asks for them, filled with what the record has; a required one left empty refuses the move, on the server too, and creating a record in that status. Kept in the type's `enter`.
- **A code editor for formulas.** A calculated field's formula is edited in Monaco: highlighting, completion of fields, links (`[Parent].`, `[Assignee].`), roll-up collections and functions, parameter hints, a hover on a function, and the problem underlined where it is. `GET /api/formula/catalogue` lists what a formula can read. Monaco 0.52.2 is vendored in `ui/vendor/monaco/`, trimmed to the editor (4 MB).
- **Settings › Team in tabs.** Team fields, Roles, Teams and People, in that order. Roles, teams and people are tables edited in their cells like the allocation table: a column per team field, roles and teams ticked in the cell, dated values typed in place or as periods, paste from a spreadsheet (a column of names adds people), find and sort for large teams.
- **Capacity for large teams.** The page is a table that scrolls with its header, team total and names in view: find a person, group by team or role (folding, with group totals), sort by load or free room, show only those over capacity, with work or with room. Cells are shaded by how full the month is; the allocations behind a cell or a person open in a side panel instead of below the table. Figures on top: days planned of capacity, people over capacity, days free.
- **Allocation table columns.** The allocation's own fields are columns between Status and the periods, and **+** adds one (a field on the type, with its field type) from the table. A fill dragged past the last period adds periods; the table keeps its scroll while you type.
- **Planning: allocations, effort and cost (EPIC-0080).** Settings › Planning
  sets a currency and an effort unit. **Turn planning on** adds:
  - the **Allocation** type (who works on an epic, story or task, and how much,
    by day, month or year);
  - the **Booking** type (effort actually spent);
  - calculated **Effort**, **Cost**, **Actual**, **Actual cost** and
    **Remaining** on projects, epics, stories and tasks, rolled up from children
    to parents;
  - a dated **Day rate** and **Capacity** on the team.

  A record's page has an **Allocations** section: one table per record (one
  grain and first period), a line per person with tentative/confirmed, edited
  like a spreadsheet (ranges, a fill handle dragged in any direction, paste, undo; Who typed into its cell,
  Status from a dropdown; a finer grain spreads the effort evenly) with **Confirm all** and the
  other shorthands, saved as one; **Log effort** (adds to that person's
  booking, filing one the first time) and **CSV**. An allocation's own page
  shows its effort as a list, without refinement, criteria, description or
  comments. **Book effort…** in the menu books one person's week, month or
  year across every record they work on, in the same grid. A
  **Capacity** page in the Backlog rail shows each person's planned days per
  month against their capacity, with over-capacity in red. See
  [docs/planning.md](docs/planning.md).
- **Offered under New.** A record type can be left out of New (the lists'
  buttons, New item, New child) with `"offerNew": false`, in Settings › Record
  types. Allocation and Booking are, when planning is turned on.
- **Calculated fields.** A custom field can be a formula, as in Tables:
  - fields: `[Points]`;
  - lookups: `[Assignee].[Day rate]`;
  - nested roll-ups: `SUM([Children].[Effort])`, `SUM([Rows].[Amount])`;
  - `IF`, `ROUND`, `DAYS` and more.

  It is worked out when read and never written. Settings › Record types checks a
  formula as you type it, and refuses fields that read each other in a circle.
- **Children rules and types without a lifecycle.** A record type can name the
  types that may sit under it. A type of the project's own can have no lifecycle
  (one status, no moves): it follows its parent and is left out of lists, boards
  and counts.
- **Team fields, roles and teams.** Settings › Team edits fields every person
  can have, each optionally valid from one date to another, and roles and teams
  that can be assigned (`role:developer`) while nobody is picked yet. A person
  without a value takes their role's, then their team's.

### Changed

- **No typing hint under the allocation table and Book effort.** The unit sits in the toolbar ("days per month") and the Total header instead; the keys are in docs/planning.md.
- **"My filters" are personal views, and dashboards copy instead of moving.** The
  rail's sections are **Views** (the builtins), **Project views** and **Personal
  views**, the same three places dashboards have. A personal dashboard is copied
  to the project with **Copy to project** (it was **Share**, which moved it); the
  personal one stays. The rename dialog of a dashboard asks for the name only: the
  **Listed in** choice is gone, and a dashboard stays in the section it was made
  in. The queue's **Save as filter** button is **Save as view**.

- **The project switcher is back in the status bar, and the top bar is search.** The
  project field sits beside your name at the bottom left (Ctrl+P still opens it
  and it still reads *n/a* in the Tracker). The centre of the top bar is a search
  text field: type in it and the results over the project's bugs and backlog hang
  from it. Ctrl+K puts the caret there (the centred Ctrl+K dialog is retired, and
  so is the palette button at the right of the top bar). The switcher's flyout
  opens above its chip with square corners and scrolls.
- **Enter in the search opens all the matches as a table**, when no result is picked
  with the arrow keys (then Enter opens that one). The "Keyboard shortcuts" row
  that sat in the empty search is gone. `/api/search` now answers up to 1000.
- **Back, forward and up beside the search field.** Back is Backspace's step, up
  is the breadcrumb's parent of the page, and forward undoes a back (kept for as
  long as you stay on the page back landed on). On a narrow window the field moves
  off-centre before the buttons give way (and no longer sits half a field-height
  low or on top of New Item there: it is placed again whenever a neighbour moves).
- **Ctrl+F finds text in the open item.** New: the focused tile's text is searched
  as you type, matches are marked in place, Enter and Shift+Enter step through
  them, Esc closes it.

- **The desktop app runs on DeskKit.Desktop**, a package committed in
  `desktop/packages/` (see `docs/desktop.md`). Leaving fullscreen now puts the
  window back; it used to stay at the screen's size, and `window.json` kept that.
  In fullscreen, `setBounds` is ignored, `setMaximized` applies on the way out, and
  `isMaximized` reports the state the window comes back to. A server that throws
  while the app is running closes the window, says why in `desktop.log` and a
  message box, and the exit code is 1; the window used to vanish with exit code 0.

- **More of the page is FlexDesk's** (0.18.1): the project field and switcher
  (`createWorkspacePicker`), form selects (`createSelect`), the filter dialog and
  its expression model (`openFilterDialog`, `createFilterModel`) and the Changes
  pane's diff (`createDiffViewer`). What you see of them follows FlexDesk: the
  Text view numbers both sides of a change; a select's list follows a scroll
  rather than closing on one; the project switcher moves with a resized window
  rather than closing, and its arrows move real focus, so from a freshly opened
  switcher the first Down lands on the first row; a filter condition moved to
  another field keeps its operator and value when they fit. A value that does not
  fit its field is now refused where it was accepted: a non-number in a list on a
  number field (`Priority one of zzz`), or ends of a range that are not numbers or
  dates. A saved filter holding one matches as it did, but cannot be saved again
  until it is corrected. A click beside the filter dialog still cancels it, asking
  first if anything changed. Stored filters and their expressions are unchanged.

- **The top bar matches EcoSim's and EcoAgent's** (STORY-0062). The menu is
  FlexDesk's menu bar drawn as a hamburger at the far left, before the brand:
  **BugDesk** (Settings, Team…, Change your name…) and **Help** (Help Topics,
  Keyboard shortcuts, About) fly out of it, and Alt or F10 reaches it from the
  keyboard. The command-palette button moved to the right of the panel
  toggles, and the left and right panel toggles now show their own side.

- **FlexDesk 0.18.1** (from 0.16.1), vendored with `npm run sync:flexdesk`.
  A dashboard tile's settings dialog reads FlexDesk 0.17's config schema
  (`key`, `description`); without that it showed no display settings at all.
  `ui/vendor/flexdesk/` is marked `-text` in `.gitattributes`, so a Windows clone
  checks out the package's own bytes and `npm run check:flexdesk` passes there.

- **A configured `config` folder no longer falls back to a legacy root
  `bugdesk.json`** (STORY-0060). A project that already had `config = …` in
  `projects.toml` (undocumented before) and a root `bugdesk.json` in its
  checkout now reads `<config>/project.json` only; BugDesk logs a warning
  naming both files when the folder has no `project.json` yet, so copy the
  legacy file there to keep its roster. Projects without `config` are
  unchanged.

### Added

- **Project views.** A view (a saved filter) can be shared with everyone on the
  repo: **New project view** in the rail, or **Copy to project views** on a
  personal view or a builtin. They are kept under `views` in the committed
  `.bugdesk/project.json` (`GET`/`POST /api/project/views`,
  `DELETE /api/project/views/{id}`), one at a time like the project dashboards,
  and are read again when project.json changes on disk. A project view is copied
  to your personal views the same way. Dashboard tiles offer both kinds.
- **Dashboards are copied both ways from the rail.** A row's copy button and its
  right-click menu copy a project dashboard to your personal ones, or a personal
  one to the project, and open the copy.

- **A host can require a shared secret on every request** (STORY-0059).
  With `BUGDESK_HOST_SECRET` set, BugDesk answers only requests carrying the
  same value in `X-BugDesk-Host-Secret` and refuses every other one (API, event
  stream, UI files) with `401`, so a loopback sidecar answers nothing useful to
  a local process that bypasses its host's proxy. The value is compared in
  constant time and never logged. Unset or empty, nothing changes. Covered by
  `npm run test:server`.

- **A host can name the signed-in user per request** (STORY-0058).
  `BUGDESK_TRUSTED_USER_HEADER=<header>` (for example `X-AIDesk-User`) makes a
  request that carries that header act as the user it names: `/api/config`,
  the default comment author, history actor, reporter and assignee, and that
  user's own saved filters, settings and layout. Honoured only while BugDesk
  listens on loopback (otherwise ignored, with one warning at start-up); a
  missing or empty header is the process user. The host strips incoming copies
  and sets its own — README › Behind a host's sign-in. Unset, nothing changes.
  `npm run test:server` covers it.

- **A project's settings folder can live outside the checkout** (STORY-0060).
  `config = '<folder>'` under a project in `projects.toml` (read before, now
  documented) is the whole answer for that project: its `project.json` and
  per-user files are read and written there, and a legacy root `bugdesk.json`
  or a `.bugdesk/project.json` in the checkout is no longer read for it. A host
  that manages BugDesk's settings (AI Desk) keeps the project's repository
  clean this way. The Changes pane still names non-record changes when that
  folder is outside the repository (git refused the whole call before).
  Without `config` nothing changes. `npm run test:server` runs the built server
  over a throwaway layout to cover it.

- **BugDesk's pages can be embedded in another FlexDesk application**
  (STORY-0052). A copy of the UI modules imported from a project's URL
  (`<bugdesk>/p/<name>/js/ticketdesk/embed.js`) takes its API and its live
  stream from that URL rather than from the page it is imported into, loads its
  config from its own `api/config` when the page has none, and keeps its
  records, numbering, filters and events apart from any other project's copy
  in the same page. A host namespaces the content kinds with `kindPrefix`
  without renaming the kinds BugDesk's saved layouts use (panels become
  `panel:<prefix>left`, so the host's WM still treats them as panels). See
  *Embedding BugDesk* in the README. On BugDesk's own pages nothing changes.

- **A warning when a store is not backed up** (STORY-0049). When BugDesk opens,
  a store that is not in a git repository — the tracker, by default — shows a
  sticky warning with **Initialize git**, and a store whose repository has no
  remote at all shows a separate one with **Add remote…** (a URL, added as
  `origin`). A branch without an upstream is still only mentioned in the
  Changes pane, which now says "No remote configured" when there is no remote at
  all. BugDesk never initializes a repository or adds a remote by itself.
  **Don't warn again** hides a warning for that store and that person until the
  condition changes. The Changes pane and Settings › Git offer the same two
  buttons. New endpoints: `POST /api/git/init`, `POST /api/git/remote`;
  `GET /api/git` also returns `remotes` and `home`.

- **Flows can add links, Duplicate is an editable action, and finished
  records have a resolution** (STORY-0050). A flow step, *Add a link*, adds a
  link (one of the seven verbs) in the same save as the move, merged with the
  record's links, and can leave a comment on the linked record; *Ask for input*
  can ask for *A record*, which opens the record picker and gives later steps
  its reference and title. **Mark as duplicate and close** (bugs) and **… and
  drop** (backlog) are now every type's default action, built from those steps
  and listed in Settings › Workflow, where a project can rename, change or
  remove them (a type whose actions were saved before keeps getting it until
  it is removed there); with nothing configured they do what they did, in one save,
  courtesy comment on the master included. `POST …/duplicate-of` still works.
  A `resolution` field (fixed, won't fix, cannot reproduce, not a bug, works as
  designed, duplicate) is asked in the close or drop dialog, cleared on reopen,
  shown and editable on both record pages, filterable, settable by flows, and
  hideable per type in Settings › Record types; a move to `done` does not ask. The bug and backlog patch routes take
  `resolution` and `addLinks`.

- **Bugs and Backlog open on a home dashboard** (STORY-0048). The Bugs and
  Backlog chips (and F1, F2) open each section's home, a standard dashboard
  built into BugDesk like the Tracker's (`ui/js/dashboards/homes.js`), and the
  Bugs home (the Backlog home in a project with no bug store) is the landing
  page and what a new split shows. Bugs: Open bugs by severity, Opened and
  closed per week, On me or my agent, Needs my reply, In testing. Backlog: In
  progress, In review, Ready to start (refined), Waiting for refinement,
  Progress per epic. The queue and the board are one rail click away (a filter
  opens the queue, the Backlog view the board), and a new **Home** row at the
  top of every section's rail brings the home back. Editing a home saves an
  override in the project's `.bugdesk/project.json` (`home-bugs`,
  `home-backlog`); **Reset to default** removes it, after asking. A new bug
  view, **On me or <agent>** (`on-us`), is what the Bugs home lists, so a
  shared override shows each person their own bugs. The chips are new kinds
  (`bugs-home`, `backlog-home`); `queues` and `backlog` stay the queue and the
  board, and a saved layout's Bugs and Backlog page tabs are renamed as it is
  read. A record's breadcrumb now climbs to its section's home.


- **The Tracker home is a standard dashboard** (STORY-0047). The Tracker chip
  opens a dashboard like any other, built into BugDesk
  (`ui/js/dashboards/homes.js`): Overdue, Due in the next 7 days, Who has what
  and Needs a name or a date. Editing it (a tile moved, added, removed or
  configured) saves an override in the tracker's `.bugdesk/project.json`
  (`home-tracker`), which then replaces the default for everyone; **Reset to
  default** in its header removes it, after asking. The override is not listed
  in any rail. The hand-built Tracker page (`ticketdesk/tracker_pages.js`) is
  gone, and with it two things its header had: the **New** button (the top
  bar's *New Item* still creates tickets) and the "N open · M overdue" line
  (each tile now carries its own count). Two new tile types, on every
  dashboard: **List** (records through a view or a filter, sorted, with a
  count, *Open as a list*, a click that opens the record as a tab beside the
  dashboard, and the old Tracker row menu on right-click; a list of bugs, which
  have no target date, is ordered by last updated) and **People** (open records by assignee, the most overdue
  first). Every dashboard gets **Everyone / Assigned by me / Out with others**
  in its header: every tile follows it, a click-through carries it, and the tab
  keeps it. The tiles and the scope picker are FlexDesk's (`flexdesk.list`,
  `flexdesk.people`, `createScopePicker`, `TileGrid.setScope`, FlexDesk 0.16.1);
  the bug filter fields gain **Reporter**, so "Assigned by me" works for bugs.


- **The Tracker can be switched off in Settings** (STORY-0043). Settings › You ›
  Behaviour › Tracker is each person's own switch, saved with their personal
  dashboards in BugDesk's state folder (`preferences.json`,
  `GET/POST /api/personal/preferences`), so it holds in every project and never
  touches `project.json`. Switched off, the Tracker chip leaves the top bar and
  gives up its F-key, and its dashboards, its tickets in the command palette, its
  alerts and its help topic go with it; a dashboard tile that charts tracker
  records says the Tracker is switched off, and so does a saved tracker tab;
  its settings keep what it charts, so saving its look while the Tracker is off
  does not turn a shared tracker tile into a bugs one. Behaviour's Reset puts the
  switch back on (asking first). Nothing is deleted, and switching it back on
  brings it all back. The switch
  asks first and reloads the page, because the top bar is built once at load.
  `enabled = false` under `[tracker]` in `projects.toml` stays a hard off for
  the machine underneath it: the switch is then off and disabled, and says why.
  `/api/config` reports `tracker.switchedOff` and `tracker.machineOff` beside
  `available`.

- **The desktop window draws its own frame on Windows** (STORY-0042). The
  Windows title bar is gone: BugDesk's top bar is the top edge of the window,
  with minimise, maximise/restore and close at its right, and the window can be
  dragged by it. It snaps to screen edges, takes Win+arrows, resizes from every
  edge and corner, maximises on a double-click of the top bar, and keeps its
  shadow and rounded corners, because every drag and resize is handed to
  Windows (`desktop/BugDesk.Desktop/CustomFrame.cs`). The buttons, the resize
  handles and the drag are FlexDesk's `WindowChromeController` (FlexDesk
  0.15.0), which adds nothing in a browser tab. `BUGDESK_DESKTOP_FRAME=native`
  keeps the standard Windows frame, and Linux keeps its native frame.
- **Dashboards** (STORY-0034, EPIC-0033). A Dashboards chip in the top bar of
  every project, in bugs and tracker mode. A dashboard is a FlexDesk tile grid
  of chart and KPI tiles that can be added, removed, moved, resized and
  configured. Shared dashboards are saved in the committed
  `.bugdesk/project.json` under `dashboards` (`GET/POST /api/project/dashboards`,
  `DELETE /api/project/dashboards/{id}`, one dashboard per save), so a change
  shows in the Changes pane. An entry the UI cannot read is shown as broken
  with the reason and is never rewritten. Plotly 2.35.2 is vendored under
  `ui/vendor/plotly/` and loads only when a dashboard opens. In merged mode the
  Tracker chip moves one place right, after Dashboards.
  A tile charts bugs or backlog items (STORY-0036): one or more types, the
  views' own filters (a saved filter is copied into the tile), then a count per
  value of any field, labels and custom fields included, as a bar, pie or donut;
  a sum or average per value, a histogram or a KPI over a number field (points
  or a custom number field; `M` and `?` are left out and counted in the tile's
  note); or items created and finished per week over a date range, finished
  read from History (`GET /api/dashboards/status_history`). A click on a bar or
  slice opens those records in the list; tiles redraw when records change here
  or on disk; a tile over a field removed from the schema says which field.
  Personal dashboards (STORY-0035) are listed under the shared ones, marked
  Personal, and stored per profile in the git-ignored
  `.bugdesk/state-<user>/dashboards.json`. A shared dashboard can be copied to
  a personal one; sharing a personal one moves it into `project.json` under a
  new id, and asks for another name when a shared one already has it.
  A burndown tile (STORY-0037) shows remaining points or items of an epic and
  everything under it, a phase, or the whole backlog (bugs: the open bugs of a
  filter), day by day from History, with a dashed ideal line, a Today marker and
  a Scope line that falls when an item is dropped (dropped is not burned down).
  The range defaults to earliest created through the due date or today. Points
  are current estimates, which the tile's footer says.
  Tracker records (STORY-0038) are a third source wherever the tracker is
  available: in tracker mode, and on a project page with the tracker on, where
  they are read from the tracker's own copy (`/t/api`) and never mixed into the
  backlog. Their own fields, custom fields and views apply. A count can be split
  by a second field, so "Due (week)" (overdue, due this week, later, no date,
  closed, from the record's due state) per assignee is one stacked bar chart; a
  click opens the tracker's ticket list. A burndown can scope to a PROJ record
  and everything under it. With the tracker off the source is not offered, and a
  saved tracker tile says the tracker is not available.
  The example project (STORY-0039) ships shared Bugs and Backlog dashboards in
  `examples/dashboards.json`: open bugs by status, severity and assignee,
  created vs closed per week and a bugs burndown; points by status, items per
  epic, a draft count and the EPIC-0001 burndown. `run.sh --seed` /
  `run.ps1 --seed` set `BUGDESK_SEED_DASHBOARDS` when they seed a store, and the
  server adds the example dashboards to that project's `project.json` (an id it
  already has is left alone). `run.sh --tracker --seed` also gives whoever seeds
  a personal *My tracker* dashboard over the example tickets
  (`examples/tracker-dashboards.json`, written to their profile's
  `dashboards.json` unless they already have one).

- **Mass actions** (STORY-0029). The bug queue, the backlog board and the
  search results have a select-mode toggle in their header (FlexDesk 0.12.0's
  `selectToggle`): while it is on, a click ticks a row instead of opening it,
  and a bar over the list offers *Change assignee* and *Change status to…* for
  the ticked records. The status list holds only targets every ticked record
  can move to from where it is now (its own moves, configured or built-in; a
  gated move such as *Mark refined* only when every item passes its checks). A
  message the move needs is asked once and saved on every record; a flow's
  questions are asked once and the flow runs per record. Nothing is written
  until every record's change is planned, so Cancel changes nothing. Which mass
  actions a type offers, its custom actions included, is set per store and type
  in Settings › Workflow › Mass actions (`workflow.massActions`); unconfigured,
  every type offers the two.

- **The desktop app** (STORY-0025, after the STORY-0009 spike).
  `desktop/BugDesk.Desktop` opens BugDesk in a native window on Windows, with
  the server running in the same process on a free loopback port. One window
  per user: a second launch brings the first forward. Closing it stops the
  server cleanly, so an edit saved just before is on disk. Its `projects.toml`
  and state live in `%AppData%\BugDesk`; the first launch asks for a project
  folder with the native folder picker. It carries BugDesk's icon (new:
  `ui/assets/icons/bugdesk.ico`) and its own AppUserModelID. The server's
  startup is now `BugDeskServer.Run`, which the console server calls too. See
  `docs/desktop.md`.
  `desktop/build-windows.ps1` packages it as a per-user MSI (no administrator
  prompt; a newer one upgrades in place) and a portable zip, both
  self-contained (STORY-0040). `desktop/linux/build.sh` builds a `.deb` and a `.tar.gz`
  for Linux (STORY-0027). In the window, BugDesk uses FlexDesk 0.14.0's
  Photino host: the window comes back at its last size, place and maximised
  state, and exports open the native Save dialog (STORY-0026, FlexDesk
  0.14.1). Every list (a bug queue, a backlog board, the search results) has
  a *Download visible rows as CSV* button in its strip, even when it fits on
  one page, named after the view (`open-p1-p2.csv`); a dashboard chart's
  *Download PNG* is named after its title. In a browser tab both download as
  files do; in the desktop window they ask where to save, and a cancel saves
  nothing.

- **Alerts** (STORY-0005). Settings › Alerts holds rules: a name, a store, a
  condition built in the filter editor (any field, custom ones included), a
  level (info, warning, alert), and whether it also shows a toast, which can be
  sticky. When a record starts matching a rule — an edit here, an agent's edit
  to the file, a `git pull` — the open BugDesk raises it within a second or two:
  in the bottom panel's new *Alerts* tab (time, level, rule, a link to the
  record) and, if asked, as a toast with *Open*. A rule fires once per record,
  not again while it keeps matching; nothing is raised for changes made while
  BugDesk was closed. Toasts and the bell are FlexDesk's: past three, the rest
  collapse into "+N more". BugDesk now shows the toasts it has always emitted
  (a saved roster, a saved schema), which nothing was drawing before.

- **Auto-save** (STORY-0020). Settings › Saving and git can save record edits
  without pressing Save, a few seconds after you stop typing (off by default;
  the seconds are configurable). Save becomes *Save now*, and
  the state beside it says Unsaved, Saving…, Saved at hh:mm or Save failed. A
  failed save is retried after 2, 4, 8 … up to 60 seconds, with nothing typed
  lost. An auto-save never overwrites a file that changed on disk since it was
  opened: it stops and says so. With commit after save on, auto-saves don't
  commit one by one; the record is committed once when you leave it, or after
  five quiet minutes.

- **Commit, push and a Changes pane** (STORY-0006). The bottom panel's new
  *Changes* tab lists the store's uncommitted record files with their diffs,
  and has a commit message, *Commit* and *Push*. Its two switches, *Commit after
  save* and *Push after commit* (off by default, as before), make every save in
  BugDesk commit the record it wrote as `BUG-0042: record edits from the UI`,
  and push it. BugDesk only ever stages record files in its stores, by path, so
  code and other files in the repo are never swept in. A failed push (rejected,
  no remote, no credentials) is shown with git's message; the commit stays
  local. A store outside a git repository says so, and the switches are off.

- **Your own prefixes and numbering** (STORY-0002). Settings › Numbering sets,
  per store, the prefix of new records (one for bugs, one per backlog type), how
  far their number is zero-padded (0 for none), the first number and the
  increment. Existing records keep their file names. Every prefix the store has
  used, plus the defaults, still resolves in typed references, links and search,
  so `BUG-0011` keeps finding the bug after bugs became `DEF-`. An id is never
  reused: the next is above every id the store has ever seen under any prefix,
  and never below the first number. A prefix that is not letters, or that
  another type or store still uses, is refused with a message. With nothing set,
  names are as before.

- **Convert a bug to a backlog item, and back** (STORY-0001). A bug offers
  *Convert to backlog item…* (as an epic, story or task), and an item *Convert to
  bug…* (with its type and severity). The new record gets a fresh id in its own
  store, with the title, description, reporter, assignee, labels, comments and
  history. A conversion comment lists every value the other store has no field
  for (severity, points, phase, due, …). The original is then closed (a bug) or
  dropped (an item), linked `duplicates <new>`, and both pages say where the
  record went or came from. If writing the new record fails, the original is
  left as it was.

- **Configurable moves** (STORY-0018). Settings › Workflow turns the moves each
  status offers into a table you can edit: one for bugs and one per backlog type
  (from status, label, target, whether a message is required). "Customise" starts
  the table from the built-in moves; with no table, records move as before. Each
  move can have a **flow**, edited in FlexDesk's outline editor:
  - steps: require a message, ask for input (text or a choice), set a field,
    clear a field, add a comment, and *If … otherwise* on a field of the record;
  - an answer is used later as `${input.<step>}`, and the record's fields as
    `${record.<field>}`;
  - problems are shown on the step, with *Go to it*, and the save refuses them.

  A flow runs when the move is made, and the move is saved once with everything
  it collected, so cancelling a prompt leaves the record as it was. The record
  page's Action buttons, the bug queue's and the board's right-click menus all
  offer the configured moves. A backlog move's message is now written in the
  same save as the move, as a bug's already was.
- **Custom actions** (STORY-0007). Settings › Workflow › Actions gives each
  record type its own buttons beside the moves — *Blocked*, say — offered in the
  statuses you list, each a flow over the same steps plus *Move to a status*.
  They show on the record page and in the right-click menus, and, like a move,
  are saved once or not at all.

- **One workflow: record types have actions, actions run flows** (STORY-0028,
  STORY-0030). Settings › *Workflow* is one page, no windows: pick a record
  type (Bug, Regression, Chore, Epic, Story, Task — Project in a tracker), and
  its actions are listed — the moves among them. An action has a name, the
  statuses it is offered in, and the flow it runs; a flow is a list of steps
  (ask a question, ask for the message, set or clear a field, add a comment,
  check a field and branch) and its *Change the status* step is the move. So
  the built-in "Close" on a Bug is one action, offered in open, investigation
  and testing, running the flow Close: ask for the close message, change the
  status to closed. A flow is shared and says what it is for: which records
  (bugs, backlog, or any) and which of their types; an action only offers the
  flows available to its type. *Flows*, under the types, lists every flow with
  what runs it. A type's mass actions are set on the same page. Right-click an
  action or a flow for more. Only what differs from the built-in way is saved:
  an untouched type keeps the built-in moves (a custom status added later
  included), and move tables and custom actions saved before keep working
  until their type is changed here. The *Edit workflow* window is gone.

- **Record types: your own fields and statuses** (EPIC-0003). Settings ›
  Record types gives each record type — Bug, Regression, Chore, and each
  backlog or ticket type — its own fields (text, number, date, yes/no, choice;
  any of them required), hides the optional built-in fields a type does not use,
  and adds statuses, each counting as active, waiting or finished. It is saved
  in the committed `.bugdesk/project.json` (`schema`), so everyone who pulls the
  repo gets it; a save with a problem (a name that clashes with a built-in
  field, a choice without values, a status still held by records) is refused
  with every problem listed.
  - A custom field is one more frontmatter line in the record (`env: prod`), so
    an agent sets it the way it sets `assignee`. The bug page, the item page and
    New item show a type's fields in controls that suit them, send only what
    changed, and refuse a required field left empty; a record written before a
    field existed still saves. A value the schema no longer names is shown,
    marked and kept.
  - Custom fields are conditions in the filter editor (with the operators of
    their type), and full-text search finds their values. They are also
    columns on the bug queue, the backlog board and search results, hidden
    until picked from a header's right-click menu, and they sort by type. A saved filter naming
    a field that was removed is marked in the rail and reads "unknown field".
  - A hidden built-in leaves the forms, the record page, the board's columns
    and the filter editor, and its values stay in the files. Hiding `due` turns
    off overdue highlighting; hiding `points` drops the estimate check from
    refinement.
  - **Snooze until** (TASK-0004), the example custom field every type has by
    default (`not_before`, a date): a record is left out of the open views
    until that day, and each rail's *Snoozed* view lists what is waiting. It is
    edited and removed in Record types like any other field. The default
    applies to a store `project.json` does not configure; once its schema is
    saved, the file says what each type has, so a removal sticks. Where no type
    has the field, the view says so and opens Record types.
  - A custom status is offered as a move on the record page and in the
    right-click menu, gets its own view in the rail, and sorts in its place in
    the tree. A finished one leaves the open views like `closed` / `done`. A
    status no longer configured is shown as it is and marked.

- **Linking searches as you type** (BUG-0011). In the link adder, the link type
  is the app's own dropdown, and typing in the target field lists matching
  records from both stores right under it (↑/↓, Enter or a click to pick;
  Enter again links). The magnifier's search dialog gains Type, Status and
  Assignee filters beside the store and Closed chips, and is now a window like
  every other dialog: a title bar to drag it by, a resizable border, the X to
  close it, stacking over the New item dialog in the window order.
- **Delete a record, close a bug from anywhere, edit a comment** (BUG-0012).
  A bug can be deleted from its page or the queue's right-click menu, and a
  backlog item in every mode, not only in tracker mode. Each asks first, and the
  file is moved to a trash folder beside the store. **Close** is offered from
  every bug status, still with its message. A comment's text can be edited with
  the pencil in its header; the header (author, time, the move it was the
  message for) is kept, and the edit is refused if the comment changed on disk
  meanwhile.
- **Records are parsed once, not on every request.** The bug and backlog
  folders are cached in memory and mirrored to `.bugdesk/cache/*.json` (a
  tracker: `config/cache/`), so a restart does not re-parse them either. The
  markdown files remain the only source of truth: each lookup compares every
  file's modified time and size with what was parsed and re-reads only the
  ones that differ, so an edit in vim, a `git pull` or an agent shows up
  without any event having to arrive. The cache is derived and ignores itself
  in git; delete it any time. Tree walks (ancestors, descendants, inherited
  phase and due date) use an id and parent index instead of scanning the list.
- **Several projects in one BugDesk.** `projects.toml` in the checkout lists
  them — each with a bugs folder, a backlog folder or both — along with the
  global tracker and your name. The first run writes it from the store BugDesk
  was started on. Each project is served at `/p/<name>/`, and `/` opens the one
  used last. A project with only one of the two stores offers only that page.
  The file is re-read when it changes; an edit that does not parse is reported
  by line and the last good version stays in force.
  It is written whenever it is missing — on the first run in either mode, and
  again if it is deleted while BugDesk runs. Started with `--tracker`, the
  tracker it opened is recorded in it.

- **A project field and switcher in the top bar.** On project pages it takes
  the Search button's place (Ctrl+K searches everything). Clicking it, or
  Ctrl+P, drops down a list: type to filter, the first match is selected,
  Enter switches. Adding (with the backlog and name filled in from the bugs
  folder) and removing (Shift+Delete, or the bin on a row) edit
  `projects.toml` only; no folder is touched.

- **The tracker inside every project.** With `[tracker] path` set, a teal
  **Tracker** section follows Bugs and Backlog, with the dashboard, the tickets
  and the new-ticket mask. Its records, filters, team and live updates are the
  tracker's own, and its links and tabs never open the project's record of the
  same number. While it is in front, the project field reads *n/a*.
  `[tracker] enabled = false` hides it and keeps the path; `--tracker` still
  opens it on its own. Ctrl+K searches the tracker too.

- **One name everywhere.** `[user] name` is who you are in every project and
  in the tracker. An existing profile's name is adopted into the file.

- **TicketDesk.** Started with `--tracker`, the app is TicketDesk: its own name
  in the title, the top bar, dialogs and messages, and its own icon: a
  support headset on a teal badge.

- **Icons and wordmarks.** A BugDesk and a TicketDesk badge as favicon and in
  the top bar, and each name in its own display face (Marck Script, Sonsie One —
  both SIL OFL, vendored).

### Changed

- **Dashboards are listed in each section's left rail; the Dashboards chip is
  gone** (STORY-0046). Bugs, Backlog and Tracker each list their project and
  personal dashboards at the top of the rail, and a dashboard opens in the main
  area under that section's chip. There is no top-level Dashboards element any
  more, so the chips after it move up a key (Tracker is F3 in a project), and the
  help follows. A dashboard has a `section` (`bugs`, `backlog`, `tracker` or
  `all`), set to the section it was created in; one saved before, with none, is
  listed in every section, as is one whose `section` BugDesk does not know (kept
  as written, also through a rename) or one of a store this project has not got
  (a `bugs` dashboard in a backlog-only project). Create, rename, move and delete
  from the rail (hover buttons or right-click); a change to the open dashboard
  shows on it at once. A rail marks the dashboard its section's main area shows,
  and the pane header reads the dashboard's name.
  "Shared" dashboards are called Project dashboards. The example dashboards are
  seeded into their sections.

- **Settings opens in a dialog** (STORY-0044), like Help but larger (up to
  1280×860, maximisable), instead of as a tab in the main tile. Every button that
  sends you to a Settings page opens the dialog on that page, or switches the open
  dialog to it. The dialog is FlexDesk's managed modal, so the top bar and the
  status bar stay clickable and unblurred while it is open, and it closes with
  Esc, its X or Close, not with a stray click beside it, which would lose unsaved
  edits on Record types or Workflow. A layout saved with a Settings tab still
  opens it. Help's overlay now also leaves the two bars free.
- **The menu's Collaborators… is now Team…** and opens the Settings › Team
  editor in a window: the same table, with each person's open and closed
  bugs, the add row and the hint. The window's own plainer layout is gone.
  The "Who is working here?" dialog (your name in the status bar) no longer
  has an "Everyone else" field; it is only about you.

- **`run.ps1` opens BugDesk in its own window.** By default it builds the desktop
  app from the checkout (into `desktop\BugDesk.Desktop\bin\dev`) and starts it
  on the checkout's `projects.toml` and `server\state`, the same ones the
  browser mode uses. It returns to the prompt; closing the window stops it.
  Running it again while the window is open brings that window forward.
  `--browser` is the old behaviour: the server alone on
  http://127.0.0.1:8766. `--tracker` still runs in the browser. The desktop
  app keeps one window per `projects.toml`, so a tracker window would only
  bring the open BugDesk window forward.
- **Help, keyboard shortcuts and About are current.** The help had been written
  when BugDesk was a single bug queue. It now has nine topics in three groups:
  Getting started, Bugs and their lifecycle, The backlog, Tracker and
  TicketDesk, Dashboards, Editing records, Filters, You, the agent and the team,
  and Keyboard shortcuts. The shortcuts list was checked against FlexDesk's
  keymap and the list, editor and workflow-editor handlers. It adds F1…F4 for
  the pages, Ctrl/⌘+A, Ctrl/⌘+C and Space in lists, and the editor keys. It
  drops what was wrong: F1 as "Queues", Alt+← as browser Back, and a Console
  tab. The About dialog shows the version and commit of the build serving the
  window (`version` and `commit` in `/api/config`; the server reads its version
  from package.json), a tagline per product, the licence, the source link and
  what ships under `ui/vendor/`. The unused EcoSim `about_dialog.css` is gone.
- **Settings is sorted by who a change affects** (STORY-0032). The sidebar has
  two sections. **You**: *Profile* (your name and agent name) and *Behaviour*
  (Ctrl-click, auto-save, animate minimize). **This project**: *Record types*,
  *Workflow*, *Team*, *Alerts* and *Git*, each saying that changes there apply
  to everyone who pulls the repo. FlexDesk's General and Windows pages are gone.
  Every project editor is drawn on the page with its own Save and Discard, and
  none opens a window; unsaved Record types changes are still there when you
  come back. Numbering is part of Record types: a prefix is set beside its
  type, and padding, first number and increment once per store. **Auto-save is
  now each person's own** (Settings › Behaviour, saved in their profile); until
  someone chooses, the project's existing value still applies to them. Commit
  and push stay shared, under Git.

- **The bell counts unread alerts, and the Alerts tab is FlexDesk's**
  (STORY-0031). The bell in the bottom bar shows how many alerts are unread, in
  the worst unread level's colour, and a click opens the bottom panel on Alerts.
  The tab strip, the alert log and the Alerts pane are FlexDesk 0.14's shared
  ones (`createBottomPanelTabs`, `createAlertLog`, `mountAlertsPane`), which
  Tables uses too. BugDesk keeps its rules, the log it saves and the rules
  editor, and plugs them in as the pane's rules column and the log's source.

- **The bottom panel is Alerts and Changes; Console is gone.** Each tab
  carries a count — unread alerts, in the worst unread level's colour, and
  uncommitted records — and the panel's title is the tab in front (FlexDesk
  0.12.1's `ctx.setTitle`). On a project page that shows the tracker, both tabs
  cover the tracker's store as well; standalone TicketDesk shows its tickets.
  - *Changes* lists records grouped by store as their ref and title with a
    one-glance summary ("1 field", "+2 lines"). A checkbox per file decides what
    the next commit takes ("Commit 2 of 3"); the tracker's files are committed
    in the tracker's repo. A file opens on **Fields** — front-matter edits as
    "Severity high → critical" — or **Text**, the body numbered as in the file
    without git's header lines; **Raw git** is a click away. The header opens
    the record and offers *Discard…* (asks first; a never-committed file goes
    to the trash). Push says why it is off. Changed files that are not records,
    such as `.bugdesk/project.json`, are named under the list, never committed
    from there.
  - *Alerts* has the rules on the left with how many records match each now;
    a click filters the log. Level chips with counts, a ref-or-title filter,
    unread dots, *Mark all read*, per-row *Dismiss* and *Clear*. Each row says
    whether its record still matches. The log is kept per user and store across
    restarts (`alerts-log.json` in the user's state), the last 300.
  - Bridge: `GET /api/git` gives each file's store, ref and title and the
    non-record changes (`others`); `GET /api/git/diff` adds the committed and
    current text; `POST /api/git/discard` throws one record's changes away.

- **BugDesk's copy of FlexDesk's table is gone** (STORY-0008). The bug queue,
  the backlog board and search results are FlexDesk's DataTable, through one
  small adapter (`bd_table.js`). The right-click menus, the record count, Enter,
  Ctrl+Enter and the Alt chords, the selection kept through a sort, a refresh
  and a return to the view, the remembered page, and BUG-0013's "a sort starts
  on page 1" all carry over. What the copy had that FlexDesk lacked went into
  FlexDesk 0.11.0. One difference: double-clicking a column's edge now fits the
  column to its content (FlexDesk's rule) rather than un-pinning its width.
  Sorting by Status follows the status order, custom statuses in their place.
- **BugDesk's copy of FlexDesk's dialogs is gone** (STORY-0022). Every prompt,
  confirm and form (settings, collaborators, first run, the project switcher,
  move messages, conversions, numbering) is FlexDesk's `openForm` /
  `openConfirm` / `openModal`. What the copy had that FlexDesk lacked
  (`onFieldChange`, the picker field, `create: true`, hidden rows that stay
  hidden) went into FlexDesk 0.11.0.
- **FlexDesk 0.11.0**: the DataTable, form and toast additions BugDesk's own
  copies carried now come from FlexDesk (STORY-0008, STORY-0022, STORY-0005).
- **FlexDesk 0.9.1** (STORY-0023), up from 0.4.5. `@flexdesk/flow` and
  `@flexdesk/canvas` join the import map beside `@flexdesk/host`, ready for the
  configurable moves and custom actions. Nothing in 0.4.6–0.9.1 changed a
  default BugDesk relies on: the DataTable, palette and tab-layout additions are
  all opt-in, BugDesk's Ctrl+K palette is its own, and no BugDesk page answers
  0.4.7's content-first `navigateBack`, so Backspace walks the tile history as
  before.
- The UI's API calls are relative to the page, so they reach the project it
  was opened on. An unprefixed `/api/…` call reaches the default project.

### Fixed

- **A dashboard list tile scrolls with BugDesk's own scrollbar again, and its rows
  show the pointing hand.** The tile's resize grip covered the bottom of the
  list's scrollbar track, which hides the overlay bar; the list now stops above
  the grip. The rows had the grab cursor of a draggable record; they open the
  record on a click, so they show the pointer (dragging them still works).

- On Windows the Changes pane read a record's committed text in the console's code
  page, so `·` arrived as `┬╖` and every line with a non-ASCII character showed as
  changed. Git's output is read as UTF-8 now.
- Questions before removing a project, deleting a bug or a dashboard, removing a
  tile, resetting a home and discarding a change showed their markup as text
  (`Remove <b>beta</b>…`). They are plain sentences now.
- **`?` opened two help modals**: BugDesk's own copy of the modal, and
  FlexDesk's, which `@flexdesk/widgets` installs with its own `?` listener and
  which was empty. BugDesk now gives its topics to FlexDesk's modal
  (`setHelpProvider`), and its copy is deleted.
- Ctrl/⌘+K in a description or comment inserted a link *and* opened the command
  palette. It now only inserts the link.
- The toasts' "+N more" summary did nothing when clicked: it called a
  `wm.showPanel` FlexDesk does not have. It now opens the bottom panel on its
  Alerts tab.

- **Stopping BugDesk no longer hangs on "Application is shutting down...".**
  Every open browser holds a live-update stream, and the server waited for each
  to be closed by the browser — which never happens — until the host's 30
  second timeout ran out. The streams now end when shutdown starts (about a
  tenth of a second with several open), the timeout is down to 5 seconds as a
  backstop, and the record caches are written out on the way.

- A new record's id is one above every id the checkout has ever seen for that
  store — the folder, any record added on any branch git knows (including
  deleted ones) and the store's trash — not just the folder's highest plus one.
  Two branches filing at once no longer both write `BUG-0016.md`, and a deleted
  or moved record's id is not handed out again (BUG-0015). Outside git it falls
  back to the folder and the trash.
- Sorting a list goes back to its first page. It stayed on the page you were
  on, so on page 3 a new order showed its rows 201–300, which looked as if
  sorting and filtering only covered the visible page (BUG-0013). An ad-hoc
  filter view and search results no longer reopen on a page left over from a
  different list.

## 0.3.0 — 2026-09-10

### Added

- **`run.sh` and `run.ps1` find a .NET SDK instead of assuming one on PATH.**
  Each candidate is asked `dotnet --list-sdks`, and the first with an SDK at
  least as new as the project's TargetFramework runs the server. The order is
  every `dotnet` on PATH, `DOTNET_ROOT`, then `%LOCALAPPDATA%\Microsoft\dotnet`,
  `%USERPROFILE%\.dotnet` and `%ProgramFiles%\dotnet` on Windows, or
  `~/.dotnet` and the usual system directories elsewhere. A dotnet found off
  PATH is exported as `DOTNET_ROOT` and put first on PATH for the server.
  Symlinks are resolved first, so `/usr/bin/dotnet` names `/usr/lib/dotnet`.
  The startup line shows which SDK was picked. When none qualifies, the error
  lists every dotnet found and its SDKs. Before, a runtime-only or too-old
  dotnet on PATH, or an SDK installed only per user, stopped BugDesk with
  "dotnet not found".

- **A bug can go back to open, and every move says why.** Investigation and
  Testing offer **Back to open**, and Closed has one **Reopen**, which goes to
  open. The same moves are on a bug's right-click menu in the queue and in
  search results. Every move except Start investigation asks for a message
  in a dialog: a close message, a reopen message, what to test, what still
  fails, or why the bug goes back to open. Cancelling the dialog cancels the
  move. The message is saved as a comment in the same write as the status
  change, with the move in its header note. The thread marks that comment as a
  whole — a tinted note with an accent edge — and puts the move at the right of
  its header as a tag such as "Testing → Closed", so a decision does not read as
  another remark. The author's name no longer appears twice in a comment
  header. If you commented on the bug in the last five
  minutes, that comment is the message: no dialog opens, and the bridge tags
  it. The README records that a workflow engine should own this policy if
  BugDesk ever runs on one. The `/bugs` skill tells agents to write the same
  note, and to move a bug back to open only when asked.

- **Updated shows the time, to the minute.** The bridge writes `updated` in UTC
  as `2026-09-13T14:05Z` on every edit, comment, criterion tick, new record and
  re-parent. It used to write only the date. The queue, the backlog, search
  and both detail pages show it in your local time, as `2026-09-13 16:05`.
  Records keep their order across time zones, and a plain text sort is still a
  time sort. Date filters on Updated still match by date. Older records with a
  bare date read as before. Comment headers carry the minute too
  (`### 2026-09-13T14:05Z · norman`); `created` and history lines stay dates. The `/bugs`, `/backlog` and `/tracker` skills now tell agents to write
  the same stamp.

- **Filter the backlog by a cell, as in the bug queue.** Right-click a cell
  on the backlog board or flat list for **Filter by <field> "<value>"** and
  **Save as filter…**. It matches the item's stored value, not the cell text:
  the Status cell reads "In progress" where the store says `in-progress`.
  Item, Type, Status, Points, Assignee, Due (tracker mode), Phase and Updated
  can be filtered this way. Title and Criteria are greyed out, as Summary is
  in the queue.

- **Lists remember your place, and every way of opening a row has a key.** In
  the bug queue, the backlog, search results and the Tracker dashboard, the row
  you move to with the arrow keys is remembered like the sort, filters and
  column widths. Open a bug, come back, and the same row is highlighted and
  Enter opens it again, even after a sort or a refresh, because it is
  remembered by record and not by position. A click opens a row and moves
  nothing to remember.

  | Key | Opens the highlighted row |
  |---|---|
  | Enter, or a click | in a new tab |
  | Ctrl/⌘ + Enter, or Ctrl/⌘ + click | without leaving the list: a background tab, or a floating window (Settings) |
  | Alt + T | in a new tab, whatever that setting says |
  | Alt + N | in a floating window |
  | Alt + Shift + H / Alt + Shift + V | in a new tile beside / below |

  These are the chords FlexDesk already uses for a tile's own content, so they
  mean the same thing everywhere; with a list focused they act on the row.
  Ctrl+Enter used to do nothing at all. Ctrl-click now defaults to a
  background tab instead of a floating window. The Help page lists all of it.

- **Double-click a column's edge to size it automatically again.**

- **Thin scrollbars that appear when needed, everywhere.** Every scrollable
  element in BugDesk shows FlexDesk's overlay scrollbar while you hover or
  scroll it, and it fades away afterwards. Before, the browser's own bars
  showed. No element reserves layout width for a scrollbar anymore, so tables
  use their full width. The thumb drags and the track pages as usual.

- **Columns are sized by what is in them.** Ids, dates, statuses, types,
  people and points keep their full values, and the summary or title takes
  the rest of the table. Before, spare room was spread evenly: on a real
  1,100-record store the bug queue's `#167` and `BUG` columns sat in about
  90px each while the summary was clipped in 91 rows of 100. It now gets
  574px instead of 395px, and 51 rows are clipped. When a tile is too narrow,
  short columns first give up only their rare longest values, then titles
  shrink to 120px before anything else is cut further; a narrow board used to
  crush them to 85px. Past the last floors the table scrolls sideways. The rule is FlexDesk's
  `fitColumns`, measured per column from the rows on screen, and a column you
  dragged keeps its width.

- **`#` finds one record, and links it while you type.** In the Search box
  (Ctrl+K) and on the Search page, a query starting with `#` names a single
  record instead of searching text. `#42` is bug 42 and `#STORY-7` is that
  story, whatever its status. Anything after `#` that is not a reference, like
  `#todo`, is searched as text.

  In descriptions and comments, a `#` reference followed by a space, a newline
  or punctuation becomes a link if that record exists: `#42` turns into
  `[#42](#BUG-0042)`, and `#STORY-7` into `[STORY-0007](#STORY-0007)`, with the
  prefix taken from the record rather than from what was typed. Press Esc
  straight after, before typing anything else, to put the text back. A
  reference posted with Enter is linked too. The link is plain markdown, so
  the file on disk still reads as meant. Rendered, it opens the record in a
  tab beside the page instead of a browser tab. A bare number always means a
  bug here; link tokens in a record's Links section keep their
  store-relative meaning.

- **A record remembers who it belongs to, and how it got there.** Two additions
  to the on-disk format and nothing else moves: a `reporter:` field beside
  `assignee:`, and a `## History` section above `## Comments`.

  `assignee` says whose court a record is in right now; `reporter` says whose
  *list* it is on, and it is the person an agent hands the work back to. "Back
  to the human" was always the wrong instruction on a store several people
  share — it resolves to whoever the *agent's own* profile happens to name, so a
  bug filed by priya came back to norman, and a record handed to the wrong
  person is worse than one handed to nobody, because it stops looking like a
  gap. Bugs gain the field; backlog items have had one since tracker mode.

  **`## History`** is one append-only line per transition, oldest first —
  `- 2026-09-12 · norman_agent · status: investigation -> testing`. Three fields
  are recorded and no others (`status`, `assignee`, `reporter`), because a title
  or severity edit is a diff and an audit trail is for decisions. Every server
  write that changes one of the three appends a line naming the actor it was
  told to attribute it to, a line that does not fit the grammar is shown as free
  text rather than dropped, and both detail pages show the section in a
  **History** tab beside Comments. The "filed" row at the bottom of that tab is
  derived from `created` and `reporter` rather than stored, so nobody can write
  a second one by hand.

  **Nothing is backfilled.** An absent `reporter:` reads as the configured human
  at read time and the file is left alone. A backfilled reporter is a guess
  written as a fact — it would answer "who asked for this" with a name nobody
  chose, and stop the gap looking like a gap — and the read-time fallback costs
  nothing.

  The boundary none of this crosses: **a record you edit in the UI is left in
  the working tree, and BugDesk never commits it.** The server does not shell
  out to git and has no route that does — a tracker store is deliberately not in
  a repo at all, and a web page running `git push` on somebody's behalf is not a
  seam anyone wants to find later. The commit-and-push discipline is the
  agent's, and `/bugs` and `/backlog` now state it with no exceptions: a
  comment, an assignment, a status change and a new record are each committed
  and pushed the moment they are made, and the store is swept with `git status`
  before anything is claimed, so your stray UI edits go in as their own commit
  rather than riding along inside the agent's claim.

- **Links point at backlog items, and a duplicate closes in one act.** A link
  token's target may name a record in the other store — `implements STORY-0007`
  in a bug, `blocks BUG-0042` in a story — and both detail pages resolve,
  display and navigate it.

  The format was documented and the server always round-tripped it; the
  **client** never implemented it. `links.js` matched `<verb> #?<digits>` over a
  five-verb list, so a prefixed target parsed as nothing at all — and so did a
  verb outside the five. The sample store BugDesk seeds a first run from carries
  four tokens of that second kind, dropped on read with nothing reporting a
  problem, in the one place a new user meets the feature at all. `implements`
  and `blocked-by` join the vocabulary, and the older `related` parses as a
  read-only alias for `relates-to` rather than being skipped.

  A bare number stays store-relative — it means "in this file's own store" — and
  a crossing target is written `PREFIX-NNNN`, zero-padded, with the prefix
  re-derived from the record that was actually resolved rather than from what
  somebody typed. Identity is `{store, id}`: backlog ids are one sequence shared
  by all four prefixes, so `STORY-7` and `EPIC-7` are the same item and a stale
  prefix left over from a retype must not conjure a second one.

  **The item page gains a Links section.** It had none at all, so a link written
  into a story was authorable only from the bug at the other end and invisible
  from the story itself. Same add control, same verb list — one definition, so
  the two pages cannot drift into two vocabularies — and a picker that searches
  both stores. Both pages load the other store before drawing a link pane, so an
  inbound cross-store row no longer depends on whether you happened to open the
  other store earlier in the session.

  **Mark as duplicate and close** is one action and one request.
  `POST /api/bugs/{id}/duplicate-of` and `POST /api/backlog/{id}/duplicate-of`
  add the `duplicates` link, close the record (`closed` for a bug, `dropped` for
  an item — `done` would claim work was finished), append the status history
  line, comment on the duplicate saying what it was folded into, and comment on
  the master saying what arrived. By hand that was five edits across two files,
  and the one people skipped was the note on the master — the only thing that
  tells its reader the two reports were merged.

**Tracker mode** (`./run.sh --tracker`, or `BUGDESK_MODE=tracker`). A second
job for the same files: a follow-up list for work handed to other people, most
of whom never open the checkout. Nobody else updates it, which is the fact the
whole mode is designed around.

It **adds and relabels; it never removes**. The bug store is still there, the
markdown on disk is unchanged, and a store written in one mode opens correctly
in the other — `project`, `due` and `reporter` are legal records everywhere,
they are simply not *offered* outside tracker mode.

- **A `project` level above epics** (`PROJ-NNNN.md`, one id sequence with the
  other three). A story or a task may hang **directly off a project**: most
  tracked work is one or two levels deep, and an epic that exists only to hold
  one task is a record nobody reads. A project is a container, so it is never
  `refined` and never in `review` — its ladder is `draft → in-progress → done`,
  and the bridge rejects anything else with the ladder in the error.
- **Target dates.** `due: YYYY-MM-DD`, or **empty** — and empty is a real state,
  not a missing value: it means nobody has committed to a date, which is exactly
  what a tracker exists to surface. The bridge **rejects** a date it cannot
  parse rather than storing it, because a date that never parses can never be
  overdue; it would sit in the one blind spot this tool must not have.
- **"Overdue" is computed in the browser**, from the reader's own today. A
  server answering with *its* today is wrong the moment a tab is left open past
  midnight or somebody is in another timezone. One definition (`dueState`) is
  read by the dashboard, the board's Due column and the `dueState` filter field,
  so the three cannot disagree. `none` (no date) and `done` (closed) are
  deliberately off the schedule rather than being treated as "on time".
- **A `reporter` field** — whose *list* something is on, as opposed to
  `assignee`, whose court it is in. Without it "what did I hand out" has no
  answer at all. Stamped on create from the configured human name, and offered
  as a dashboard scope rather than as the default, because records written
  before it existed carry none.
- **The dashboard**, the landing page in tracker mode: Overdue (worst first,
  with a name on every row), Due in the next 7 days, Who has what (sorted by
  overdue count, then by how late their worst item is — the list is read
  top-down and stopped at, so the order *is* the priority), and **Needs a name
  or a date**. That last section is the point: a tool that reports only on the
  work it knows about is most confident exactly where it is least complete.
- **A Due column** on the board, sorted chronologically and painted as a pill;
  **Projects** in the left rail in place of Work packages, each with its overdue
  count; and rail views that lead with Overdue instead of Needs refinement.
- **`/tracker`**, a Claude Code skill, with
  [`INTAKE.md`](skills/tracker/INTAKE.md) — the operation the mode exists for:
  turning meeting minutes, an email thread or a chat log into tracker edits. It
  shows the whole changeset before writing anything and records a provenance
  comment on every item it touches, quoting the source and dated to the
  *source's* date. Its rules are mostly refusals, because an agent writing many
  records at once from prose, about people who are not there to correct it, is
  the most dangerous thing in this repo: never invent a date, never move one
  without saying why, a missed date with no replacement stays missed, and if the
  source does not say it then it did not happen.
- `examples/tracker/` and `--tracker --seed`, so the dashboard has something to
  be late about on a first run. In tracker mode the server does the seeding,
  because it owns the paths and two places computing them is two places to get
  them wrong.

### Changed — tracker mode is its own app, not a mode of a repo

- **A tracker's records leave the repo.** They live under the user's own BugDesk
  directory — `~/.bugdesk/<project>/` (`%APPDATA%\BugDesk\<project>\` on
  Windows) — with `tickets/`, `attachments/` and `config/` inside, one folder per
  tracked project. `bugs/` and `backlog/` inside a checkout were the wrong home
  in every respect, including the names: a tracker is a record of work handed to
  other people, it is not about the code in any repo, most of the people in it
  have never seen that repo, and committing it would put private notes about
  colleagues into a shared history. The project is named by the directory the
  tracker was started from; `--project`, `BUGDESK_TRACKER_PROJECT` and
  `BUGDESK_TRACKER_HOME` override.
- **The port is picked automatically** in tracker mode — the next free one from
  8766. A tracker is a personal tool opened alongside a BugDesk already running
  on a repo, so a fixed port collides with the thing you were already using. An
  explicit `ASPNETCORE_URLS` still wins: the automatic choice fills a gap, it
  does not overrule a decision.
- **The top bar carries Tracker and nothing else.** Bugs and Tickets are gone as
  top-level entries — the bug store does not exist in this mode, and the ticket
  list is reached *from* the dashboard rather than being a competing place to be.
  The bug types are dropped from the New item Type select for the same reason,
  and the top-bar Search uses the shared item picker instead of the bug mask.
- **The server finds its own assets by walking up from the binary** as well as
  the working directory. "One above the working directory" held only while
  BugDesk was always started by `run.sh`, which cd's into `server/` first — a
  tracker is started from wherever the user happens to be, and getting this
  wrong meant silently serving no UI at all.

**Two ways to open a record without losing your place**, in the bug queue, the
ticket list and the Tracker dashboard alike. Every list opened things by
replacing something, which is right for working through a queue and wrong for
what triage mostly is — two records side by side.

- **Drag a row onto any tile** and that tile displays it. Every tile that can
  take the drop is outlined while a record is in flight; panels are not offered,
  because dropping a bug onto the filter rail means nothing. Dragging out of
  BugDesk entirely pastes the reference, which is the only thing an outside
  program could do with it.
- **Ctrl-click** (⌘ on a Mac) opens a record in a floating window, or in a
  background tab — **Settings › General › Records**. Both answers are reasonable
  and the difference is about how someone works, so it is a setting rather than a
  decision made for everybody.
- **Shift-click is deliberately untouched.** It is the table's range-select and
  the one selection gesture with nowhere else to go.

One document-level listener pair serves every tile, rather than per-tile wiring:
tiles are created, destroyed and repainted constantly, and a drop target bound to
a tile element stops working the first time that tile repaints.

**Ctrl+K is global fulltext search.** The palette was an entity picker inherited
from the application BugDesk was built out of: it matched the LABELS of things
the bridge could list, which here meant bug titles and nothing else — no backlog,
no descriptions, no comments. So it could find neither of the two things people
actually search for: a phrase somebody wrote in a thread, and anything at all in
the second store. A search box that cannot find what you remember is worse than
none, because you try it first.

- A new `GET /api/search?q=` scans both stores over what is really in the files:
  reference, title, description, acceptance criteria, every comment, plus labels,
  subsystem, phase, status and assignee. Server-side because the list endpoints
  return summaries — a client-side search can only ever match the columns it was
  handed.
- Terms are **ANDed but need not share a field**: one may be in the title and the
  other in a comment, which is how people narrow a search. A reference beats a
  title beats a body beats a comment, and ties break on most recently updated.
- **Every result carries a snippet** of where it matched, with the terms marked
  and the field named. A list of titles cannot tell three bugs about "the
  importer" apart; the one you want is the one whose comment mentions the
  timeout.
- Replies are ordinal-checked, so a slow answer to `im` cannot land on top of a
  fast answer to `importer`.

### Changed

- **BugDesk runs on FlexDesk's window manager, so floating windows snap and dock.**
  They did neither, and the reason was not a missing flag. BugDesk ran its own
  `tiling/wm.js` and `ui/components/managed_window.js` — copies of FlexDesk's
  taken long ago, 1631 and 804 lines against upstream's 3630 and 1696 — and never
  received anything upstream did after. An earlier attempt passed `snap: true` to
  that copy of `ManagedWindow`, which had no snapping at all, so it did nothing;
  and it was "verified" against a window built from the vendored FlexDesk instead
  of the windows BugDesk actually opens, which is how that went unnoticed.

  The shell now constructs FlexDesk's `WindowManager` with `snapPromotion` and
  `promoteInPlace` on, the way Tables does. Float a tile (its float button, Alt+F,
  or "Promote to window") and drag the window: onto the edge of another tile it
  docks as a split, onto the top of its own pane it goes back into the tile, and
  a preview shows where it will land before you let go. Snapping arms on the
  dragged window's *borders*, not the pointer, per FlexDesk's own ruling. The
  keymap and the tile tab menu are FlexDesk's too. The command palette stays
  BugDesk's on purpose: `createShell` would have installed FlexDesk's title-
  matching entity picker over Ctrl+K and quietly undone full-text search.

  **Two BugDesk fixes went upstream rather than being lost.** Running BugDesk's
  own tests against FlexDesk's tile tree failed twice: a background tab took the
  screen, and a list request carrying a filter restored the last open record
  instead. Both had been fixed only in BugDesk's copy (`73bdaaa`, `561d2fe`), so
  moving to FlexDesk would have silently brought both bugs back. They are in
  FlexDesk 0.4.0 now, with a test there that fails without them.

- **The zoom is FlexDesk's, and the bug pages read at the backlog's size.** The
  bottom bar's − / track / + / readout control (50–200%, double-click to reset)
  is now FlexDesk's standard content zoom — `chrome.zoom` / `mountZoomControl`,
  new in FlexDesk 0.4.0 — rather than a BugDesk-only copy. It scales tile bodies
  and window content and nothing a window is dragged across: CSS `zoom` makes a
  scaled coordinate space, and a zoomed frame or pane would drift every drag and
  snap by the zoom factor. Verified with real drags at 150%, where the frame
  follows the pointer exactly and docking still lands. The value persists through
  the same host port as your tile layout.

  Separately, the two halves of the app were on two type scales: backlog reads
  the shared `--font-size-*` tokens (12px body), the bug pages read
  `--ea-font-body` (11px) and a drift of bare 9 / 9.5 / 10 / 10.5px literals. The
  bug side is now on the same scale, one step up throughout, glyph sizes left
  alone.

- **The simulator BugDesk was built out of is gone.** BugDesk still booted it.
  Every page load ran a 1602-line EcoSim bootstrap — a data manager, expression
  services, a user-module loader, a DSL symbol registry, a data hub, an undo/redo
  file journal, a workspace state machine, a project model, an AI project applier
  — and passed an "open a project" gate only because the call fell through to a
  server catch-all that answered `{ok:true}`. A 126-line boot replaces it, and it
  builds the settings, the bus, the logger and the two bars, which is all BugDesk
  ever used.

  What followed from that: 164 unreachable modules deleted (the reachable graph
  went from 210 to 53), including every EcoAgent tab, landing page and widget
  copy; 30 stylesheets deleted, proven to change nothing by diffing the computed
  style of 2463 elements across every page, dialog and menu before and after —
  the single rule that did matter, a tab icon's colour, now lives in BugDesk's
  own tile theme; and about 20 MB of vendored libraries nothing imported (KaTeX,
  Plotly, Monaco, CodeMirror, Lezer). The Settings page, the one kind BugDesk
  used from the simulator's page map, moved to `ticketdesk/settings_content.js`.

  **And a fault the catch-all was hiding.** The browser shim for the desktop
  bridge was a Proxy that claimed every method name existed, and the server
  answered every unknown call with `{ok:true}`. Together they made CSV export find
  `save_file_dialog`, call it, get success back and announce "Saved N rows" for a
  file that was never written — while the browser download that would have worked
  sat unreached below it. The shim now exposes only the two methods the server
  implements, the catch-all is gone, and an unknown `/api` route is a 404.

- **Both stores are settable on the command line: `--bugs-dir` and
  `--backlog-dir`.** Pointing BugDesk at another repo's records needed an
  environment variable, which is the wrong shape for a thing you decide per run
  — and on PowerShell actively awkward, since a `$env:` assignment outlives the
  command and the next run silently inherits it. Both spellings work
  (`--bugs-dir DIR` and `--bugs-dir=DIR`), setting the bug store alone still
  brings the backlog with it as its sibling, and a flag with no directory after
  it is an error rather than a silent fall back to the default.

  **The flag beats the variable**, for the same reason `--tracker` beats
  `BUGDESK_MODE`: it is the more local statement of intent. The server
  understands the two flags itself rather than only the wrappers translating
  them, so `dotnet run --project server -- --bugs-dir …` resolves exactly as
  `./run.sh --bugs-dir …` does. A wrapper-only flag would have been one more
  thing that silently does nothing when passed one layer down.

  The names are `--bugs-dir` and `--backlog-dir` rather than `--bugs` and
  `--backlog` because `--bugs` already means the *mode* — the opposite of
  `--tracker` — and a flag that means a mode in one position and a path in
  another is not a flag anybody can remember.

- **`run.sh --help` and `run.ps1 --help`, and neither script moves you any
  more.** The usage used to live in a comment at the top of each script, where
  you could only read it by opening the file — so the question it exists to
  answer, *how do I point this at another repo's records*, was answered by
  reading source. `--help` (also `-h`, and `-?` on PowerShell) now prints the
  flags, both store variables with the note that `BUGDESK_BUGS` alone moves the
  backlog with it, the rest of the environment, and where the records actually
  land. The script header points at it instead of duplicating it.

  Both scripts also stopped `cd`-ing into `server/` before starting the bridge;
  they pass that path to `dotnet run --project` instead. On PowerShell a
  location change made inside a script outlives the script, so stopping the
  server with Ctrl+C left you sitting in `server\` — every time. Bash never
  leaked it, but the two now behave identically, and the directory you ran from
  stays put, which matters in tracker mode because that directory is what names
  the tracker.

  That rearrangement fixes a third thing on its own. App arguments now go after
  a literal `--`, and without it `dotnet run` was claiming `--project` as its
  own option for a project file: `./run.sh --tracker --project acme` — an
  example printed in this README — answered "The provided file path does not
  exist" and the tracker silently named itself after the current directory.

- **The skills read the files, and only the files.** `/bugs`, `/backlog` and
  `/tracker` write markdown directly — that was always the design — but their
  Step 0 told an agent that `GET /api/config` was "the reliable source" for the
  human and agent names, with the on-disk profile as the fallback. So the first
  thing a skill did was reach for a server that is not running most of the time,
  and discover it by failing.

  It was also the wrong instruction even when it worked: a BugDesk listening on
  this machine may be serving a **different project**, and an answer from it is
  how an agent ends up signing comments as somebody else. The name resolution is
  now stated as the files, in the server's own order — `BUGDESK_USER` or
  `.bugdesk/active.json` for the slug, `.bugdesk/user-<slug>.json` for the pair,
  then the environment, then the defaults — including the case a
  `BUGDESK_HUMAN=... ./run.sh` deployment leaves on disk (a profile and no
  `active.json`, which is normal, not broken). The roster is resolved the same
  way (`BUGDESK_PROJECT`, then a root `bugdesk.json`, then
  `.bugdesk/project.json`) and a new collaborator is appended to that file
  rather than POSTed. Tracker mode, which is a launch flag and appears nowhere
  on disk, is now recognised from the store instead: it lives outside any
  checkout, its roster entries carry empty `agent` fields, and `PROJ-` records
  only exist there.

  Every "the bridge enforces this" aside now says what it means for something
  writing the file directly: the UI rejects it too, but nothing stands between
  your editor and the file, so it is yours to get right.

- **The boot no longer shows another application's UI first.** BugDesk starts on
  Ecosim's shell, and that shell used to build Ecosim's whole workspace — a left
  tool rail, a template sidebar, a drag resizer, an ETL drawer and a right-hand
  panel carrying Notes, Parameters and an **"AI Assistant"** box — which the
  tiling shell then deleted outright a few hundred milliseconds later. Those
  milliseconds were a bridge round trip long, so what you saw on every start was
  a foreign right panel, and then the real UI dropped over it.

  None of it is built any more, and it is **removed rather than hidden**: with
  the chrome went the two panel state machines that drove it, the mode switcher
  (`notebook` / `simulation-run` / `database` / `etl` / `paper`) and its
  persisted mode, the collapsible-section store, the Notes load/save, the AI chat
  box nothing ever mounted into, an unreachable `#contextMenu`, a
  `.toast-container` the notification centre ignores in favour of its own
  body-level root, and the "Model OK" indicator of a model BugDesk does not have.
  The File / Edit / View / Run menus are gone for the same reason — the tiling
  shell was deleting them too — leaving the menu bar as brand plus Help, which is
  what the hamburger has offered all along. `installTilingShell` no longer has a
  teardown step at all: the shell mounts two bars, and the window manager fills
  the space between them.

- **Settings only offers what BugDesk actually does.** `@flexdesk/core` registers
  a schema written for a different application — a simulation IDE with ETL
  pipelines, an AI assistant, an autosaving editor, a projects directory — and
  BugDesk inherited the whole of it while reading almost none of it. An Auto-Save
  section over a store that has no autosave is not a harmless leftover: it is the
  app promising something it does not do, with no way for the user to tell which
  of the rows in front of them are real. Down from ~25 rows across five
  categories to 13 across three.

  It is an allow-list, and a test keeps it honest in **both** directions: every
  offered setting must be read somewhere in `ui/js` (or be an action button), and
  every setting the app reads must be offered — or named in `HIDDEN_SETTINGS`
  with the reason. `modules.autoCreateDefaults` is the one entry there: it *is*
  read on boot, by a module loader looking for an EcoSim modules directory a bug
  tracker does not have, and its row read "create the default Economy module".
  The bar for a settings row is not "some code branches on it", it is "the user
  can observe the difference".

- **Settings dropdowns are the app's own control**, not the browser's. A bare
  `<select>` is drawn by the platform, so it ignored the app's tokens entirely —
  a light popup over a dark UI on most of them — and it was the one control on
  that page that did not look like the app it is part of. The `<select>` stays as
  the value carrier, so the page's existing read/write wiring needed no changes.

- **The Collaborators editor is a real managed window**, with the app's own
  chrome, drag, resize, focus trap and z-stacking, instead of a hand-rolled
  overlay. The overlay was written when this could open on top of another modal,
  which it no longer can — every caller closes its own dialog first — and it cost
  more than the stacking it bought. Most visibly: **its inputs had no styling at
  all.** `.ea-tin` is scoped to `.td-page`/`.td-modal`/`.td-nav`/`.td-rpanel`, and
  a bare overlay is none of those, so every field rendered as a raw browser input
  — white box, wrong font, wrong size — in the middle of a dark app. The roster
  rows now carry `ea-modal__row`, which is the class the modal stylesheet hangs
  its input styling off; a test asserts every field lives inside one and fails
  against the old markup. The Agent column is dropped entirely in tracker mode,
  where nobody has one.

- **Clicking a row on the Tracker dashboard now opens a tab in the dashboard's
  own tile**, rather than splitting a pane beside it. The split kept the
  dashboard on screen, which was the point, but at the cost of two half-width
  tiles — and a ticket read at half width is a ticket whose description wraps
  every four words. A tab keeps the full width for what you are reading and the
  tracker exactly where you left it, one click away. **Open beside the tracker**
  moved to the right-click menu, as the deliberate choice it is rather than the
  default.

**Acceptance criteria can be written when a record is filed**, rather than only
after it exists. That is when what "done" means is freshest — filing a story and
immediately reopening it to say so was ceremony.

**A task no longer inherits its parent's acceptance criteria.** It never did:
nothing anywhere copied or resolved them, so the claim left a task looking
covered by a list that describes something else, and its own empty criteria
looking like a normal state rather than a gap. A task now has its own, or none,
and is asked for them like anything else. Its refinement panel reports its own
criteria instead of pointing at the parent's. **The ladder is unchanged** — a
task still goes `draft → in-progress` with no `refined` — because that was
always about the transition, not about the criteria; the reason given for it has
been corrected everywhere it appeared. A project is now the only type not asked
for criteria: it is a container, and what "done" means for it is that the work
inside it is done.

**Both things the date field cannot say are said the same way**: small pills on
the same line as the input, differing only in what they mean — `inherited`
dashed and grey because it is a statement of fact, `after PROJ-0001` solid and
amber because it is a problem. Either can shorten to an ellipsis before the row
wraps, with the detail in the title, so a long reference cannot push the layout
around.

**An inherited target date shows in the field**, badged `inherited`, rather than
as a note on a second line — an empty input beside a line of text reads as "no
date" when there is one. It is writable either way: type over it and it becomes
this record's own, clear it and it goes back to inheriting, and the badge goes
the moment you edit rather than after a save.

What makes it an override is **editing** it, not saving the page. Nothing turns
an inherited date into an owned one because you changed the title and hit Save —
a silent conversion would stop the item tracking its parent with nothing on
screen having said so.

**Target dates are inherited**, exactly as `phase` is. An empty `due` resolves to
the nearest dated ancestor's — a task under a story due on the 14th is due on the
14th, and no longer shows up in the dashboard's "needs a date" pile when somebody
has in fact said when. Setting a date on the item overrides it; clearing it goes
back to inheriting. Nothing is copied down, because a copy stops tracking the
original the moment it moves. Everything that asks "when is this due" — the
dashboard's sections and sorting, the board's Due column, the person rollup —
reads the date in force rather than the authored one.

**A sub-item due after its parent is flagged**, on the item page, the board's Due
column and the dashboard rows. Flagged rather than refused: plans slip one piece
at a time, and forbidding it would only make people enter dates they do not mean.
But it always means the parent's date is already wrong and nobody has moved it —
whoever is watching the parent still thinks it lands on the 14th. Only an item's
OWN date can overrun (an inherited one *is* the ancestor's), the nearest
overrun ancestor is the one named, and closed work is exempt.

**Descriptions are editable.** The item page rendered one and offered no way to
change it, so the one field with room to say *why* was write-once: you could set
it while filing and never again. Same shape the acceptance criteria already use
— rendered markdown, the composer one click away, paste-a-screenshot included.
An open editor now counts as unsaved work, so an incoming change asks before
replacing it instead of discarding a paragraph mid-sentence; `dirty` only
tracked the frontmatter fields, which left the largest thing on the page
unprotected.

**Pasted URLs are linked, and shortened to something readable.** A record
accumulates links and pasted links are long — one can be wider than the tile it
sits in, and a wrapped line of query parameters buries the sentence it was
evidence for. A bare URL becomes a link whose text drops the scheme, a `www.`
and the middle of a long path (`build.example.com/jobs/…/report.html`), with the
full URL in the title. One ellipsis, ever: whether the elided part is a path or
a query does not change what the reader does about it. A link with a label keeps
its label, a URL in a code span stays literal, sentence punctuation is not
swallowed, and `javascript:`/`data:` are not linked at all.

Titles are deliberately **not** fetched. That would mean the browser reaching out
to every host mentioned in every record — blocked by CORS most of the time, slow
the rest, and a quiet promise that reading a bug report tells somebody's server
you read it.

**No `<name>_agent` in tracker mode.** A tracker records work handed to people,
none of whom has an assistant in that store, so an agent beside every one of them
is a row in every picker that can never legitimately be chosen. Nothing derives
one now: not the profile, not the roster, not the assignee list, and the Agent
name field is gone from the identity dialog. The bridge decides
(`ProjectConfig.AgentsAssignable`) and reports it, so the two halves cannot
disagree about who exists. Bug mode is unchanged.

**Finished work gets out of the way.** A store accumulates closed records for
ever; after a year they are most of it, and a surface that lists them alongside
live work buries the handful of things you were looking for. Closed work —
`done`, `dropped`, and a `closed` bug — is now hidden on the surfaces you go to
in order to ACT on something, and untouched on the ones whose job is to look
something up:

- the **search dialog** (choosing a parent, adding an existing child, the
  tracker's Search) hides it behind a **Closed** chip, and the result count says
  how many were held back so the chip is discoverable exactly when it would help;
- the **search page** does not search it, with an **Include closed** checkbox —
  though asking for `closed` in the Status field still wins, because somebody
  who typed it means it;
- the left rail's **Projects** / **Work packages** tree lists only unfinished
  ones, and its badges count only open items. The rail is a place you navigate
  FROM: a finished project is not somewhere you are going, and a count that
  includes everything ever closed under it grows without bound.

The **Done** / **Closed** rail view is deliberately unchanged — it is the one
surface whose whole job is to answer "what did we finish" — and so is
**Everything**. The item a field currently points at is never hidden either,
whatever its status: a picker that cannot show what the field holds makes the
field look empty.

**Deleting a record**, in tracker mode. A tracker is one person's follow-up list
and is not in a repo, so `dropped` is not the only sensible answer and
`git checkout` is not available if you regret one. Offered on the ticket page and
from the right-click menu on the dashboard and the ticket list; a shared backlog
still says drop it, with a comment, because the decision not to build something
is worth keeping.

- Deleting something **with work under it asks first**: keep the descendants
  (they take the deleted item's own parent, so the tree closes over the gap) or
  delete the subtree, named in the confirmation. The bridge refuses a bare
  `DELETE` of anything with descendants — 409 with the count — so the question
  cannot be skipped by accident.
- **Nothing is unlinked.** Files move to `trash/` in BugDesk's config directory,
  which is out of git's way in both modes and — importantly — out of the *store*
  directory the file watcher is pointed at.

**Clicking a name in the Inspector shows that person's active work.** A panel
that says "bo — 7 in flight" and does nothing when you click it has told you the
least interesting half of what it knows. It opens the same set the count is of,
in whichever store the panel is currently reporting on.

### Fixed

- **A filter on the left rail opens the store you are in.** Pressing a rail row
  sometimes opened Bugs from the backlog, or the backlog from Bugs. Pressing
  focuses the rail, and the rail then followed the primary tile rather than the
  tile you were working in, so it swapped stores between press and release. It
  now follows the last content tile you focused. A switch between the two rails
  that finished late could also land on top of the other rail, or leave the old
  rail's click handlers behind; a newer switch now cancels it.

- **Folding a row keeps the board where it was.** Collapsing or expanding a
  subtree, or any refresh, scrolled the table back to the top. A table now keeps
  its scroll position when it redraws, unless you turned the page. The fix is
  also in FlexDesk's copy of the table.

- **The stage bar is readable when an item is dropped, and its numbers line up.**
  "Dropped" was grey on the accent colour; it is now a muted red chevron with
  light text. The numbered circles sat below their labels; they are now
  centred on the same line.

- **A view with more than 100 records shows all of them.** The table cut every
  view to its first 100 rows, even with its page controls switched off, and the
  bug queue, backlog board and search had them off. The rest of the store was
  unreachable and nothing said so. Those tables now page, with first, previous,
  next and last controls once a view outgrows a page, and they remember the
  page you were on. A table without paging shows every row. The truncation
  fix is also in FlexDesk's copy of the table.

- **The bottom bar says how much of the open work you are looking at.** It
  reads "83 of 259 open bugs shown" for the table in front of you: open records
  on screen, after column filters and on the current page, out of every open
  record in the store. Open means not closed, so a bug in any state but
  `closed` and an item in any state but `done` or `dropped`. It follows focus,
  says "items" on the backlog ("tickets" in tracker mode) and "records" in
  search, and clears on a page with no table.

- **Clicking a filter, a work package or a name changes the list.** A saved
  view in the navigator, a work package, or a person in the team panel did
  nothing while a list of that page was already showing: FlexDesk matched the
  open list tab and re-activated it with its old filter. BugDesk's own tiling
  fork had corrected this, and the correction was lost in the move to
  FlexDesk's window manager. It is in FlexDesk now.

- **A breadcrumb crumb and Backspace do the same thing, for bugs and backlog
  items alike.** Clicking "Bugs" in a bug, or "Backlog" in a story, opened a
  second copy of the list beside the one already open, where Backspace closes
  the record onto it. A first fix worked for bugs only: BugDesk's own
  breadcrumb marked just the crumb directly above the page as the way back,
  and for a backlog item that crumb is its epic or story. The fork is gone.
  BugDesk uses FlexDesk's breadcrumb, which reads an item's parent chain from
  the taxonomy, and every crumb climbs through FlexDesk's `navigateUp`. That
  verb shares one rule with Backspace, in tiles and floating windows. A crumb
  naming an epic or story still opens it in place. Needs FlexDesk 0.4.3.

- **Settings shows your name and your agent's name.** The two rows are stored
  in the browser, and nothing copied the profile's names into them at startup,
  so a fresh browser or a new port showed both empty while the profile named
  you. The confirmed names are copied in on every start.

- **Keyboard navigation in a list survives a change on disk.** When a record
  changed outside BugDesk, the list reloaded, rebuilt its table and dropped
  keyboard focus onto the page, so the arrow keys stopped working until you
  clicked. The table now keeps focus through a re-render.

- **The navigator and inspector panels can no longer be split.** Alt+H or
  Alt+Shift+H with a panel focused split the panel itself. A panel is now never
  split by any route, and those keys act on the content area instead, the way
  Backspace already did.

- **A click on a column's edge no longer resizes it.** The table froze and
  pinned every column on mousedown, reading their widths in screen pixels and
  writing them back as CSS pixels. With the content zoom above 100% every
  column jumped wider on a plain click, and at any zoom a click switched
  automatic sizing off for every column. A resize now starts once the pointer
  moves, pins only the column being dragged, and works in one unit. Automatic
  sizing measured in the same mixed units and oversized short columns when
  zoomed; that is fixed too. The resizer fix is also in FlexDesk's table.

- **A table keeps its sort, column filters and column widths when you leave it
  and come back.** A tile builds only its active tab, so opening a bug in a new
  tab destroyed the queue and returning built a fresh, unsorted one. Moving to
  FlexDesk's window manager did not change that. The queue, the backlog board
  and search results now keep their table state in FlexDesk's table state
  store, one entry per view, saved through the host's `state` capability. It
  survives a tab switch and a reload, and sorting one view does not sort
  another. The narrow default width of the Pri column applies only until you
  drag it yourself.

- **Backspace in a bug opened from a queue closes the bug instead of opening a
  second queue.** The bug tab had no history of its own, so Back rewrote it into
  its parent kind beside the queue it came from. BugDesk now turns on
  FlexDesk's `backToOpenList` (new in FlexDesk 0.4.1): Back closes the record
  tab and lands on the open list of the same section. A bug with no list open
  beside it still walks up in place, so the tile is never left empty. The same
  holds for backlog items.

- **Floating a tile takes the bug you are reading, not the whole tile.** Since
  the move to FlexDesk's window manager, the float button carried every tab of
  the tile into the window, drawn with a top tab strip that was too short for
  its labels. BugDesk now turns on FlexDesk's `floatActiveTab` (new in FlexDesk
  0.4.2): the window holds one record and no strip, and the queue stays in its
  tile. Backspace pressed inside a floating window also used to act on the tile
  behind it. It now acts on the window, and a floating bug closes onto the open
  queue.

- **A comment from an author with an underscore in their name stopped
  disappearing.** `Md.CommentHdr`'s author class excluded `_`, so
  `### 2026-07-27 · hans_agent` did not match the header pattern at all — and
  `hans_agent` is exactly the shape `ProjectConfig.AgentNameFor` generates
  (`<slug>_agent`, one rule everywhere), so this was the *derived* agent name in
  every project where anybody had set a human name at all. The bare `agent` that
  did parse is the fallback for a project where nobody has.

  A header that does not match is not an error anywhere. The comment was folded
  into the previous comment's body, so the thread showed one long entry signed
  by the wrong person; the record's comment count was short by one; and
  `lastCommentAuthor` still named the earlier author, which quietly dropped the
  record out of **"Needs my reply"** — the one filter whose job is to notice
  that somebody is waiting on you. It shipped because there is no C# test
  project and nothing executed the pattern; `scripts/test-ui.mjs` now lifts it
  out of the C# source and runs it over a shared fixture list, beside its JS
  twin, so the two cannot drift apart in silence either.

  **A bug's comment count can jump after the upgrade**, and a long comment can
  split into two. That is the fix working: those comments were in the file all
  along.

- **"Open in a background tab" was not in the background.** It used the WM's
  `transient` flag, which in this codebase means "not archived" — not "not
  switched to". `appendLeafTab` activates the tab it appends, so Ctrl-click
  opened the record and took you straight to it, which is exactly what an
  ordinary click already does: the setting made no observable difference. Tabs
  can now be appended without stealing the screen or the tile's focus, which is
  the entire point of the gesture.

- **Clicking a name in the Inspector did nothing** — the actual cause, found on
  the third report. The panel repainted on every `wm:changed`, and the window
  manager fires that from `tree.focus()`, which runs on **mousedown**. So
  pressing on a row replaced the panel's DOM before the release: the row no
  longer existed at mouseup, the browser dispatched `click` on an ancestor
  instead, `closest('[data-member]')` found nothing, and the handler did nothing.
  It looked like a dead handler; it was the panel pulling the row out from under
  the click.

  Invisible to a test that calls `.click()` — there is no press, no release, and
  no repaint in between — which is why it survived two rounds of "I tested this
  and it works". The panel now repaints only when the store it is reporting on
  changes, or when a write says the numbers moved, which is what the left rail
  had always done and why the rail never had the bug. The test asserts the row is
  the SAME NODE after a focus change, and fails against the old code.

- **Two earlier fixes on the way to it**, both real and both kept: the first
  `TileTree.swapToPage` decides whether a page switch must surface the caller's
  target or may simply restore the tabs that page last had. It asked two
  questions — is a specific entity wanted (`props.id`), and is this a page kind
  other than the nav category itself — and **missed the third: was this page
  asked for with particular props.** "Everything open on bo" is `kind: 'backlog'`
  with an `expr` and no id: no entity, and `backlog` is its own category. So it
  fell through to the bare restore and put back whatever the Backlog page last
  held — a ticket you had been reading, usually — and the tile did not visibly
  change at all.

  A bare page switch still restores as-is, which is the point of archiving tabs:
  a top-nav chip carries no props and must put back the tab you left open. Both
  behaviours are now tested against the real `TileTree` rather than a mock of the
  window manager — no mock could have caught this, because the click, the handler
  and the call were all correct.

- **Two kinds in one section disagreed about which section that was.**
  `topNavFor` is a single hop, so in tracker mode `item` reported `backlog` while
  `backlog` reported `tracker`, and `home` — the landing tile, which renders a
  section's own page — declared no section at all. Every `openInPrimary` from
  those tiles was therefore treated as a cross-page swap. Both now declare the
  section they are in, and a test asserts every page kind declares one.

- **Drag-and-drop did not work from either table.** `DataTable` calls
  `renderCell(td, …)` while the cell is still DETACHED — it is appended to its
  `<tr>` afterwards — so `td.parentElement` was `null` and marking the row
  through it silently did nothing. It shipped working on the Tracker dashboard,
  whose rows carry `draggable` in their markup, and broken everywhere a table is
  used. Every *cell* is now the drag handle, which also means you no longer have
  to aim for a particular column. The test builds a cell the way DataTable does
  and fails against the old code.
- **A drop could be refused outright depending on the browser.**
  `dataTransfer.types` is a plain array in some engines and a `DOMStringList` in
  others, and `DOMStringList` has no `.includes` — the call threw, so nothing
  called `preventDefault`, so no drop was ever accepted. Silently.
- **`PROJ-*.md` was never watched.** The file watcher listed the three original
  prefixes by hand, so a project record created or changed outside BugDesk never
  reached an open browser while every other type did. It is driven off
  `BacklogItem.Prefixes` now, so a fifth type cannot be half-added.

- **The Children list showed a green circle with "Done" in it, under the list.**
  A regression from the tracker commit: `.bd-childrow` declares five grid
  columns and the row had grown a sixth cell (the assignee), so the status pill
  wrapped onto an implicit row and landed in the 15px glyph column — a pill
  squeezed to a circle. jsdom has no layout and cannot see a wrapped grid, but
  the arithmetic behind it is checkable from the stylesheet text, so a test now
  compares the declared column count against the cells the markup emits. It
  reproduces this exact bug when the old template is put back.

- **Clicking a ticket on the Tracker dashboard took the dashboard off screen.**
  You clicked a late ticket to see who had it and lost the list of everything
  else that was late. Two causes: the ticket page opened in the dashboard's own
  tile, and — because `item` → `backlog` is a single hop and `backlog` is not a
  top-level section in tracker mode — the lit chip and the left rail lost their
  section entirely. Tickets now open in a pane **beside** the dashboard, reusing
  the same pane on every later click so the layout stays stable, and the section
  derivation walks up until it finds a section that actually exists.

**A required working sequence in `/bugs` and `/backlog`.** Both skills now claim
an item before touching anything, and the claim is **pushed before the work
starts**:

```
[refine first, if it isn't refined]   backlog only
claim      status + assignee -> the agent
commit and push                       ← the record alone
do the work
hand back  status + assignee -> the human, with a comment
commit and push
```

The stores are committed and shared, so until a claim is pushed nothing
anywhere says the item is taken — it sits in `open`, or in `refined`, which
explicitly means *anyone can pick this up*. The claim commit is the
announcement; a rejected push is how the agent finds out it lost the race,
rather than discovering it in a merge conflict hours later. Losing that race is
an instruction to stop, not an obstacle to route around.

**Refinement is a gate.** An unrefined epic or story is refined first, in its
own commit, pushed ahead of the claim — the bridge would allow `draft` →
`in-progress` (the ladder check tests membership, not adjacency), and nothing
but this rule stops it. A task has no `refined` state of its own, so the gate
falls on its **parent story**. Separating the refinement commit is the point:
an agent that writes its own acceptance criteria and then satisfies them has
marked its own homework, and pushing them first is the human's moment to
correct them.

The backlog skill also gained the `project` level it was missing — the fourth
prefix, its ladder, and how to treat one it meets in a tracker-written store.

**A drift guard for the skills.** The ASCII lifecycle diagrams in
`skills/backlog/SKILL.md` are parsed and compared to `LADDERS`, and the handback
states the sequence names are checked against the ladder each type actually
walks. The skills are what an agent reads *instead of* the code, so a drifted
diagram is not a stale doc — it is an agent confidently making transitions the
bridge rejects.

### Changed

- **One BugDesk directory, not a directory and a file that look like duplicates.**
  The shared collaborator roster moved from `bugdesk.json` at the project root
  into `.bugdesk/project.json`, alongside the per-user files — and the
  `.gitignore` in there now ignores everything *except* that one file, so the
  rule states which half is shared at the exact point where the difference has
  an effect. The split was always real (the team's list vs. your own identity,
  filters and layout); nothing on disk said so, and two things called
  `bugdesk.json` and `.bugdesk/` read as two names for one thing.

  **Nothing moves under anyone's feet**: a root `bugdesk.json` still wins when
  one exists, so an older repo keeps working untouched. `git mv bugdesk.json
  .bugdesk/project.json` adopts the new layout whenever you want it, and an
  existing `.bugdesk/.gitignore` gets the `!project.json` rule appended on
  startup — without that the moved roster would be written, look fine locally,
  and silently never reach anyone else's checkout, which is the one failure a
  shared file cannot report.

- **The board's columns are derived from a spec** rather than from a header
  array, a row array and hardcoded column indices in `renderCell`. Three
  hand-kept-in-step lists are fine only while the column list is fixed, and it
  no longer is — one conditional column is how a status pill ends up painted
  over an assignee.
- **The hierarchy rules are one definition.** `parentTypesFor` / `childTypesFor`
  moved to `backlog_data.js` beside the store they describe, and the flat
  `parentOptions` list they superseded is gone rather than left to drift. The
  picker, the New item form and the item page all read the same pair, and a test
  asserts the two are exact mirrors.
- **Rendered markdown matches the fields, not the document.** Descriptions and
  comments inherited the 12px body size while every label and input beside them
  is 11px, so free text read as the headline of a form it is one section of.
  Headings inside a body are now relative, and the composer is set to the same
  size, so what you type and what you get are the same text.

### Fixed

- **The Assignees panel and the collaborator roster now say the same thing.** A
  name got a row there by having ever appeared in an `assignee:` field, so
  somebody who left the project — or a spelling used once and never again — sat
  in the team list forever: no open work, no roster entry, nothing pointing at
  them and no way to remove them. The list is now the roster in
  `.bugdesk/project.json` **plus anyone actually carrying open work**, which
  means every assignable person appears (idle or not, so the panel and the
  assignee picker cannot disagree about who works here) and a name with nothing
  open and no roster entry does not appear at all. Counting is
  case-insensitive and the roster's spelling wins, so "Alice" and "alice" are
  one row rather than two half-counted ones. One rule, shared by both stores.

  The badge beside the heading now counts who is **carrying** something.
  `presence !== 'offline'` counted every row that existed, so it could only ever
  read "N/N active" — which was already meaningless and would have become
  actively wrong now that idle colleagues are listed.

- **Clicking a name in the Assignees panel opens a plain list of that person's
  work.** It opened the backlog **tree** filtered to them, and a tree answers a
  different question: it keeps their items' ancestors as context rows, so epics
  and stories belonging to somebody else appeared in the list, and it honours
  the saved fold state, so any of their items sitting under a collapsed parent
  was not drawn at all. A row reading "7 in flight" could open a table of four
  things, three of them not theirs. The same click from the tracker dashboard's
  "Who has what" took the same route and now takes the new one: `assignee is
  <them>` and `status is not done/dropped`, flat, one row per item. The board is
  still a tree everywhere it is a board.

- **"Change your name" did not take effect.** Reported as "this feature has not
  been developed properly yet", and that was fair — three faults stacked on one
  button, none of them on the server, which had been writing the profile
  correctly all along.

  The one with no floor to it: `bugdesk.humanName` in the browser's own storage
  **outranked the profile on disk**. So once anyone had typed a name into
  Settings › General › Authorship, every later change wrote the profile, updated
  the bridge and updated what the skills read — while the UI went on signing
  comments with the stale local value, through every reload, permanently, with
  nothing anywhere reporting a problem. Identity now has one source of truth:
  the profile, which is the copy other people's tools can also read. The stored
  value stays as the fallback for a run with no reachable bridge, and every
  confirmed change is mirrored into it so it cannot go stale again.

  The one that made it look broken: **nothing applied a confirmed change to the
  running page.** In particular the chip in the bottom-left corner — the thing
  the README calls the piece of state you most need to be able to check at a
  glance — was painted at boot from a snapshot nobody ever refreshed, so you
  changed your name and the corner still said the old one. A change now
  re-points the config every module reads, mirrors the Settings rows, and
  announces itself so the chip repaints.

  And the one that hid the reload offer: it was gated on the profile **slug**
  changing, which does not move when you fix the capitalisation of your own name
  or rename only the agent. It compares the names now.

- **`BUGDESK_HUMAN` / `BUGDESK_AGENT` no longer outrank the config file.** They
  seed an identity when there is none; they do not override one. With
  `BUGDESK_HUMAN` exported in a shell profile, "change your name" wrote a file
  the server then ignored on every boot, for ever — and there was no way out of
  it from inside the app. An environment variable is how a process is *started*;
  a config file is what the user *changed*, and the more recent, more deliberate
  statement has to be the one that counts.

  On a first run with no profile, `BUGDESK_HUMAN` now **writes** one and the
  first-run prompt stays suppressed, so a scripted deployment behaves exactly as
  before. Seeding deliberately does not write `active.json`, for the same reason
  `BUGDESK_USER` does not: one `BUGDESK_HUMAN=bob ./run.sh` must not silently
  repoint the checkout's default for everybody else. The one thing an env var
  could do that a file cannot — a different identity per process, for two people
  sharing one checkout — is what `BUGDESK_USER` is for, and that is unchanged.

  `envLocked` is gone from `GET /api/config` along with the branch below that
  reported it: there is no lock left to report, and a field describing one would
  only invite the dead end back.

- **The dialog claimed success when `BUGDESK_HUMAN` was set.** That variable
  outranked the profile on the server, so a name typed into the dialog was
  written to disk and then ignored on every boot — and the dialog said "Now
  &lt;old name&gt;" and moved on. It was first made honest about that, and then
  the precedence above removed the situation entirely; the branch is gone.

- **The Parent picker's display was visibly larger than every control beside
  it.** It is an `<input>`, and an input does not inherit the page font — it
  takes the browser's own (~13.3px Arial). Now matched to the choice control it
  sits next to.
- The item picker could not reach a type this deployment does not offer, so a
  `PROJ-` record written by a tracker was permanently unfindable in a plain
  backlog — not merely unfiltered, but with no control to say so. Its chips now
  cover every type actually in the store.

## 0.2.0 — 2026-09-10

BugDesk stops being a single-user bug tracker. It now knows who is using it,
and it tracks the work you *meant* to do alongside the work that broke.

### Added

**Live updates.** The bridge watches both store directories and pushes changes
to every open browser over Server-Sent Events (`GET /api/events`). Before this
the UI only knew the store as it was at page load, so an agent could move a bug
to `testing` and the human would sit looking at `investigation` until they
happened to reload — and if they then saved, they silently overwrote the agent.

- Lists repaint on any change.
- The record you have open refreshes **silently when you have no unsaved
  edits** — the common case by a wide margin.
- When you *do* have unsaved edits, the page says the file changed and offers
  both choices: discard yours and reload, or keep yours and overwrite on save.
  Neither is safe to pick on the user's behalf.
- A deleted record is reported as such.
- **Your own saves never announce themselves.** Every BugDesk write also trips
  the watcher, so the bridge records the SHA-256 of what it wrote and treats a
  file still hashing to that value as its own echo. A timing window would have
  been the obvious fix and the wrong one — a slow disk makes it a race.
- Bursts coalesce over 250 ms (a `git pull` rewriting twenty files is one
  repaint), and the stream heartbeats every 25 s so proxies do not drop it.

**A shared collaborator roster.** `bugdesk.json`, beside the stores and
**committed**, lists everyone who can be assigned work here. It is the opposite
of the per-user profile: an assignee dropdown offering only "me and my agent"
cannot express "this is Alice's", which is most of what triage is.

- Every assignee picker and both filter catalogues read it.
- It maintains itself — setting your name adds you — and the `/bugs` and
  `/backlog` skills can add the people they find in the git history via
  `POST /api/project/collaborator`.
- Editable in **Settings › General › Authorship › Manage collaborators**.
- Each person's agent name is **derived** as `<name>_agent` rather than asked
  for. "What should my agent be called" is a question with no interesting
  answer, and two people whose agents both sign as `agent` cannot be told apart.

**Per-user identity.** The first time you open BugDesk it asks for your name,
once, and writes it to a git-ignored `.bugdesk/` directory beside the stores.
Everything in `bugs/` and `backlog/` is shared and committed — that is the
point — but your name, your saved filters and your window layout are not, so
several people can work one repo without overwriting each other on every pull.

- `.bugdesk/` writes its own `.gitignore` (`*`), so nothing there can be
  committed by accident and the surrounding project's `.gitignore` never needs
  an entry.
- `BUGDESK_USER=<name>` selects a profile for one process without repointing
  the checkout's default — two people can share a single checkout.
- `BUGDESK_HUMAN`/`BUGDESK_AGENT` still win, and suppress the prompt: an
  explicitly configured deployment is not "unconfigured".
- Who you are is shown in the bottom-left corner at all times. Clicking it
  opens Settings › General › Authorship, which now **writes through** to the
  profile — the UI and `GET /api/config` (what the skills read) can no longer
  disagree about your identity.
- `GET`/`POST /api/config/user`, `GET`/`POST /api/user/settings`.

**A backlog.** A second markdown store, `backlog/`, holding
`EPIC-`/`STORY-`/`TASK-NNNN.md`. Epics → stories → tasks, one shared id
sequence so `parent: 7` is unambiguous, and a `phase` milestone label carried
on epics that stories and tasks inherit.

- `## Acceptance criteria` as a first-class section — rendered as a **checklist
  you tick**, with add / rename / remove / reorder-free editing in place and the
  markdown editor one click away. `POST /api/backlog/{id}/criteria` applies one
  addressed operation to one line, so prose or sub-bullets the checklist never
  parsed survive a tick.
- Full CRUD over `/api/backlog`, with the listing returned in **tree order**
  (depth is a function of the whole store, so the bridge resolves it once
  rather than every client re-deriving it).
- Cycle and self-parent guards on re-parenting.
- Section-level patching: `description` and `acceptance` are editable through
  the API without touching frontmatter or the comment thread.
- A **Backlog** top-nav page: a foldable tree with guide lines, roll-up
  context rows, and per-item detail with children, ancestry and comments.
- `/backlog` and `/backlog refine` Claude Code skills
  (`skills/backlog/SKILL.md`, `skills/backlog/REFINEMENT.md`). The five
  refinement checks are defined once, in `REFINEMENT_RULES`, and the UI lists
  which ones a `draft` still fails rather than greying out a button.
- Seven example items, seeded by `--seed`.

**Hierarchy in the UI.**

- Fold/expand carets with tree guide rails; the fold state persists to your
  profile, and a folded row shows how much it hides.
- Filtered views keep the ancestors of every match as dimmed context, so a
  matching story never floats at the root with nothing saying what it belongs
  to — and an unparented story reads as a problem precisely because every
  other row sits under something.
- The tile breadcrumb *is* the ancestry:
  `Backlog › EPIC-0001 › STORY-0007 › TASK-0031`, each crumb navigable.
- The left rail's Backlog side lists phases → epics as a navigable tree;
  clicking an epic scopes the board to that whole work package.

**Filters for both stores.** The expression language, compiler, describer and
validator moved out of `filters.js` into a field-agnostic
`filter_engine.js`, so the backlog gets the same AND/OR clause editor, live
preview and saved filters the bug queue has — over its own field catalogue.
Two backlog-only fields make the tree queryable rather than merely scrollable:
`epic` (the owning epic at any depth) and `depth`.

**FlexDesk as a real dependency.** `package.json` pins `flexdesk@^0.2.0` and
`npm run sync:flexdesk` refreshes `ui/vendor/flexdesk/` from the installed
package, stamping a `VERSION` file. `npm run check:flexdesk` fails loudly when
the vendored copy has drifted — a stale vendor directory is otherwise
invisible, since the app boots perfectly well on last release's code.

### Changed

- **The top-nav chips read `BUGS` and `BACKLOG`.** They read `QUE` and `BKL`:
  FlexDesk renders a chip as `shortLabel || label`, and the taxonomy was
  setting three-letter abbreviations where the whole job of the strip is to say
  which store you are looking at.
- **A bug's `type: task` now displays as "Chore".** The word "task" belongs to
  the backlog (epic → story → task), and one word meaning two things across two
  stores is a real source of confusion. The stored value is unchanged, so no
  existing `BUG-*.md` was rewritten.
- **The backlog lifecycle varies by type.** The status vocabulary is shared;
  the ladder each type walks is not:
  ```
  EPIC    draft → refined → in-progress ────────────→ done
  STORY   draft → refined → in-progress → review → done
  TASK    draft ──────────→ in-progress ────────────→ done
  ```
  An epic is never *reviewed* — its stories are, one at a time. A task inherits
  its story's acceptance criteria, so it has nothing of its own to refine and
  nothing separate to review. The bridge rejects a status the type's ladder
  does not contain, and retyping an item onto a shorter ladder clamps its
  status **downward**: a story in `review` demoted to a task becomes
  `in-progress`, never `done`, because nobody decided it was done.
- **Saved filters are per user, and carry a scope.** They lived in a single
  shared `server/state/filters.json`; two people on one repo have different
  questions to ask of the same records. An existing file is folded into the
  profile of whoever upgrades and then renamed aside, so the next colleague to
  run BugDesk does not inherit a stranger's filters.
- The left panel serves both stores through one `panel:left` kind, and which
  rail you get **follows the top nav** — the same `activeTopNavKind(wm)` that
  decides which chip is lit. It has no switch of its own: a rail with its own
  tabs is a second, competing answer to a question the top bar has already
  answered, and the two can then disagree (BACKLOG lit above, bug filters
  below).
- Creating lives on the page, not in the rail — the rail navigates. The Backlog
  page files **epic, story and task**; the Bugs page files a **bug**, both next
  to "Save as filter". "New epic" is gone from the rail.
- **One "New item" dialog spans both stores.** Its Type select carries
  Bug · Regression · Chore (→ the bug store) and Epic · Story · Task (→ the
  backlog), so picking the type picks the store. The top bar's separate "New
  Bug" button is gone: two per-store buttons asked the user to choose a store
  before saying what they were filing, and the store is a property of the
  thing. Opened with no preselection the dialog is titled "New item"; opened
  from a typed button it is titled for that type.
- `--seed` seeds each store independently: a repo that already tracks bugs but
  has no backlog still gets seeded backlog examples.
- `server/Program.cs` split into `Markdown.cs`, `Bug.cs`, `BacklogItem.cs` and
  `UserConfig.cs`.

### Fixed

- **Changing the Type on the New item page did not change the fields.** They
  were correctly marked `hidden`, and stayed on screen: the `hidden` attribute
  carries only the UA stylesheet's `display: none`, which `.td-field { display:
  grid }` beats. Hiding a row now also sets an inline style, which wins over any
  sheet — `setRowVisible` in `select_field.js`, used everywhere a row is
  toggled.
- **Clicking a backlog filter switched to the bug view.** Both rails mount into
  the same panel body, and the bugs rail's delegated listeners stayed attached
  when the backlog rail replaced its content. Both stores have a builtin keyed
  `active`, so clicking the backlog's "In progress" also fired the bug handler,
  which resolved `active` against the *bug* builtins and navigated to Queues.
  The handlers are guarded on which rail is showing, and removed on teardown.

- **The top-nav chip stopped highlighting.** `install.js` called
  `activeTopNavKind(wm)` without importing it — an edit whose import half never
  landed. Every sync threw a `ReferenceError`, so no chip ever lit.
- **Backlog item pages threw on render.** `parentOptions` moved out with the
  create form and the item page's Parent select still called it. It now lives in
  `backlog_data.js`, where both the item page and the New item dialog read one
  definition.
- **References rendered blue-on-blue.** `main_new.css` styles bare `button` with
  a solid accent fill; `.bd-item__ref` set a link colour but no background, so
  every epic/story reference on the item page was blue text on a blue button.
- **The Inspector was empty and silent.** It only ever read the bug store, so on
  the Backlog page — or on a project that files feature work before it has bugs
  — it rendered a header and nothing else. It now follows the top nav, shows
  backlog assignees when you are in the backlog, and says which of "no records"
  or "no assignees" it means.
- **"Change your name" did nothing visible.** It routed to the Settings page,
  opened in the *primary* tile — from a focused side tile the change happened
  somewhere the user was not looking. It is a dialog now, as its ellipsis
  promised, and the bottom-bar chip opens the same one.
- **One parent control, used everywhere.** The search picker was only on the
  New item page; the item detail page still had a plain dropdown. Re-parenting
  is the same act whether the item exists yet or not, so there is now one
  implementation (`attachParentPicker`) on both, with a clear button.
- **Children › Add existing** attaches an item you search for, preselected to
  the types that belong under this one (an epic offers stories, a story offers
  tasks) and excluding this item's own descendants, which would make a cycle.
  The separate **New** button still files a fresh child.
- **Assignee is searchable, and learns.** Naming somebody who is not on the
  roster adds them to it. The alternative is an assignee that exists in one file
  and nowhere else — no other picker offers it, no "On them" filter matches it,
  and the Inspector shows a name with no row.
- **Parent is a search, not a combobox.** A datalist matches on the literal
  prefix of the option text, so finding "Auth rewrite" meant typing the
  reference you opened the control to look up. The field is now a read-only
  display plus a magnifying glass that opens a real search dialog — filter by
  type (preselected to what can legally hold the item), type any part of a
  reference or title, arrow keys and Enter to pick. The field then shows
  `EPIC-0001 — Auth rewrite`. `openForm` gained a `picker` field type for it.
- **New item is a page, not a modal.** Filing something is not a two-second
  confirmation: you write a description, paste a screenshot into it, go and look
  the parent up, come back. A modal traps focus, cannot sit open beside the
  thing you are describing, and cannot be resized to fit a paragraph. It is now
  a content kind that opens in a tab, with the same markdown editor (and
  paste-a-screenshot support) the bug mask uses, and every field the records
  actually have — subsystem, phase, labels and estimate included.
- **Choice fields are BugDesk's own control, not `<select>`.** The browser draws
  its own, so it ignores the app's tokens, cannot carry an icon per option and
  cannot be typed into. All three matter here: Type wants a glyph, Assignee
  wants to mark which entries are agents, and Phase is a vocabulary you extend
  by typing a name that does not exist yet.
- **Phase is a searchable combo that accepts new values**, on the New item page
  and on the item page, where it was a plain text input.
- **Search covers both stores.** It searched bugs only, so the story you filed
  ten minutes ago was unfindable — and there is no reason to have to remember
  which store a thing went into before you can look for it. Results carry a
  Store column and open in whichever page their own store uses. Status and Type
  still narrow to bugs, since the backlog has neither.
- The top menu's File (New…, Open Project…, Save, Save All, Exit) and Edit
  entries are gone. BugDesk has no project to open and nothing to save — the
  store is a directory of markdown files, written the moment an edit is made —
  and a Save that does nothing is worse than no Save, because it implies the
  rest of the app might not have saved.
- **The New item form now follows the Type select.** A bug is asked for a
  severity; a story for a parent and an estimate; an epic for the phase its
  descendants inherit. It used to show every field of both stores at once,
  under headings reading "If it is a bug" — which a "New epic" dialog has no
  business asking. `openForm` gained an `onFieldChange` hook for this; the
  fields are built once and irrelevant rows hidden, because rebuilding on every
  change would discard whatever had already been typed.
- Copy that explained the implementation rather than the control has been
  removed from tooltips, hints and the first-run screen.
- `page_stubs.js` referenced an `_esc` it never defined — pre-existing, and it
  threw on every `window-placeholder` render (any tile promoted to a window).
- Removed an `if (false)` block in `app_bootstrap.js`, dead since TicketDesk
  dropped the Ecosim workspace.
- **A combobox with `create: true` threw** "onCreate is not a function" and
  blamed the user for typing their own name. That spelling now means "pick one
  of these, or type anything", which is what every caller meant by it, and the
  hint no longer promises to create something that is not being created.
- The per-page create buttons are all secondary. Story was primary while Epic
  and Task were not, implying a precedence between them that does not exist.

- **Tile layouts never persisted.** `workspace_state_read`/`_write` fell
  through to the permissive `/api/{**rest}` catch-all, which answers a *read*
  with `{ok:true}` — so the window manager received that object where a saved
  layout should have been, and every tile arrangement was lost on reload. Both
  are now implemented, per user.
- Frontmatter values containing `$1` were corrupted on write:
  `Regex.Replace` was given the new value as a replacement *pattern*, so a
  capture-group reference in a title expanded instead of being stored.
- Empty frontmatter values wrote a trailing space (`phase: `), showing up as a
  diff nobody authored.
- A backlog item's type could not be changed: `BacklogItem.Parse` treats the
  filename as authoritative, so writing `type:` alone was a no-op that looked
  like it worked. The file is renamed now.

### Tooling

- `scripts/test-dom.mjs` — component tests in jsdom. The bugs that have cost
  most here were not logic errors: a control that rendered but did nothing, a
  row that never appeared, a handler on the wrong element. None are visible to a
  test over a pure function, and without a browser they were invisible full
  stop. It asserts structure and behaviour only; jsdom has no layout, so it can
  verify that a row carries the inline style that hides it but never that it
  looks right.

- `npm test` — the module-graph check, eslint, and 42 unit tests over the filter
  engine, the tree builder, the lifecycle ladders and the top-nav derivation.
- `scripts/check-graph.mjs` verifies every import resolves and every named
  import is really exported. eslint's `no-undef` catches the opposite mistake —
  a name used with **no** import at all — which the graph check cannot see
  because there is nothing to resolve. That is the bug that broke the top-nav
  highlight, and the reason the linter was added.

### Notes

- `flexdesk@0.2.0` was published to npm. Its `dist/` is byte-identical to
  0.1.0 — the release exists so consumers can pin a version they can also
  `npm install`, rather than hand-copying `dist/` out of a git checkout.
- A latent bug remains in pre-existing code and was deliberately left alone:
  roughly eight call sites use `eventBus.off(name, handler)`, but
  `EventBus.off` takes the handle returned by `on()`. Those unsubscribes are
  no-ops and leak listeners. New code uses the correct form.

## 0.1.0

Initial import. A local, markdown-backed bug tracker: `BUG-NNNN.md` files, a
C# bridge serving a tiling FlexDesk UI over them, a filter rail with a visual
expression editor, and the `/bugs` Claude Code skill.
