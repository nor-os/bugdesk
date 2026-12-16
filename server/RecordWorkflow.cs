using System.Text.Json.Nodes;

/// <summary>
/// A project's workflow — the moves each status offers and what a move does on
/// the side — under <c>workflow</c> in the committed <c>.bugdesk/project.json</c>.
///
/// <code>
/// "workflow": {
///   "bugs":    { "moves": [ { "from": "testing", "label": "Close", "to": "closed", "message": true, "flow": {...} } ] },
///   "backlog": { "story": { "moves": [...] }, "task": { "moves": [...] } },
///   "actions": { "bugs": { "bug": [ { "id": "blocked", "label": "Blocked", "when": ["open"], "flow": "ask-why" } ] } },
///   "flows":   [ { "id": "ask-why", "label": "Ask why", "store": "bugs", "flow": {...} } ],
///   "massActions": { "bugs": { "bug": [ "assignee", "status", "action:blocked" ] } }
/// }
/// </code>
///
/// <para>
/// A move's or an action's <c>flow</c> names one of the project's FLOWS by id
/// (STORY-0028): flows are managed on their own and shared. A graph stored
/// inline, the way it was before, is still read and checked. A named flow is
/// checked on its own against every type of its store, and again for each row
/// that uses it, against that row's types. A move's flow shows its status
/// change as a step, and one way through it must reach the move's own target.
/// </para>
///
/// <para>
/// The bug store has ONE move table, as it has one lifecycle; each backlog type
/// has its own, as each walks its own ladder. A store or type with no table
/// moves exactly as it always has. <c>from: "*"</c> offers a move from every
/// status but its target.
/// </para>
///
/// <para>
/// A flow is a FlexDesk outline graph (<c>{nodes, connections}</c>) over the
/// step catalogue BugDesk supplies (ui/js/ticketdesk/workflow.js). BugDesk runs
/// it in the page, where the prompts are, and saves the result as ONE write, so
/// a cancelled prompt leaves the record as it was. This class only checks that
/// what is saved names fields and statuses that exist; it runs nothing.
/// </para>
/// </summary>
static class RecordWorkflow
{
    public record Problem(string Where, string Message, string? NodeId = null);

    /// <summary>The named flows of one workflow, by id.</summary>
    sealed class Flows : Dictionary<string, (string Store, string Label, JsonNode? Graph, string[] Types)> { }

    /// <summary>The step types a flow may hold — the catalogue's ids.</summary>
    public static readonly HashSet<string> StepTypes = new()
    {
        "start", "end", "condition", "require-message", "prompt", "set-field", "clear-field", "add-comment", "set-status",
        "add-link", "convert", "run-automation",
    };

    /// <summary>The verbs a link may have (ui/js/ticketdesk/links.js), and so an
    /// "Add a link" step (STORY-0050).</summary>
    public static readonly string[] LinkVerbs =
        { "duplicates", "blocks", "blocked-by", "requires", "caused-by", "relates-to", "implements" };

    /// <summary>Built-in fields a step may set or clear, per store.</summary>
    public static readonly Dictionary<string, string[]> SettableBuiltins = new()
    {
        ["bugs"] = new[] { "assignee", "severity", "subsystem", "labels", "title", "resolution" },
        ["backlog"] = new[] { "assignee", "phase", "due", "points", "subsystem", "labels", "title", "resolution" },
    };

    /// <summary>Fields a condition may read, beyond the settable ones.</summary>
    static readonly string[] Readable = { "status", "type", "reporter", "assignee", "title" };

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";

    /// <summary>Every status a record of this store and type may hold: the
    /// type's statuses in the record-type table, the ones the project added
    /// included. An unknown backlog type has the story's.
    /// <para>
    /// A built-in status the type took off in Settings › Record types
    /// (STORY-0073, <see cref="RecordTypes.TypeEntry.Removed"/>) still counts
    /// here. The contract keeps the workflow's rows that name it as written —
    /// a move into it, an action offered in it, a flow step that sets it — and
    /// only hides them (workflow.js <c>moveTable</c>, <c>movesFor</c>) until
    /// the status is used again; "no save is refused for them". Were they
    /// checked against the walked statuses alone, removing <c>review</c> from
    /// Story would make every later workflow save fail on rows the user was
    /// told to keep. Moving a record into it is still refused where records
    /// are patched, so nothing ever lands there through them.
    /// </para></summary>
    static HashSet<string> Statuses(RecordTypes table, string store, IEnumerable<string> types)
    {
        var set = new HashSet<string>();
        foreach (var type in types)
        {
            var entry = table.For(store, type);
            foreach (var s in entry.Statuses) set.Add(s.Name);
            foreach (var s in entry.Removed) set.Add(s);
        }
        return set;
    }

    /// <summary>
    /// How a problem names the records a check is about (STORY-0070): one type
    /// by its LABEL in the record-type table, with its article — "a question",
    /// "an incident", "a chore" for a bug's task — so a refusal on a type of the
    /// project's own reads in the words its Settings page uses, never its
    /// machine name. Several types at once (the bug store's one move table, a
    /// flow for every type of a store) are "these records".
    /// </summary>
    static string Records(RecordTypes table, string store, IReadOnlyList<string> types) =>
        types.Count == 1 ? A(table.For(store, types[0]).Word) : "these records";

    /// <summary>A type's word with its article: "a story", "an epic".</summary>
    static string A(string word) => (word.Length > 0 && "aeiou".Contains(word[0]) ? "an " : "a ") + word;

    static HashSet<string> Fields(RecordTypes table, string store, IEnumerable<string> types, bool readable)
    {
        // A built-in field the type HIDES stays one a flow may set and read,
        // as it always was: `hidden` (the contract: "as today") takes it off
        // the type's form, not off the record. The default "Mark as
        // duplicate" sets `resolution` on a type that hides it (STORY-0050),
        // and a workflow saved before a field was hidden still saves after it.
        // Only the editor's pickers leave it out (workflow.js fieldChoices).
        var set = new HashSet<string>(SettableBuiltins[store]);
        if (readable) foreach (var r in Readable) set.Add(r);
        foreach (var type in types)
            foreach (var f in table.Schema.For(store, type).Fields) set.Add(f.Name);
        return set;
    }

    /// <summary>
    /// Check a whole <c>workflow</c> node against the project's record-type
    /// table and the schema it carries. Returns every problem; an empty list
    /// means it may be saved.
    /// </summary>
    public static List<Problem> Check(JsonNode? node, RecordTypes table)
    {
        var problems = new List<Problem>();
        if (node is null) return problems;
        if (node is not JsonObject root) { problems.Add(new("workflow", "workflow is not an object.")); return problems; }

        var flows = new Flows();
        if (root["flows"] is JsonNode flowsNode)
        {
            if (flowsNode is not JsonArray list) problems.Add(new("workflow.flows", "flows is not a list."));
            else
                for (var i = 0; i < list.Count; i++)
                {
                    var f = list[i];
                    var w = $"workflow.flows[{i}]";
                    var id = Str(f?["id"]);
                    var label = Str(f?["label"]);
                    var store = Str(f?["store"]);
                    if (label.Length == 0) problems.Add(new(w, "a flow needs a name."));
                    if (!FlowId.IsMatch(id)) { problems.Add(new(w, $"'{label}': the flow id '{id}' must start with a letter or digit and use only a-z, 0-9 and -.")); continue; }
                    if (store != AnyStore && !RecordTypes.Stores.Contains(store)) { problems.Add(new(w, $"'{label}' is for '{store}', which is not bugs, backlog or any.")); continue; }
                    if (flows.ContainsKey(id)) { problems.Add(new(w, $"two flows have the id '{id}'.")); continue; }
                    // Which of its store's types it is available to (STORY-0030); none listed is all.
                    var only = (f?["types"] as JsonArray)?.Select(Str).Where(x => x.Length > 0).Distinct().ToArray() ?? Array.Empty<string>();
                    var bad = only.Where(t => store == AnyStore
                        ? !RecordTypes.Stores.Any(st => table.Has(st, t))
                        : !table.Has(store, t)).ToList();
                    if (bad.Count > 0) problems.Add(new(w, $"'{label}' is available to {string.Join(", ", bad.Select(x => $"'{x}'"))}, which {(bad.Count == 1 ? "is" : "are")} not a type of {store}."));
                    flows[id] = (store, label.Length > 0 ? label : id, f?["flow"], only);
                    if (store != AnyStore)
                        CheckFlow(f?["flow"], store, only.Length > 0 && bad.Count == 0 ? only : table.Names(store), w, label, table, problems);
                    else
                    {
                        // For any record: what it does must make sense for both
                        // stores. The same problem found in both is said once.
                        var both = new List<Problem>();
                        foreach (var s in RecordTypes.Stores)
                            CheckFlow(f?["flow"], s, table.Names(s), w, label, table, both);
                        problems.AddRange(both.Distinct());
                    }
                }
        }

        if (root["bugs"] is JsonObject bugs)
            CheckMoves(bugs["moves"], "bugs", table.Names("bugs"), "workflow.bugs", table, problems, flows);
        if (root["backlog"] is JsonObject backlog)
            foreach (var (type, spec) in backlog)
            {
                if (!table.Has("backlog", type)) { problems.Add(new($"workflow.backlog.{type}", $"unknown backlog type '{type}'.")); continue; }
                CheckMoves(spec?["moves"], "backlog", new[] { type }, $"workflow.backlog.{type}", table, problems, flows);
            }
        if (root["actions"] is JsonObject actions)
            foreach (var (store, byType) in actions)
            {
                if (!RecordTypes.Stores.Contains(store) || byType is not JsonObject types) continue;
                foreach (var (type, list) in types)
                {
                    var where = $"workflow.actions.{store}.{type}";
                    if (!table.Has(store, type)) { problems.Add(new(where, $"unknown {store} type '{type}'.")); continue; }
                    if (list is not JsonArray arr) continue;
                    var known = Statuses(table, store, new[] { type });
                    // The same action on several types shares one flow: say which type
                    // a problem is on, or three lines read the same.
                    var typeWord = table.For(store, type).Word;
                    var ids = new HashSet<string>();
                    for (var i = 0; i < arr.Count; i++)
                    {
                        var a = arr[i];
                        var label = Str(a?["label"]);
                        var w = $"{where}[{i}]";
                        if (label.Length == 0) problems.Add(new(w, "an action needs a name."));
                        var id = Str(a?["id"]);
                        if (id.Length > 0 && !ids.Add(id)) problems.Add(new(w, $"two actions are called '{id}'."));
                        if (a?["when"] is JsonArray when)
                            foreach (var s in when.Select(Str))
                                if (s != "*" && !known.Contains(s)) problems.Add(new(w, $"'{label}' is offered in '{s}', which is not a status of {A(typeWord)}."));
                        CheckRef(a?["flow"], store, new[] { type }, w, $"{table.For(store, type).Label} › {label}", table, problems, action: true, flows);
                    }
                }
            }
        if (root["types"] is JsonNode typesNode) CheckTypes(typesNode, table, problems, flows);
        if (root["massActions"] is JsonNode mass) CheckMassActions(mass, root["actions"], root["types"], table, problems);
        if (root["removedDefaults"] is JsonNode removed) CheckRemovedDefaults(removed, table, problems);
        return problems;
    }

    /// <summary>
    /// STORY-0050. <c>removedDefaults.&lt;store&gt;.&lt;type&gt;</c>: the ids of the default
    /// actions (today <c>duplicate</c>) a type's own list left out on purpose. A
    /// list saved before a default existed is not named here, and gets it.
    /// </summary>
    static void CheckRemovedDefaults(JsonNode node, RecordTypes table, List<Problem> problems)
    {
        if (node is not JsonObject stores) { problems.Add(new("workflow.removedDefaults", "removedDefaults is not an object.")); return; }
        foreach (var (store, byType) in stores)
        {
            var where = $"workflow.removedDefaults.{store}";
            if (!RecordTypes.Stores.Contains(store)) { problems.Add(new(where, $"'{store}' is not bugs or backlog.")); continue; }
            if (byType is not JsonObject types) { problems.Add(new(where, "not an object of record types.")); continue; }
            foreach (var (type, list) in types)
            {
                if (!table.Has(store, type)) problems.Add(new($"{where}.{type}", $"unknown {store} type '{type}'."));
                else if (list is not JsonArray arr || arr.Any(x => !FlowId.IsMatch(Str(x)))) problems.Add(new($"{where}.{type}", "not a list of action ids."));
            }
        }
    }

    /// <summary>
    /// STORY-0029. <c>massActions.&lt;store&gt;.&lt;type&gt;</c>: what a multi-row
    /// selection of that type offers — <c>"assignee"</c>, <c>"status"</c> and
    /// <c>"action:&lt;id&gt;"</c>, one of that type's custom actions. A type not
    /// listed offers the first two (ui/js/ticketdesk/mass_actions.js).
    /// </summary>
    /// <summary>
    /// STORY-0030. <c>types.&lt;store&gt;.&lt;type&gt;</c>: a record type's whole list of
    /// actions, <c>{id, label, when, flow}</c>, once the project changed it. An
    /// action whose flow changes the status is one of the type's moves.
    /// </summary>
    static void CheckTypes(JsonNode node, RecordTypes table, List<Problem> problems, Flows flows)
    {
        if (node is not JsonObject stores) { problems.Add(new("workflow.types", "types is not an object.")); return; }
        foreach (var (store, byType) in stores)
        {
            var where = $"workflow.types.{store}";
            if (!RecordTypes.Stores.Contains(store)) { problems.Add(new(where, $"'{store}' is not bugs or backlog.")); continue; }
            if (byType is not JsonObject types) { problems.Add(new(where, "not an object of record types.")); continue; }
            foreach (var (type, list) in types)
            {
                var w0 = $"{where}.{type}";
                if (!table.Has(store, type)) { problems.Add(new(w0, $"unknown {store} type '{type}'.")); continue; }
                if (list is not JsonArray arr) { problems.Add(new(w0, "not a list of actions.")); continue; }
                var known = Statuses(table, store, new[] { type });
                var typeWord = table.For(store, type).Word;
                var ids = new HashSet<string>();
                for (var i = 0; i < arr.Count; i++)
                {
                    var a = arr[i];
                    var w = $"{w0}[{i}]";
                    var label = Str(a?["label"]);
                    var id = Str(a?["id"]);
                    if (label.Length == 0) problems.Add(new(w, $"an action of {A(typeWord)} needs a name."));
                    if (!FlowId.IsMatch(id)) problems.Add(new(w, $"'{label}': the action id '{id}' must start with a letter or digit and use only a-z, 0-9 and -."));
                    else if (!ids.Add(id)) problems.Add(new(w, $"two actions of {A(typeWord)} have the id '{id}'."));
                    if (a?["when"] is JsonArray when)
                        foreach (var st in when.Select(Str))
                            if (st != "*" && !known.Contains(st)) problems.Add(new(w, $"'{label}' is offered in '{st}', which is not a status of {A(typeWord)}."));
                    CheckRef(a?["flow"], store, new[] { type }, w, $"{table.For(store, type).Label} › {label}", table, problems, action: true, flows);
                }
            }
        }
    }

    static void CheckMassActions(JsonNode mass, JsonNode? actions, JsonNode? ownTypes, RecordTypes table, List<Problem> problems)
    {
        if (mass is not JsonObject stores) { problems.Add(new("workflow.massActions", "massActions is not an object.")); return; }
        foreach (var (store, byType) in stores)
        {
            var where = $"workflow.massActions.{store}";
            if (!RecordTypes.Stores.Contains(store)) { problems.Add(new(where, $"'{store}' is not bugs or backlog.")); continue; }
            if (byType is not JsonObject types) { problems.Add(new(where, "not an object of record types.")); continue; }
            foreach (var (type, list) in types)
            {
                var w = $"{where}.{type}";
                if (!table.Has(store, type)) { problems.Add(new(w, $"unknown {store} type '{type}'.")); continue; }
                if (list is not JsonArray arr) { problems.Add(new(w, "not a list.")); continue; }
                var ids = new HashSet<string>();
                // A type's own list (STORY-0030) when it has one, else its older custom actions.
                if ((ownTypes?[store]?[type] ?? actions?[store]?[type]) is JsonArray acts)
                    foreach (var a in acts) { var id = Str(a?["id"]); if (id.Length > 0) ids.Add(id); }
                var seen = new HashSet<string>();
                for (var i = 0; i < arr.Count; i++)
                {
                    var entry = Str(arr[i]);
                    if (!seen.Add(entry)) { problems.Add(new($"{w}[{i}]", $"'{entry}' is listed twice.")); continue; }
                    if (entry is "assignee" or "status") continue;
                    if (entry.StartsWith("action:") && ids.Contains(entry[7..])) continue;
                    problems.Add(new($"{w}[{i}]", entry.StartsWith("action:")
                        ? $"'{entry[7..]}' is not a custom action of {A(table.For(store, type).Word)}."
                        : $"'{entry}' is not a mass action (assignee, status or action:<id>)."));
                }
            }
        }
    }

    static void CheckMoves(JsonNode? movesNode, string store, string[] types, string where,
                           RecordTypes table, List<Problem> problems, Flows flows)
    {
        if (movesNode is null) return;
        if (movesNode is not JsonArray moves) { problems.Add(new(where, "moves is not a list.")); return; }
        var known = Statuses(table, store, types);
        // A backlog type's table is its own; the bug store's is one for every
        // bug type, so a status is "here" when any of them has it.
        var one = types.Length == 1 ? table.For(store, types[0]) : null;
        var here = one is null ? "here" : $"of {A(one.Word)}";
        for (var i = 0; i < moves.Count; i++)
        {
            var m = moves[i];
            var w = $"{where}.moves[{i}]";
            var from = Str(m?["from"]);
            var to = Str(m?["to"]);
            var label = Str(m?["label"]);
            if (label.Length == 0) problems.Add(new(w, "a move needs a label."));
            if (from != "*" && !known.Contains(from))
                problems.Add(new(w, $"'{label}' starts from '{from}', which is not a status {here}."));
            if (!known.Contains(to))
                problems.Add(new(w, one is null
                    ? $"'{label}' goes to '{to}', which is not a status here."
                    // A type of the project's own has no ladder apart from its
                    // statuses: its list IS its lifecycle.
                    : one.Custom
                    ? $"'{label}' goes to '{to}', which is not a status of {A(one.Word)} ({string.Join(", ", one.Statuses.Select(s => s.Name))})."
                    : $"'{label}' goes to '{to}', which is not on {A(one.Word)}'s ladder ({string.Join(" → ", one.Ladder)}) or among its custom statuses."));
            if (from == to && from != "*") problems.Add(new(w, $"'{label}' goes from '{from}' to itself."));
            // A transition's flow shows its status change as a step (STORY-0028);
            // it may branch to others, but one way through must be the move's own.
            CheckRef(m?["flow"], store, types, w, label, table, problems, action: true, flows, moveTo: to);
            var graph = m?["flow"] is JsonValue fv && fv.TryGetValue<string>(out var fid) && flows.TryGetValue(fid.Trim(), out var named)
                ? named.Graph : m?["flow"] as JsonObject;
            var sets = (graph?["nodes"] as JsonArray)?.Where(n => Str(n?["type"]) == "set-status")
                .Select(n => Str(n?["config"]?["status"])).ToList() ?? new();
            if (sets.Count > 0 && to.Length > 0 && !sets.Contains(to))
                problems.Add(new(w, $"'{label}' goes to '{to}', but its flow changes the status to {string.Join(" or ", sets.Select(x => $"'{x}'"))}."));
        }
    }

    /// <summary>
    /// A "Set a field" step that sets the resolution to <paramref name="value"/>
    /// (STORY-0064). The word must be in the store's catalogue; and for each type
    /// the flow runs on, when any of the statuses the flow can reach
    /// (<paramref name="reach"/>) is one of that type's finished ones, at least
    /// one of them must allow it — the bridge refuses a resolution its target
    /// status does not allow, so a flow that could only ever end that way could
    /// never be saved. A flow that reaches no finished status (it moves nowhere,
    /// or only reopens) is held to the catalogue alone. Types that fail the same
    /// way are named in one problem.
    /// </summary>
    static void CheckResolution(string value, string store, string[] types, List<string> reach, string where,
                                string owner, string id, RecordTypes table, List<Problem> problems)
    {
        var catalogue = table.Resolutions(store).Select(r => r.Name).ToList();
        if (!catalogue.Contains(value))
        {
            problems.Add(new(where, $"'{owner}': step '{id}' sets the resolution to '{value}', which is not one of {string.Join(", ", catalogue)}.", id));
            return;
        }
        var failing = new List<(string Why, string Word)>();
        foreach (var t in types)
        {
            var entry = table.For(store, t);
            var ends = reach.Select(entry.Status).OfType<RecordTypes.StatusEntry>().Where(s => s.Finished).ToList();
            if (ends.Count == 0) continue;
            var allowed = ends.SelectMany(s => table.AllowedResolutions(store, s)).Distinct().ToList();
            if (allowed.Contains(value)) continue;
            var names = string.Join(" or ", ends.Select(s => s.Label));
            failing.Add((allowed.Count == 0
                ? $"but {names} asks for no resolution"
                : $"which {names} does not allow (it allows {string.Join(", ", allowed)})", entry.Word));
        }
        foreach (var g in failing.GroupBy(x => x.Why))
            problems.Add(new(where, $"'{owner}': step '{id}' sets the resolution to '{value}', {g.Key} for {string.Join(" or ", g.Select(x => A(x.Word)))}.", id));
    }

    /// <summary>A flow's <c>store</c> when it is for any record, bug or backlog item.</summary>
    const string AnyStore = "any";

    static readonly System.Text.RegularExpressions.Regex FlowId = new("^[a-z0-9][a-z0-9-]{0,63}$");

    /// <summary>A row's <c>flow</c>: a named flow's id, or a graph stored inline.</summary>
    static void CheckRef(JsonNode? flow, string store, string[] types, string where, string owner,
                         RecordTypes table, List<Problem> problems, bool action, Flows flows, string? moveTo = null)
    {
        if (flow is null) return;
        if (flow is JsonValue v && v.TryGetValue<string>(out var id))
        {
            id = id.Trim();
            if (id.Length == 0) return;
            if (!flows.TryGetValue(id, out var named))
            {
                problems.Add(new(where, $"'{owner}' uses the flow '{id}', which does not exist."));
                return;
            }
            if (named.Store != store && named.Store != AnyStore)
            {
                problems.Add(new(where, $"'{owner}' uses '{named.Label}', a flow for {named.Store}, not {store}."));
                return;
            }
            var notFor = named.Types.Length > 0 ? types.Where(t => !named.Types.Contains(t)).ToList() : new List<string>();
            if (notFor.Count > 0)
            {
                // Named by their labels, as the Flows page lists them.
                var labels = named.Types.Select(t => named.Store == AnyStore
                    ? RecordTypes.Stores.Select(st => table.Find(st, t)?.Label).FirstOrDefault(l => l is not null) ?? t
                    : table.Find(named.Store, t)?.Label ?? t);
                problems.Add(new(where, $"'{owner}' uses '{named.Label}', which is available to {string.Join(", ", labels)} only."));
                return;
            }
            CheckFlow(named.Graph, store, types, where, $"{owner}' through '{named.Label}", table, problems, moveTo);
            return;
        }
        CheckFlow(flow, store, types, where, owner, table, problems, moveTo);
    }

    /// <summary>
    /// Check one flow's steps. <paramref name="moveTo"/> is the status of the
    /// move that runs it, when it is a move's: with the flow's own "Change the
    /// status" steps, the statuses the flow can REACH, which a "Set a field"
    /// step that sets the resolution is checked against (STORY-0064).
    /// </summary>
    static void CheckFlow(JsonNode? flow, string store, string[] types, string where, string owner,
                          RecordTypes table, List<Problem> problems, string? moveTo = null)
    {
        if (flow is null) return;
        if (flow is not JsonObject f || f["nodes"] is not JsonArray nodes) { problems.Add(new(where, $"the flow of '{owner}' is not a graph.")); return; }
        var settable = Fields(table, store, types, readable: false);
        var readableFields = Fields(table, store, types, readable: true);
        var statuses = Statuses(table, store, types);
        // A flow checked for one type names it by its label (STORY-0070): the
        // action of a question that sets a story's field is refused as one "a
        // flow cannot set on a question".
        var records = Records(table, store, types);
        var on = types.Length == 1 ? $"on {records}" : "here";
        var reach = nodes.Where(n => Str(n?["type"]) == "set-status").Select(n => Str(n?["config"]?["status"]))
            .Append(moveTo ?? "").Where(s => s.Length > 0).Distinct().ToList();
        foreach (var n in nodes)
        {
            var id = Str(n?["id"]);
            var type = Str(n?["type"]);
            var cfg = n?["config"] as JsonObject;
            if (!StepTypes.Contains(type)) { problems.Add(new(where, $"'{owner}': step '{id}' is a '{type}', which BugDesk cannot run.", id)); continue; }
            switch (type)
            {
                case "set-field" or "clear-field":
                {
                    var field = Str(cfg?["field"]);
                    if (!settable.Contains(field))
                        problems.Add(new(where, $"'{owner}': step '{id}' names the field '{field}', which a flow cannot set {on}.", id));
                    // A resolution is one of its words; an inserted answer is checked when it runs.
                    var value = Str(cfg?["value"]);
                    if (type == "set-field" && field == "resolution" && !value.Contains("${"))
                        CheckResolution(value, store, types, reach, where, owner, id, table, problems);
                    break;
                }
                case "condition":
                {
                    var field = Str(cfg?["field"]);
                    if (!readableFields.Contains(field))
                        problems.Add(new(where, $"'{owner}': condition '{id}' reads '{field}', which is not a field of {records}.", id));
                    break;
                }
                case "set-status":
                {
                    var status = Str(cfg?["status"]);
                    if (!statuses.Contains(status))
                        problems.Add(new(where, $"'{owner}': step '{id}' moves to '{status}', which is not a status of {records}.", id));
                    break;
                }
                case "prompt":
                {
                    if (Str(cfg?["kind"]) == "choice" && (cfg?["choices"] as JsonArray)?.Count is null or 0)
                        problems.Add(new(where, $"'{owner}': prompt '{id}' offers a choice with nothing to choose.", id));
                    break;
                }
                case "add-link":
                {
                    var verb = Str(cfg?["verb"]);
                    if (!LinkVerbs.Contains(verb))
                        problems.Add(new(where, $"'{owner}': step '{id}' adds a '{verb}' link, which is not a link ({string.Join(", ", LinkVerbs)}).", id));
                    if (Str(cfg?["target"]).Length == 0)
                        problems.Add(new(where, $"'{owner}': step '{id}' adds a link to nothing; give it the record to point at.", id));
                    break;
                }
                case "convert":
                    CheckConvert(cfg, store, types, statuses, where, owner, id, table, problems, moves: reach.Count > 0);
                    break;
                case "run-automation":
                {
                    // That it names one of the project's automations is checked
                    // where the automations are known (Automations.MissingInSteps).
                    if (Str(cfg?["automation"]).Length == 0)
                        problems.Add(new(where, $"'{owner}': step '{id}' runs no automation; choose one.", id));
                    var stepIds = nodes.Select(x => Str(x?["id"])).Where(x => x.Length > 0).ToHashSet();
                    if (Automations.ParamsProblem(cfg?["params"], stepIds) is { } why)
                        problems.Add(new(where, $"'{owner}': step '{id}': {why}", id));
                    if (cfg?["wait"] is JsonNode w && w.GetValueKind() is not (System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False))
                        problems.Add(new(where, $"'{owner}': step '{id}': wait is yes or no.", id));
                    // A run that does not wait starts once the save has worked,
                    // on the record the flow ran on. A Convert step that deletes
                    // that record leaves it nothing to run on, and the run would
                    // be lost with no trace (workflow.js checkFlow, the same).
                    if (cfg?["wait"]?.GetValueKind() != System.Text.Json.JsonValueKind.True && DeletesOriginal(nodes))
                        problems.Add(new(where, $"'{owner}': step '{id}' runs after the save, but a Convert step deletes the record it would run on; let it wait, or keep the original.", id));
                    break;
                }
            }
        }
    }

    /// <summary>Does a Convert step of the flow delete the original? Only an
    /// explicit "delete" does: unset is keep or put down (CheckConvert).</summary>
    static bool DeletesOriginal(JsonArray nodes) =>
        nodes.Any(n => Str(n?["type"]) == "convert" && Str(n?["config"]?["original"]) == "delete");

    /// <summary>
    /// "Convert to another type" (STORY-0077), as workflow.js <c>checkFlow</c>
    /// checks it. <c>into</c> is <c>store:type</c>, a type the project has and
    /// still makes, and not the very type the flow runs on alone. <c>original</c>
    /// is <c>move:&lt;status&gt;</c> (a status of these records; left out, the
    /// type's own put-down status when it runs), <c>delete</c> or <c>keep</c>;
    /// a resolution, when given, must be one the status allows. <c>link</c> is
    /// empty or a link verb; with a deleted original it is not used.
    /// <para>
    /// <paramref name="moves"/> says the flow changes the status itself (a
    /// "Change the status" step, or the move that runs it). The original's
    /// status is then the flow's: a step that moves it too would fight it, the
    /// last one silently winning with a resolution worked out for the other —
    /// so only "Leave it as it is" or "Delete it" go with such a flow.
    /// </para>
    /// </summary>
    static void CheckConvert(JsonObject? cfg, string store, string[] types, HashSet<string> statuses, string where,
                             string owner, string id, RecordTypes table, List<Problem> problems, bool moves = false)
    {
        var into = Str(cfg?["into"]);
        var colon = into.IndexOf(':');
        var toStore = colon > 0 ? into[..colon] : "";
        var toType = colon > 0 ? into[(colon + 1)..] : "";
        if (into.Length == 0)
            problems.Add(new(where, $"'{owner}': step '{id}' converts into nothing; choose the type.", id));
        else if (!RecordTypes.Stores.Contains(toStore) || !table.Has(toStore, toType))
            problems.Add(new(where, $"'{owner}': step '{id}' converts into '{into}', which is not a type here.", id));
        else if (table.CreateProblem(toStore, toType) is { } retired)
            problems.Add(new(where, $"'{owner}': step '{id}' converts into '{into}': {retired}", id));
        // A flow for some of a store's types that includes the target would be
        // refused on those records when it runs. A flow for every type of the
        // store (its move table, a flow for any record) is left to that refusal.
        else if (toStore == store && types.Contains(toType) && (types.Length == 1 || types.Length < table.Names(store).Count()))
            problems.Add(new(where, $"'{owner}': step '{id}' converts {A(table.For(store, toType).Word)} into {A(table.For(store, toType).Word)}.", id));
        // Left unset, "The original" is the default the editor showed. FlexDesk
        // stores no value until one is picked, and in a flow that changes the
        // status that default is "Leave it as it is" (workflow.js convertOriginal).
        var original = Str(cfg?["original"]);
        if (original.Length == 0 && moves) original = "keep";
        if (moves && original is not ("delete" or "keep"))
            problems.Add(new(where, $"'{owner}': step '{id}' moves the original, but the flow changes its status too; choose 'Leave it as it is' to keep it where the flow moves it.", id));
        if (original.StartsWith("move:"))
        {
            var status = original[5..];
            if (!statuses.Contains(status))
                problems.Add(new(where, $"'{owner}': step '{id}' moves the original to '{status}', which is not a status of {Records(table, store, types)}.", id));
            // How it ended only where the status asks: elsewhere the step sets
            // none when it runs (workflow.js convertResolution), so a word left
            // over from another choice is ignored, not refused.
            var resolution = Str(cfg?["resolution"]);
            var asks = types.Any(t => table.For(store, t).Status(status) is { Finished: true } st && table.AllowedResolutions(store, st).Count > 0);
            if (asks && resolution.Length > 0 && !resolution.Contains("${"))
                CheckResolution(resolution, store, types, new List<string> { status }, where, owner, id, table, problems);
        }
        else if (original.Length > 0 && original is not ("delete" or "keep" or "down"))
            problems.Add(new(where, $"'{owner}': step '{id}' does '{original}' with the original, which is not keep, delete or a status.", id));
        var link = Str(cfg?["link"]);
        // A link picked before "Delete it" stays in the step, hidden, as the
        // editor keeps hidden values; a deleted original is not linked to when
        // it runs, so that leftover is ignored rather than refused.
        if (link.Length > 0 && original != "delete" && !LinkVerbs.Contains(link))
            problems.Add(new(where, $"'{owner}': step '{id}' adds a '{link}' link, which is not a link ({string.Join(", ", LinkVerbs)}).", id));
    }
}
