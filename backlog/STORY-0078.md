---
id: 78
type: story
title: "Automations: a flow step calls a script or an API, which runs on a machine only once allowed there"
status: review
parent: 17
phase:
assignee: norman
reporter: norman
due:
points: 8
subsystem: server, ui
labels: [automation, workflow, security]
links: [relates-to STORY-0079]
created: 2026-12-15
updated: 2026-12-16T00:10Z
---

## Description

norman, 2026-12-15: "we should add automation triggers (we call an external script with params or an api".

Decided by norman, 2026-12-15:
- Both a flow step and record events fire automations. This story covers the automations themselves and the flow step; STORY-0079 covers the events.
- **Scripts run on a machine only once someone there allows them.** The automations live in project.json, which is shared through git. Whether this machine may run a script is kept in projects.toml, which is not. Changing the command asks again. API calls run without asking, and their secrets come from environment variables, never from project.json.
- **Fire and forget by default, with an optional wait.** A step that waits fails the action on an error, and later steps can use what came back.

Changed in review, for security, and **confirmed by norman on 2026-12-16** (these tighten the decisions above):
- "API calls run without asking" now holds only for a call to an address on the internet that sends no secret. A call that inserts `${env.BUGDESK_SECRET_*}`, and a call to this machine or its local network (localhost, 10.x, 192.168.x, 169.254.x, a local name, or a name resolving there), must be allowed on each machine like a script.
- The allowance hash covers more than "its command and args": the project's folder, and the contents of the project files the command line names (found as the program finds them). Allowances made before this change show "changed" until allowed again.
- No inserted value may choose an API call's host or port.
- Alerts: a run that fails raises an alert only when nobody waited for it. A waited run's failure is reported by the action that waited, a Test run's on its card, and a run turned off by `BUGDESK_AUTOMATIONS=off` is logged but not alerted.

### Defining an automation (project.json `automations`)

Each automation has an `id`, a `label` and a `kind`:

- `script`: a `command` and its `args`. The args are templates, so `${record.ref}` and `${param.x}` are filled per run. The program is started directly, never through a shell, and each argument is passed as its own argument, so a value cannot inject a command. The run gets the record and the params as JSON on stdin, and as `BUGDESK_*` environment variables: project, store, ref, type, status, the event (STORY-0079), and the run id. It runs in the project's root, with a timeout (30 s by default, at most 300 s). Its output is kept up to 64 KiB.
- `http`: a `method`, a `url` (http or https only), `headers` and a `body`. Each is a template; the body is the record and the params as JSON when none is given. `${env.NAME}` is filled from the server's environment, but only for names starting `BUGDESK_SECRET_`, so a project file cannot send other secrets. It has the same timeout, and the response body is kept up to 64 KiB.

The server checks automations on save: ids unique, kinds known, templates well-formed, URL scheme allowed.

### Allowing a script on this machine

- The allowance is per project, in projects.toml: the automation id and a SHA-256 of what it runs (its command and args). If any of these change, the script is no longer allowed until someone allows it again.
- A script that is not allowed does not run. The run is logged as "not allowed on this machine", and an action that waits on it fails with that message and a way to the page where it can be allowed.
- The endpoints that change an allowance, edit automations or start a run refuse cross-site requests: the `Origin` or `Sec-Fetch-Site` must be BugDesk's own, and the body must be JSON. Without this, any web page the user opens could POST to the local server.
- With `BUGDESK_TRUSTED_USER_HEADER` in effect (several people behind one host), allowing from the UI is refused: allow in projects.toml on the host.
- `BUGDESK_AUTOMATIONS=off` in the environment turns every automation off on this machine.

### Settings › Automations (project)

A page to list, add, edit and delete automations, test one against a record you pick, and allow or disallow a script on this machine. It shows each script's command exactly as it will run, with plain words when it is not yet allowed or was changed since it was allowed. Recent runs show when, what, the record, the outcome, how long it took and the start of the output. Runs are logged under the state folder, which is not in git, and the last 200 are kept. A failed run raises an alert in the bottom panel.

### The flow step: Run an automation

A new step, **Run an automation** (`run-automation`, category Record), whose settings are:
- the automation;
- its params, each a template;
- **Wait for it**, off by default.

- **Without waiting**, the run starts only after the action has saved, so a cancelled action starts nothing.
- **Waiting**, it runs when the flow reaches it, through the server. A failure (exit code not 0, HTTP not 2xx, timeout, not allowed) stops the action and saves nothing. Its output is `${input.<step>}`, and a JSON output's top-level fields are `${input.<step>.<field>}`, for later steps.

The step is checked in the editor and on the server. It must name an existing automation, and its params must be well-formed templates.

## Acceptance criteria

- [x] Automations of both kinds can be defined in Settings › Automations and in project.json, and are checked on save.
- [x] A script runs only when allowed on this machine, with the exact command hashed. Changing it revokes the allowance, and `BUGDESK_AUTOMATIONS=off` stops every run.
- [x] No shell, and arguments are passed one by one. A record title containing `"; rm -rf ~` reaches the script as one harmless argument (tested).
- [x] `${env.X}` is filled only for `BUGDESK_SECRET_*` names (tested).
- [x] Cross-site requests to the automation endpoints are refused (tested with a foreign `Origin` and with `Sec-Fetch-Site: cross-site`), and a request for a host name that is not BugDesk's own is refused on every endpoint (DNS rebinding; tested with a foreign Host and a matching Origin).
- [x] The flow step works both ways: fire-and-forget after the save, and wait-with-output, where a failure stops the action.
- [x] Runs are logged and listed; a failure raises an alert. (A failure nobody waited for; a waited run or a Test run reports its own failure, and an `off` run is not alerted. See "Changed in review" above.)
- [x] docs/automations.md explains defining, allowing, the security model and the environment variables. There is a help topic, a README link, and the skills mention that BugDesk may run automations when a record changes through it.
- [x] Server tests run a real script (node) and a real HTTP call against a local listener started by the test.

## History

- 2026-12-15 · norman_agent · status: ready -> review

## Comments

### 2026-12-15T22:00Z · norman_agent

Implemented. Automations live under `automations` in project.json, as `{id, label, kind, timeout?}` plus `command`/`args` for a script and `method`/`url`/`headers`/`body` for an API call. Keys this version does not know (STORY-0079's triggers) are kept on save.

Server (server/Automations.cs, new):
- `Check` validates a save whole: id pattern and uniqueness, kind, a fixed command (a template there would let a record choose the program), well-formed `${scope.name}` templates (record/param in scripts, plus env in API calls), http/https only, headers BugDesk sets itself refused, timeout 1–300. POST /api/project/automations also refuses to remove an automation a flow step still runs.
- Allowance: projects.toml `[automations.<project>]` (tracker: `[tracker.automations]`), `<id> = 'sha256:…'` over a canonical JSON of `{command, args}` as written. ProjectsFile.Allow/Disallow are line edits that keep comments. States: allowed / not-allowed / changed. Allow takes the hash the page showed and refuses (409) when the command changed underneath.
- Scripts: ProcessStartInfo with UseShellExecute=false and ArgumentList (one entry per argument), stdin JSON `{automation, event, runId, project, store, ref, record, params}`, cwd = the project root (Store.GitHome, not configurable), every inherited `BUGDESK_*` variable removed (so `BUGDESK_SECRET_*` never reaches a script), then BUGDESK_PROJECT/STORE/REF/TYPE/STATUS/EVENT/RUN_ID/AUTOMATION and BUGDESK_PARAM_<NAME>. A command with a folder in it is resolved from the project root; a bare name from PATH (docs say .cmd/.ps1 need their interpreter). Timeout kills the whole process tree; stdout and stderr are each kept to 64 KiB and drained past that.
- API calls: one HttpClient, per-run timeout, values URL-escaped in the address (a secret inserted whole, so a secret webhook URL works), JSON-escaped in a body that starts with `{`/`[`, CR/LF stripped from headers, body defaults to the record + params as JSON, 2xx = success, response kept to 64 KiB. `${env.NAME}` only for `BUGDESK_SECRET_*`, checked on save and again at run (a hand edit). Logging names the automation and outcome only, never URL, headers or values.
- Cross-site guard (`Automations.CrossSite`) on POST /api/project/automations, /api/automations/{id}/allow, /disallow and /api/automations/run: refuses Sec-Fetch-Site other than same-origin/none, an Origin whose host:port is not the request's Host (X-Forwarded-Host too in host-secret mode), a body that is not application/json, and any request carrying X-BugDesk-Automation, the header every BugDesk API call sends. A ConnectCallback also refuses an API automation connecting to BugDesk's own port on this machine, so a project file cannot point a webhook at the allow endpoint.
- BUGDESK_TRUSTED_USER_HEADER: allow and disallow answer 409 with the table to edit on the host; GET /api/automations returns the exact line. BUGDESK_AUTOMATIONS=off: every run is logged as `off` and refused.
- Runs: AutomationLog keeps the last 200 per store under `<state>/automations/` (2000 chars of output each); GET /api/automations/runs lists them newest first. Every run is announced as an `automation` event.
- Flow step: RecordWorkflow knows `run-automation` (automation named, params a name→template map over record/input, wait a boolean); Automations.MissingInSteps walks every graph in a workflow so POST /api/project/workflow refuses a step naming an automation the project lacks. /api/config carries `automations` for the editor.

UI:
- ui/js/ticketdesk/automation_runs.js (new): the list, runAutomationNow (wait), startAutomationRuns (no wait), outputInputs (`${input.<step>}` and `${input.<step>.<field>}` for a JSON object's top-level fields), and the error a failed wait stops the action with (with a toast leading to Settings › Automations when not allowed).
- workflow.js: the step in stepTypes (automation picker, key-value Params, Wait for it), checkFlow (unknown automation, param names, unclosed or wrong-scope templates, references in params), runFlow (waiting: runs and throws on failure, so planMove makes no patch; not waiting: collected in `automations`) and planMove (patch.automations). data.js patchBug and backlog_data.js patchItem strip `automations`, save, and start the runs only after the save worked; an action that does nothing else saves nothing and still starts them. workflow_editor.js lists a waited step's output in { } and summarises the step.
- Settings › Automations (automations_page.js, new; registered in core/settings.js; ui/css/automations.css): add/edit/remove scripts and API calls, each script's exact command line with its state in words and Allow on this machine / Disallow, the host line in trusted-user mode, an off banner, Test run against a record from the record picker, a Triggers section left for STORY-0079, and Recent runs (refreshed on each `automation` event).
- live.js turns a failed `automation` event (not `off`) into alerts.js raiseAutomationFailure: an entry in the Alerts tab and a toast with Open and Automations.

Docs: docs/automations.md (new), help topic "Automations" and a step row in "Workflows" (help_service.js), docs/howto-workflows.md step table, README "Record types and workflows" link, skills/bugs and skills/backlog SKILL.md.

Tests: scripts/test-server-automations.mjs (new, in `npm run test:server`, 27 tests on the real server): save checks; not allowed until allowed; allow writes the hash and keeps the file's comments; a stale hash is refused; a real node script gets a title with `"; rm -rf ~ $(whoami)` and backticks, and params with shell syntax, as single argv entries, byte for byte; the BUGDESK_* variables, cwd and no secrets in the script's env; a backlog record; changing the args revokes; exit code and stderr; timeout kill; 64 KiB cap; disallow; a real HTTP call to a listener started by the test (escaped query, JSON body, bearer secret, never logged); default JSON body; non-2xx fails; `${env.OTHER_SECRET}` refused at run with nothing sent; an API automation cannot call BugDesk; foreign Origin, Sec-Fetch-Site cross-site and same-site, text/plain and the marker header refused, own Origin let through; workflow step check and removal refusal; fire-and-forget lands in the log; the `automation` event for a failure; the log keeps 200; restarted with BUGDESK_AUTOMATIONS=off nothing runs; restarted with BUGDESK_TRUSTED_USER_HEADER allowing is refused while projects.toml still counts. scripts/test-dom.mjs "Automations" (7 tests): the catalogue entry, checkFlow, planMove without waiting (queued, nothing run), waiting (output and JSON fields in a later comment), a failed wait throws with no patch, the patch functions save first then start runs (and an automation-only action writes nothing), and the Settings page (exact command, states, recent runs, Allow sends the shown hash). The Settings sidebar test now lists Automations.

Follow-up, not done here: the other endpoints that change records or project.json (POST /api/bugs/…, /api/backlog/…, /api/project/workflow, /api/projects and the rest) have no cross-site check yet; any page the user opens could still POST to them. The same `Automations.CrossSite` helper could guard them once the tracker, embed and host proxies are checked against it. Also, a not-waiting run after a convert that deleted the original reports "no such record".

### 2026-12-15T22:00Z · norman_agent

Review round 1, fixed:
- DNS rebinding: new server/HostNames.cs and a middleware in Program.cs (every request, before routing) answer only to localhost/*.localhost, an IP address, this machine's own names and BUGDESK_ALLOWED_HOSTS; anything else gets 421. Not checked behind BUGDESK_HOST_SECRET (the host's proxy alone gets in). This also closes the "the other endpoints have no cross-site check" gap for rebinding, though not for a plain cross-site form POST.
- .cmd/.bat: `Automations.CommandProblem` refuses a .cmd/.bat command, cmd/cmd.exe with an inserted value, and a value inserted into code after -c, /c, /k, -e, --eval, -Command, -EncodedCommand (for PowerShell, anything after -Command), on save and again before each run. A bare command is now resolved on PATH by BugDesk itself (not the server's own or current folder, where a committed node.exe could stand in).
- The allowance hash now also covers the project folder and the contents of every project file the command line names (the command when it is a path, each untemplated argument that is a file in the project); GET /api/automations lists them as `files`, and the card says what allowing covers and what it does not (files those load in turn). A folder in the hash means a project removed and re-added under the same name, or another repo under it, does not inherit allowances; RemoveProject also deletes the `[automations.<name>]` table, and allowance keys compare without case.
- API calls that insert `${env.BUGDESK_SECRET_*}` must be allowed per machine, hashed over method, url, headers and body. Redirects are no longer followed (a 3xx fails, and says so). Every secret value inserted is replaced by `[secret]` in the error, output and errors before the log, the event and the answer; connection errors are plain words ("no such host"), never .NET's message with host:port.
- Allow needs `hash` (400 without it).
- stdin is written on its own task after the timeout starts, so a script that never reads a large input is still killed at its timeout.
- At most 4 runs at once per server (Automations.MaxConcurrentRuns); the rest wait.
- AutomationLog writes to a .tmp and moves it over the log.
- The server checks `${input.<id>}` in step params names a step in the same flow.
- `${record.a.b}` walks into the record (object key, list index).
- A waited or test run that fails is no longer also raised as an alert (live.js); the not-allowed message no longer repeats the label.
- Mass actions leave out an action or move whose flow waits for an automation (workflow.js waitsForAutomation); the step hint, runFlow's doc and the docs say a waited run is not undone by a later cancel or a refused save.
- Test run asks first (a record or none, and a value per `${param.…}`), and closing the record picker runs nothing.
- Docs: docs/automations.md sections 1, 2, 3, 4, 5, 6, 7 corrected (.cmd/.bat refused, `--` before values for option-reading programs, what the allowance covers and does not, secrets allowance, step id `notify` in the example, the section 3 example's param used), help topic, README (host names), Settings description.

Files: server/Automations.cs, server/HostNames.cs (new), server/Program.cs, server/ProjectsFile.cs, server/RecordWorkflow.cs (one call), ui/js/ticketdesk/automations_page.js, ui/js/ticketdesk/live.js, ui/js/ticketdesk/workflow.js, ui/js/ticketdesk/mass_actions.js, ui/css/automations.css, ui/js/core/settings.js (one description string), ui/js/help/help_service.js, docs/automations.md, README.md, scripts/test-server-automations.mjs, scripts/test-dom.mjs.

Tests: test-server-automations.mjs now 38 (new: DNS rebinding with a foreign Host and matching Origin on five endpoints plus own names still served; .cmd/.bat/cmd/-e/-Command refused on save and safe forms accepted; a hand-edited .cmd refused at run with an injection title and no file created; allow without hash 400; editing the script file makes it "changed"; dotted record templates; a script that never reads 180 KB of input stopped at its 1 s timeout; an API call with a secret not run until allowed and "changed" when its url changes; a secret in the host name and an API that echoes the secret both come back as [secret], not in the log; a redirect is not followed; `${input.nope}` refused). test-dom.mjs: mass actions leave out a waiting flow, Test run's param names, the not-allowed wording.

### 2026-12-15T22:00Z · norman_agent

Review round 2, fixed:
- A value becoming code (`Automations.CommandProblem`, rewritten): cmd and launchers (env, sudo, nohup, timeout, xargs, npx, npm, pnpm, yarn, uv, make, wsl, ssh, start, conhost, runas, mshta, rundll32 …) refuse any inserted value; PowerShell/pwsh refuse one anywhere before `-File <file>` (a bare argument, `-Command`, `-c`, `-co`, `-Command:…` are all code); interpreters (node, python*, bash, sh, zsh, ruby, perl, php, deno, bun, awk, sed, osascript, java …) refuse one at or before their script — the first argument that is not an option or an option's value — so `-p`, `--print`, `--eval=…`, `-lc`, `-Ic`, `-r ./x.js ${…}` and `deno eval` are refused, while `bash -c 'echo "$1"' _ ${…}` and `pwsh -File x.ps1 ${…}` pass. Unknown programs keep the option check, now with -p, --print, -r and the `--opt=`/`-opt:` forms. Docs, help and the page say it is a best effort.
- Pinned files (`PinnedFiles`, `ResolvePath`): on Windows a path command with no ending is resolved to the .exe/.com that starts, which is both run and pinned; extensionless script arguments pin the file with a script ending, a folder pins index.js/package.json and its main/__main__.py/__init__.py, `python -m a.b` pins a/b, and `--opt=path` values are pinned.
- API host: `UrlProblem` refuses any template in the scheme/host/port, except one whole leading `${env.BUGDESK_SECRET_…}` followed by `/`, `?`, `#` or nothing; checked on save and before each call.
- Cross-site: a middleware in Program.cs applies `Automations.CrossSite` (Sec-Fetch-Site, Origin) to every non-GET request; the automation endpoints still also require a JSON body. The round 1 follow-up note is done.
- Local network: an API call to this machine or its local network (`ReachesLocal`: private, loopback, link-local, CGNAT, ULA addresses, localhost, one-word and .local/.lan/.internal/.home/.corp names, or a name resolving there) needs allowing; the connection itself is checked on the address it connects to, with a separate HttpClient for allowed calls so a pooled connection is never shared.
- Queue: waited runs have their own 4 slots and wait at most 60 s ("busy"); at most 100 background runs wait, past that a run is logged as "busy" and alerted; AllowState is checked again after the slot is taken, just before start.
- Output: the answer to an API call that inserts a secret is not kept in the log or the event (`outputHidden`), the waiting caller still gets it; behind BUGDESK_TRUSTED_USER_HEADER the event carries no output and GET runs shows output only to whoever started the run (`by`).
- Scrub: a secret is also replaced URL-encoded, and a secret address's host, authority and path.
- Host names: `<machine>.local` is answered; the 421 log line names BUGDESK_ALLOWED_HOSTS; README has an upgrade note.
- projects.toml: allowance tables are found without case (and the Model's allowance map kept its case-insensitive comparer, which it had lost); RemoveProject removes only the comment line BugDesk writes, not a person's comment above it; every write now forces a re-read (a disallow then allow of the same line could be missed by the stamp+length cache).
- Docs (docs/automations.md §1, §2, §3, §4, §6, §7), help topic, Settings page text: GET sends no body, Transfer-Encoding/Connection listed, the host-secret clause, what needs allowing, the queue, what output is kept.

Not done, needs norman: the Description's "Decided by norman" bullets are left as he made them; the "Changed in review" list above says where the implementation goes further (secret and local-network API calls need allowing; the hash covers the folder and named files; alerts only for runs nobody waited for). Also open: an allowed script's output, or an allowed call's answer, can still be handed by a flow (`${input.<step>}`) to an API call on the internet that needs no allowance. Closing that fully means every API call needs allowing, which reverses "API calls run without asking", so it is his call; docs/automations.md §2 says so for now.

Files: server/Automations.cs, server/Program.cs, server/HostNames.cs, server/ProjectsFile.cs, ui/js/ticketdesk/automations_page.js, ui/js/help/help_service.js, docs/automations.md, README.md, scripts/test-server-automations.mjs.

Tests: test-server-automations.mjs now 45: 14 more forms refused on save (node -p/--print/--eval=/-r, bash -lc, python -Ic, powershell bare/-co/-Command:, wsl, env, deno eval, php -r) and 4 host/port templates; 5 safe forms accepted; `node -p ${record.title}` hand-edited and allowed is refused at run with no file created; pinning of extensionless, --require=, -m and folder/package.json main (and a change to main makes it "changed"); Windows: `scripts/run` pins run.exe and swapping it makes it "changed"; a local API call needs allowing, an internet one does not; whole secret addresses scrubbed (host and path echoed back come out as [secret]); the answer of a secret call not kept in the log; a cross-site text/plain POST to /api/bugs/1 and /api/project/workflow refused; a waited run not queued behind 8 background runs; a hand-written `[automations.Demo]` table reused; RemoveProject keeps a person's comment; behind a host, another user sees no output. npm test and npm run test:server pass.

### 2026-12-15T22:00Z · norman_agent

Review round 3, fixed:
- API host (critical): `UrlProblem` no longer looks for the first `/`. It reads the address the way .NET will, three times: with every value left out (the fixed text before the first `${`), and with two different stand-ins for the values; the scheme, host, port and user must be the same in all three. `http:/\${record.title}/hook`, `http:/${…}`, `https:\\${…}` and `https://example.com${…}` are refused on save. Before each call the address as it will be sent is compared with the address with its values left out, and the call is refused if the place differs. `ReachesLocalAsync` reads the host the same way.
- A value read as an option: sed is no longer an interpreter. At run time (`OptionFromValue`), a run is refused when an inserted value makes an argument start with `-`, unless a literal `--` comes before it. This covers sed's `--expression=1e`, node's `--eval=`, git, curl and pip, wherever the value sits. Arguments that start with `-` as written (`--name=${…}`) are fine.
- node `--title x`: a long option the check does not know, written without `=`, may take the next argument as its value. So the script may be one argument further on, and a value there is refused (there is a list of known no-value options, and `--no-*`).
- No proxy: both HttpClients set `UseProxy = false`, so the local-network check sees the address the call really connects to. The docs say that API calls to the internet fail on a network reachable only through a proxy.
- Host-secret writes: the README host checklist says to keep `Host` or set `X-Forwarded-Host`. test-server-host-secret.mjs: Origin = X-Forwarded-Host passes, a foreign Origin is refused, and a missing X-Forwarded-Host is refused.
- `.` and `..` as a value in the address are refused (`UrlValue`); .NET collapses them even as `%2E%2E`.
- DNS lookups: `NeedsAllowanceAsync` / `ReachesLocalAsync` are async, run in parallel for GET /api/automations, and are computed once per run and passed to both `Refusal()` checks and `MayReachLocal`. A failed lookup is cached for 10 s, a found one for 1 min.
- PowerShell: only known switches (`-NoProfile`, `-NonInteractive` …) and options with a value (`-ExecutionPolicy X` …) may come before `-File`. Anything else (`-Command`, `-c`, a bare word) starts the code, so a value anywhere after it is refused. `-NoExit`, `-Command -` and `-File -` are refused too.
- Stdin as code: the per-program rules now run even when nothing is inserted. An interpreter or shell with no script file, a script of `-`, a shell's `-s`/`-i`, `python -i`, `node -i`, `php -a`, `perl -d`, `cmd` without `/c`, and PowerShell with no `-File` or `-Command` are refused, because they would read the run's JSON (the record) as code. `-v`/`--version`/`-h` with no script is allowed.
- `python -m a.b.c` also pins `a/__init__.py` and `a/b/__init__.py`. A project file whose name starts with `..` is pinned (only `..` as a whole folder name is outside).
- busybox, dotnet, go, cargo, docker, podman, open, xdg-open, pkexec and systemd-run are launchers. Program names lose `.exe`/`.com` and a trailing version, so `node20`, `php8.2`, `python3.12` and `lua5.4` get their interpreter's rules.
- perl: a value after the script is refused with `-n`, `-p` or `-i` (also in a cluster such as `-lne`), because perl opens such arguments with the old two-argument open.
- cmd's refusal no longer suggests BUGDESK_PARAM_ or stdin.
- Settings › Automations: an API call's card shows its header lines and body as written, and the secrets it inserts and where ("BUGDESK_SECRET_TOKEN in the header Authorization"). An unsaved API call says "Save first" instead of claiming it needs no allowing. A local call with no secret gets its own sentence about what allowing covers.
- Docs and help: 64 KiB goes back to a step that waits, and Recent runs keeps 2000 characters. BUGDESK_AUTOMATION is in the help's list. The stdin, `-`, `--`, PowerShell, perl, proxy and address rules are described.

Files: server/Automations.cs, server/Program.cs, ui/js/ticketdesk/automations_page.js, ui/css/automations.css, ui/js/help/help_service.js, docs/automations.md, README.md, scripts/test-server-automations.mjs, scripts/test-server-host-secret.mjs, scripts/test-dom.mjs.

Tests: test-server-automations.mjs now has 50 tests:
- 22 more refused forms on save: four address forms, node --title, busybox, perl -ne, node20, php8.2, go run, two PowerShell forms with code before -File, bash with no args, bash -s, python -, cmd /q, pwsh with no -File, pwsh -Command -.
- 6 more accepted forms.
- Run-time refusals: a `-`-leading title is refused and the same title after `--` arrives intact; node --title, bash with no script, and the real Git sed with `--expression=1e` are refused, with no file created; `http:/\` and `..` in a path are refused, with nothing sent.
- Pinning: `tools/__init__.py` is pinned, and changing it gives "changed"; `..dots.mjs` is pinned.
- Busy: 4 slow background runs, then 110 quick ones, give exactly 10 "busy" entries, a `busy` event with waited=false (which raises the alert), and the other 100 still run.
- Proxy: a server started with HTTP(S)_PROXY pointing at a listener gets "no such host" for an unresolvable name, not "local network", and the allowed local call goes direct, with nothing reaching the proxy.

test-server-host-secret.mjs: the forwarded-host write test. test-dom.mjs: the API call card (headers, body, secrets, the local-call sentence, "Save first" for an unsaved call), and Recent runs showing "Not started: busy" and "(not kept)".

Still needs norman, not changed here: (a) the four "Changed in review" bullets in the Description (secret and local-network API calls need allowing; the hash covers the folder and named files; no value in the host; alerts only for runs nobody waited for) are not yet folded into "Decided by norman"; (b) a flow can still pass an allowed run's output (`${input.<step>}`) to an internet API call that needs no allowance. Closing (b) fully means every API call needs allowing, or a flow check that refuses that path. Both are his decision. The record stays in review.

### 2026-12-15T22:00Z · norman_agent

Final review, with STORY-0077. A "Run an automation" step that does not wait starts after the save, on the record the flow ran on; a "Convert to another type" step set to delete the original left it nothing to run on, so the bridge refused the start (no such record), nothing went into Recent runs and no alert came. Such a flow is now refused where it is written: workflow.js checkFlow points at the step (`runs_on_deleted`, "Let it wait, or keep the original"), and the bridge's RecordWorkflow.CheckFlow refuses the save. A waited run is fine: it goes before the save, on the original. A non-waiting run the bridge refuses for any other reason now shows a warning toast as well as the console line (automation_runs.js startAutomationRuns), since the bridge logs nothing for a run it never started.

Docs: automations.md (section 3: the convert pairing, and four background runs plus four more for waited ones, not four in all; section 4: the write-back example uses `TRACKER_URL`, because a script gets none of the `BUGDESK_` variables the server was started with), howto-workflows.md (`run-automation` in the project.json step reference; the mass-action exclusions), the help's step section.

Files: server/RecordWorkflow.cs, ui/js/ticketdesk/workflow.js, ui/js/ticketdesk/automation_runs.js, ui/js/help/help_service.js, docs/automations.md, docs/howto-workflows.md, scripts/test-dom.mjs, scripts/test-server-automations.mjs.

Tests: test-dom.mjs "a run that does not wait cannot go with a Convert step that deletes the record it would run on" (refused without waiting; fine waiting or with keep); test-server-automations.mjs: the workflow save with that pairing is refused with 400. The two decisions above are still norman's.

### 2026-12-15T23:30Z · norman_agent

Review round, fixed:

- On Windows, `bash` on a normal PATH is C:\Windows\System32\bash.exe, WSL's launcher, which hands the command line to a Linux shell: `$(…)` in a record's title passed after the script ran inside WSL. A `bash` or `sh` in the Windows folder now counts as `wsl`, so an inserted value is refused, on save for a full path and before each run on the path PATH found. The docs and the page say so, and suggest the full path to Git's bash.exe.
- The Allow card drew its "what it runs" from project.json as written, while the server trimmed the kind: `"kind": " http"` showed a Script card and allowed an API call that sends a secret. The server now reads a kind only when it is exactly script or http (a save writes it back trimmed), and the page builds a saved card from what the server read (kind, method, address, headers, body, now in the payload).
- A Content-Type header holding a secret that did not parse put the secret in the run's error. It is now checked with TryParse and fails in plain words, and any exception from an API call is scrubbed of secrets before it is shown.
- Docs: a batch file run with `cmd /c` must not expand any BUGDESK_* variable that holds record text (EVENT_FROM, EVENT_TO, STATUS, TYPE, PARAM_*), not only the params; the page's "No shell" says so too. "Scripts never see secrets" now says what is true: they are not handed them, but they run as the same user and can read BugDesk's environment.
- For norman (decision a, what the hash covers; no behaviour change): `npm run x`, `yarn x`, `make x` and `dotnet run` name no file, so package.json's scripts, the Makefile or the .csproj are not pinned. The page's covers text and the docs now name these files; pinning them is yours to decide.

Files: server/Automations.cs, server/Program.cs (AutomationsPayload), ui/js/ticketdesk/automations_page.js, docs/automations.md, scripts/test-server-automations.mjs, scripts/test-dom.mjs.

Tests: test-server-automations.mjs "Windows: the bash in the Windows folder is WSL's launcher, so a value inserted for it is refused", "a kind with spaces round it is not read, so the page cannot show a script where an API call runs", "a Content-Type that does not parse fails the call without quoting a secret"; test-dom.mjs's Automations card test now has a card written as a script that the server reads as an API call, and checks the card shows the API call and its secret.

### 2026-12-16T00:10Z · norman_agent

norman kept the four "Changed in review" rules (2026-12-16), so they now stand as decided. Still open as a known gap, described in docs/automations.md §2: a flow can pass an allowed run's output (`${input.<step>}`) to an internet API call that needs no allowance. Also since round 3: a `bash` or `sh` found as a WSL app alias under `%LOCALAPPDATA%\Microsoft\WindowsApps` counts as `wsl` too, like the one in the Windows folder.
