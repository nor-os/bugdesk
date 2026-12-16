using System.Collections.Concurrent;
using System.Text.Json.Nodes;

/// <summary>
/// A project's TRIGGERS (STORY-0079): run one of its automations (Automations.cs)
/// on its own when something happens to a record — it is created, its status or
/// its assignee changes, or somebody comments. Defined under <c>triggers</c> in
/// the committed <c>.bugdesk/project.json</c>, beside the automations, and saved
/// with them from Settings › Automations. docs/automations.md is the
/// person-facing account.
///
/// <code>
/// "triggers": [
///   { "id": "tell-qa", "event": "status-changed", "store": "bugs", "types": ["bug"],
///     "to": "testing", "automation": "chat", "params": { "why": "${event.from} to ${event.to}" },
///     "enabled": true, "external": false }
/// ]
/// </code>
///
/// <para>
/// WHERE THE EVENTS COME FROM is <see cref="RecordEvents"/>: every record write
/// BugDesk makes passes through Store.WriteRecord, which knows the file before
/// and after, and every outside edit through the watcher. This class only says
/// what a trigger is, checks a save, and decides which triggers an event
/// matches; Program.cs runs them.
/// </para>
///
/// <para>
/// WHY THERE IS A LOOP GUARD AND A RATE LIMIT. A trigger's script may itself
/// write a record through the API (that is often its point), and that write
/// would fire triggers again: two of them could set each other off for ever. So
/// a write that names a real, recent run (<c>X-BugDesk-Automation-Run</c>,
/// the run's secret <c>BUGDESK_RUN_TOKEN</c>) fires nothing. And whatever else goes wrong
/// — an agent that rewrites every record, a mass action over hundreds — no
/// project fires more than <see cref="PerMinute"/> trigger runs a minute; the
/// rest are logged as skipped, so somebody can see what did not happen.
/// </para>
/// </summary>
static class Triggers
{
    public static readonly string[] Events = { "created", "status-changed", "assignee-changed", "commented" };
    /// <summary>What a trigger's params may insert: the record, and the event.</summary>
    public static readonly string[] ParamScopes = { "record", "event" };
    /// <summary>The names <c>${event.…}</c> knows.</summary>
    public static readonly string[] EventNames = { "name", "from", "to", "trigger" };
    /// <summary>Trigger runs a project may start in a minute.</summary>
    public const int PerMinute = 30;
    /// <summary>How long a run's id still switches triggers off for the writes it
    /// makes: its longest timeout, and room for a script that writes as it ends.</summary>
    static readonly TimeSpan RunLife = TimeSpan.FromMinutes(15);

    public sealed record Def(
        string Id, string Event, string? Store, IReadOnlyList<string>? Types,
        IReadOnlyList<string> From, IReadOnlyList<string> To,
        string Automation, IReadOnlyList<KeyValuePair<string, string>> Params, bool Enabled, bool External);

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";

    /// <summary>A string or a list of strings, as a list; "any" or nothing is empty.</summary>
    static List<string> Words(JsonNode? n) => n switch
    {
        JsonArray a => a.Select(x => Str(x).Trim()).Where(x => x.Length > 0).ToList(),
        JsonValue v when v.TryGetValue<string>(out var s) && s.Trim().Length > 0 && s.Trim() != "any" => new List<string> { s.Trim() },
        _ => new List<string>(),
    };

    static bool Flag(JsonNode? n, bool otherwise) => n is JsonValue v && v.TryGetValue<bool>(out var b) ? b : otherwise;

    /// <summary>The triggers as the file holds them. One that does not read is
    /// left out, and so never fires; a save refuses it (<see cref="Check"/>).</summary>
    public static List<Def> List(JsonNode? node)
    {
        var list = new List<Def>();
        if (node is not JsonArray arr) return list;
        foreach (var n in arr)
        {
            if (n is not JsonObject o) continue;
            var id = Str(o["id"]).Trim();
            var ev = Str(o["event"]).Trim();
            var automation = Str(o["automation"]).Trim();
            if (id.Length == 0 || !Events.Contains(ev) || automation.Length == 0) continue;
            var store = Str(o["store"]).Trim();
            var types = Words(o["types"]);
            var parameters = (o["params"] as JsonObject)?.Select(kv => new KeyValuePair<string, string>(kv.Key, Str(kv.Value))).ToList()
                             ?? new List<KeyValuePair<string, string>>();
            list.Add(new Def(id, ev, store is "" or "any" ? null : store, types.Count == 0 ? null : types,
                Words(o["from"]), Words(o["to"]), automation, parameters, Flag(o["enabled"], true), Flag(o["external"], false)));
        }
        return list;
    }

    /// <summary>Does this trigger fire on this event of this record? A null
    /// <paramref name="type"/> passes any type: asked before the record is read,
    /// so a change no trigger could want costs no read.</summary>
    public static bool Matches(Def t, string store, string? type, string ev, string from, string to) =>
        t.Enabled && t.Event == ev
        && (t.Store is null || t.Store == store)
        && (type is null || t.Types is null || t.Types.Contains(type))
        && (ev != "status-changed" || ((t.From.Count == 0 || t.From.Contains(from)) && (t.To.Count == 0 || t.To.Contains(to))));

    /// <summary>
    /// Check the triggers a save brings, against the record types and the
    /// automations the save leaves, and return them cleaned (trimmed, "any"
    /// written as nothing). Every problem is listed; any refuses the save.
    /// </summary>
    public static (JsonArray Clean, List<string> Problems) Check(JsonArray list, RecordTypes types, bool hasBugs, bool hasBacklog,
                                                               ISet<string> automationIds)
    {
        var problems = new List<string>();
        var clean = new JsonArray();
        var ids = new HashSet<string>();
        var stores = new List<string>();
        if (hasBugs) stores.Add("bugs");
        if (hasBacklog) stores.Add("backlog");
        for (var i = 0; i < list.Count; i++)
        {
            if (list[i] is not JsonObject o) { problems.Add($"trigger {i + 1} is not an object."); continue; }
            var copy = (JsonObject)o.DeepClone();
            var id = Str(o["id"]).Trim();
            var name = id.Length > 0 ? $"the trigger '{id}'" : $"trigger {i + 1}";
            if (!Automations.IdPattern.IsMatch(id))
                problems.Add($"{name}: the id '{id}' must start with a letter or digit and use only a-z, 0-9 and -.");
            else if (!ids.Add(id)) problems.Add($"two triggers have the id '{id}'.");
            copy["id"] = id;

            var ev = Str(o["event"]).Trim();
            if (!Events.Contains(ev)) problems.Add($"{name}: the event is one of {string.Join(", ", Events)}, not '{ev}'.");
            copy["event"] = ev;

            var store = Str(o["store"]).Trim();
            if (o["store"] is JsonNode sn && (sn is not JsonValue || !((JsonValue)sn).TryGetValue<string>(out _)))
                problems.Add($"{name}: the store is bugs, backlog or any.");
            if (store is "" or "any") { copy.Remove("store"); store = ""; }
            else if (store is not ("bugs" or "backlog")) problems.Add($"{name}: the store is bugs, backlog or any, not '{store}'.");
            else if (!stores.Contains(store)) problems.Add($"{name}: this project has no {(store == "bugs" ? "bug store" : "backlog")}.");
            else copy["store"] = store;
            var inStores = store.Length > 0 ? new List<string> { store } : stores;

            var typeNames = Words(o["types"]);
            if (o["types"] is JsonNode tn && tn is not JsonArray && !(tn is JsonValue tv && tv.TryGetValue<string>(out _)))
                problems.Add($"{name}: the types are a list, or any.");
            var known = inStores.SelectMany(types.TypesOf).ToList();
            foreach (var t in typeNames)
                if (!known.Any(k => k.Name == t))
                    problems.Add($"{name}: there is no type '{t}' in {(store.Length > 0 ? $"the {store}" : "this project")}.");
            if (typeNames.Count == 0) copy.Remove("types");
            else copy["types"] = new JsonArray(typeNames.Select(t => (JsonNode?)t).ToArray());
            var chosen = typeNames.Count == 0 ? known : known.Where(k => typeNames.Contains(k.Name)).ToList();

            foreach (var side in new[] { "from", "to" })
            {
                if (o[side] is null) continue;
                var statuses = Words(o[side]);
                if (statuses.Count == 0) { copy.Remove(side); continue; }
                if (ev != "status-changed")
                {
                    problems.Add($"{name}: '{side}' is only for a status change.");
                    continue;
                }
                foreach (var st in statuses)
                    if (!chosen.Any(k => k.Allows(st)))
                        problems.Add($"{name}: no {(typeNames.Count > 0 ? string.Join(" or ", typeNames) : "record here")} has the status '{st}'.");
                copy[side] = statuses.Count == 1 ? statuses[0] : new JsonArray(statuses.Select(s => (JsonNode?)s).ToArray());
            }

            var automation = Str(o["automation"]).Trim();
            if (automation.Length == 0) problems.Add($"{name}: say which automation it runs.");
            else if (!automationIds.Contains(automation)) problems.Add($"{name} runs the automation '{automation}', which this project does not have.");
            copy["automation"] = automation;

            if (o["params"] is JsonNode pn)
            {
                if (pn is not JsonObject map) problems.Add($"{name}: its params are names and values.");
                else
                    foreach (var (k, v) in map)
                    {
                        if (!Automations.ParamName.IsMatch(k))
                            problems.Add($"{name}: the param name '{k}' must start with a letter and use only letters, digits, _ and -.");
                        else if (v is not JsonValue pv || !pv.TryGetValue<string>(out var text)) problems.Add($"{name}: the param {k} is not text.");
                        else if (Automations.TemplateProblem(text, ParamScopes) is { } why) problems.Add($"{name}: the param {k}: {why}");
                    }
            }
            foreach (var flag in new[] { "enabled", "external" })
                if (o[flag] is JsonNode fn && !(fn is JsonValue fv && fv.TryGetValue<bool>(out _)))
                    problems.Add($"{name}: '{flag}' is true or false.");
            clean.Add(copy);
        }
        return (clean, problems);
    }

    // ---- the loop guard ------------------------------------------------------

    // A write names its run by the run's TOKEN, not its id. The id is no secret:
    // Recent runs shows it to everybody, and every open page is sent it. Were
    // the id enough, anyone could copy one and save records that fire no
    // triggers for a quarter of an hour. The token is made from the id with a
    // key only this server process knows, handed to the run alone
    // (BUGDESK_RUN_TOKEN), and never logged or announced.

    static readonly byte[] TokenKey = System.Security.Cryptography.RandomNumberGenerator.GetBytes(32);
    /// <summary>Run token → the project it ran for, and when it started. A token
    /// switches triggers off only in its own project: a script run for one
    /// project that also saves records of another, on the same server, fires
    /// that project's triggers as anybody's save would.</summary>
    static readonly ConcurrentDictionary<string, (string Project, DateTime At)> Runs = new(StringComparer.Ordinal);

    /// <summary>The secret a run names itself by in <see cref="RecordEvents.RunHeader"/>.</summary>
    public static string TokenOf(string runId) =>
        Convert.ToHexStringLower(System.Security.Cryptography.HMACSHA256.HashData(TokenKey, System.Text.Encoding.UTF8.GetBytes(runId)))[..32];

    /// <summary>A run's process has started: for a while, a write to
    /// <paramref name="project"/> that names it fires no triggers. Stamped when
    /// it really starts, not when it was asked for, so a run that waited its
    /// turn behind others still has its full time.</summary>
    public static void NoteRun(string project, string runId)
    {
        var now = DateTime.UtcNow;
        Runs[TokenOf(runId)] = (project, now);
        if (Runs.Count > 2000)
            foreach (var (k, v) in Runs)
                if (now - v.At > RunLife) Runs.TryRemove(k, out _);
    }

    /// <summary>Is this the token of a run this server started lately, for this
    /// project? A made-up or stale one, a run's id, or another project's run
    /// switches nothing off.</summary>
    public static bool IsRecentRun(string project, string? token) =>
        token is not null && Runs.TryGetValue(token, out var v)
        && string.Equals(v.Project, project, StringComparison.OrdinalIgnoreCase) && DateTime.UtcNow - v.At <= RunLife;

    // ---- runs going ----------------------------------------------------------
    // The run token only guards writes through the API. A script (or an agent
    // it starts) that edits record FILES instead is seen by the watcher as an
    // outside edit, and an `external` trigger would start the script again, and
    // again: on its own record, or through another record whose trigger edits
    // the first one back (a roll-up to the parent, a comment copied to linked
    // records). So an outside edit made while a run is going fires nothing on
    // the record that run is about, nor any trigger that runs the same
    // automation, on any record of the project.
    //
    // "While" is judged by when the edit was made, not when the change is
    // handled: the handling may lag behind by seconds (a slow lookup for an API
    // trigger, a large backlog to read), and by then the run has long ended.
    // When it was made is known two ways, and neither alone can be trusted:
    // the file's own time may be coarse (2 s on a FAT drive), kept from an
    // older file (a copy), or on another clock (a project under WSL on a
    // Windows drive); the time the watcher saw it is a little late. So an edit
    // counts as the run's if EITHER time falls in the run's stretch, with a
    // little room before the run started and after it ended: a few seconds on
    // the run's own record, half a second after for the rest of the project,
    // where a person's edit just after some run must still count. And several
    // recent stretches are kept, not only the last, so an edit handled late,
    // after another run of the same record, is still matched to its own run.

    static readonly TimeSpan BeforeRun = TimeSpan.FromSeconds(2);
    static readonly TimeSpan AfterRun = TimeSpan.FromSeconds(3);
    static readonly TimeSpan AfterRunElsewhere = TimeSpan.FromMilliseconds(500);
    /// <summary>How long a finished stretch is kept for edits handled late.</summary>
    static readonly TimeSpan KeepStretch = TimeSpan.FromMinutes(2);

    /// <summary>Per record, and per automation: how many runs are going and
    /// since when, and the stretches of runs that ended lately (start, end).</summary>
    sealed record Span(int Going, DateTime Started, (DateTime Start, DateTime End)[] Past);
    static readonly ConcurrentDictionary<string, Span> On = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>A run of this automation about this record starts; disposing
    /// the answer says it ended.</summary>
    public static IDisposable RunningOn(string project, string recordRef, string automation)
    {
        var keys = new List<string> { $"{project}|@{automation}" };
        if (recordRef.Length > 0) keys.Add($"{project}|{recordRef}");
        var now = DateTime.UtcNow;
        foreach (var key in keys)
            On.AddOrUpdate(key, _ => new Span(1, now, Array.Empty<(DateTime, DateTime)>()),
                (_, v) => v with { Going = v.Going + 1, Started = v.Going == 0 ? now : v.Started });
        return new Ending(keys);
    }

    /// <summary>Was a run about this record going when the edit was made, or
    /// had one ended just before? <paramref name="made"/> is the file's time,
    /// <paramref name="seen"/> when the watcher saw it; either will do.</summary>
    public static bool IsRunningOn(string project, string recordRef, DateTime made, DateTime seen) =>
        Covers($"{project}|{recordRef}", made, seen, AfterRun);

    /// <summary>The same, for any run of this automation in the project.</summary>
    public static bool IsAutomationRunning(string project, string automation, DateTime made, DateTime seen) =>
        Covers($"{project}|@{automation}", made, seen, AfterRunElsewhere);

    static bool Covers(string key, DateTime made, DateTime seen, TimeSpan after)
    {
        if (!On.TryGetValue(key, out var v)) return false;
        bool In(DateTime t) =>
            (v.Going > 0 && t >= v.Started - BeforeRun)
            || v.Past.Any(p => t >= p.Start - BeforeRun && t < p.End + after);
        return (made != default && In(made)) || (seen != default && In(seen));
    }

    sealed class Ending(List<string> keys) : IDisposable
    {
        int _done;
        public void Dispose()
        {
            if (Interlocked.Exchange(ref _done, 1) == 1) return;
            var now = DateTime.UtcNow;
            foreach (var key in keys)
                On.AddOrUpdate(key, _ => new Span(0, now, new[] { (now, now) }),
                    (_, v) => v.Going > 1 ? v with { Going = v.Going - 1 }
                        // The stretch ends: kept beside the others that ended
                        // lately, and the old ones go.
                        : new Span(0, v.Started, v.Past.Where(p => now - p.End < KeepStretch).TakeLast(31)
                            .Append((v.Started, now)).ToArray()));
        }
    }

    // ---- not allowed here, said quietly ---------------------------------------
    // Triggers are in the shared project.json and fire on whichever machine
    // makes the change, while a script is allowed per machine. A trigger meant
    // to run on one machine only is therefore "not allowed" on every other one,
    // for every change made there. That is how it is meant to be, not a failure:
    // it is listed in Recent runs at most once every few minutes per trigger,
    // and raises no alert (live.js).

    /// <summary>How often a trigger that may not run here is listed again.</summary>
    public static readonly TimeSpan NotAllowedEvery = TimeSpan.FromMinutes(10);
    static readonly ConcurrentDictionary<string, DateTime> Said = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Would <see cref="SayNow"/> say yes? Asks without counting.</summary>
    public static bool MaySay(string key) =>
        !Said.TryGetValue(key, out var at) || DateTime.UtcNow - at >= NotAllowedEvery;

    /// <summary>Should this be listed now? True at most once per <see cref="NotAllowedEvery"/> per key.</summary>
    public static bool SayNow(string key)
    {
        lock (Said)
        {
            if (!MaySay(key)) return false;
            Said[key] = DateTime.UtcNow;
            return true;
        }
    }

    // ---- the rate limit ------------------------------------------------------
    // Counted only for a run that will really start: one that may not run on
    // this machine (not allowed, or automations off) uses up nothing, so it
    // cannot push out the triggers that should run.

    static readonly ConcurrentDictionary<string, Queue<DateTime>> Fired = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>May this project start one more trigger run now? Counts it if so.</summary>
    public static bool TakeTurn(string project)
    {
        var q = Fired.GetOrAdd(project, _ => new Queue<DateTime>());
        lock (q)
        {
            var now = DateTime.UtcNow;
            while (q.Count > 0 && now - q.Peek() >= TimeSpan.FromMinutes(1)) q.Dequeue();
            if (q.Count >= PerMinute) return false;
            q.Enqueue(now);
            return true;
        }
    }

    /// <summary>A run that had its turn did not start after all (the machine's
    /// queue was full, or it stopped being allowed while it waited): its turn
    /// goes back, since only runs that really start count.</summary>
    public static void GiveTurnBack(string project)
    {
        if (!Fired.TryGetValue(project, out var q)) return;
        lock (q)
        {
            // The newest turn: it is the one most likely still in the minute.
            if (q.Count == 0) return;
            var kept = q.ToArray()[..^1];
            q.Clear();
            foreach (var at in kept) q.Enqueue(at);
        }
    }
}

/// <summary>One thing that happened to a record, as triggers see it.</summary>
/// <param name="Store">bugs or backlog</param>
/// <param name="From">created: empty; status- and assignee-changed: what it was;
/// commented: empty</param>
/// <param name="To">created: its status; status- and assignee-changed: what it is
/// now; commented: who wrote the comment</param>
/// <param name="External">picked up from disk, not written by BugDesk</param>
/// <param name="By">behind a host with several people, the signed-in user whose
/// save it was (null: the process user, or an outside edit)</param>
/// <param name="At">when the change was made, as far as is known: for an
/// outside edit the file's own time, so the loop guard (Triggers.IsRunningOn)
/// judges it by when it happened, not by when it was handled</param>
/// <param name="Seen">for an outside edit, when the watcher saw it: the loop
/// guard's second clock, for a file time that cannot be trusted</param>
sealed record RecordChange(string Store, int Id, string Ref, string Event, string From, string To, bool External, string? By = null,
    DateTime At = default, DateTime Seen = default);

/// <summary>
/// The events one request's writes make, held until the request ends
/// (Program.cs's routing middleware opens and flushes it). A request may write
/// in several steps and take a step back: a convert writes the new record, then
/// the original, and takes the new record out again when the original cannot be
/// written. Held until the end, a taken-back record's events are dropped
/// (<see cref="RecordEvents.TakenBack"/>) and never start anything.
/// </summary>
sealed class PendingEvents
{
    readonly List<(RecordEvents Events, RecordChange Change)> _held = new();
    bool _flushed;

    /// <summary>Hold this change; false once the request has ended (a write
    /// made later, in the background, goes straight on).</summary>
    public bool Hold(RecordEvents events, RecordChange change)
    {
        lock (_held)
        {
            if (_flushed) return false;
            _held.Add((events, change));
            return true;
        }
    }

    /// <summary>Drop what is held for one record of one store.</summary>
    public void Drop(RecordEvents events, string store, int id)
    {
        lock (_held) _held.RemoveAll(h => h.Events == events && h.Change.Store == store && h.Change.Id == id);
    }

    /// <summary>The request ended: pass on everything held, in order.</summary>
    public void Flush()
    {
        List<(RecordEvents Events, RecordChange Change)> held;
        lock (_held)
        {
            _flushed = true;
            held = new(_held);
            _held.Clear();
        }
        foreach (var (events, change) in held) events.Enqueue(change);
    }
}

/// <summary>
/// Turns record writes into the events triggers fire on (STORY-0079), for one
/// store.
///
/// <para>
/// A write through BugDesk (Store.WriteRecord: the UI, the API, flows, mass
/// actions, a convert) is compared with the file as it was before; a file
/// changed by somebody else (the watcher) with the record as this remembers it.
/// So this remembers, per record, its status, its assignee and how many
/// comments it has — known by its folder and number rather than its path, as
/// the roster does (TeamGrowth.cs), because a retype renames the file and is
/// not a new record. The opening scan only fills that memory: what was already
/// on disk is history, and fires nothing.
/// </para>
///
/// <para>
/// It is a side effect and must stay one: nothing here may fail or hold a save.
/// The triggers themselves start in the background (<see cref="Handler"/>).
/// </para>
/// </summary>
sealed class RecordEvents : IDisposable
{
    /// <summary>The header a write names its automation run in (BUGDESK_RUN_ID).</summary>
    public const string RunHeader = "X-BugDesk-Automation-Run";

    /// <summary>Where events go: Program.cs, which runs the matching triggers.
    /// Called in the background, one batch at a time per store: a mass action or
    /// a pull hands it many changes at once, so the backlog is read once for
    /// them all rather than once per record.</summary>
    public static Func<Store, IReadOnlyList<RecordChange>, Task>? Handler;

    /// <summary>The current request's held events (<see cref="PendingEvents"/>),
    /// or null outside a request.</summary>
    public static readonly AsyncLocal<PendingEvents?> Pending = new();

    /// <summary>What a record was, as far as triggers care: its status, its
    /// assignee, how many comments it has, and who wrote the last one and when
    /// (so a comment that replaces another is still a new comment).</summary>
    sealed record State(string Store, int Id, string Status, string Assignee, int Comments, string LastAuthor, string LastDate);

    readonly Store _store;
    readonly ILogger _log;
    readonly object _gate = new();
    readonly Dictionary<string, State> _known = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Per record, how many times it was taken back (<see cref="TakenBack"/>).
    /// A comparison put off until the opening scan ends checks it has not
    /// changed, so it cannot bring back a record that is no longer there.</summary>
    readonly Dictionary<string, int> _takenBack = new(StringComparer.OrdinalIgnoreCase);
    Task _seeded = Task.CompletedTask;
    /// <summary>The comparisons put off until the opening scan ends, one after
    /// another in the order of their writes (<see cref="Wrote"/>).</summary>
    Task _deferred = Task.CompletedTask;
    volatile bool _closed;

    public RecordEvents(Store store, ILogger log)
    {
        _store = store;
        _log = log;
    }

    public void Dispose() => _closed = true;

    /// <summary>
    /// Learn every record as the project opens, firing nothing. A file written
    /// after the scan started is left out: whoever wrote it reports it, as a
    /// change (<see cref="Wrote"/>, <see cref="Saw"/>).
    /// </summary>
    public void Seed()
    {
        var started = DateTime.UtcNow;
        var scan = Task.Run(async () =>
        {
            try
            {
                foreach (var dir in new[] { _store.BugsDir, _store.BacklogDir })
                {
                    if (dir.Length == 0 || !Directory.Exists(dir)) continue;
                    foreach (var path in Directory.EnumerateFiles(dir, "*-*.md"))
                    {
                        try
                        {
                            if (File.GetLastWriteTimeUtc(path) >= started) continue;
                            // Waiting out a reader for a moment: a record left
                            // out here looks new to its next save, which would
                            // fire `created` for a record that was always there.
                            if (Read(path, await Store.ReadRecordText(path)) is { } s)
                                lock (_gate) _known.TryAdd(Key(s), s);
                        }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* gone, or held: unknown */ }
                    }
                }
            }
            catch (Exception ex) { _log.LogWarning(ex, "BugDesk: the triggers' scan stopped early"); }
        });
        // Both at once: a write in between would queue behind the old chain.
        lock (_gate) _deferred = _seeded = scan;
    }

    /// <summary>
    /// BugDesk wrote a record. <paramref name="before"/> is what the file said,
    /// or null when there was none at that path: a new record, or a retype's
    /// new name, which the memory knows by folder and number.
    /// </summary>
    public Task Wrote(string path, string? before, string after)
    {
        try
        {
            if (_closed || !path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return Task.CompletedTask;
            // Asked now, while the request is at hand: its header says whose run
            // it is, and the host says whose save.
            var guarded = Triggers.IsRecentRun(ProjectsFile.AllowanceKey(_store.IsTracker, _store.Name), Req.AutomationRun);
            var by = Req.User;
            if (Read(path, after) is not { } now) return Task.CompletedTask;
            var was = before is null ? null : Read(path, before);
            // A new file is compared with the memory, which the opening scan may
            // still be filling. The save does not wait for it: the comparison
            // follows the scan, in the background. Every later write of any
            // record queues behind the ones put off, in order: judged at once,
            // a second save of a new record would be reported before its
            // `created`, and the late comparison would then put the older state
            // back in the memory, and the next save would report it again.
            lock (_gate)
            {
                if (!_deferred.IsCompleted || (was is null && !_seeded.IsCompleted))
                {
                    var generation = _takenBack.GetValueOrDefault(Key(now));
                    _deferred = _deferred.ContinueWith(_ => Judge(path, was, now, guarded, by, generation), TaskScheduler.Default);
                    return Task.CompletedTask;
                }
            }
            Judge(path, was, now, guarded, by);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "BugDesk: could not work out the triggers for {path}", path);
        }
        return Task.CompletedTask;
    }

    /// <param name="generation">for a comparison put off until the scan ends:
    /// how often the record had been taken back when it was written. Taken back
    /// since, it is gone, and must be neither remembered nor reported.</param>
    void Judge(string path, State? was, State now, bool guarded, string? by, int? generation = null)
    {
        try
        {
            State? remembered;
            lock (_gate)
            {
                if (generation is { } g && _takenBack.GetValueOrDefault(Key(now)) != g) return;
                _known.TryGetValue(Key(now), out remembered);
                _known[Key(now)] = now;
            }
            if (was is null) was = remembered;
            // The file said something the memory had not heard: somebody edited
            // it and the watcher has not reported it yet. Once this write lands
            // the file is BugDesk's text, and the watcher takes it for an echo,
            // so that edit is reported here, as the watcher would have.
            else if (remembered is not null && _seeded.IsCompleted && !Same(remembered, was))
                Emit(remembered, was, path, external: true, by: null, DateTime.UtcNow);
            if (guarded)
            {
                _log.LogDebug("BugDesk: {path} written by an automation run; no triggers fire", path);
                return;
            }
            Emit(was, now, path, external: false, by, DateTime.UtcNow);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "BugDesk: could not work out the triggers for {path}", path);
        }
    }

    /// <summary>
    /// The watcher saw a record change that BugDesk did not make. A deletion
    /// fires nothing, and the record is still remembered, so bringing it back
    /// from the trash is not a new record. Quick, on the watcher's thread: the
    /// triggers themselves start in the background.
    /// </summary>
    public void Saw(string path, string? content)
    {
        try
        {
            if (_closed || content is null || !path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return;
            if (Read(path, content) is not { } now) return;
            // BugDesk may have written over it since the watcher read it; then
            // that write has judged this text already (Wrote), and the memory
            // holds BugDesk's newer state, which must not be compared with this.
            DateTime at, seen = DateTime.UtcNow;
            try
            {
                if (File.ReadAllText(path) != content) return;
                // When the edit was made: the watcher reports it a little late,
                // and the loop guard asks whether a run was going at the time.
                at = File.GetLastWriteTimeUtc(path);
            }
            catch (IOException) { return; }
            if (at > seen) at = seen;
            State? was;
            lock (_gate)
            {
                _known.TryGetValue(Key(now), out was);
                _known[Key(now)] = now;
            }
            // While the scan runs, a record it has not reached looks new.
            if (!_seeded.IsCompleted) return;
            Emit(was, now, path, external: true, by: null, at, seen);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "BugDesk: could not work out the triggers for {path}", path);
        }
    }

    /// <summary>
    /// BugDesk took a record file back out (a convert whose original could not
    /// be written, a retype whose old file could not go): what this request's
    /// write of it would have fired is dropped, and the memory goes back to the
    /// file that is left — <paramref name="kept"/>, the same record under its
    /// old name — or forgets the record, so a later record given the same
    /// number is new and fires `created`.
    /// </summary>
    public void TakenBack(string removed, string? kept = null)
    {
        try
        {
            var store = StoreOf(removed);
            var id = IdOf(Path.GetFileName(removed));
            if (store is null || id <= 0) return;
            Pending.Value?.Drop(this, store, id);
            State? left = null;
            if (kept is not null && File.Exists(kept)) left = Read(kept, File.ReadAllText(kept));
            lock (_gate)
            {
                var key = $"{store}|{id}";
                _takenBack[key] = _takenBack.GetValueOrDefault(key) + 1;
                if (left is not null) _known[Key(left)] = left;
                else _known.Remove(key);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _log.LogWarning(ex, "BugDesk: could not forget {path} for the triggers", removed);
        }
    }

    // ---- passing events on, a batch at a time ---------------------------------

    readonly Queue<RecordChange> _queue = new();
    bool _draining;

    /// <summary>Pass a change on to the triggers, in the background.</summary>
    public void Enqueue(RecordChange change)
    {
        if (_closed || Handler is null) return;
        lock (_queue)
        {
            _queue.Enqueue(change);
            if (_draining) return;
            _draining = true;
        }
        // Not carrying the request along: what runs the triggers is nobody's
        // request, and must not hold its pending events or its user.
        using (ExecutionContext.SuppressFlow()) _ = Task.Run(Drain);
    }

    async Task Drain()
    {
        while (true)
        {
            List<RecordChange> batch;
            lock (_queue)
            {
                if (_queue.Count == 0 || _closed) { _queue.Clear(); _draining = false; return; }
                batch = new(_queue);
                _queue.Clear();
            }
            try { if (Handler is { } handler) await handler(_store, batch); }
            catch (Exception ex) { _log.LogWarning(ex, "BugDesk: the triggers for {count} change(s) could not be started", batch.Count); }
        }
    }

    void Emit(State? was, State now, string path, bool external, string? by, DateTime at, DateTime seen = default)
    {
        if (Handler is null) return;
        var reference = Path.GetFileNameWithoutExtension(path);
        void Fire(string ev, string from, string to)
        {
            var change = new RecordChange(now.Store, now.Id, reference, ev, from, to, external, by, at, seen == default ? at : seen);
            // Within a request, held until it ends (PendingEvents); else on its way.
            if (Pending.Value is { } pending && pending.Hold(this, change)) return;
            Enqueue(change);
        }
        if (was is null) { Fire("created", "", now.Status); return; }
        if (was.Status != now.Status) Fire("status-changed", was.Status, now.Status);
        if (!string.Equals(was.Assignee, now.Assignee, StringComparison.OrdinalIgnoreCase)) Fire("assignee-changed", was.Assignee, now.Assignee);
        if (NewComment(was, now)) Fire("commented", "", now.LastAuthor);
    }

    /// <summary>
    /// Did the record get a comment? There are more of them, or the last one is
    /// another one than it was (an edit that replaced it, or took one out and
    /// added one): by a different author or of a different time, and not older
    /// — taking out the last comment leaves an older one last, which is no new
    /// comment. Changing a comment's text alone is not a comment.
    /// </summary>
    static bool NewComment(State was, State now) =>
        now.Comments > was.Comments
        || (now.Comments > 0 && was.Comments > 0
            && (now.LastDate != was.LastDate || !string.Equals(now.LastAuthor, was.LastAuthor, StringComparison.OrdinalIgnoreCase))
            && string.CompareOrdinal(now.LastDate, was.LastDate) >= 0);

    static bool Same(State a, State b) =>
        a.Status == b.Status && string.Equals(a.Assignee, b.Assignee, StringComparison.OrdinalIgnoreCase) && a.Comments == b.Comments
        && a.LastDate == b.LastDate && string.Equals(a.LastAuthor, b.LastAuthor, StringComparison.OrdinalIgnoreCase);

    static string Key(State s) => $"{s.Store}|{s.Id}";

    /// <summary>The parts of a record triggers care about, or null for a file
    /// that is not a record of this store.</summary>
    State? Read(string path, string text)
    {
        var store = StoreOf(path);
        if (store is null || !Md.Split(text.Replace("\r\n", "\n"), out var front, out var body)) return null;
        var fields = Md.Fields(front);
        var id = fields.TryGetValue("id", out var v) && int.TryParse(v, out var n) && n > 0 ? n : IdOf(Path.GetFileName(path));
        if (id <= 0) return null;
        var comments = Md.Comments(body);
        return new State(store, id, Clean(fields.GetValueOrDefault("status")), Assignee(fields.GetValueOrDefault("assignee")),
            comments.Count, comments.Count > 0 ? comments[^1].Author : "", comments.Count > 0 ? comments[^1].Date : "");
    }

    /// <summary>bugs or backlog, by the folder the file is in; null for neither.</summary>
    string? StoreOf(string path)
    {
        var dir = Path.GetDirectoryName(Path.GetFullPath(path)) ?? "";
        return SameDir(dir, _store.BugsDir) ? "bugs" : SameDir(dir, _store.BacklogDir) ? "backlog" : null;
    }

    static string Clean(string? s)
    {
        var t = (s ?? "").Trim();
        return t.Length >= 2 && t[0] == '\'' && t[^1] == '\'' ? t[1..^1].Trim() : t;
    }

    /// <summary>Nobody, in any of its spellings, is empty.</summary>
    static string Assignee(string? s)
    {
        var t = Clean(s);
        return t is "-" or "~" || t.Equals("null", StringComparison.OrdinalIgnoreCase) || t.Equals("none", StringComparison.OrdinalIgnoreCase) ? "" : t;
    }

    static bool SameDir(string dir, string storeDir) =>
        storeDir.Length > 0 && string.Equals(dir.TrimEnd('\\', '/'), Path.GetFullPath(storeDir).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);

    static int IdOf(string name)
    {
        var stem = Path.GetFileNameWithoutExtension(name);
        var dash = stem.LastIndexOf('-');
        return dash >= 0 && int.TryParse(stem[(dash + 1)..], out var n) ? n : 0;
    }
}
