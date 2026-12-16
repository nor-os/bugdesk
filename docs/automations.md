# Automations

An automation is a **script** BugDesk starts, or an **API call** it makes,
when a flow reaches a **Run an automation** step, or by itself when a record
is created or changes (a **trigger**). This page covers defining them,
allowing a script (or a secret) on a machine, the step, triggers, the
security model, what a script receives, and two examples. Flows themselves are in
[howto-workflows.md](howto-workflows.md).

## 1. Defining an automation

Automations are listed in **Settings › Automations** and saved under
`automations` in `.bugdesk/project.json`, which is committed: everyone who
pulls the repo has the same list. You may also edit the file by hand. Every
save from the page is checked whole, and refused with every problem listed.

Each automation has an `id` (a-z, 0-9 and `-`), a `label` (its name on the
page) and a `kind`. `timeout` is optional: seconds, 30 by default, at most
300.

### A script

```json
{
  "id": "notify-build",
  "label": "Tell the build box",
  "kind": "script",
  "command": "node",
  "args": ["scripts/notify-build.mjs", "${record.ref}", "${param.why}"],
  "timeout": 30
}
```

- `command` is the program. A bare name (`node`, `python`, `pwsh`) is found
  on `PATH`, and only there: not in the folder BugDesk was started from, where
  a file from the repo could stand in for it. On Windows a bare name is a
  `.exe`. A path with a folder in it (`scripts/tool.exe`) is read from the
  project's root; on Windows, one with no ending (`scripts/tool`) is the
  `.exe` beside it, as Windows would start it, and that `.exe` is the file the
  allowance covers. It cannot be a template: a record must never choose the
  program.
- `args` are its arguments, one string each. Each may insert values (see
  *Templates*, below).
- **A `.cmd` or `.bat` file is refused**, on save and again before it runs.
  Windows starts one through `cmd.exe` even when no shell is asked for, and
  cmd reads quotes, `&` and `%` in the arguments as its own: a record title
  like `x" & del *.* & rem "` would run. For the same reason an inserted value
  is refused wherever a program reads it as code or as what to run:
  - `cmd`, and a program that starts another one, hands its arguments to a
    shell, or fetches and runs code: `env`, `sudo`, `nohup`, `timeout`,
    `xargs`, `npx`, `npm`, `make`, `wsl`, `ssh`, `start`, `busybox`, `dotnet`,
    `go`, `docker`, `xdg-open` and the like — anywhere in their arguments;
  - PowerShell (`powershell`, `pwsh`) anywhere before `-File` and the file's
    name: it runs a bare argument, and everything after `-Command` (or `-c`,
    `-com`, `-Command:…`), as a script — `-File` included. So before `-File`
    only switches it knows (`-NoProfile`, `-NonInteractive` …) and options
    with their value (`-ExecutionPolicy Bypass`) may come;
  - an interpreter (`node`, `python`, `bash`, `sh`, `ruby`, `perl`, `php`,
    `deno`, `bun` …, with a version in the name too: `python3.12`, `php8.2`)
    before its script file: there it is the code (`-c`, `-e`, `-p`,
    `--print`, `--eval=…`, `-lc`), or names the file to run. A long option
    the check does not know, written without `=` (`node --title x`), may take
    the next argument as its value, so the file to run may be the one after:
    write such an option as `--title=x`. With `perl -n`, `-p` or `-i`, a value
    after the script is refused too: perl opens each such argument the old
    way, and a name with `|` in it runs as a command.

  **No script at all is refused too**, with or without values: a shell or an
  interpreter given no script file (`bash`, `python -`, `bash -s`, `python
  -i`, `cmd` without `/c`, `pwsh` with no `-File` or `-Command`) reads the code
  to run from its input — and its input is the run's JSON, with the record in
  it.

  **A value that starts with `-`** would be read as an option by most
  programs, wherever it sits: sed's `--expression=1e …`, node's `--eval=…`,
  git's `-c`, curl's `-o` run or write what they are told, and many programs
  keep reading options after their other arguments. So a run where an
  inserted value makes an argument start with `-` is not started, unless an
  argument `--` comes before it (which tells the program that options have
  ended): `"args": ["scripts/notify.mjs", "--", "${record.title}"]`. An
  argument that starts with `-` as written (`--title=${record.title}`) is the
  person's own option, and is fine.

  Start the real program, name its script first, and pass values after it:
  `"command": "pwsh", "args": ["-File", "scripts/notify.ps1", "${record.ref}"]`,
  or `node`, `python`. `cmd` with fixed arguments (`["/c", "scripts\\notify.cmd"]`)
  is allowed, but cmd expands every `%…%` before it reads the line, so such a
  batch file must not expand any variable that holds a record's text:
  `%BUGDESK_PARAM_…%`, `%BUGDESK_EVENT_FROM%`, `%BUGDESK_EVENT_TO%`,
  `%BUGDESK_STATUS%` and `%BUGDESK_TYPE%` (an assignee written `x & calc`
  would run calc). Better, let it read only the JSON on its input, or do not
  use cmd at all.

  **On Windows, `bash` on PATH is usually WSL's**: `C:\Windows\System32\bash.exe`
  comes before Git's on a normal PATH, and it hands the command line to a
  Linux shell, where `$(…)` and backticks in a value run. So a `bash` or `sh`
  found in the Windows folder, or as an app alias under
  `%LOCALAPPDATA%\Microsoft\WindowsApps`, counts as `wsl`, and an inserted value is
  refused when it runs. To pass values to a bash script on Windows, give the
  full path to Git's: `"command": "C:/Program Files/Git/bin/bash.exe"`. **This check is a best effort**: it knows
  the common programs, not every program's options. That is one more reason a
  script runs only once somebody on the machine has looked at its command
  line and allowed it.

### An API call

```json
{
  "id": "chat",
  "label": "Post to chat",
  "kind": "http",
  "method": "POST",
  "url": "${env.BUGDESK_SECRET_CHAT_HOOK}",
  "headers": { "Content-Type": "application/json" },
  "body": "{\"text\": \"${record.ref} (${record.title}) is now ${record.status}\"}"
}
```

- `method` is GET, POST (the default), PUT, PATCH or DELETE.
- `url` must be http or https, and **where it goes is fixed**: no value may be
  inserted into its start — the scheme, the host or the port — or a record's
  title could choose the host a secret is sent to. Values go in the path or
  the query, where each is URL-escaped. The one exception is a whole secret
  address, `${env.BUGDESK_SECRET_…}` at the very start, which this machine
  chose; whatever follows it must start with `/`, `?` or `#`
  (`${env.BUGDESK_SECRET_HOOK}/issues?ref=${record.ref}`). This is judged the
  way the address will be read, not by looking for the first `/`:
  `http:/\${record.title}/` puts the title in the host, and is refused. Checked
  on save and again before each call, on the address as it is sent. A value of
  `.` or `..` is refused in the address too: it would move the call to
  another path on the same host.
- `headers` are names and values; each value may insert values. BugDesk sets
  `Host`, `Content-Length`, `Transfer-Encoding`, `Connection` and its own
  `X-BugDesk-*` headers itself, and refuses them here.
- `body` is text. When it starts with `{` or `[`, each inserted value is
  escaped for a JSON string, so put every `${…}` inside quotes. With no body,
  the call sends the record and the params as JSON (the same document a
  script reads on its input, see section 6) — except a GET, which sends no
  body.
- An answer that is not 2xx is a failure. Redirects are not followed (a
  redirect would carry the headers, secrets among them, to wherever it
  points): a 3xx answer fails, and says so. Up to 64 KiB of the answer goes
  back to a step that waits for it; Recent runs keeps the first 2000
  characters.
- An API call that inserts a secret (`${env.BUGDESK_SECRET_…}`), and one to
  this machine or its local network, must be allowed on each machine, like a
  script (section 2). Any other call needs no allowing.
- **No proxy.** A call goes straight to its address, never through a proxy
  set in `HTTP_PROXY`, `HTTPS_PROXY` or Windows' own settings: through a
  proxy, the check on where a call goes (section 2) would see the proxy's
  address and not the call's. On a network where the internet is reached only
  through a proxy, API calls to the internet fail.

### Templates

The grammar is the flow editor's: `${scope.name}`.

| Template | Is | In |
|---|---|---|
| `${record.ref}` | the record's reference, `BUG-0042` | scripts, API calls |
| `${record.title}`, `${record.status}`, `${record.assignee}`, … | a field of the record (a custom field by its name) | scripts, API calls |
| `${record.labels.0}`, `${record.fields.size}` | a dotted name walks into the record: an object's key, a list's place (from 0) | scripts, API calls |
| `${param.name}` | a param the step or the trigger gave | scripts, API calls |
| `${event.name}` | what started the run: `created`, `status-changed`, `assignee-changed`, `commented` (a trigger, section 4), `flow` or `test` | scripts, API calls, a trigger's params |
| `${event.from}`, `${event.to}` | what changed (section 4); empty for a flow or a test | scripts, API calls, a trigger's params |
| `${event.trigger}` | the id of the trigger that started it; empty otherwise | scripts, API calls, a trigger's params |
| `${env.BUGDESK_SECRET_NAME}` | a variable from the BugDesk server's environment | API calls only |

`${env.…}` names only variables that start with `BUGDESK_SECRET_`. Anything
else (`${env.HOME}`, `${env.AWS_SECRET_ACCESS_KEY}`) is refused when the
automation is saved, and again when it runs, so a project file cannot send
a secret the machine did not set aside for it.

The page refuses a save with: an id that is not a-z/0-9/-, two automations
with one id, a kind that is not `script` or `http`, a `${` that is not closed,
a scope that is not allowed there, a URL that is not http or https or that
inserts a value into its host or port, a header BugDesk sets itself, a
timeout outside 1–300, a `.cmd` or `.bat` command (or a value inserted where
a program reads code or what to run; see above), and taking away an
automation a flow step still runs.

## 2. Allowing a script, or a secret, on this machine

The list travels through git; a script in it is a program somebody else
chose, and an API call in it decides where this machine's secrets go, or what
on this machine's network it reads. So **a script, an API call that inserts a
secret, and an API call to this machine or its local network run on a
machine only once someone there allows them.**

*This machine or its local network* means an address such as `127.0.0.1`,
`10.…`, `172.16–31.…`, `192.168.…`, `169.254.…` (a cloud machine's metadata)
or `100.64–127.…`; `localhost`, a one-word name, or a name ending in
`.local`, `.lan`, `.internal`, `.home` or `.corp`; and any other name that
resolves to such an address. The connection is checked again when the call is
made, on the address it actually connects to: a call nobody allowed that turns
out to lead there is refused (*the address leads to this machine or the local
network*). Without this, a commit could have this machine read a router's
page, a Docker port or a cloud box's metadata and send it on, unasked.

Settings › Automations shows each one exactly as it will run, what allowing
covers, and one of:

- *Allowed on this machine*;
- *Not allowed on this machine. It will not run here until you allow it.*
- *Changed since it was allowed. It will not run here until you allow it
  again.*

**Allow on this machine** writes the automation's id and a SHA-256 of what it
runs to this machine's `projects.toml`, which is not shared. For a script
that is its command and its arguments, as written, the project's folder, and
the **contents of every file of the project it names** — the command when it
is a path (on Windows, the `.exe` that starts), and each argument with no
template that names something in the project, found the way the program
finds it: the file itself (`scripts/notify-build.mjs`); with no ending, the
file with a script's ending (`node scripts/notify` runs `notify.js`); a
folder's `index.js`, `package.json` and its `main`, `__main__.py` or
`__init__.py` (`node .`, `python -m tools.notify`); and the file in an
option's value (`--require=./scripts/setup.js`). For an API call: its method,
address, headers and body, as written, and the project's folder.

```toml
# Scripts this machine may run for bugdesk (Settings › Automations): ...
[automations.bugdesk]
notify-build = 'sha256:4f1c…'
```

The tracker's are under `[tracker.automations]`. Change the command, any
argument, or the script file it names — by hand or by a pull — and the hash
no longer matches: it does not run until somebody allows it again.
**Disallow** takes the line out. Allowing needs the hash the page showed
(the server refuses it without one), so something that changed underneath
is not allowed unseen. Removing a project from BugDesk removes its
allowances too, and because the folder is in the hash, another repo added
later under the same name does not inherit them.

**What it does not cover.** Only the files named in the command line, as
above, are pinned. A file the script loads in turn (an `import`, a config file it
reads), and a program found on `PATH`, are not: a pull can change those
without asking again. Nor is the project file a launcher reads what to run
from: `npm run notify`, `yarn notify`, `make notify` and `dotnet run` name no
file, so `package.json`'s scripts, the `Makefile` or the `.csproj` can change
what runs without asking. Keep what a script loads in the file you name, or
review changes to the scripts folder as you would review the script.

One that is not allowed does not run. The run is logged as *Not allowed
here*, and a flow that waits on it stops with a message saying where to
allow it, and a button to Settings › Automations. Whether it is allowed is
checked again just before it starts, after any wait for its turn: a pull
while it waited is seen.

An API call to an address on the internet, with no secret, needs no
allowance: it reaches what anybody on the internet could, and sends what the
project has. Note what that still allows: a flow can hand what an allowed
script printed, or what an allowed call answered, to such a call as a param
(`${input.<step>}`). Look at the flows that use an allowed automation's
answer as you look at the automation.

**Several people behind one host** (`BUGDESK_TRUSTED_USER_HEADER`, see the
README): allowing from the page is refused. The page shows the exact line to
add under the table in `projects.toml` on the host.

**`BUGDESK_AUTOMATIONS=off`** in BugDesk's environment turns every automation
off on that machine: nothing runs, the page says so, and a flow that waits for
one stops.

## 3. The flow step: Run an automation

In Settings › Workflow, the step **Run an automation** (category Record) has:

- **Automation**: one of the project's;
- **Params**: names and values, each value a template over the record and
  earlier answers (`${record.title}`, `${input.<step>}`);
- **Wait for it**: off by default.

**Without waiting**, the run is not started while the flow runs. It starts
after the action has saved, so a cancelled or refused action starts nothing.
How it went is in Recent runs, and a failure is an alert. It runs on the
record the action ran on, so it cannot go in a flow whose *Convert to another
type* step deletes that record: let it wait instead, or keep the original.

**Waiting**, it runs when the flow reaches it, and the flow waits. A failure
(exit code not 0, an answer that is not 2xx, a timeout, not allowed here,
automations off) stops the action, and nothing is saved. What it printed (or
the answer's body) is its answer for later steps, `${input.<step>}`; when that
is a JSON object, each top-level field is `${input.<step>.<field>}`. The
**{ }** button lists them. Because it runs **before** the save, what it did
is done: if a later question is cancelled, or the save is refused, nothing is
saved but the script has still run (or the call was still sent). Ask your
questions before a waiting step where you can. A mass action does not offer
an action or a move whose flow waits for an automation, as it does not offer
one that converts.

```json
{ "id": "file", "type": "run-automation", "label": "Open a ticket",
  "config": { "automation": "ticket", "params": { "why": "${input.reason}" }, "wait": true } }
```

Here `ticket` is an automation that reads `${param.why}` (say, in its body),
and `reason` is an earlier question in the same flow.

The editor and the server both check the step: it must name an automation
the project has, param names start with a letter and use letters, digits,
`_` and `-`, each value is a well-formed template, and an `${input.<step>}`
names a step that is in the same flow.

At most four background runs go at once on a machine; the rest wait their
turn. Runs somebody waits for (a waiting step, Test run) have four more places of their own,
so they never wait behind a pile of background runs; one that cannot start
within 60 seconds is not started (*Not started: busy*). At most 100
background runs wait at a time; past that a run is not started, and that is
logged and alerted.

## 4. Triggers: when a record changes

A trigger runs an automation by itself when something happens to a record.
Triggers are listed under the automations in **Settings › Automations**
(**Add a trigger**, **Edit**, **Switch off**, and the cross to delete), and
saved with them, by the same Save, under `triggers` in
`.bugdesk/project.json`:

```json
"triggers": [
  { "id": "tell-qa", "event": "status-changed", "store": "bugs", "types": ["bug", "regression"],
    "to": "testing", "automation": "chat", "params": { "why": "${event.from} to ${event.to}" } },
  { "id": "new-story", "event": "created", "store": "backlog", "types": ["story"],
    "automation": "ticket", "external": true },
  { "id": "said", "event": "commented", "automation": "notify", "enabled": false }
]
```

| Key | Is |
|---|---|
| `id` | a-z, 0-9 and `-`, unique among the triggers |
| `event` | `created`, `status-changed`, `assignee-changed` or `commented` |
| `store` | `bugs` or `backlog`; left out (or `any`), both |
| `types` | a list of the store's types; left out (or `any`), every type |
| `from`, `to` | for `status-changed` only: a status, or a list; left out, any |
| `automation` | the id of the automation it runs |
| `params` | names and values, each a template over the record and the event (`${record.title}`, `${event.to}`) |
| `enabled` | `false` switches it off; it is then never fired, and stays listed |
| `external` | `true`: it also fires on a change BugDesk only reads from disk (below). Off by default |

The save checks them as it checks the automations, and refuses it with every
problem listed: an unknown event, a store the project does not have, a type
that is not in the store, a `from` or `to` status that none of the types has
(or on an event that is not a status change), an automation the project does
not have, a param that is not a well-formed template over the record and the
event. Taking away an automation a trigger still runs is refused too, and
so is a save in Settings › Record types that takes away a status or a type a
trigger names: the refusal names the trigger, and the save goes through once
the trigger is changed or removed.

A trigger left pointing at an automation the project no longer has (a merge
can do that: one branch removes the automation, another adds the trigger)
never runs. It is listed in Recent runs as *Failed*, with an alert, at most
once every 10 minutes per trigger, not on every change. Fix it in
Settings › Automations.

**What the run gets.** The event is in `${event.name}`, `${event.from}` and
`${event.to}`, in the variables `BUGDESK_EVENT`, `BUGDESK_EVENT_FROM`,
`BUGDESK_EVENT_TO` and `BUGDESK_TRIGGER`, and in the JSON on a script's input
(and an API call's default body) as `event`, `eventFrom`, `eventTo` and
`trigger`. What `from` and `to` hold:

| Event | `from` | `to` |
|---|---|---|
| `created` | empty | its status |
| `status-changed` | the status it had | the status it has now |
| `assignee-changed` | who it was assigned to (empty: nobody) | who it is assigned to now |
| `commented` | empty | who wrote the comment |

The record is the record as it is after the change.

**When they fire.** On a change BugDesk makes: the page, the API (an agent
going through it), a flow, a mass action, a convert (the new record is
created; the original may change status). BugDesk compares the record before
and after the write, and fires each matching trigger once, after the write
has succeeded, without making the save wait. The runs start once the whole
request is done: a convert whose original cannot be written takes the new
record back, and then nothing fires for it. One save that changes the
status and the assignee fires the triggers of both events. A retype that
renames the file is not a new record.

A convert that keeps the original writes a "Converted to …" comment on it, by
the person converting. That is a comment like any other, so a convert can
fire three kinds of trigger at once: `created` on the new record, and
`status-changed` and `commented` on the original. A `commented` trigger that
should only hear people can test `${event.to}`, the comment's author, in its
script.

A comment counts as new when there are more comments than before, or when the
last comment is another one than before (by someone else, or of a later
time): an edit that replaced a comment, or took one out and added another.
Changing the text of a comment that is already there is not a new comment,
and neither is taking out the last one.

A change to a record file that BugDesk only reads from disk — an agent or an
editor writing the file, a `git pull` — fires a trigger only when it says
`"external": true`: a pull of fifty records would otherwise fire fifty times.
The record is compared with what BugDesk last knew of it. Opening a project
fires nothing: what is on disk then is history, whatever changed while
BugDesk was not running. Deleting a record fires nothing.

**No loops.** A trigger's script may write a record back through the API —
and that write would fire triggers in turn. So a write to the API that names
its run, with the run's `BUGDESK_RUN_TOKEN` in the header
`X-BugDesk-Automation-Run`, fires no triggers. The token is a secret that
only the script is given; the run's id, which Recent runs shows to everybody,
does not count, nor does a made-up value. Only the token of a run BugDesk
started in the last 15 minutes counts, and only in the project the run was
for: a script that also saves records of another project on the same
server fires that project's triggers like anybody else. (An API automation cannot write to
BugDesk at all: section 7.) The 15 minutes count from when the script really
starts, not from when it was asked for, so a run that waited its turn behind
others is still covered.

A script that edits record FILES instead of calling the API is not covered
by the token: BugDesk sees an outside edit. So an outside edit made while a
run is going fires no triggers on the record that run is about (nor in the
few seconds before it started or after it ended), and fires no trigger that
runs the same automation, on any record of the project. "While" is judged
by the file's time or by when BugDesk saw the edit, whichever falls in the
run, not by when BugDesk got round to handling it: a file time can be off
(a copied file keeps its old time, a FAT drive rounds to 2 seconds, a
project under WSL on a Windows drive has another clock). That stops a
script that edits another record's file (a parent, a linked record) from
setting itself off through that record. A chain through two DIFFERENT
automations that edit each other's records by file is only stopped by the
rate limit below; write back through the API, with the header, to be safe.

The other side of this: while an automation is running, somebody else's
outside edit (a `git pull`, say) does not fire `external` triggers that run
that same automation, on any record. Those are listed in Recent runs as
*Skipped*, "skipped (loop guard)", at most once every 10 minutes per
trigger, without an alert. An edit of the record the run is about is the
script's own, most likely, and is not listed.

And whatever happens, a project starts at most 30 trigger runs a minute;
past that, each run is logged in Recent runs as *Skipped*, "skipped (rate
limit)", and not alerted. Only runs that really start count: a run that
was not started after all, because the machine already had too many waiting
(*Not started: busy*) or because it stopped being allowed while it waited,
gives its turn back.

**Allowing still holds.** A trigger whose automation is a script, or an API
call that must be allowed, runs only where it is allowed (section 2). Every
machine running BugDesk on the project fires its triggers for the changes it
makes, so a trigger that should run once, on one machine, is a script allowed
on that machine only. On every other machine it does not run, and that is
not a failure: it raises no alert, does not count toward the 30 a minute,
and is listed in Recent runs as *Not allowed* at most once every 10 minutes
per trigger, so nobody wonders why it never ran there. With
`BUGDESK_AUTOMATIONS=off` a trigger is not even listed.

Behind a host with several people, a trigger run is listed with the person
whose save set it off, and only they see what it printed. A run set off by an
outside edit belongs to nobody, and nobody sees what it printed.

```js
// scripts/on-change.mjs: a trigger's script writing back without firing triggers again
await fetch(`${process.env.TRACKER_URL}/api/bugs/42/comments`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'X-BugDesk-Automation-Run': process.env.BUGDESK_RUN_TOKEN },
  body: JSON.stringify({ author: 'build_bot', body: 'Build 1234 has the fix.' }),
});
```

(`TRACKER_URL` there is your own setting; BugDesk does not pass its address.
Do not name it `BUGDESK_…`: a script gets none of the `BUGDESK_` variables
BugDesk itself was started with, only the ones it sets for the run.)

## 5. Runs, tests and alerts

**Test run** on a card asks for a record (one you pick next, or none) and a
value for each `${param.…}` the automation reads, then really runs the saved
automation. Closing either question runs nothing. A test run that fails is
shown on its card, not raised as an alert. **Recent runs** lists this machine's runs: when, which automation,
the record, the outcome, how long it took and the start of the output. The
last 200 per project are kept in BugDesk's state folder (`BUGDESK_STATE`, by
default `server/state/automations/`), which is not in git: what ran here is
this machine's business. A run that fails without anybody waiting for it
raises an alert in the bottom panel's Alerts tab, with a toast that opens the
record or Settings › Automations. One a flow waited for is reported by the
action itself, once, and is not alerted again. A run turned off by
`BUGDESK_AUTOMATIONS=off` is logged but not alerted.

The answer to an API call that inserts a secret is not kept in Recent runs,
nor sent to the other open pages (*(not kept)*): it may hold what the secret
unlocked, an access token say, which BugDesk cannot recognise. The step or
Test run that waited for it still gets it. Behind a host with several people
(`BUGDESK_TRUSTED_USER_HEADER`), everyone sees that a run happened and how it
went, but only whoever started it sees what it said.

## 6. What a script receives

- **Arguments**: `args`, each filled in and passed as its own argument. No
  shell is involved, ever: a title like `"; rm -rf ~` or `$(whoami)` reaches
  the script as one argument, exactly as written. (Which is why `.cmd` and
  `.bat` files, which Windows hands to cmd, are refused: section 1.) A title
  that starts with `-` is still one argument, but a program that reads
  options may take it as one: put `--` before it.
- **Standard input**: one JSON document, then end of input:

  ```json
  {
    "automation": "notify-build",
    "event": "status-changed",
    "eventFrom": "open",
    "eventTo": "testing",
    "trigger": "tell-qa",
    "runId": "3f2a9c41b0d2",
    "project": "bugdesk",
    "store": "bugs",
    "ref": "BUG-0042",
    "record": { "id": 42, "title": "…", "status": "testing", "fields": {}, "comments": [] },
    "params": { "why": "…" }
  }
  ```

- **Environment**: the server's environment, without any variable whose name
  starts with `BUGDESK_` (the API secrets included: a script reads its own
  configuration), plus the variables below. Taking them out of its copy does
  not hide them from a script that looks: it runs as the same user, and can
  read BugDesk's own environment (section 7).

  | Variable | Is |
  |---|---|
  | `BUGDESK_PROJECT` | the project's name |
  | `BUGDESK_STORE` | `bugs` or `backlog` (empty with no record) |
  | `BUGDESK_REF` | the record's reference |
  | `BUGDESK_TYPE` | its type |
  | `BUGDESK_STATUS` | its status when the run started (for a step that does not wait, after the save) |
  | `BUGDESK_EVENT` | `flow`, `test` from Test run, or a trigger's event: `created`, `status-changed`, `assignee-changed`, `commented` |
  | `BUGDESK_EVENT_FROM`, `BUGDESK_EVENT_TO` | what a trigger's event changed (section 4); empty otherwise |
  | `BUGDESK_TRIGGER` | the id of the trigger that started it; empty otherwise |
  | `BUGDESK_RUN_ID` | this run's id, as the log shows it |
  | `BUGDESK_RUN_TOKEN` | this run's secret, for the `X-BugDesk-Automation-Run` header (section 4); never logged or shown |
  | `BUGDESK_AUTOMATION` | the automation's id |
  | `BUGDESK_PARAM_<NAME>` | each param, its name upper-cased, `-` as `_` |

- **Working folder**: the project's root (the folder its stores sit in).
  Not configurable.
- **Timeout**: the automation's (30 s by default, at most 300). Past it, the
  script and every process it started are killed.
- **Output**: up to 64 KiB of standard output and of standard error goes
  back to a step that waits for it; the rest is read and dropped. Recent runs
  keeps the first 2000 characters of each. Exit code 0 is success.

## 7. The security model, in one place

- The list is shared; the right to run a script, to send a secret, or to
  call this machine or its local network is per machine, bound to the exact
  command line (or address, headers and body), the project's folder and the
  project files it names, and kept outside git. It does not cover what those
  files load in turn (section 2).
- No shell; one argument per argument. `.cmd` and `.bat` files are refused,
  and so is a value inserted where a program reads code or what to run: `cmd`
  and other launchers, PowerShell before `-File`, an interpreter before its
  script file (section 1). A shell or an interpreter with no script file is
  refused, as it would read the record as code from its input; and a run
  whose inserted value starts with `-` is not started unless `--` comes
  before it. This knows the common programs only; it is a best effort behind
  the allowance, not instead of it.
- No inserted value chooses where an API call goes: none in the scheme, the
  host or the port, except one whole secret address; and API calls use no
  proxy, so the check on the local network is made on the real address.
- Secrets only from `BUGDESK_SECRET_*` variables, only into API calls, never
  logged: the server's log names the automation and the outcome, and every
  secret value — as it is, URL-encoded, and a secret address's host and path —
  is replaced by `[secret]` in what a run gives back (an error, the answer)
  before it is shown. The answer to a call with a secret is not kept in the
  run log at all. A connection error is said in plain words (*no such
  host*), never with the address. Scripts are not handed secrets: their
  environment has no `BUGDESK_*` variable but the run's own. They still run as
  the same user as BugDesk, though, so a script can read BugDesk's environment,
  secrets included (on Linux from `/proc/<pid>/environ`). Allow only scripts
  you trust, and run BugDesk as a user of its own if that matters. Redirects are
  not followed.
- BugDesk answers only to its own names: `localhost` and `*.localhost`, an IP
  address, this machine's name (and `<name>.local`), and any added in `BUGDESK_ALLOWED_HOSTS`
  (comma-separated; `*` for any). Every other name is refused (421), on every
  endpoint. This stops DNS rebinding: a web page that re-points its own name at
  your machine, so that its requests look like BugDesk's own page. (Behind a
  host's secret, `BUGDESK_HOST_SECRET`, the host decides, and this is not
  checked.)
- Every request that changes something — a record, the workflow, an
  automation, an allowance, a run — is refused when it comes from another
  site: when the browser says where it came from (`Sec-Fetch-Site`,
  `Origin`), it must be BugDesk's own page. The automation endpoints also
  want a JSON body. Without this, any web page you open could POST to the
  BugDesk on your machine — and, by changing a record's title or a flow, choose
  what a later run inserts.
- An API automation cannot call BugDesk itself: its requests carry a header
  those endpoints refuse, and a connection to BugDesk's own port on this
  machine is refused.
- `BUGDESK_AUTOMATIONS=off` stops everything on a machine.

## 8. Examples

### A node script that comments in another system

`scripts/notify-build.mjs` in the project:

```js
// Reads the run from stdin; argv[2] is the ref, argv[3] the reason.
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', async () => {
    const run = JSON.parse(input);
    const [ref, why] = process.argv.slice(2);
    console.log(JSON.stringify({ queued: true, ref, why, title: run.record?.title }));
});
```

The automation:

```json
{ "id": "notify-build", "label": "Tell the build box", "kind": "script",
  "command": "node", "args": ["scripts/notify-build.mjs", "${record.ref}", "${param.why}"] }
```

Allow it in Settings › Automations, then add a **Run an automation** step
with the id `notify` to an action, its param `why` = `${input.reason}` (an
earlier question with the id `reason`). With **Wait for it** on, a later
**Add a comment** can say `Queued: ${input.notify.queued}`: `notify` is the
step's id, `queued` a field of the JSON the script printed.

### A webhook

On the machine running BugDesk: `BUGDESK_SECRET_CHAT_HOOK=https://hooks.example.com/T000/B000/xyz`.

```json
{ "id": "chat", "label": "Post to chat", "kind": "http",
  "url": "${env.BUGDESK_SECRET_CHAT_HOOK}",
  "headers": { "Content-Type": "application/json" },
  "body": "{\"text\": \"${record.ref} ${record.title} is ${record.status}\"}" }
```

Or with a token in a header:

```json
{ "id": "ticket", "label": "Open a ticket", "kind": "http", "method": "POST",
  "url": "https://tickets.example.com/api/issues?source=${record.ref}",
  "headers": { "Authorization": "Bearer ${env.BUGDESK_SECRET_TICKETS_TOKEN}" } }
```

Both insert a secret, so each must be allowed in Settings › Automations on
every machine that runs it. With no body, it sends the record and the params
as JSON (a GET sends no body). If it answers
`{"key": "OPS-12"}` and the step waits, `${input.<step>.key}` is `OPS-12`.
