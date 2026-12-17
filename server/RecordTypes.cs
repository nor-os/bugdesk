using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

/// <summary>
/// THE record-type table (EPIC-0063, docs/record-types.md): which types each store
/// holds, what each is called, its file prefix, its icon, where it sits in the
/// tree, and the statuses it walks — each with what it counts as (its category),
/// the part it plays (its role) and the resolutions a finished one asks for.
///
/// <para>
/// ONE TABLE, BECAUSE THERE USED TO BE A DOZEN. The type list was written out in
/// RecordSchema (<c>TypesOf</c>, <c>BuiltinStatuses</c>), in BacklogItem
/// (<c>Ladders</c>, <c>Canon</c>, <c>Prefixes</c>), in Numbering, and again in the
/// UI. Every copy was right, and every copy was one more place a new type would
/// have to be added by hand. Now the built-in types are SEEDED here, as entries
/// like any other, and every one of those places reads them from here: the seed
/// when it needs no project (a static default), or <see cref="Current"/> when it
/// answers a request.
/// </para>
///
/// <para>
/// BUILT PER PROJECT. The seed is overlaid with what the project's
/// <c>project.json</c> says: the custom statuses its <c>schema</c> adds to a
/// built-in type (placed by their <c>after</c>, the way the UI always placed
/// them), the prefixes its <c>numbering</c> gives each type, and its own entries
/// in the resolution catalogue. <see cref="ProjectConfig.RecordTypes"/> builds it
/// and keeps it until the file changes, as it keeps the numbering. A project that
/// configures nothing gets exactly the seed: the same types, statuses, ladders,
/// prefixes and resolutions it always had.
/// </para>
///
/// <para>
/// TYPES OF THE PROJECT'S OWN (STORY-0067) are entries of <c>schema</c> marked
/// <c>"custom": true</c>, and follow the built-in ones in the order the file
/// lists them. Each says everything a seed says — label, plural, icon, colour,
/// parents — and its statuses are its whole lifecycle. A RETIRED type is still a
/// type: its records read, show and edit as any other's, and it is in every list
/// that draws records; only creating one is refused (<see cref="CreateProblem"/>).
/// </para>
///
/// <para>
/// ROLES (STORY-0066) say which status of a type plays each part: where a new
/// record starts, where it is worked on, where it goes for review, and how it
/// ends — done, or dropped. They are seeded as the contract's table says (open
/// is the bug store's start, investigation its work, testing its review, closed
/// its done; draft, refined, in-progress, review, done and dropped the
/// backlog's), and a project may give a custom status a role, or move one with
/// an override. Everything that used to name a built-in status for its part —
/// a new record's first status, the duplicate and convert acts that put a record
/// down, a retype's clamp — asks the table for the role instead, so an
/// unconfigured project lands exactly where it always did.
/// </para>
///
/// <para>
/// THE ROLE RULES are checked here, where a type's whole lifecycle is known: a
/// role is held by at most one status; <c>done</c> and <c>dropped</c> are
/// finished and the others are not; and a type has a <c>start</c> and at least
/// one finished status. A broken rule is a <see cref="TypeProblems"/> entry naming
/// the type by its label. Reading shrugs it off — the status keeps its place and
/// loses the role, a type with no start begins at its first status — and a save
/// refuses it (POST /api/project/schema).
/// </para>
///
/// <para>
/// RESOLUTIONS BELONG TO FINISHED STATUSES (STORY-0064). Each store has one
/// catalogue — the six built-in words, then the project's own — so a filter has
/// one list to offer; each finished status says which of them a record that ends
/// there may have ended as, and which a move preselects. They are seeded as the
/// contract's table says: closed allows all six and defaults to fixed, dropped
/// allows all six and defaults to wont-fix, done asks for none. A project
/// changes a custom status's on the status itself and a built-in one's through
/// <c>overrides</c>; a name that is not in the catalogue, or a default the
/// status does not allow, is a <see cref="TypeProblems"/> entry like a broken
/// role, so a save refuses it and a read shrugs it off (the name is not offered,
/// the default falls back). The server's own checks — a patch's resolution, the
/// duplicate acts, a flow's "Set a field" step — ask <see cref="ResolutionProblem"/>.
/// </para>
///
/// <para>
/// THE BUILT-IN TYPES ARE EDITABLE (STORY-0073), through their own entries in
/// <c>schema</c>: a label, plural, icon, colour and parents of the project's
/// choosing, <c>retired</c> (never deleted — the seed is in the code), and per
/// built-in status a label, or <c>removed</c>, beside the role and resolutions
/// an override already changed. A removed status is off the type's lifecycle
/// and its ladder; the role rules still hold over what is left, so a Chore that
/// drops <c>testing</c> simply has no review, and one that drops <c>open</c>
/// must give <c>start</c> to another status. What a built-in status COUNTS AS
/// never changes, and neither does any name. Everything that used to name a
/// built-in type or status for its part reads the table, so a relabelled or
/// retired built-in behaves as consistently as a type of the project's own.
/// </para>
///
/// <para>
/// Nothing here ever rewrites a record. A type or a status the table does not
/// know is still READ: an unknown backlog type walks the story ladder, an unknown
/// bug type the bug's, exactly as a hand-edited file always did.
/// </para>
/// </summary>
sealed class RecordTypes
{
    public static readonly string[] Stores = { "bugs", "backlog" };

    static readonly Regex NameRx = new("^[a-z][a-z0-9_-]{0,39}$");
    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";

    /* ── the seed ──────────────────────────────────────────────────────── */

    /// <summary>
    /// The prefix every bug type is filed under: the bug store has ONE prefix,
    /// and a bug's type comes from its frontmatter. (A custom bug type may be
    /// given one of its own, Numbering.cs; a built-in one never is.)
    /// </summary>
    public const string BugPrefix = "BUG";

    /// <summary>
    /// File prefix per backlog type: the defaults, before a project's
    /// <c>numbering</c> renames them.
    /// <para>
    /// <c>project</c> is <c>PROJ</c>, not <c>PROJECT</c>: the reference is read
    /// and typed constantly ("PROJ-0004 is late") and the four prefixes line up
    /// in a fixed-width column. Nothing may derive the prefix by upper-casing
    /// the type. scripts/test-ui.mjs lifts this literal out of this file and
    /// holds the UI's two copies to it, so keep it one plain dictionary.
    /// </para>
    /// </summary>
    public static readonly Dictionary<string, string> BacklogPrefixes = new()
    {
        ["project"] = "PROJ", ["epic"] = "EPIC", ["story"] = "STORY", ["task"] = "TASK",
    };

    /// <summary>
    /// How a finished record ended (STORY-0050): the <c>resolution</c> line a
    /// close, a drop or a duplicate writes, the same six words in both stores.
    /// The start of each store's catalogue; a project may add its own after them
    /// (<c>resolutions.&lt;store&gt;</c>) but never rename or remove these.
    /// </summary>
    public static readonly (string Name, string Label)[] BuiltinResolutions =
    {
        ("fixed", "Fixed"), ("wont-fix", "Won't fix"), ("cannot-reproduce", "Cannot reproduce"),
        ("not-a-bug", "Not a bug"), ("works-as-designed", "Works as designed"), ("duplicate", "Duplicate"),
    };

    /// <summary>What a finished status that names no default of its own
    /// preselects: a bug is closed as fixed, an item dropped as won't-fix.</summary>
    public static string DefaultResolution(string store) => store == "bugs" ? "fixed" : "wont-fix";

    /// <summary>Every frontmatter key a store's records use for themselves.
    /// Anything else in a record's frontmatter is a custom field.</summary>
    public static readonly Dictionary<string, HashSet<string>> BuiltinKeys = new()
    {
        ["bugs"] = new(StringComparer.OrdinalIgnoreCase)
        {
            "id", "title", "status", "severity", "type", "subsystem", "assignee", "reporter",
            "labels", "links", "resolution", "created", "updated", "converted_to", "converted_from",
        },
        ["backlog"] = new(StringComparer.OrdinalIgnoreCase)
        {
            "id", "type", "title", "status", "parent", "phase", "assignee", "reporter", "due",
            "points", "subsystem", "labels", "links", "resolution", "created", "updated", "converted_to", "converted_from",
        },
    };

    /// <summary>The built-in fields a project may hide. Everything else —
    /// id, title, status, type, created, updated, and the assignee, reporter and
    /// parent the claim, handback and tree depend on — is always shown.</summary>
    public static readonly Dictionary<string, string[]> Hideable = new()
    {
        ["bugs"] = new[] { "severity", "subsystem", "labels", "links", "resolution" },
        ["backlog"] = new[] { "phase", "due", "points", "subsystem", "labels", "links", "resolution" },
    };

    /// <summary>One built-in status as seeded: <c>Resolutions</c> null means the
    /// whole catalogue, empty means it asks for none.</summary>
    sealed record StatusSeed(string Name, string Label, string Category, string Role, string[]? Resolutions, string Resolution);

    /// <summary>
    /// The built-in statuses of each store, in lifecycle order, with what each
    /// counts as and the part it plays. The status VOCABULARY is the store's; the
    /// LADDER each type walks through it is the type's (below).
    /// </summary>
    static readonly Dictionary<string, StatusSeed[]> SeedStatuses = new()
    {
        ["bugs"] = new StatusSeed[]
        {
            new("open", "Open", "active", "start", null, ""),
            new("investigation", "Investigation", "active", "work", null, ""),
            new("testing", "Testing", "active", "review", null, ""),
            new("closed", "Closed", "finished", "done", null, "fixed"),
        },
        ["backlog"] = new StatusSeed[]
        {
            new("draft", "Draft", "active", "start", null, ""),
            new("refined", "Refined", "active", "ready", null, ""),
            new("in-progress", "In progress", "active", "work", null, ""),
            new("review", "Review", "active", "review", null, ""),
            // Done asks nothing: the work speaks for itself. Dropped asks why.
            new("done", "Done", "finished", "done", Array.Empty<string>(), ""),
            new("dropped", "Dropped", "finished", "dropped", null, "wont-fix"),
        },
    };

    /// <summary>One built-in type as seeded: <c>Ladder</c> is the statuses it
    /// walks, in order — a backlog type's <c>dropped</c> is off every ladder and
    /// always legal, so it is added to every backlog type, not listed.</summary>
    sealed record TypeSeed(string Name, string Label, string Plural, string Icon, string[] Parents, string[] Ladder);

    /// <summary>
    /// The built-in types, in the order every list shows them (and the tests pin).
    /// <para>
    /// An epic is never "in review" — its stories are, and an epic reviewed as a
    /// unit is a status nobody can act on. A task inherits its story's acceptance
    /// criteria, so it has nothing of its own to refine and nothing separate to
    /// review. A PROJECT is a container with a start and an end, not a unit of
    /// work: nothing about it is refined or reviewed, so it walks the short
    /// ladder. It exists for TRACKER mode, and is a type in every mode so a store
    /// written by a tracker still reads in a plain backlog.
    /// </para>
    /// <para>
    /// <c>Parents</c> is the conventional level first: the picker preselects it
    /// and New item takes it as the default. It is guidance, never enforced — a
    /// story straight under a project is a perfectly good tree (BacklogItem).
    /// The bug store's <c>task</c> is shown as "Chore": the word task belongs to
    /// the backlog, and the stored value stays <c>task</c> so no file changes.
    /// </para>
    /// </summary>
    static readonly Dictionary<string, TypeSeed[]> SeedTypes = new()
    {
        ["bugs"] = new TypeSeed[]
        {
            new("bug", "Bug", "Bugs", "bug_report", Array.Empty<string>(), new[] { "open", "investigation", "testing", "closed" }),
            new("regression", "Regression", "Regressions", "history", Array.Empty<string>(), new[] { "open", "investigation", "testing", "closed" }),
            new("task", "Chore", "Chores", "build", Array.Empty<string>(), new[] { "open", "investigation", "testing", "closed" }),
        },
        ["backlog"] = new TypeSeed[]
        {
            new("project", "Project", "Projects", "folder_special", Array.Empty<string>(), new[] { "draft", "in-progress", "done" }),
            new("epic", "Epic", "Epics", "workspaces", new[] { "project" }, new[] { "draft", "refined", "in-progress", "done" }),
            new("story", "Story", "Stories", "article", new[] { "epic", "project" }, new[] { "draft", "refined", "in-progress", "review", "done" }),
            new("task", "Task", "Tasks", "check_box_outline_blank", new[] { "story", "epic", "project" }, new[] { "draft", "in-progress", "done" }),
        },
    };

    /// <summary>The type an UNKNOWN type in a file is read as: a story (the
    /// full ladder, so a bad <c>type</c> still offers every move rather than
    /// none), or a bug.</summary>
    static string FallbackOf(string store) => store == "bugs" ? "bug" : "story";

    /// <summary>The built-in type names of a store, in order — what a schema is
    /// seeded with before any project is read.</summary>
    public static string[] BuiltinTypes(string store) =>
        SeedTypes.TryGetValue(store, out var t) ? t.Select(x => x.Name).ToArray() : Array.Empty<string>();

    /// <summary>Is <paramref name="type"/> one of the store's built-in types?</summary>
    public static bool IsBuiltin(string store, string type) => BuiltinTypes(store).Contains(type);

    /// <summary>The built-in statuses a built-in type walks — its ladder, and
    /// <c>dropped</c> in the backlog — or none for a type the seed does not hold.
    /// What an override may name.</summary>
    public static string[] SeedStatusNames(string store, string type)
    {
        var seed = SeedTypes.GetValueOrDefault(store)?.FirstOrDefault(t => t.Name == type);
        if (seed is null) return Array.Empty<string>();
        return store == "backlog" ? seed.Ladder.Append("dropped").ToArray() : seed.Ladder;
    }

    /// <summary>A built-in type's label ("Chore" for the bug store's task), or
    /// the name itself — what a message about the type calls it.</summary>
    public static string SeedLabel(string store, string type) =>
        SeedTypes.GetValueOrDefault(store)?.FirstOrDefault(t => t.Name == type)?.Label ?? type;

    /// <summary>The built-in statuses of a store, as <c>(name, category)</c>, in
    /// order — the vocabulary every built-in type walks part of.</summary>
    public static (string Name, string Category)[] BuiltinStatuses(string store) =>
        SeedStatuses.TryGetValue(store, out var s) ? s.Select(x => (x.Name, x.Category)).ToArray() : Array.Empty<(string, string)>();

    /* ── the table ─────────────────────────────────────────────────────── */

    /// <summary>
    /// One status of a type. <c>Resolutions</c> is null for the whole catalogue
    /// (and on a status that is not finished, which asks for none);
    /// <c>Resolution</c> is the default, '' for none. <c>Custom</c> marks a status
    /// the project added; <c>After</c> is where it said to put it.
    /// </summary>
    public sealed record StatusEntry(string Name, string Label, string Category, string Role,
        IReadOnlyList<string>? Resolutions, string Resolution, bool Custom, string After)
    {
        public bool Finished => Category == "finished";
    }

    /// <summary>One type of a store, with everything the table answers about it.</summary>
    public sealed record TypeEntry(string Store, string Name, string Label, string Plural, string Icon, string Color,
        IReadOnlyList<string> Parents, string Prefix, bool Custom, bool Retired, string From, int Order,
        IReadOnlyList<StatusEntry> Statuses, IReadOnlyList<string> Ladder)
    {
        /// <summary>The types a record of this type may hold (STORY-0082): null
        /// for any — the built-in rule, which only stops cycles — and empty for none.</summary>
        public IReadOnlyList<string>? Children { get; init; }

        /// <summary>Does a record of this type walk a lifecycle of its own
        /// (STORY-0083)? False for a type like Allocation: one status, no moves,
        /// and its records follow the record they sit under — they never hold
        /// it open, and they are not work of their own on a board.</summary>
        public bool Lifecycle { get; init; } = true;

        /// <summary>Does New offer this type? False for one whose records are
        /// made where they belong, as an allocation is from its parent's table.</summary>
        public bool OfferNew { get; init; } = true;

        /// <summary>May a record of <paramref name="child"/> sit under one of this type?</summary>
        public bool Takes(string? child) => Children is null || Children.Contains(child ?? "");

        /// <summary>The status entry, or null when this type does not have it.</summary>
        public StatusEntry? Status(string? name) => Statuses.FirstOrDefault(s => s.Name == name);

        /// <summary>May a record of this type hold <paramref name="status"/>?</summary>
        public bool Allows(string? status) => Status(status) is not null;

        /// <summary>The status that plays <paramref name="role"/>, or null.</summary>
        public string? StatusOf(string role) => Statuses.FirstOrDefault(s => s.Role == role)?.Name;

        /// <summary>
        /// Where a new record of this type begins: its <c>start</c> status. A type
        /// whose project.json took the role away (a save refuses that, a hand edit
        /// does not) begins at its first status that is not finished, so filing
        /// one still works.
        /// </summary>
        public string Start => StatusOf("start")
            ?? Statuses.FirstOrDefault(s => !s.Finished)?.Name ?? Statuses.FirstOrDefault()?.Name ?? "";

        /// <summary>
        /// Where a record of this type is PUT DOWN without being finished — a
        /// duplicate, a record converted into the other store: its <c>dropped</c>
        /// status, or its <c>done</c> one when it has none (a bug type has no
        /// dropped: a duplicate bug is closed), else its first finished status.
        /// </summary>
        public string PutDown => StatusOf("dropped") ?? StatusOf("done")
            ?? Statuses.FirstOrDefault(s => s.Finished)?.Name ?? Start;

        /// <summary>The role <paramref name="status"/> plays in this type, '' for none.
        /// A status the type no longer walks answers as <see cref="Known"/> does.</summary>
        public string RoleOf(string? status) => Known(status)?.Role ?? "";

        /// <summary>Is <paramref name="status"/> one of this type's finished ones?
        /// An unknown status is not: it stays in the open views, where somebody sees it.
        /// A built-in status the type no longer walks still COUNTS AS what it always
        /// did (<see cref="Known"/>), so a dropped task left in <c>dropped</c> after
        /// the type took it off stays finished, as the UI shows it.</summary>
        public bool IsFinished(string? status) => Known(status)?.Finished == true;

        /// <summary>
        /// The status entry for READING a record that holds <paramref name="status"/>:
        /// the type's own, else — for a built-in status the type took off
        /// (STORY-0073) — what it was, from <see cref="RemovedStatuses"/>. Its
        /// category never changes (docs/record-types.md), so a record left standing
        /// there is still finished or open as it was, and a retype maps it by that.
        /// Never for moving: <see cref="Allows"/>, the ladder and the roles a move
        /// looks for read <see cref="Statuses"/> alone.
        /// </summary>
        public StatusEntry? Known(string? name) => Status(name) ?? RemovedStatuses.FirstOrDefault(s => s.Name == name);

        /// <summary>How the type is named inside a sentence: "a chore", "a story".</summary>
        public string Word => Label.ToLowerInvariant();

        /// <summary>
        /// The built-in statuses this type no longer walks (an override's
        /// <c>removed</c>, STORY-0073). Not among its <see cref="Statuses"/>, so
        /// nothing moves a record there and no record starts there — but a record
        /// that holds one anyway (a pull, a hand edit: a save is refused while
        /// any does) still reads, and its page still saves it where it stands.
        /// </summary>
        public IReadOnlyList<string> Removed { get; init; } = Array.Empty<string>();

        /// <summary>
        /// What each of <see cref="Removed"/> was: its label (the override's, else
        /// the seed's), its fixed category, and its seeded role — unless another
        /// status of the type now plays that role, so a role is never read as held
        /// twice. No resolutions of its own: a record there is held to the catalogue.
        /// </summary>
        public IReadOnlyList<StatusEntry> RemovedStatuses { get; init; } = Array.Empty<StatusEntry>();
    }

    readonly Dictionary<string, List<TypeEntry>> _types = new();
    readonly Dictionary<string, List<(string Name, string Label)>> _resolutions = new();

    /// <summary>The schema the table was built from — custom fields and the
    /// statuses it added — for whatever reads fields alongside the types.</summary>
    public RecordSchema.Schema Schema { get; }

    /// <summary>What was wrong with the parts of project.json the table read
    /// for itself (the resolution catalogue); the schema's own are in Schema.</summary>
    public List<string> Warnings { get; } = new();

    /// <summary>
    /// What is wrong with a type's lifecycle as a whole — the role rules — one
    /// message per broken rule, naming the type by its label. Kept apart from
    /// <see cref="Warnings"/> because a schema save is refused for these and not
    /// for a slip in the resolution catalogue, which that save does not write.
    /// </summary>
    public List<string> TypeProblems { get; } = new();

    readonly Numbering _numbering;

    RecordTypes(RecordSchema.Schema schema, Numbering numbering) { Schema = schema; _numbering = numbering; }

    /// <summary>
    /// Everything a record's PARSE reads from this table: each store's type
    /// names and the numbering's prefixes (a file under a custom type's prefix
    /// reads as that type). The record caches compare it on every lookup
    /// (RecordCache.cs), so a project.json changed by a pull or a hand edit
    /// re-reads the files a save would have — and only then. Worked out once
    /// per table; the table is immutable.
    /// </summary>
    public string ParseStamp => _parseStamp ??=
        string.Join(";", Stores.Select(s => s + ":" + string.Join(",", Names(s)))) + ";" + _numbering.ToJson().ToJsonString();
    string? _parseStamp;

    /// <summary>The catalogue's names for a store, for the checks below.</summary>
    HashSet<string> CatalogueNames(string store) => Resolutions(store).Select(r => r.Name).ToHashSet();

    /// <summary>The seed alone: every built-in type, no project. What a static
    /// default reads, and what <see cref="Current"/> is outside a request. Built
    /// on first use, not in the static initialiser, because it reads RecordSchema
    /// and Numbering, whose own defaults read this class's seed.</summary>
    public static RecordTypes Seed => _seed.Value;
    static readonly Lazy<RecordTypes> _seed = new(() => Build(RecordSchema.Parse(null), Numbering.Default, null));

    /// <summary>The table of the store this request is addressed to, or the seed.</summary>
    public static RecordTypes Current => Req.Maybe?.Project.RecordTypes() ?? Seed;

    /// <summary>
    /// The table for a project: the seed, overlaid with its schema's custom
    /// statuses, its numbering's prefixes and its resolution catalogue
    /// (<paramref name="resolutions"/>, the raw <c>resolutions</c> node). Never
    /// throws; a bad catalogue entry is skipped with a warning.
    /// <para>
    /// "Never throws" is load-bearing: the table is read by every page that
    /// lists records, so a typo in a committed project.json must cost a warning,
    /// not every page. That is why each node is checked for its kind before it is
    /// indexed by name — JsonNode's string indexer throws on an array or a plain
    /// value (<c>"resolutions": []</c>, or <c>["answered"]</c> where a list of
    /// <c>{name, label}</c> was meant), and a throw here would repeat on every
    /// request, because nothing is cached until the build succeeds.
    /// </para>
    /// </summary>
    public static RecordTypes Build(RecordSchema.Schema schema, Numbering numbering, JsonNode? resolutions)
    {
        var table = new RecordTypes(schema, numbering);
        var byStore = resolutions as JsonObject;
        if (resolutions is not null && byStore is null)
            table.Warnings.Add("resolutions is not an object of lists by store; only the built-in resolutions are in effect.");
        foreach (var store in Stores)
        {
            // The catalogue first: every status's resolutions are checked against it.
            table._resolutions[store] = Catalogue(store, byStore?[store], table.Warnings);
            var list = new List<TypeEntry>();
            var order = 0;
            foreach (var seed in SeedTypes[store])
                list.Add(Entry(store, seed, seed.Name, order++, schema.For(store, seed.Name), numbering,
                    table.CatalogueNames(store), table.TypeProblems));
            // The project's own types follow the built-in ones, in file order.
            foreach (var (name, spec) in schema.Types.GetValueOrDefault(store) ?? new())
                if (spec.Meta is not null)
                    list.Add(CustomEntry(store, name, order++, spec, numbering, table.CatalogueNames(store), table.TypeProblems));
            // A store needs a type to file under: retiring every one of them
            // (built-in ones included, STORY-0073) would leave New item empty.
            if (list.Count > 0 && list.All(t => t.Retired))
                table.TypeProblems.Add($"Every {(store == "bugs" ? "bug" : "backlog")} type is retired, so nothing new could be filed there. Keep one of them.");
            table._types[store] = list;
        }
        return table;
    }

    /// <summary>A type's entry from its seed. <paramref name="name"/> is the seed's
    /// own, or — for the fallback an unknown type is read as — the unknown name,
    /// with an empty <paramref name="spec"/>: none of the project's statuses or roles.
    /// What breaks a role rule is added to <paramref name="problems"/>.</summary>
    static TypeEntry Entry(string store, TypeSeed seed, string name, int order,
                           RecordSchema.TypeSpec spec, Numbering numbering, HashSet<string> catalogue, List<string> problems)
    {
        var byName = SeedStatuses[store].ToDictionary(s => s.Name);
        var builtin = seed.Ladder.Select(n => byName[n]).ToList();
        if (store == "backlog") builtin.Add(byName["dropped"]);
        // What the project says about the type itself (STORY-0073): a label, a
        // plural, an icon, a colour, its parents, retired. Each absent key is
        // the seed's own, so an entry that says none of them is the seed.
        var look = spec.Look;
        var label = look?.Label ?? seed.Label;
        // A status the type no longer walks (STORY-0073) is off its lifecycle
        // and its ladder: no move goes there, and a new record never starts
        // there. The word stays the store's, and a record that holds it still
        // reads (TypeEntry.Removed).
        var removed = builtin.Where(s => spec.Overrides.GetValueOrDefault(s.Name)?.Removed == true).Select(s => s.Name).ToList();
        var statuses = builtin.Where(s => !removed.Contains(s.Name)).Select(s =>
        {
            spec.Overrides.TryGetValue(s.Name, out var o);
            var sl = o?.Label ?? s.Label;
            // An override's list replaces the seeded one ("*": the whole
            // catalogue); its default, the seeded default — which still applies
            // when the new list allows it.
            var (list, def) = s.Category == "finished"
                ? Settle(store, label, sl, o?.AnyResolution == true ? null : o?.Resolutions ?? s.Resolutions,
                         o?.Resolution, s.Resolution, catalogue, problems)
                : (null, "");
            return new StatusEntry(s.Name, sl, s.Category, o?.Role ?? s.Role, list, def, false, "");
        }).ToList();
        Place(store, label, statuses, spec.Statuses, catalogue, problems);
        CheckRoles(label, statuses, problems, look?.Lifecycle ?? true);
        var gone = builtin.Where(s => removed.Contains(s.Name)).Select(s =>
        {
            var o = spec.Overrides.GetValueOrDefault(s.Name);
            var role = o?.Role ?? s.Role;
            if (role.Length > 0 && statuses.Any(x => x.Role == role)) role = "";
            return new StatusEntry(s.Name, o?.Label ?? s.Label, s.Category, role, null, "", false, "");
        }).ToList();
        return new TypeEntry(store, name, label, look?.Plural ?? (look?.Label is null ? seed.Plural : label + "s"),
            look?.Icon ?? seed.Icon, look?.Color ?? "", look?.Parents ?? (IReadOnlyList<string>)seed.Parents,
            PrefixOf(numbering, store, name), false, look?.Retired == true, "", order, statuses,
            seed.Ladder.Where(n => !removed.Contains(n)).ToList())
        {
            Removed = removed,
            RemovedStatuses = gone,
            Children = look?.Children,
            Lifecycle = look?.Lifecycle ?? true,
            OfferNew = look?.OfferNew ?? true,
        };
    }

    /// <summary>
    /// A type of the project's own (STORY-0067): everything it is comes from its
    /// entry — its label, icon, parents, retired flag, and its statuses, which are
    /// its whole lifecycle in the order written. Its ladder is that lifecycle
    /// without the status that plays <c>dropped</c>, as a built-in backlog type's
    /// is without <c>dropped</c>. The role and resolution rules are the same as a
    /// built-in type's, checked the same way.
    /// </summary>
    static TypeEntry CustomEntry(string store, string name, int order, RecordSchema.TypeSpec spec, Numbering numbering,
                                 HashSet<string> catalogue, List<string> problems)
    {
        var meta = spec.Meta!;
        var statuses = spec.Statuses.Select(c =>
        {
            var (list, def) = c.Category == "finished"
                ? Settle(store, meta.Label, c.Label, c.Resolutions, c.Resolution, "", catalogue, problems)
                : (null, "");
            return new StatusEntry(c.Name, c.Label, c.Category, c.Role, list, def, false, "");
        }).ToList();
        CheckRoles(meta.Label, statuses, problems, meta.Lifecycle);
        var ladder = statuses.Where(s => s.Role != "dropped").Select(s => s.Name).ToList();
        return new TypeEntry(store, name, meta.Label, meta.Plural, meta.Icon.Length > 0 ? meta.Icon : "label", meta.Color,
            meta.Parents, PrefixOf(numbering, store, name), true, meta.Retired, meta.From, order, statuses, ladder)
        {
            Children = meta.Children,
            Lifecycle = meta.Lifecycle,
            OfferNew = meta.OfferNew,
        };
    }

    /// <summary>
    /// The role rules for one type's lifecycle (docs/record-types.md), applied in
    /// place: a role on the wrong kind of status, or held by a second status, is
    /// taken off it — the type's own statuses first, so a custom status can never
    /// quietly take the part a built-in one plays — and every broken rule is
    /// reported in <paramref name="problems"/>, naming the type by its
    /// <paramref name="label"/>. Shared by the built-in types and the custom ones
    /// (STORY-0067).
    /// </summary>
    static void CheckRoles(string label, List<StatusEntry> statuses, List<string> problems, bool lifecycle = true)
    {
        // A type with no lifecycle of its own (STORY-0083) has exactly one
        // status, which plays no part: nothing starts, moves or ends there.
        if (!lifecycle)
        {
            if (statuses.Count != 1)
                problems.Add($"{label} has no lifecycle of its own, so it has exactly one status (it has {statuses.Count}).");
            return;
        }
        var held = new Dictionary<string, StatusEntry>();
        foreach (var i in Enumerable.Range(0, statuses.Count).OrderBy(i => statuses[i].Custom ? 1 : 0).ThenBy(i => i))
        {
            var s = statuses[i];
            if (s.Role.Length == 0) continue;
            string? wrong = null;
            if (s.Role is "done" or "dropped" && !s.Finished)
                wrong = $"{label}: {s.Label} cannot have the role {s.Role}, because only a finished status can end a record.";
            else if (s.Role is not ("done" or "dropped") && s.Finished)
                wrong = $"{label}: {s.Label} is finished, so it cannot have the role {s.Role}; only done and dropped belong to a finished status.";
            else if (held.TryGetValue(s.Role, out var first))
                wrong = $"{label}: {first.Label} and {s.Label} both have the role {s.Role}; each role is held by at most one status.";
            if (wrong is null) { held[s.Role] = s; continue; }
            problems.Add(wrong);
            statuses[i] = s with { Role = "" };
        }
        var word = label.ToLowerInvariant();
        if (!held.ContainsKey("start"))
            problems.Add($"{label} has no start status. Give one status the role start: it is where a new {word} begins.");
        if (!statuses.Any(s => s.Finished))
            problems.Add($"{label} has no finished status. Give it at least one status in the finished category, or a {word} could never end.");
    }

    /// <summary>
    /// Add a built-in type's custom statuses to its lifecycle: each after the
    /// status it names in <c>after</c>; otherwise a finished one at the end, and
    /// any other before the first finished one. The UI placed them this way
    /// (schema.js <c>withCustomStatuses</c>) before there was a table; now both
    /// sides read the order from here. A custom status is a place a record can be
    /// PUT, not a rung: it is in the type's statuses, never in its ladder.
    /// </summary>
    static void Place(string store, string typeLabel, List<StatusEntry> statuses, IEnumerable<RecordSchema.Status> custom,
                      HashSet<string> catalogue, List<string> problems)
    {
        foreach (var c in custom)
        {
            if (statuses.Any(s => s.Name == c.Name)) continue;
            var finished = c.Category == "finished";
            var (list, def) = finished
                ? Settle(store, typeLabel, c.Label, c.Resolutions, c.Resolution, "", catalogue, problems)
                : (null, "");
            var entry = new StatusEntry(c.Name, c.Label, c.Category, c.Role, list, def, true, c.After);
            var at = c.After.Length > 0 ? statuses.FindIndex(s => s.Name == c.After) : -1;
            if (at >= 0) statuses.Insert(at + 1, entry);
            else if (finished) statuses.Add(entry);
            else
            {
                var first = statuses.FindIndex(s => s.Finished);
                statuses.Insert(first < 0 ? statuses.Count : first, entry);
            }
        }
    }

    /// <summary>
    /// A finished status's resolutions as the table holds them, checked against
    /// the store's <paramref name="catalogue"/>: <c>(list, default)</c>, the list
    /// null for the whole catalogue. A name the catalogue lacks, or a
    /// <paramref name="given"/> default the status does not allow, is reported in
    /// <paramref name="problems"/> naming the type and the status by their labels,
    /// and left out. A list whose every name was left out is read as the whole
    /// catalogue rather than as "asks for none": a typo must not stop a record
    /// from being closed. With no default of its own, a status preselects
    /// <paramref name="fallback"/> (a built-in's seeded one) when it allows it,
    /// else the store's (fixed, wont-fix) when it allows the whole catalogue, else
    /// the first it lists.
    /// </summary>
    static (IReadOnlyList<string>? List, string Default) Settle(string store, string typeLabel, string statusLabel,
        IReadOnlyList<string>? list, string? given, string fallback, HashSet<string> catalogue, List<string> problems)
    {
        if (list is not null)
        {
            foreach (var r in list.Where(r => !catalogue.Contains(r)))
                problems.Add($"{typeLabel}: {statusLabel} allows the resolution '{r}', which is not in the resolution catalogue. Add it to the catalogue first, or take it off the status.");
            var known = list.Where(catalogue.Contains).ToList();
            list = known.Count == 0 && list.Count > 0 ? null : known;
        }
        bool Allowed(string r) => list is null ? catalogue.Contains(r) : list.Contains(r);
        if (!string.IsNullOrEmpty(given))
        {
            if (Allowed(given)) return (list, given);
            problems.Add(list is { Count: 0 }
                ? $"{typeLabel}: {statusLabel} asks for no resolution, so it cannot preselect '{given}'."
                : $"{typeLabel}: {statusLabel} preselects the resolution '{given}', which it does not allow.");
        }
        if (fallback.Length > 0 && Allowed(fallback)) return (list, fallback);
        return (list, list is null ? DefaultResolution(store) : list.FirstOrDefault() ?? "");
    }

    /// <summary>The prefix a new record of the type is filed under — as
    /// Numbering.Format writes it, so an unknown backlog type gets the task's.</summary>
    static string PrefixOf(Numbering n, string store, string type) => n.PrefixFor(store, type);

    /// <summary>
    /// A store's resolution catalogue: the six built-in words, then the project's
    /// own <c>{name, label}</c> entries. A built-in name cannot be redefined, and a
    /// custom name follows the status-name rule.
    /// </summary>
    static List<(string Name, string Label)> Catalogue(string store, JsonNode? node, List<string> warnings)
    {
        var list = BuiltinResolutions.ToList();
        if (node is null) return list;
        if (node is not JsonArray arr)
        {
            warnings.Add($"resolutions.{store} is not a list; only the built-in resolutions are in effect.");
            return list;
        }
        foreach (var e in arr)
        {
            // A bare word ("answered") is the likeliest slip; say what was meant.
            if (e is not JsonObject eo)
            {
                warnings.Add($"resolutions.{store}: an entry is not a {{name, label}} object; skipped.");
                continue;
            }
            var name = Str(eo["name"]).ToLowerInvariant();
            if (!NameRx.IsMatch(name)) { warnings.Add($"resolutions.{store}: '{name}' must start with a letter and use only a-z, 0-9, - and _."); continue; }
            if (list.Any(r => r.Name == name)) { warnings.Add($"resolutions.{store}: '{name}' is already a resolution."); continue; }
            var label = Str(eo["label"]);
            list.Add((name, label.Length > 0 ? label : name));
        }
        return list;
    }

    /* ── what it answers ───────────────────────────────────────────────── */

    /// <summary>The types of a store, in order, retired ones included (and flagged).</summary>
    public IReadOnlyList<TypeEntry> TypesOf(string store) =>
        _types.TryGetValue(store, out var l) ? l : (IReadOnlyList<TypeEntry>)Array.Empty<TypeEntry>();

    /// <summary>The type names of a store, in order.</summary>
    public string[] Names(string store) => TypesOf(store).Select(t => t.Name).ToArray();

    /// <summary>Is this a type of the store?</summary>
    public bool Has(string store, string? type) => Find(store, type) is not null;

    /// <summary>The entry, or null for a type the table does not know.</summary>
    public TypeEntry? Find(string store, string? type) => TypesOf(store).FirstOrDefault(t => t.Name == type);

    /// <summary>
    /// The entry, or — for a type the table does not know (a hand edit, a typo) —
    /// what it is READ as: the store's fallback type's seed under the unknown
    /// name, with none of the project's custom statuses, sorted after every type
    /// the store knows. A record is never refused for its type.
    /// </summary>
    public TypeEntry For(string store, string? type)
    {
        var hit = Find(store, type);
        if (hit is not null) return hit;
        var seed = SeedTypes.GetValueOrDefault(store)?.FirstOrDefault(t => t.Name == FallbackOf(store))
            ?? SeedTypes["backlog"].First(t => t.Name == "story");
        var at = SeedTypes.ContainsKey(store) ? store : "backlog";
        return Entry(at, seed, type ?? "", Math.Max(0, TypesOf(store).Count - 1), RecordSchema.TypeSpec.Empty, _numbering,
            CatalogueNames(at), new List<string>());
    }

    /// <summary>A type's ladder: its statuses in order, without the off-ladder
    /// <c>dropped</c> and without the statuses a project added.</summary>
    public IReadOnlyList<string> LadderFor(string store, string? type) => For(store, type).Ladder;

    /// <summary>Every type's ladder, by name — what /api/backlog/meta sends.</summary>
    public Dictionary<string, IReadOnlyList<string>> Ladders(string store) =>
        TypesOf(store).ToDictionary(t => t.Name, t => t.Ladder);

    /// <summary>
    /// A store's built-in status vocabulary in order, <c>dropped</c> included —
    /// and, without it, the canonical ORDER across types that a retype clamps a
    /// status along.
    /// </summary>
    public static string[] Vocabulary(string store, bool withDropped = true) =>
        SeedStatuses.TryGetValue(store, out var s)
            ? s.Where(x => withDropped || x.Role != "dropped").Select(x => x.Name).ToArray()
            : Array.Empty<string>();

    /// <summary>
    /// Where a record standing in <paramref name="status"/> of <paramref name="from"/>
    /// lands when it becomes a <paramref name="to"/> — a retype, or a convert into
    /// the other store (STORY-0071) — and how that was decided.
    /// <para>
    /// A status the new type has is kept (<c>same</c>). Otherwise it is matched by
    /// what it MEANS before what it is called: the part it plays in the old type
    /// (<c>role</c>), when the new type has a status playing it — a Question
    /// <c>answering</c> (work) becomes an <c>in-progress</c> story. Then, given an
    /// <paramref name="order"/> (the backlog's canonical order, on a retype within
    /// it), a built-in status that is not finished or waiting in the old type
    /// clamps DOWN it to the nearest rung of the new ladder
    /// at or below where it stands (<c>order</c>): a story in <c>review</c> becomes
    /// an <c>in-progress</c> task, never a done one, because nobody decided it was
    /// done. That step is taken only when some rung of the new ladder IS in the
    /// order, which every built-in ladder is, so the built-in types land exactly
    /// where they always did. Then by category (<c>category</c>): a finished or a
    /// waiting status to the new type's first of the same — an active one is not
    /// matched that way, because "active" says nothing about how far it got. Last,
    /// the new type's <c>start</c> (<c>start</c>), which is a guess: that is the
    /// case a client asks the user about, and says what it chose in a
    /// <c>statusMap</c>.
    /// </para>
    /// </summary>
    public static (string Status, string How) MapStatus(TypeEntry? from, TypeEntry to, string status,
        IReadOnlyList<string>? order = null)
    {
        if (to.Allows(status)) return (status, "same");
        var role = from?.RoleOf(status) ?? "";
        if (role.Length > 0 && to.StatusOf(role) is { } same) return (same, "role");
        // The order step is for an ACTIVE status whose role the new type lacks
        // (a story's review or refined): it says how far the work got. A
        // finished or waiting status is not clamped along it — a done story
        // whose new type has no done must stay finished, never be reopened to
        // an active rung — so it goes straight to the category match below.
        var category = from?.Known(status)?.Category;
        var held = category is "finished" or "waiting";
        var rank = order is null || held ? -1 : order.ToList().IndexOf(status);
        if (rank >= 0)
        {
            string? best = null;
            foreach (var s in to.Ladder)
            {
                var r = order!.ToList().IndexOf(s);
                if (r >= 0 && r <= rank) best = s;
            }
            if (best is not null) return (best, "order");
        }
        if (category is "finished" or "waiting" && to.Statuses.FirstOrDefault(s => s.Category == category) is { } like)
            return (like.Name, "category");
        return (to.Start, "start");
    }

    /// <summary>The status of this type that plays <paramref name="role"/>, or null.</summary>
    public string? StatusOf(string store, string? type, string role) => For(store, type).StatusOf(role);

    /// <summary>Where a new record of this type begins (TypeEntry.Start).</summary>
    public string StartOf(string store, string? type) => For(store, type).Start;

    /// <summary>Is this status finished for this type?</summary>
    public bool IsFinished(string store, string? type, string? status) => For(store, type).IsFinished(status);

    /// <summary>
    /// Why a NEW record of this type cannot be made — created, converted into,
    /// or retyped into — or null when it can. Only a retired type is refused; an
    /// unknown one is left to the caller's own check, as it always was.
    /// </summary>
    public string? CreateProblem(string store, string? type) => Find(store, type) is { Retired: true } t
        ? $"{t.Label} is retired, so no new {t.Plural.ToLowerInvariant()} can be made. Its records still read and edit; restore it in Settings › Record types to make one."
        : null;

    /// <summary>
    /// Why a record of <paramref name="child"/> may not sit under a record of
    /// <paramref name="parent"/> (STORY-0082), or null when it may. Only a type
    /// that names its children says no; one that names none takes any, as every
    /// type did before.
    /// </summary>
    public string? ChildProblem(string store, string? parent, string? child)
    {
        var p = For(store, parent);
        if (p.Takes(child)) return null;
        var c = For(store, child);
        return p.Children!.Count == 0
            ? $"{Article(p.Word)} {p.Word} takes no records under it, so {Article(c.Word).ToLowerInvariant()} {c.Word} cannot sit there."
            : $"{Article(p.Word)} {p.Word} takes only {string.Join(", ", p.Children.Select(x => For(store, x).Plural.ToLowerInvariant()))} under it, so {Article(c.Word).ToLowerInvariant()} {c.Word} cannot sit there.";
    }

    /// <summary>Sort weight within the store: the table's order. An unknown type
    /// sorts with the last one, as it always did (after projects, epics, stories).</summary>
    public int OrderOf(string store, string? type) => For(store, type).Order;

    /// <summary>The store's resolution catalogue, built-ins first.</summary>
    public IReadOnlyList<(string Name, string Label)> Resolutions(string store) =>
        _resolutions.TryGetValue(store, out var l) ? l : BuiltinResolutions;

    /// <summary>The resolutions a record of this status may END as: the names a
    /// finished status lists, or the whole catalogue where it lists none. Empty
    /// for a finished status that asks for none.</summary>
    public IReadOnlyList<string> AllowedResolutions(string store, StatusEntry status) =>
        status.Resolutions ?? Resolutions(store).Select(r => r.Name).ToList();

    /// <summary>
    /// Why a record of <paramref name="type"/> in <paramref name="status"/> cannot
    /// have ended as <paramref name="resolution"/> — or null when it can. The
    /// word must be in the store's catalogue; and when the status is one of the
    /// type's finished ones, in what that status allows. A status that is not
    /// finished (a record being reopened, a value set by hand before the move)
    /// is held to the catalogue only, as every status was before STORY-0064.
    /// </summary>
    public string? ResolutionProblem(string store, string? type, string? status, string resolution)
    {
        var catalogue = Resolutions(store).Select(r => r.Name).ToList();
        if (!catalogue.Contains(resolution))
            return $"resolution must be one of {string.Join(", ", catalogue)} (got '{resolution}')";
        var entry = For(store, type);
        var st = entry.Status(status);
        if (st is null || !st.Finished) return null;
        var allowed = AllowedResolutions(store, st);
        if (allowed.Contains(resolution)) return null;
        return allowed.Count == 0
            ? $"{Article(entry.Word)} {entry.Word} that is {st.Label.ToLowerInvariant()} asks for no resolution (got '{resolution}')"
            : $"{Article(entry.Word)} {entry.Word} that is {st.Label.ToLowerInvariant()} can only have ended as {string.Join(", ", allowed)} (got '{resolution}')";
    }

    static string Article(string word) => word.Length > 0 && "aeiou".Contains(word[0]) ? "An" : "A";

    /* ── the payload ───────────────────────────────────────────────────── */

    static JsonArray Strings(IEnumerable<string> xs) => new(xs.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());

    /// <summary>
    /// The table as the UI and the skills read it: <c>{ bugs: [type…], backlog:
    /// [type…] }</c>, each type with its statuses. A status's <c>resolutions</c>
    /// is left out where it means the whole catalogue, and on a status that is
    /// not finished; <c>[]</c> is a finished status that asks for none.
    /// </summary>
    public JsonObject ToJson()
    {
        var root = new JsonObject();
        foreach (var store in Stores)
            root[store] = new JsonArray(TypesOf(store).Select(t => (JsonNode)TypeJson(t)).ToArray());
        return root;
    }

    static JsonObject TypeJson(TypeEntry t)
    {
        var o = TypeJsonBase(t);
        // Only where the project took a status off a built-in type (STORY-0073),
        // so an unconfigured project's table is exactly what it was.
        if (t.Removed.Count > 0) o["removed"] = Strings(t.Removed);
        // Only where the type says which children it takes (STORY-0082).
        if (t.Children is not null) o["children"] = Strings(t.Children);
        return o;
    }

    static JsonObject TypeJsonBase(TypeEntry t) => new()
    {
        ["name"] = t.Name, ["label"] = t.Label, ["plural"] = t.Plural, ["icon"] = t.Icon, ["color"] = t.Color,
        ["prefix"] = t.Prefix, ["parents"] = Strings(t.Parents),
        ["custom"] = t.Custom, ["retired"] = t.Retired, ["from"] = t.From, ["order"] = t.Order,
        ["lifecycle"] = t.Lifecycle,
        ["offerNew"] = t.OfferNew,
        ["statuses"] = new JsonArray(t.Statuses.Select(s =>
        {
            var o = new JsonObject
            {
                ["name"] = s.Name, ["label"] = s.Label, ["category"] = s.Category, ["role"] = s.Role,
            };
            if (s.Finished && s.Resolutions is not null) o["resolutions"] = Strings(s.Resolutions);
            if (s.Resolution.Length > 0) o["resolution"] = s.Resolution;
            if (s.Custom) { o["custom"] = true; o["after"] = s.After; }
            return (JsonNode)o;
        }).ToArray()),
        ["ladder"] = Strings(t.Ladder),
    };

    /// <summary>The catalogues, <c>{ bugs: [{name, label, builtin}], backlog: [...] }</c>.</summary>
    public JsonObject ResolutionsJson()
    {
        var root = new JsonObject();
        foreach (var store in Stores)
            root[store] = new JsonArray(Resolutions(store).Select(r => (JsonNode)new JsonObject
            {
                ["name"] = r.Name, ["label"] = r.Label,
                ["builtin"] = BuiltinResolutions.Any(b => b.Name == r.Name),
            }).ToArray());
        return root;
    }
}
