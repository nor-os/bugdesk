using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

/// <summary>
/// How a store names and numbers its records — <c>numbering</c> in the committed
/// <c>.bugdesk/project.json</c>, edited from Settings › Record types.
///
/// <code>
/// "numbering": {
///   "bugs":    { "prefix": "BUG", "pad": 4, "start": 1, "step": 1, "previous": [] },
///   "backlog": { "prefix": { "project": "PROJ", "epic": "EPIC", "story": "STORY", "task": "TASK" },
///                "pad": 4, "start": 1, "step": 1, "previous": { "story": ["US"] } }
/// }
/// </code>
///
/// <para>
/// With nothing set, every value is today's: <c>BUG-0042</c>, <c>STORY-0007</c>,
/// padded to four, counting up by one from one.
/// </para>
///
/// <para>
/// A CHANGED PREFIX NEVER RENAMES A FILE. Records keep the names they were
/// written under; only new ones take the new prefix. So every prefix a store
/// has ever used stays readable: the defaults always, and the ones a save
/// replaced, which the save records under <c>previous</c>. A typed reference, a
/// link token and a file name in any of them resolve to the same record — the
/// number is the identity, the prefix only says which store and type.
/// </para>
///
/// <para>
/// TYPES OF THE PROJECT'S OWN (STORY-0067) have prefixes too. A custom backlog
/// type is one more key of the backlog's map; with none, it is filed under its
/// name in capitals (letters only, at most twelve), which stays readable whatever
/// it is renamed to, as a built-in default does. The bug store's types share ONE
/// prefix, and still do unless the project says otherwise: its <c>prefix</c> may
/// become a map, <c>{ "*": "BUG", "incident": "INC" }</c>, where <c>"*"</c> is the
/// shared prefix every built-in bug type (and every custom one without its own)
/// is filed under. A bug's type still comes from its <c>type:</c> line; the
/// prefix only decides when the line names no type the table knows. A prefix a
/// custom bug type gives up is kept in the bug store's one <c>previous</c> list:
/// its records read as bugs of whatever their <c>type:</c> line says.
/// </para>
///
/// <para>
/// A DELETED TYPE'S PREFIXES STAY. Deleting a type of the project's own is only
/// allowed when no record has it, but its records may still sit in the trash
/// and in git history, and an id is never reused: so whatever it filed under is
/// kept — a bug type's in the bug store's flat <c>previous</c>, a backlog
/// type's under <c>previous.&lt;type&gt;</c>, which may therefore name a type the
/// schema no longer has. Those prefixes keep counting for the next id (RecordIds)
/// and keep any other type from taking them (<see cref="Clashes"/>).
/// </para>
///
/// <para>
/// ONE PREFIX, ONE MEANING, FOR EVER (<see cref="Clashes"/>): no prefix may name
/// two types, or both stores — now, before (<c>previous</c>), or by default.
/// <c>X-0042</c> written last year must still mean what it meant.
/// </para>
///
/// <para>
/// An id is still never reused: the next is above every id the store has ever
/// seen (RecordIds), stepped by <c>step</c>, and never below <c>start</c>.
/// </para>
/// </summary>
sealed class Numbering
{
    /// <summary>The default prefix of each backlog type: the record-type table's
    /// seed (RecordTypes.cs), the one place the built-in prefixes are written.</summary>
    static Dictionary<string, string> DefaultBacklog => RecordTypes.BacklogPrefixes;

    static readonly Regex PrefixRx = new("^[A-Za-z]{1,12}$");
    static readonly Regex TypeNameRx = new("^[a-z][a-z0-9_-]{0,39}$");

    /// <summary>The bug store's shared prefix (<c>"*"</c> when <c>prefix</c> is a map).</summary>
    public string BugPrefix { get; private init; } = RecordTypes.BugPrefix;
    /// <summary>The custom bug types with a prefix of their own.</summary>
    public Dictionary<string, string> BugTypePrefix { get; private init; } = new();
    public Dictionary<string, string> BacklogPrefix { get; private init; } = new(DefaultBacklog);
    /// <summary>Each custom backlog type's default prefix — its name in
    /// capitals — which, like a built-in default, is always read.</summary>
    public Dictionary<string, string> CustomBacklogDefault { get; private init; } = new();
    public int BugPad { get; private init; } = 4;
    public int BacklogPad { get; private init; } = 4;
    public int BugStart { get; private init; } = 1;
    public int BacklogStart { get; private init; } = 1;
    public int BugStep { get; private init; } = 1;
    public int BacklogStep { get; private init; } = 1;
    public List<string> BugPrevious { get; private init; } = new();
    public Dictionary<string, List<string>> BacklogPrevious { get; private init; } = new();

    public static readonly Numbering Default = new();

    /// <summary>The prefix a NEW record of this store and type is filed under. A
    /// backlog type with none of its own (a hand-typed one) is written as a task.</summary>
    public string PrefixFor(string store, string type) => store == "bugs"
        ? BugTypePrefix.GetValueOrDefault(type ?? "", BugPrefix)
        : BacklogPrefix.GetValueOrDefault(type ?? "", BacklogPrefix.GetValueOrDefault("task", RecordTypes.BacklogPrefixes["task"]));

    /// <summary>The record's reference: prefix, dash, the id padded as configured.</summary>
    public string Format(string store, string type, int id) =>
        $"{PrefixFor(store, type)}-{Pad(id, store == "bugs" ? BugPad : BacklogPad)}";

    static string Pad(int id, int pad) => pad > 0 ? id.ToString().PadLeft(pad, '0') : id.ToString();

    /// <summary>The file a NEW record of this store and type is written to.</summary>
    public string FileName(string store, string type, int id) => Format(store, type, id) + ".md";

    /// <summary>Every prefix a bug file or reference may carry: the shared one,
    /// each custom type's own, the previous ones and the default.</summary>
    public IEnumerable<string> BugPrefixes() =>
        new[] { BugPrefix }.Concat(BugTypePrefix.Values).Concat(BugPrevious).Append(RecordTypes.BugPrefix)
            .Distinct(StringComparer.OrdinalIgnoreCase);

    /// <summary>Every prefix of the backlog, each with the type it names.</summary>
    public IEnumerable<(string Prefix, string Type)> BacklogPrefixes()
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (t, p) in BacklogPrefix) if (seen.Add(p)) yield return (p, t);
        foreach (var (t, ps) in BacklogPrevious) foreach (var p in ps) if (seen.Add(p)) yield return (p, t);
        foreach (var (t, p) in DefaultBacklog) if (seen.Add(p)) yield return (p, t);
        foreach (var (t, p) in CustomBacklogDefault) if (seen.Add(p)) yield return (p, t);
    }

    /// <summary>
    /// The default prefix of a custom type (docs/record-types.md): its name in
    /// capitals, letters only, cut to twelve — <c>question</c> files as
    /// <c>QUESTION-0012</c> until the project gives it a prefix of its own.
    /// </summary>
    public static string DefaultPrefixOf(string type)
    {
        var letters = new string((type ?? "").Where(char.IsAsciiLetter).ToArray()).ToUpperInvariant();
        return letters.Length > 12 ? letters[..12] : letters;
    }

    /// <summary>Which store and type a prefix names, or null.</summary>
    public (string Store, string Type)? Resolve(string prefix)
    {
        foreach (var (t, p) in BugTypePrefix)
            if (p.Equals(prefix, StringComparison.OrdinalIgnoreCase)) return ("bugs", t);
        if (BugPrefixes().Any(p => p.Equals(prefix, StringComparison.OrdinalIgnoreCase))) return ("bugs", "");
        foreach (var (p, t) in BacklogPrefixes())
            if (p.Equals(prefix, StringComparison.OrdinalIgnoreCase)) return ("backlog", t);
        return null;
    }

    /// <summary>The next id, given the highest the store has ever seen.</summary>
    public int Next(string store, int maxSeen)
    {
        var (start, step) = store == "bugs" ? (BugStart, BugStep) : (BacklogStart, BacklogStep);
        return Math.Max(start, maxSeen + Math.Max(1, step));
    }

    /// <summary>
    /// The file holding record <paramref name="id"/> in <paramref name="dir"/>, under
    /// any prefix the store has used and any padding; null when there is none.
    /// </summary>
    public string? Find(string dir, string store, int id)
    {
        if (!Directory.Exists(dir)) return null;
        var prefixes = store == "bugs" ? BugPrefixes() : BacklogPrefixes().Select(p => p.Prefix);
        var rx = new Regex(@"^(?:" + string.Join("|", prefixes.Select(Regex.Escape)) + @")-0*" + id + @"\.md$",
            RegexOptions.IgnoreCase);
        return Directory.EnumerateFiles(dir, "*.md").FirstOrDefault(f => rx.IsMatch(Path.GetFileName(f)));
    }

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
    static int Int(JsonNode? n, int fallback) =>
        n is JsonValue v && (v.TryGetValue<int>(out var i) || (v.TryGetValue<string>(out var s) && int.TryParse(s, out i))) ? i : fallback;
    static List<string> Strs(JsonNode? n) => n is JsonArray a ? a.Select(Str).Where(s => s.Length > 0).ToList() : new();

    /// <summary>
    /// Read a <c>numbering</c> node. Problems are collected rather than thrown; a
    /// read keeps every valid value and falls back to the default for the rest,
    /// a save is refused on any. <paramref name="custom"/> names each store's
    /// types of the project's own (RecordSchema.Schema.CustomTypes): the only
    /// keys besides the built-in types a prefix map may hold, and the backlog
    /// ones each get their default prefix.
    /// </summary>
    public static Numbering Parse(JsonNode? node, List<string>? problems = null, IReadOnlyDictionary<string, string[]>? custom = null)
    {
        problems ??= new();
        var customBugs = custom?.GetValueOrDefault("bugs") ?? Array.Empty<string>();
        var customBacklog = custom?.GetValueOrDefault("backlog") ?? Array.Empty<string>();
        var customDefaults = customBacklog.ToDictionary(t => t, DefaultPrefixOf);
        if (node is not JsonObject root)
            return customDefaults.Count == 0 ? Default : new Numbering
            {
                BacklogPrefix = DefaultBacklog.Concat(customDefaults).ToDictionary(kv => kv.Key, kv => kv.Value),
                CustomBacklogDefault = customDefaults,
            };
        var bugs = root["bugs"] as JsonObject;
        var backlog = root["backlog"] as JsonObject;

        string CheckPrefix(string p, string where, string fallback)
        {
            if (p.Length == 0) return fallback;
            if (!PrefixRx.IsMatch(p)) { problems.Add($"{where}: '{p}' is not a usable prefix — letters only, at most 12."); return fallback; }
            return p.ToUpperInvariant();
        }
        int CheckPad(JsonNode? n, string where)
        {
            var v = Int(n, 4);
            if (v is < 0 or > 8) { problems.Add($"{where}: padding must be 0 (none) to 8."); return 4; }
            return v;
        }
        int CheckPositive(JsonNode? n, string where, int min)
        {
            var v = Int(n, 1);
            if (v < min) { problems.Add($"{where} must be at least {min}."); return 1; }
            return v;
        }

        // The bug store's prefix: one string for every bug type, as it always
        // was, or a map whose "*" is that string and whose other keys are the
        // custom bug types with one of their own.
        var bugPrefix = RecordTypes.BugPrefix;
        var bugTypePrefix = new Dictionary<string, string>();
        var orphanBugs = new List<string>();
        if (bugs?["prefix"] is JsonObject bm)
            foreach (var (t, v) in bm)
            {
                if (t == "*") { bugPrefix = CheckPrefix(Str(v), "bugs.prefix.*", RecordTypes.BugPrefix); continue; }
                if (RecordTypes.IsBuiltin("bugs", t)) { problems.Add($"bugs.prefix: '{t}' is a built-in bug type, which is filed under the shared prefix \"*\"."); continue; }
                if (!customBugs.Contains(t))
                {
                    // A type that left the schema other than by a schema save (a
                    // hand edit, an entry that stopped parsing) keeps what it
                    // filed under readable, as a deleted type's prefix is: its
                    // records may sit in the trash or in git history, and their
                    // ids must never be handed out again.
                    problems.Add($"bugs.prefix: '{t}' is not a bug type; its prefix is still read.");
                    var gone = CheckPrefix(Str(v), $"bugs.prefix.{t}", "");
                    if (gone.Length > 0) orphanBugs.Add(gone);
                    continue;
                }
                var own = CheckPrefix(Str(v), $"bugs.prefix.{t}", "");
                if (own.Length > 0) bugTypePrefix[t] = own;
            }
        else bugPrefix = CheckPrefix(Str(bugs?["prefix"]), "bugs.prefix", RecordTypes.BugPrefix);
        var backlogPrefix = new Dictionary<string, string>(DefaultBacklog);
        foreach (var (t, p) in customDefaults) backlogPrefix[t] = p;
        bool BacklogType(string t) => DefaultBacklog.ContainsKey(t) || customDefaults.ContainsKey(t);
        var orphanBacklog = new List<(string Type, string Prefix)>();
        if (backlog?["prefix"] is JsonObject bp)
            foreach (var (t, v) in bp)
            {
                if (!BacklogType(t))
                {
                    // As for a bug type above: a type gone by a hand edit keeps
                    // its prefix readable, as previous.<type> would.
                    problems.Add($"backlog.prefix: '{t}' is not a backlog type; its prefix is still read.");
                    var gone = CheckPrefix(Str(v), $"backlog.prefix.{t}", "");
                    if (gone.Length > 0 && TypeNameRx.IsMatch(t)) orphanBacklog.Add((t, gone));
                    continue;
                }
                backlogPrefix[t] = CheckPrefix(Str(v), $"backlog.prefix.{t}", DefaultBacklog.GetValueOrDefault(t) ?? customDefaults[t]);
            }
        // A key of `previous` may name a type the schema no longer has: a deleted
        // type of the project's own keeps what it filed under (see above).
        var previous = new Dictionary<string, List<string>>();
        if (backlog?["previous"] is JsonObject prev)
            foreach (var (t, v) in prev)
                if (BacklogType(t) || TypeNameRx.IsMatch(t)) previous[t] = Strs(v).Select(p => p.ToUpperInvariant()).ToList();
        foreach (var (t, p) in orphanBacklog)
        {
            if (!previous.TryGetValue(t, out var list)) previous[t] = list = new();
            if (!list.Contains(p, StringComparer.OrdinalIgnoreCase)) list.Add(p);
        }

        var n = new Numbering
        {
            BugPrefix = bugPrefix,
            BugTypePrefix = bugTypePrefix,
            BacklogPrefix = backlogPrefix,
            CustomBacklogDefault = customDefaults,
            BugPad = CheckPad(bugs?["pad"], "bugs.pad"),
            BacklogPad = CheckPad(backlog?["pad"], "backlog.pad"),
            BugStart = CheckPositive(bugs?["start"], "bugs.start", 1),
            BacklogStart = CheckPositive(backlog?["start"], "backlog.start", 1),
            BugStep = CheckPositive(bugs?["step"], "bugs.step", 1),
            BacklogStep = CheckPositive(backlog?["step"], "backlog.step", 1),
            BugPrevious = Strs(bugs?["previous"]).Select(p => p.ToUpperInvariant())
                .Concat(orphanBugs).Distinct(StringComparer.OrdinalIgnoreCase).ToList(),
            BacklogPrevious = previous,
        };

        // One prefix, one meaning: a prefix two types (or both stores) share would
        // make `X-0042` mean two records.
        var owners = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [n.BugPrefix] = "bugs" };
        foreach (var (t, p) in n.BugTypePrefix)
        {
            if (owners.TryGetValue(p, out var other)) problems.Add($"the prefix '{p}' is used for both {other} and {t}.");
            else owners[p] = t;
        }
        foreach (var (t, p) in n.BacklogPrefix)
        {
            if (owners.TryGetValue(p, out var other)) problems.Add($"the prefix '{p}' is used for both {other} and {t}.");
            else owners[p] = t;
        }
        return n;
    }

    public JsonObject ToJson() => new()
    {
        ["bugs"] = new JsonObject
        {
            // A string while every bug type shares it, as it always was written.
            ["prefix"] = BugTypePrefix.Count == 0 ? BugPrefix
                : new JsonObject(new[] { KeyValuePair.Create("*", (JsonNode?)JsonValue.Create(BugPrefix)) }
                    .Concat(BugTypePrefix.Select(kv => KeyValuePair.Create(kv.Key, (JsonNode?)JsonValue.Create(kv.Value))))),
            ["pad"] = BugPad, ["start"] = BugStart, ["step"] = BugStep,
            ["previous"] = new JsonArray(BugPrevious.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray()),
        },
        ["backlog"] = new JsonObject
        {
            ["prefix"] = new JsonObject(BacklogPrefix.Select(kv => KeyValuePair.Create(kv.Key, (JsonNode?)JsonValue.Create(kv.Value)))),
            ["pad"] = BacklogPad, ["start"] = BacklogStart, ["step"] = BacklogStep,
            ["previous"] = new JsonObject(BacklogPrevious.Select(kv => KeyValuePair.Create(kv.Key,
                (JsonNode?)new JsonArray(kv.Value.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray())))),
        },
    };

    /// <summary>
    /// The numbering a save produces from <paramref name="before"/>: every prefix
    /// the save replaces is kept under <c>previous</c>, so the records written
    /// under it stay reachable by reference.
    /// </summary>
    public static Numbering Carry(Numbering before, Numbering next)
    {
        var bugPrev = next.BugPrevious.ToList();
        if (!before.BugPrefix.Equals(next.BugPrefix, StringComparison.OrdinalIgnoreCase)) bugPrev.Add(before.BugPrefix);
        // A custom bug type's own prefix it gives up (or a type that goes) stays
        // readable as a bug prefix: its records name their type in frontmatter.
        foreach (var (t, p) in before.BugTypePrefix)
            if (!next.BugTypePrefix.TryGetValue(t, out var np) || !np.Equals(p, StringComparison.OrdinalIgnoreCase)) bugPrev.Add(p);
        var backPrev = next.BacklogPrevious.ToDictionary(kv => kv.Key, kv => kv.Value.ToList());
        foreach (var (t, p) in before.BacklogPrefix)
        {
            if (next.BacklogPrefix.TryGetValue(t, out var np) && np.Equals(p, StringComparison.OrdinalIgnoreCase)) continue;
            if (!backPrev.ContainsKey(t)) backPrev[t] = new();
            backPrev[t].Add(p);
        }
        // Defaults are always readable, so listing them is noise, and so is the
        // shared prefix: an old shared prefix taken back still means "a bug,
        // of whatever type its file says", as it did. But a previous prefix a
        // custom bug type now claims STAYS in the list, so Clashes sees both
        // owners and refuses the save. The bug store's previous list is flat —
        // it does not say which type gave a prefix up (the shared prefix, a
        // type that moved, one that was deleted) — so no type may take one
        // back, not even the type that had it: INC-0009 in the trash may be an
        // incident's, and must not come back as an outage.
        bugPrev = bugPrev.Where(p => !p.Equals(RecordTypes.BugPrefix, StringComparison.OrdinalIgnoreCase) && !p.Equals(next.BugPrefix, StringComparison.OrdinalIgnoreCase))
                         .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        foreach (var t in backPrev.Keys.ToList())
        {
            // A type this save no longer has (a custom one deleted) keeps every
            // prefix it filed under, the one it had until now included (added
            // above): its records may be in the trash or in git history, and
            // their ids must never be handed out again. A custom type's default
            // (its name in capitals) is kept like any other once the type has
            // moved off it — unlike a built-in default it is not read for ever,
            // only when it was really used.
            var cur = next.BacklogPrefix.GetValueOrDefault(t, "");
            backPrev[t] = backPrev[t].Where(p => !DefaultBacklog.Values.Contains(p, StringComparer.OrdinalIgnoreCase)
                                                 && !p.Equals(cur, StringComparison.OrdinalIgnoreCase))
                                     .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (backPrev[t].Count == 0) backPrev.Remove(t);
        }
        return new Numbering
        {
            BugPrefix = next.BugPrefix, BugTypePrefix = next.BugTypePrefix, BacklogPrefix = next.BacklogPrefix,
            CustomBacklogDefault = next.CustomBacklogDefault,
            BugPad = next.BugPad, BacklogPad = next.BacklogPad, BugStart = next.BugStart, BacklogStart = next.BacklogStart,
            BugStep = next.BugStep, BacklogStep = next.BacklogStep, BugPrevious = bugPrev, BacklogPrevious = backPrev,
        };
    }

    /// <summary>
    /// What breaks "one prefix, one meaning, for ever", one message each: a
    /// prefix that any type of either store reads — its current one, one it used
    /// before, a built-in type's default — named by a second type or by the
    /// other store. A custom bug type's own prefix may not be the shared one
    /// either: leaving it empty is how a type shares. Checked on a save, after
    /// <see cref="Carry"/>, so the prefixes the save replaces count as used
    /// before.
    /// <para>
    /// A custom backlog type's DEFAULT (its name in capitals) counts only while
    /// it is the type's prefix — then it is in <c>BacklogPrefix</c> — or once it
    /// was, when Carry keeps it in <c>previous</c>. A type created with a prefix
    /// of its own never filed under its default, so <c>epic-2</c> filed as EPT
    /// is fine, while <c>epic2</c> with none would file as EPIC and is refused.
    /// </para>
    /// </summary>
    public List<string> Clashes()
    {
        var problems = new List<string>();
        // Who reads each prefix: "bugs" for the shared, previous and default
        // bug prefixes, "bugs:<type>" and "backlog:<type>" for a type's own.
        var owners = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
        void Own(string p, string who)
        {
            if (!owners.TryGetValue(p, out var set)) owners[p] = set = new();
            set.Add(who);
        }
        Own(BugPrefix, "bugs");
        foreach (var p in BugPrevious) Own(p, "bugs");
        Own(RecordTypes.BugPrefix, "bugs");
        foreach (var (t, p) in BugTypePrefix) Own(p, $"bugs:{t}");
        foreach (var (t, p) in BacklogPrefix) Own(p, $"backlog:{t}");
        foreach (var (t, ps) in BacklogPrevious) foreach (var p in ps) Own(p, $"backlog:{t}");
        foreach (var (t, p) in DefaultBacklog) Own(p, $"backlog:{t}");
        static string Say(string who) => who == "bugs" ? "bugs" : $"{who[(who.IndexOf(':') + 1)..]} records";
        foreach (var (p, set) in owners.Where(kv => kv.Value.Count > 1).OrderBy(kv => kv.Key, StringComparer.Ordinal))
        {
            var who = set.OrderBy(w => w == "bugs" ? 0 : 1).ThenBy(w => w, StringComparer.Ordinal).ToList();
            problems.Add($"'{p}' already names {Say(who[0])}, so it cannot also name {string.Join(" or ", who.Skip(1).Select(Say))}. A prefix is never reused: records written under it must keep meaning what they meant.");
        }
        return problems;
    }

    /// <summary>The numbering of the store this request is addressed to, or the default.</summary>
    public static Numbering Current => Req.Maybe?.Project.Numbering() ?? Default;
}
