using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

/// <summary>
/// A project's record schema — its own fields, the built-in fields it hides and
/// its own statuses, per record type. Stored under <c>schema</c> in the committed
/// <c>.bugdesk/project.json</c>, so everyone on the store sees the same one.
///
/// <code>
/// "schema": {
///   "bugs":    { "bug": { "fields": [...], "hidden": [...], "statuses": [...] }, "regression": {...}, "task": {...} },
///   "backlog": { "project": {...}, "epic": {...}, "story": {...}, "task": {...} }
/// }
/// field:  { "name": "not_before", "label": "Snooze until", "type": "date", "required": false, "values": [] }
/// status: { "name": "blocked", "label": "Blocked", "category": "waiting", "after": "investigation", "role": "" }
/// status: { "name": "shelved", "label": "Shelved", "category": "finished", "resolutions": ["wont-fix", "duplicate"], "resolution": "wont-fix" }
/// overrides: { "testing": { "role": "" }, "closed": { "resolutions": ["fixed", "not-a-bug"], "resolution": "fixed" } }
/// </code>
///
/// <para>
/// ROLES (STORY-0066). A status may say which part it plays — <c>start</c>,
/// <c>ready</c>, <c>work</c>, <c>review</c>, <c>done</c> or <c>dropped</c> — so
/// claim, handback, a new record's first status and a drop find "the type's
/// work status" rather than the word <c>investigation</c>. The built-in statuses
/// carry theirs from the record-type table's seed; a custom status may take a
/// role, and <c>overrides</c> may take one from a built-in status or give it
/// another. This class only checks that the word is a role; the rules that need
/// the type's whole lifecycle (one holder per role, a start, something finished,
/// done and dropped finished) are the table's to check (RecordTypes.cs).
/// </para>
///
/// <para>
/// RESOLUTIONS (STORY-0064). A FINISHED status may say how a record that ends
/// there may have ended: <c>resolutions</c>, the names it allows, and
/// <c>resolution</c>, the one a move preselects. A custom status says so on
/// itself; a built-in one (closed, done, dropped) through <c>overrides</c>. An
/// absent list means the store's whole catalogue — today's behaviour — and
/// <c>[]</c> means it asks for none, as backlog <c>done</c> does out of the box.
/// This class only reads the words; whether each is in the catalogue
/// (<c>resolutions.&lt;store&gt;</c>, a key of its own beside <c>schema</c>) is
/// the table's to check, since only it has both.
/// </para>
///
/// <para>
/// Keyed by STORE, then type, because the two stores share the word <c>task</c>:
/// a backlog task and a Chore bug are different records with different fields.
/// A tracker's tickets are backlog records in the tracker's own store, so they
/// are configured in that store's <c>project.json</c> under <c>backlog</c>.
/// </para>
///
/// <para>
/// A record holds a custom field's value as one more frontmatter line
/// (<c>not_before: 2026-11-01</c>), so an agent editing the file by hand sets it
/// the same way it sets <c>assignee</c>. Nothing here ever rewrites a record:
/// removing a field or hiding a built-in changes what is SHOWN, and the values
/// stay in the files.
/// </para>
///
/// <para>
/// A store the schema does not mention gets the DEFAULTS: "Snooze until"
/// (<c>not_before</c>, a date) on every type, as a ready-made example field the
/// project can keep, rename or remove like any other. Once a store is in the
/// file, what is written there is the whole story — a saved schema always names
/// both stores, so removing the field sticks.
/// </para>
///
/// <para>
/// Reading never throws. A malformed schema is no schema plus a warning the UI
/// shows, because a typo in a committed file must not take every page down.
/// </para>
///
/// <para>
/// TYPES OF THE PROJECT'S OWN (STORY-0067) are entries here too, beside the
/// built-in ones, marked <c>"custom": true</c> and carrying what a built-in type
/// gets from the seed: a label, a plural, an icon, a colour, the types it may sit
/// under, whether it is retired, and its whole lifecycle as <c>statuses</c>:
/// <code>
/// "question": { "custom": true, "label": "Question", "plural": "Questions", "icon": "help",
///               "from": "story", "parents": ["epic", "story"], "retired": false,
///               "fields": [...], "hidden": ["points"],
///               "statuses": [ { "name": "open", "label": "Open", "category": "active", "role": "start" }, ... ] }
/// </code>
/// </para>
///
/// <para>
/// THE BUILT-IN TYPES ARE EDITABLE TOO (STORY-0073), within what records and
/// the open views rely on. Their entry may say what the type is called and how
/// it looks — <c>label</c>, <c>plural</c>, <c>icon</c>, <c>color</c>,
/// <c>parents</c> — and that it is <c>retired</c> (never deleted: its seed is in
/// the code); and each built-in status it walks may be relabelled or
/// <c>removed</c> under <c>overrides</c>, besides its role and resolutions:
/// <code>
/// "task": { "label": "Maintenance", "plural": "Maintenance jobs",
///           "overrides": { "testing": { "removed": true }, "investigation": { "label": "Doing" } } }
/// </code>
/// A built-in status keeps its NAME (records hold it) and what it COUNTS AS;
/// everything else about it is the project's. Nothing here rewrites a record.
/// </para>
///
/// <para>
/// WHICH types there are, and their built-in statuses, fields and hideables, is
/// the record-type table's to say (RecordTypes.cs); the lists below read its
/// seed. This class owns what a project adds to a type, and the record-type
/// table is built from both.
/// </para>
/// </summary>
static class RecordSchema
{
    public static readonly string[] FieldTypes = { "text", "number", "date", "bool", "choice", "calculated" };
    public static readonly string[] Categories = { "active", "waiting", "finished" };

    /// <summary>The built-in types of each store, in order — the record-type
    /// table's seed (RecordTypes.cs). What a schema is seeded with and checked
    /// against; the project's table adds to it.</summary>
    public static IReadOnlyDictionary<string, string[]> TypesOf { get; } =
        RecordTypes.Stores.ToDictionary(s => s, RecordTypes.BuiltinTypes);

    /// <summary>Every frontmatter key a store's records use for themselves
    /// (RecordTypes.BuiltinKeys). Anything else in a record's frontmatter is a
    /// custom field.</summary>
    public static Dictionary<string, HashSet<string>> BuiltinKeys => RecordTypes.BuiltinKeys;

    /// <summary>
    /// How a finished record ended (STORY-0050): the <c>resolution</c> line a
    /// close, a drop or a duplicate writes, the same words in both stores — the
    /// built-in start of every store's catalogue (RecordTypes.BuiltinResolutions).
    /// </summary>
    public static readonly string[] Resolutions = RecordTypes.BuiltinResolutions.Select(r => r.Name).ToArray();

    /// <summary>Names a custom field may never take, in either store: every
    /// built-in key, and the words the API already uses for a record's parts.</summary>
    static readonly HashSet<string> Reserved = new(
        RecordTypes.BuiltinKeys["bugs"].Concat(RecordTypes.BuiltinKeys["backlog"]).Concat(new[]
        {
            "description", "acceptance", "comments", "history", "fields", "stage", "pri", "ladder",
            "children", "criteria", "effectivephase", "effectivedue", "typeorder", "comment", "actor",
        }), StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Why <paramref name="name"/> cannot be a custom type's name, or null when
    /// it can. A type name follows the status-name rule, and may not be a
    /// built-in type of EITHER store — a custom bug type called <c>story</c>
    /// would make every message, filter and skill that says "story" ambiguous —
    /// nor one of the words the API and the frontmatter already use for a
    /// record's own parts (<see cref="Reserved"/>): a type called <c>status</c>
    /// or <c>children</c> reads as a mistake everywhere it is shown.
    /// </summary>
    public static string? TypeNameProblem(string name)
    {
        if (!NameRx.IsMatch(name)) return $"the type name '{name}' must start with a letter and use only a-z, 0-9, - and _ (at most 40).";
        if (RecordTypes.Stores.Any(s => RecordTypes.IsBuiltin(s, name)))
            return $"'{name}' is a built-in type; a custom type cannot take its name.";
        if (Reserved.Contains(name) || ReservedTypeWords.Contains(name))
            return $"'{name}' is a reserved word; a custom type cannot take it as its name.";
        return null;
    }

    /// <summary>Words a type may not be called besides the record's own keys:
    /// the stores, the flow's word for "either store", and <c>constructor</c>,
    /// which a page reading a prefix map as a plain object would find on every
    /// object (the only such name the type-name rule lets through).</summary>
    static readonly HashSet<string> ReservedTypeWords = new(StringComparer.OrdinalIgnoreCase) { "bugs", "backlog", "any", "all", "constructor" };

    static readonly Regex IconRx = new("^[a-z0-9_]{1,40}$");
    static readonly Regex ColorRx = new("^#[0-9a-fA-F]{6}$");

    /// <summary>The built-in fields a project may hide (RecordTypes.Hideable).</summary>
    public static Dictionary<string, string[]> Hideable => RecordTypes.Hideable;

    /// <summary>The built-in statuses and what each counts as (RecordTypes'
    /// seed) — the store's vocabulary. A type may stop walking one (an
    /// override's <c>removed</c>, STORY-0073), since claim and handback find a
    /// status by its role; the word itself stays the store's, and keeps what it
    /// counts as, so a custom status still cannot take it.</summary>
    public static IReadOnlyDictionary<string, (string Name, string Category)[]> BuiltinStatuses { get; } =
        RecordTypes.Stores.ToDictionary(s => s, RecordTypes.BuiltinStatuses);

    /// <summary>
    /// The parts a status can play in its type's lifecycle (docs/record-types.md):
    /// where a new record begins, where it waits once refined, where it is worked
    /// on, where it goes back to its reporter, and the two ways it can end. A
    /// status with none of them is simply somewhere a record can be.
    /// </summary>
    public static readonly string[] Roles = { "start", "ready", "work", "review", "done", "dropped" };

    static readonly Regex NameRx = new("^[a-z][a-z0-9_-]{0,39}$");

    public record Field(string Name, string Label, string Type, bool Required, List<string> Values)
    {
        /// <summary>A calculated field's formula (STORY-0081, Formula.cs); '' on any other.</summary>
        public string Formula { get; init; } = "";

        /// <summary>A TEAM field whose value changes over time (STORY-0084): a list
        /// of <c>{ value, from, to }</c>, read as of a date. Never set on a record field.</summary>
        public bool Dated { get; init; }

        public bool Calculated => Type == "calculated";
    }
    /// <summary>A custom status. <c>Resolutions</c> null is the whole catalogue
    /// (the key is absent); <c>Resolution</c> null names no default of its own.
    /// Both are only ever set on a finished status.</summary>
    public record Status(string Name, string Label, string Category, string After, string Role = "",
                         IReadOnlyList<string>? Resolutions = null, string? Resolution = null);

    /// <summary>What a project changes about one of a type's BUILT-IN statuses.
    /// <c>Role</c> null leaves the seeded role alone; '' takes it away.
    /// <c>Resolutions</c> and <c>Resolution</c> null leave the seeded ones alone
    /// (STORY-0064); only a finished status may change them.
    /// <c>AnyResolution</c> is <c>"resolutions": "*"</c>: the whole catalogue,
    /// whatever the seed lists. An override with no list means the SEED's list,
    /// so a status seeded with one (backlog <c>done</c> asks for none) needs a
    /// word of its own for "any" — spelling the catalogue out would stop
    /// following it the day an entry is added or removed.</summary>
    public record StatusOverride(string? Role, IReadOnlyList<string>? Resolutions = null, string? Resolution = null,
                                 bool AnyResolution = false)
    {
        /// <summary>What the status is CALLED in this type (STORY-0073), or null
        /// for its seeded label. Its name never changes: records hold it.</summary>
        public string? Label { get; init; }

        /// <summary>
        /// The type no longer walks this built-in status (STORY-0073): it is off
        /// its lifecycle and its ladder, and no move goes there. Nothing rewrites
        /// a record: a save is refused while records still hold it, and a record
        /// that comes to hold it anyway (a pull, a hand edit) still reads, and
        /// still saves as it is.
        /// </summary>
        public bool Removed { get; init; }

        /// <summary>Does it say anything? An override that says nothing is not written.</summary>
        public bool IsEmpty => Role is null && Resolutions is null && Resolution is null && !AnyResolution && Label is null && !Removed;
    }

    /// <summary>
    /// What a project changes about a BUILT-IN type itself (STORY-0073): what it
    /// is called and how it looks, the types it conventionally sits under, and
    /// whether it is retired. Each key is null where the seed's own stands, so a
    /// type entry written before STORY-0073 reads exactly as the seed. Its name,
    /// and what it counts as, are never the project's to change: records hold
    /// the one and every open view reads the other.
    /// </summary>
    public record TypeLook(string? Label, string? Plural, string? Icon, string? Color, List<string>? Parents, bool Retired)
    {
        /// <summary>The types a record of this type may hold (STORY-0082): null
        /// for the built-in rule (any), [] for none.</summary>
        public List<string>? Children { get; init; }

        /// <summary>False: the type has no lifecycle of its own (STORY-0083).
        /// Null where the entry does not say, which is the seed's own (true).</summary>
        public bool? Lifecycle { get; init; }

        /// <summary>False: New does not offer the type (its records are made
        /// elsewhere, as an allocation is from its parent's table). Null: the seed's (true).</summary>
        public bool? OfferNew { get; init; }

        public bool IsEmpty => Label is null && Plural is null && Icon is null && Color is null && Parents is null && !Retired
            && Children is null && Lifecycle is null && OfferNew is null;
    }

    /// <summary>One field a status asks for when a record moves into it
    /// (<c>enter</c>): shown in the move's dialog, and with
    /// <see cref="Required"/> a move that leaves it empty is refused.</summary>
    public record EnterField(string Field, bool Required);

    /// <summary>
    /// The built-in fields a status rule may name, per store: what a person
    /// fills in on a record, besides the type's own fields. Title, status,
    /// type and the dates are the record's own business; the resolution has a
    /// rule of its own (a finished status's <c>resolutions</c>).
    /// </summary>
    public static readonly Dictionary<string, string[]> RuleBuiltins = new()
    {
        ["bugs"] = new[] { "assignee", "reporter", "severity", "subsystem", "labels" },
        ["backlog"] = new[] { "assignee", "reporter", "due", "points", "phase", "subsystem", "labels" },
    };

    public record TypeSpec(List<Field> Fields, List<string> Hidden, List<Status> Statuses,
                           Dictionary<string, StatusOverride> Overrides)
    {
        /// <summary>
        /// What each status asks for when a record moves into it, by status
        /// name: fields shown in the move's dialog, in order, some of them
        /// required. A status with no entry asks for nothing more than it did.
        /// </summary>
        public Dictionary<string, List<EnterField>> Enter { get; init; } = new();

        public static TypeSpec Empty => new(new(), new(), new(), new());

        /// <summary>What a type has while its store is not configured.</summary>
        public static TypeSpec Default => new(new() { Snooze() }, new(), new(), new());

        /// <summary>
        /// What a CUSTOM type says about itself (STORY-0067) — its label, plural,
        /// icon, colour, parents, the type it was copied from and whether it is
        /// retired — or null for a built-in type, whose own come from the seed.
        /// A custom type's <see cref="Statuses"/> are its WHOLE lifecycle, in
        /// order, where a built-in type's are the ones the project added to its
        /// built-in ladder.
        /// </summary>
        public TypeMeta? Meta { get; init; }

        /// <summary>What the project changes about a BUILT-IN type itself — its
        /// label, plural, icon, colour, parents, retired flag (STORY-0073) — or
        /// null where it changes nothing. Never set on a custom type, whose
        /// <see cref="Meta"/> says all of that.</summary>
        public TypeLook? Look { get; init; }

        public bool IsCustom => Meta is not null;

        /// <summary>A custom type is never empty: the entry IS the type.</summary>
        public bool IsEmpty => Meta is null && (Look?.IsEmpty ?? true)
            && Fields.Count == 0 && Hidden.Count == 0 && Statuses.Count == 0 && Overrides.Count == 0 && Enter.Count == 0;
    }

    /// <summary>
    /// A custom type's own description (docs/record-types.md, Type entry keys).
    /// <c>Icon</c> is a Material Symbols name, '' when the entry names none (the
    /// table then shows the <c>label</c> symbol); <c>Color</c> is <c>#rrggbb</c>
    /// or ''. <c>From</c> is only a note of where the type was copied from:
    /// nothing is inherited from it live. <c>Parents</c> lists the types of the
    /// same store that may hold one, the conventional one first; empty is top
    /// level. A guide for pickers, never enforced.
    /// </summary>
    public record TypeMeta(string Label, string Plural, string Icon, string Color, string From,
                           List<string> Parents, bool Retired)
    {
        /// <summary>The types a record of this type may hold (STORY-0082): null
        /// when the entry does not say (any), [] for none. Unlike
        /// <see cref="Parents"/>, which only guides the pickers, this is a rule:
        /// New child, a move and a retype offer and accept only these.</summary>
        public List<string>? Children { get; init; }

        /// <summary>False: a type with no lifecycle of its own (STORY-0083) — one
        /// status, no moves, and its records follow the record they sit under.</summary>
        public bool Lifecycle { get; init; } = true;

        /// <summary>False: New does not offer the type; its records are made where
        /// they belong (an allocation from its parent's table).</summary>
        public bool OfferNew { get; init; } = true;
    }

    /// <summary>The default example field: a record whose date is still ahead is
    /// left out of the open views until that day (TASK-0004).</summary>
    public static Field Snooze() => new("not_before", "Snooze until", "date", false, new());

    /// <summary>A parsed schema: <c>Types[store][type]</c>, every store and type
    /// present (empty when unconfigured), plus what was wrong with the file.</summary>
    public sealed class Schema
    {
        public Dictionary<string, Dictionary<string, TypeSpec>> Types { get; } = new();
        public List<string> Warnings { get; } = new();

        public TypeSpec For(string store, string type) =>
            Types.TryGetValue(store, out var t) && t.TryGetValue(type ?? "", out var s) ? s : TypeSpec.Empty;

        public Field? FieldOf(string store, string type, string name) =>
            For(store, type).Fields.FirstOrDefault(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase));

        /// <summary>Is <paramref name="status"/> one of this type's custom statuses?</summary>
        public bool HasStatus(string store, string type, string status) =>
            For(store, type).Statuses.Any(s => s.Name == status);

        /// <summary>What a status counts as — built-in or custom. Null when it is neither.</summary>
        public string? CategoryOf(string store, string type, string status)
        {
            // A custom type's statuses are its whole lifecycle: it says.
            if (For(store, type).IsCustom) return For(store, type).Statuses.FirstOrDefault(s => s.Name == status)?.Category;
            foreach (var (n, c) in BuiltinStatuses.GetValueOrDefault(store) ?? Array.Empty<(string, string)>()) if (n == status) return c;
            return For(store, type).Statuses.FirstOrDefault(s => s.Name == status)?.Category;
        }

        /// <summary>The custom types of each store, by name, in file order —
        /// what the numbering needs to know which prefixes it may hold.</summary>
        public Dictionary<string, string[]> CustomTypes() =>
            Types.ToDictionary(kv => kv.Key, kv => kv.Value.Where(t => t.Value.IsCustom).Select(t => t.Key).ToArray());

        /// <summary>Every store is written, an unconfigured one as <c>{}</c>, so the
        /// defaults never come back over a store the project has set up.</summary>
        public JsonObject ToJson()
        {
            var root = new JsonObject();
            foreach (var (store, types) in Types)
            {
                var so = new JsonObject();
                foreach (var (type, spec) in types)
                {
                    if (spec.IsEmpty) continue;
                    var to = new JsonObject();
                    if (spec.Meta is { } m)
                    {
                        // A type of the project's own describes itself first, so
                        // the entry reads as the type before its fields.
                        to["custom"] = true;
                        to["label"] = m.Label;
                        to["plural"] = m.Plural;
                        if (m.Icon.Length > 0) to["icon"] = m.Icon;
                        if (m.Color.Length > 0) to["color"] = m.Color;
                        if (m.From.Length > 0) to["from"] = m.From;
                        to["parents"] = new JsonArray(m.Parents.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray());
                        if (m.Children is not null) to["children"] = Names(m.Children);
                        if (!m.Lifecycle) to["lifecycle"] = false;
                        if (!m.OfferNew) to["offerNew"] = false;
                        to["retired"] = m.Retired;
                    }
                    else if (spec.Look is { IsEmpty: false } look)
                    {
                        // A built-in type says only what it changes (STORY-0073),
                        // so an entry written before it saves back as it was.
                        if (look.Label is not null) to["label"] = look.Label;
                        if (look.Plural is not null) to["plural"] = look.Plural;
                        if (look.Icon is not null) to["icon"] = look.Icon;
                        if (look.Color is not null) to["color"] = look.Color;
                        if (look.Parents is not null)
                            to["parents"] = new JsonArray(look.Parents.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray());
                        if (look.Children is not null) to["children"] = Names(look.Children);
                        if (look.Lifecycle is false) to["lifecycle"] = false;
                        if (look.OfferNew is false) to["offerNew"] = false;
                        if (look.Retired) to["retired"] = true;
                    }
                    to["fields"] = FieldsJson(spec.Fields);
                    to["hidden"] = new JsonArray(spec.Hidden.Select(h => (JsonNode)JsonValue.Create(h)!).ToArray());
                    to["statuses"] = new JsonArray(spec.Statuses.Select(s =>
                        {
                            var o = new JsonObject
                            {
                                ["name"] = s.Name, ["label"] = s.Label, ["category"] = s.Category, ["after"] = s.After,
                            };
                            // Only when it has one, so a schema written before
                            // roles existed saves back exactly as it was.
                            if (s.Role.Length > 0) o["role"] = s.Role;
                            WriteResolutions(o, s.Resolutions, s.Resolution);
                            // A custom type's lifecycle is in the order written.
                            if (spec.IsCustom) o.Remove("after");
                            return (JsonNode)o;
                        }).ToArray());
                    if (spec.Overrides.Count > 0)
                    {
                        var ov = new JsonObject();
                        foreach (var (name, o) in spec.Overrides)
                        {
                            var e = new JsonObject();
                            if (o.Label is not null) e["label"] = o.Label;
                            if (o.Removed) e["removed"] = true;
                            if (o.Role is not null) e["role"] = o.Role;
                            if (o.AnyResolution) e["resolutions"] = AnyResolutions;
                            WriteResolutions(e, o.Resolutions, o.Resolution);
                            ov[name] = e;
                        }
                        to["overrides"] = ov;
                    }
                    if (spec.Enter.Count > 0)
                    {
                        var en = new JsonObject();
                        foreach (var (status, list) in spec.Enter)
                            en[status] = new JsonArray(list.Select(e =>
                            {
                                var o = new JsonObject { ["field"] = e.Field };
                                if (e.Required) o["required"] = true;
                                return (JsonNode)o;
                            }).ToArray());
                        to["enter"] = en;
                    }
                    so[type] = to;
                }
                root[store] = so;
            }
            return root;
        }

        static JsonArray Names(IEnumerable<string> xs) => new(xs.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());

        /// <summary>Fields as project.json holds them. A formula and the dated flag
        /// only where a field has them, so a schema written before either existed
        /// saves back exactly as it was.</summary>
        public static JsonArray FieldsJson(IEnumerable<Field> fields) =>
            new(fields.Select(f =>
            {
                var o = new JsonObject
                {
                    ["name"] = f.Name, ["label"] = f.Label, ["type"] = f.Type, ["required"] = f.Required,
                    ["values"] = new JsonArray(f.Values.Select(v => (JsonNode)JsonValue.Create(v)!).ToArray()),
                };
                if (f.Calculated) o["formula"] = f.Formula;
                if (f.Dated) o["dated"] = true;
                return (JsonNode)o;
            }).ToArray());

        /// <summary>A status's <c>resolutions</c> and <c>resolution</c>, only when
        /// it says them, so a schema written before STORY-0064 saves back as it was.</summary>
        static void WriteResolutions(JsonObject o, IReadOnlyList<string>? list, string? def)
        {
            if (list is not null) o["resolutions"] = new JsonArray(list.Select(r => (JsonNode)JsonValue.Create(r)!).ToArray());
            if (!string.IsNullOrEmpty(def)) o["resolution"] = def;
        }
    }

    /// <summary>
    /// Parse a <c>schema</c> node. Every problem is collected in the schema's
    /// <c>Warnings</c> and the bad entry skipped: a read shows them and carries
    /// on, and a save (POST /api/project/schema) refuses the whole schema when
    /// there is any — the strictness is the caller's, not a second parser's.
    /// <para>
    /// An entry whose key is not a built-in type is a type of the project's own
    /// when it says <c>"custom": true</c> (STORY-0067); otherwise it is a slip and
    /// ignored, as it always was.
    /// </para>
    /// </summary>
    public static Schema Parse(JsonNode? node)
    {
        var schema = new Schema();
        foreach (var (store, types) in TypesOf)
        {
            var configured = node is JsonObject o && o[store] is JsonObject;
            schema.Types[store] = new();
            foreach (var t in types) schema.Types[store][t] = configured ? TypeSpec.Empty : TypeSpec.Default;
        }
        if (node is null) return schema;
        if (node is not JsonObject root)
        {
            schema.Warnings.Add("project.json: `schema` is not an object; no custom fields or statuses are in effect.");
            return schema;
        }

        foreach (var (store, storeNode) in root)
        {
            if (!TypesOf.ContainsKey(store))
            {
                schema.Warnings.Add($"schema: unknown store '{store}' (expected bugs or backlog); ignored.");
                continue;
            }
            if (storeNode is not JsonObject typesObj)
            {
                schema.Warnings.Add($"schema.{store} is not an object; ignored.");
                continue;
            }
            foreach (var (type, specNode) in typesObj)
            {
                var where = $"schema.{store}.{type}";
                var custom = specNode is JsonObject so && so["custom"] is JsonValue cv && cv.TryGetValue<bool>(out var c) && c;
                if (!TypesOf[store].Contains(type) && !custom)
                {
                    schema.Warnings.Add($"{where}: unknown {store} type '{type}'; ignored. A type of the project's own says \"custom\": true.");
                    continue;
                }
                if (specNode is not JsonObject spec)
                {
                    schema.Warnings.Add($"{where} is not an object; ignored.");
                    continue;
                }
                if (TypesOf[store].Contains(type))
                {
                    if (custom) schema.Warnings.Add($"{where}: '{type}' is a built-in type, so it cannot be custom; \"custom\" is ignored.");
                    var parsed = ParseType(store, type, spec, where, schema.Warnings);
                    var look = ParseLook(spec, where, schema.Warnings);
                    schema.Types[store][type] = look.IsEmpty ? parsed : parsed with { Look = look };
                    continue;
                }
                // A type of the project's own (STORY-0067). Its name is fixed once
                // it is created, so the name rules are checked here, on every read
                // as on every save: a type that breaks them is not a type at all.
                if (TypeNameProblem(type) is { } bad)
                {
                    schema.Warnings.Add($"{where}: {bad} Ignored.");
                    continue;
                }
                schema.Types[store][type] = ParseCustomType(store, type, spec, where, schema.Warnings);
            }
        }
        CheckCustomTypes(schema);
        return schema;
    }

    /// <summary>
    /// What can only be checked once every type of a store is read: a custom
    /// type's parents must be types of its store (a parent that is not is
    /// dropped), and no two types of a store may share a label — the bug mask
    /// turns a label back into a type name, so two Chores would make one of them
    /// unreachable. Nor may a type of the project's own have a name a type of
    /// the OTHER store already has: a type name means one type across the whole
    /// project, as a built-in one does — New item, the flows' type lists and the
    /// skills name a type without its store, and a Question in each store would
    /// file a backlog question as a bug. The second store's entry is the one
    /// warned about, so a save that adds it is refused.
    /// </summary>
    static void CheckCustomTypes(Schema schema)
    {
        var named = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (store, types) in schema.Types)
            foreach (var (name, spec) in types)
            {
                if (spec.Meta is null) continue;
                if (named.TryGetValue(name, out var first) && first != store)
                    schema.Warnings.Add($"schema.{store}.{name}: the {first} store already has a type called '{name}'; a type name means one type in the whole project, so give this one a name of its own.");
                else named.TryAdd(name, store);
            }
        foreach (var (store, types) in schema.Types)
        {
            var labels = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            // A built-in type goes by the label its entry gives it (STORY-0073),
            // else its seed's; two built-in types may not end up sharing one.
            foreach (var t in TypesOf[store])
            {
                var spec = types.GetValueOrDefault(t);
                var label = spec?.Look?.Label ?? RecordTypes.SeedLabel(store, t);
                if (labels.TryGetValue(label, out var clash))
                    schema.Warnings.Add($"schema.{store}.{t}: the label '{label}' is already the label of '{clash}'; give it a label of its own.");
                else labels[label] = t;
                // Its parents name types of its store, never itself.
                if (spec?.Look?.Parents is { } ps)
                {
                    var keep = new List<string>();
                    foreach (var p in ps)
                    {
                        if (p == t) schema.Warnings.Add($"schema.{store}.{t}: a type cannot be its own parent.");
                        else if (!types.ContainsKey(p)) schema.Warnings.Add($"schema.{store}.{t}: the parent '{p}' is not a {store} type; left out.");
                        else keep.Add(p);
                    }
                    if (keep.Count != ps.Count) types[t] = spec with { Look = spec.Look with { Parents = keep } };
                }
                if (types.GetValueOrDefault(t)?.Look?.Children is { } cs)
                {
                    var keep = KnownChildren(store, t, cs, types, schema.Warnings);
                    if (keep.Count != cs.Count) types[t] = types[t] with { Look = types[t].Look! with { Children = keep } };
                }
            }
            foreach (var (name, spec) in types.ToList())
            {
                if (spec.Meta is not { } meta) continue;
                var where = $"schema.{store}.{name}";
                if (labels.TryGetValue(meta.Label, out var other))
                    schema.Warnings.Add($"{where}: the label '{meta.Label}' is already {(TypesOf[store].Contains(other) ? "a built-in type's" : $"the label of '{other}'")}; give it a label of its own.");
                else labels[meta.Label] = name;
                var parents = new List<string>();
                foreach (var p in meta.Parents)
                {
                    if (p == name) schema.Warnings.Add($"{where}: a type cannot be its own parent.");
                    else if (!types.ContainsKey(p)) schema.Warnings.Add($"{where}: the parent '{p}' is not a {store} type; left out.");
                    else if (!parents.Contains(p)) parents.Add(p);
                }
                if (parents.Count != meta.Parents.Count) types[name] = spec with { Meta = meta with { Parents = parents } };
                if (types[name].Meta!.Children is { } cs)
                {
                    var keep = KnownChildren(store, name, cs, types, schema.Warnings);
                    if (keep.Count != cs.Count) types[name] = types[name] with { Meta = types[name].Meta! with { Children = keep } };
                }
            }
        }
    }

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";

    /// <summary>The children a type names that are types of its store; each other
    /// one is a warning and left out.</summary>
    static List<string> KnownChildren(string store, string type, List<string> children,
                                      Dictionary<string, TypeSpec> types, List<string> warnings)
    {
        var keep = new List<string>();
        foreach (var c in children)
        {
            if (!types.ContainsKey(c)) warnings.Add($"schema.{store}.{type}: the child type '{c}' is not a {store} type; left out.");
            else keep.Add(c);
        }
        return keep;
    }

    /// <summary>
    /// One type's entry. <paramref name="custom"/> says it is a type of the
    /// project's own, whose <c>statuses</c> are its whole lifecycle: a status may
    /// then take a built-in status's name (a copy of a story walks draft … done
    /// as a story does) as long as it counts as what that status counts as —
    /// the store's filters, pills and open views know <c>done</c> as finished,
    /// and a <c>done</c> that is not would read as two different things. Its
    /// order is the order written, so <c>after</c> means nothing there and is
    /// not kept; and it has no built-in statuses for <c>overrides</c> to change.
    /// </summary>
    static TypeSpec ParseType(string store, string type, JsonObject spec, string where, List<string> problems, bool custom = false)
    {
        var fields = ParseFields(spec["fields"], where, problems);
        CheckFormulaCycles(fields, where, problems);

        var hidden = new List<string>();
        if (spec["hidden"] is JsonArray ha)
        {
            foreach (var hn in ha)
            {
                var h = Str(hn).ToLowerInvariant();
                if (Hideable[store].Contains(h)) { if (!hidden.Contains(h)) hidden.Add(h); }
                else problems.Add($"{where}: '{h}' cannot be hidden (hideable: {string.Join(", ", Hideable[store])}).");
            }
        }

        var statuses = new List<Status>();
        var builtin = BuiltinStatuses[store].Select(s => s.Name).ToHashSet();
        var statusSeen = new HashSet<string>();
        if (spec["statuses"] is JsonArray sa)
        {
            foreach (var sn in sa)
            {
                if (sn is not JsonObject)
                {
                    problems.Add($"{where}: a status must be an object ({{\"name\": ..., \"category\": ...}}); '{sn?.ToJsonString()}' is skipped.");
                    continue;
                }
                var name = Str(sn?["name"]).ToLowerInvariant();
                if (!NameRx.IsMatch(name))
                {
                    problems.Add($"{where}: status name '{name}' must start with a letter and use only a-z, 0-9, - and _.");
                    continue;
                }
                if (builtin.Contains(name) && !custom)
                {
                    problems.Add($"{where}: '{name}' is a built-in status; a custom status cannot take its name.");
                    continue;
                }
                if (!statusSeen.Add(name))
                {
                    problems.Add($"{where}: there is already a status called '{name}' on this type.");
                    continue;
                }
                var cat = Str(sn?["category"]).ToLowerInvariant();
                if (!Categories.Contains(cat))
                {
                    problems.Add($"{where}.{name}: category must be one of {string.Join(", ", Categories)}.");
                    continue;
                }
                if (custom && BuiltinStatuses[store].FirstOrDefault(b => b.Name == name) is { Name.Length: > 0 } same && same.Category != cat)
                {
                    problems.Add($"{where}.{name}: '{name}' is a built-in status, which counts as {same.Category}; a type that uses the name keeps what it counts as. Give the status a name of its own.");
                    continue;
                }
                var after = Str(sn?["after"]).ToLowerInvariant();
                // A type of the project's own lists its WHOLE lifecycle, in order:
                // `after` places a status added to a built-in ladder, and on a
                // custom type it would say two things about the same place. A
                // read keeps the list's order; a save is refused.
                if (custom && after.Length > 0)
                {
                    problems.Add($"{where}.{name}: 'after' places a status added to a built-in type; a type of the project's own lists its statuses in order, so leave it out.");
                    after = "";
                }
                var label = Str(sn?["label"]);
                var role = ParseRole(sn?["role"], $"{where}.{name}", problems);
                // "*" on a custom status is what no list says already: the whole catalogue.
                var (resolutions, resolution, _) = ParseResolutions(sn as JsonObject, cat == "finished", $"{where}.{name}", problems);
                statuses.Add(new Status(name, label.Length > 0 ? label : name, cat, after, role ?? "", resolutions, resolution));
            }
        }
        // `after` may name a built-in or a custom status of the same type; a stale
        // one just appends, rather than failing the whole type.
        var known = builtin.Concat(statuses.Select(s => s.Name)).ToHashSet();
        statuses = statuses.Select(s => s.After.Length == 0 || known.Contains(s.After) ? s : s with { After = "" }).ToList();

        // What the project changes about the type's own built-in statuses: its
        // role (STORY-0066), on a finished one the resolutions it allows
        // (STORY-0064), and its label, or that the type no longer walks it at
        // all (STORY-0073). A status the type does not walk — an epic's
        // `review` — has nothing to override.
        var overrides = new Dictionary<string, StatusOverride>();
        if (custom && spec["overrides"] is not null)
            problems.Add($"{where}: a type of the project's own has no built-in statuses to override; its statuses say everything themselves. \"overrides\" is ignored.");
        else if (spec["overrides"] is JsonObject oo)
        {
            var own = RecordTypes.SeedStatusNames(store, type);
            var finishedBuiltins = BuiltinStatuses[store].Where(b => b.Category == "finished").Select(b => b.Name).ToHashSet();
            foreach (var (sname, onode) in oo)
            {
                var at = $"{where}.overrides.{sname}";
                if (!own.Contains(sname))
                {
                    problems.Add($"{at}: {RecordTypes.SeedLabel(store, type)} has no built-in status '{sname}' to change.");
                    continue;
                }
                if (onode is not JsonObject oe)
                {
                    problems.Add($"{at} is not an object; ignored.");
                    continue;
                }
                var (resolutions, resolution, any) = ParseResolutions(oe, finishedBuiltins.Contains(sname), at, problems);
                // What it is called, and whether the type walks it at all
                // (STORY-0073). What it COUNTS AS is fixed: the store's open
                // views, its pills and the skills read a built-in status's
                // category, and one word must not be open in one type and
                // finished in another. A different category is a status of
                // the project's own, under a name of its own.
                if (oe["category"] is not null)
                    problems.Add($"{at}: a built-in status keeps what it counts as; \"category\" is ignored. Add a status of your own for another category.");
                var olabel = oe["label"] is null ? null : Str(oe["label"]);
                if (olabel is { Length: 0 }) olabel = null;
                var removed = false;
                if (oe["removed"] is JsonValue rmv && rmv.TryGetValue<bool>(out var rm)) removed = rm;
                else if (oe["removed"] is not null) problems.Add($"{at}.removed must be true or false; the status is kept.");
                overrides[sname] = new StatusOverride(ParseRole(oe["role"], at, problems), resolutions, resolution, any)
                {
                    Label = olabel, Removed = removed,
                };
            }
        }
        else if (spec["overrides"] is not null)
            problems.Add($"{where}.overrides is not an object; ignored.");
        var walks = (custom ? Enumerable.Empty<string>() : RecordTypes.SeedStatusNames(store, type)
                .Where(n => overrides.GetValueOrDefault(n)?.Removed != true))
            .Concat(statuses.Select(x => x.Name)).ToHashSet();
        return new TypeSpec(fields, hidden, statuses, overrides) { Enter = ParseEnter(store, spec, fields, walks, where, problems) };
    }

    /// <summary>
    /// A type's <c>enter</c>: per status it walks, the fields a move into it
    /// asks for — <c>{"closed": [{"field": "root_cause", "required": true}]}</c>.
    /// A field is one of the type's own (not calculated: nobody types it) or a
    /// built-in one a person fills in (<see cref="RuleBuiltins"/>). An unknown
    /// status or field is a problem and left out.
    /// </summary>
    static Dictionary<string, List<EnterField>> ParseEnter(string store, JsonObject spec, List<Field> fields,
        HashSet<string> walks, string where, List<string> problems)
    {
        var enter = new Dictionary<string, List<EnterField>>();
        if (spec["enter"] is null) return enter;
        if (spec["enter"] is not JsonObject eo)
        {
            problems.Add($"{where}.enter is not an object of statuses; ignored.");
            return enter;
        }
        var usable = fields.Where(f => !f.Calculated).Select(f => f.Name)
            .Concat(RuleBuiltins.GetValueOrDefault(store) ?? Array.Empty<string>()).ToHashSet();
        foreach (var (status, node) in eo)
        {
            var at = $"{where}.enter.{status}";
            if (!walks.Contains(status))
            {
                problems.Add($"{at}: the type has no status '{status}'.");
                continue;
            }
            if (node is not JsonArray arr)
            {
                problems.Add($"{at} is not a list of fields; ignored.");
                continue;
            }
            var list = new List<EnterField>();
            foreach (var item in arr)
            {
                var name = (item is JsonObject io ? Str(io["field"]) : Str(item)).ToLowerInvariant();
                if (!usable.Contains(name))
                {
                    var calc = fields.Any(f => f.Calculated && f.Name == name);
                    problems.Add(calc
                        ? $"{at}: {name} is calculated, so a move cannot ask for it."
                        : $"{at}: '{name}' is not a field of the type a move can ask for.");
                    continue;
                }
                if (list.Any(e => e.Field == name)) continue;
                var required = item is JsonObject jo && jo["required"] is JsonValue rv && rv.TryGetValue<bool>(out var r) && r;
                list.Add(new EnterField(name, required));
            }
            if (list.Count > 0) enter[status] = list;
        }
        return enter;
    }

    /// <summary>Is a frontmatter value empty, as a required field reads it?
    /// A list with nothing in it is, and so is the subsystem's placeholder.</summary>
    public static bool BlankValue(string? v)
    {
        var t = (v ?? "").Trim().Trim('"').Trim();
        return t.Length == 0 || t == "[]" || t == "unsorted";
    }

    /// <summary>
    /// Why a record in <paramref name="text"/> may not stand in its status:
    /// the first field the status's <c>enter</c> rule requires that is empty,
    /// named by its label — or null. Only asked when a save moves it there.
    /// </summary>
    public static string? EnterProblem(Schema schema, string store, string type, string status, string text, Func<string, string> labelOf)
    {
        var spec = schema.For(store, type);
        if (!spec.Enter.TryGetValue(status, out var list)) return null;
        var missing = list.Where(e => e.Required && BlankValue(Md.GetFrontmatter(text, e.Field))).Select(e => labelOf(e.Field)).ToList();
        if (missing.Count == 0) return null;
        return missing.Count == 1
            ? $"{missing[0]} is required to move to {status}."
            : $"{string.Join(", ", missing.SkipLast(1))} and {missing[^1]} are required to move to {status}.";
    }

    /// <summary>
    /// A list of field definitions: a record type's own (<c>schema.&lt;store&gt;.&lt;type&gt;.fields</c>)
    /// or, with <paramref name="team"/>, the team's (<c>team.fields</c>, STORY-0084).
    /// A record field may not take a built-in key's name; a team field may not be
    /// calculated (there is nothing below a person to roll up) but may be
    /// <c>dated</c>. A calculated field needs a formula that reads (Formula.cs);
    /// one that does not is a problem, and the field is skipped.
    /// </summary>
    public static List<Field> ParseFields(JsonNode? node, string where, List<string> problems, bool team = false)
    {
        var fields = new List<Field>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (node is null) return fields;
        if (node is not JsonArray fa)
        {
            problems.Add($"{where}.fields is not a list; no fields are in effect.");
            return fields;
        }
        foreach (var fn in fa)
        {
            if (fn is not JsonObject)
            {
                problems.Add($"{where}: a field must be an object ({{\"name\": ..., \"type\": ...}}); '{fn?.ToJsonString()}' is skipped.");
                continue;
            }
            var name = Str(fn?["name"]).ToLowerInvariant();
            if (!NameRx.IsMatch(name))
            {
                problems.Add($"{where}: field name '{name}' must start with a letter and use only a-z, 0-9, - and _.");
                continue;
            }
            if (!team && Reserved.Contains(name))
            {
                problems.Add($"{where}: '{name}' is a built-in field; a custom field cannot take its name.");
                continue;
            }
            if (team && name is "name" or "label" or "agent" or "added" or "roles" or "teams" or "fields")
            {
                problems.Add($"{where}: '{name}' is part of every team entry; a team field cannot take its name.");
                continue;
            }
            if (!seen.Add(name))
            {
                problems.Add($"{where}: there is already a field called '{name}'{(team ? " on the team" : " on this type")}.");
                continue;
            }
            var ftype = Str(fn?["type"]).ToLowerInvariant();
            if (ftype.Length == 0) ftype = "text";
            if (!FieldTypes.Contains(ftype))
            {
                problems.Add($"{where}.{name}: type '{ftype}' is not one of {string.Join(", ", FieldTypes)}.");
                continue;
            }
            if (team && ftype == "calculated")
            {
                problems.Add($"{where}.{name}: a team field cannot be calculated; it is skipped.");
                continue;
            }
            var values = fn?["values"] is JsonArray va
                ? va.Select(Str).Where(s => s.Length > 0).Distinct().ToList()
                : new List<string>();
            if (ftype == "choice" && values.Count == 0)
            {
                problems.Add($"{where}.{name}: a choice field needs at least one value.");
                continue;
            }
            if (values.Any(v => v.Contains('\n') || v.Contains(',')))
            {
                problems.Add($"{where}.{name}: a choice value cannot contain a comma or a line break.");
                continue;
            }
            var formula = Str(fn?["formula"]);
            if (ftype == "calculated")
            {
                if (formula.Length == 0)
                {
                    problems.Add($"{where}.{name}: a calculated field needs a formula.");
                    continue;
                }
                if (global::Formula.Problem(formula) is { } bad)
                {
                    problems.Add($"{where}.{name}: the formula does not read: {bad.Message} (at character {bad.Pos + 1}).");
                    continue;
                }
            }
            var label = Str(fn?["label"]);
            // Nothing types a calculated value, so it is never required.
            var required = ftype != "calculated" && fn?["required"] is JsonValue rv && rv.TryGetValue<bool>(out var r) && r;
            var dated = team && fn?["dated"] is JsonValue dv && dv.TryGetValue<bool>(out var d) && d;
            fields.Add(new Field(name, label.Length > 0 ? label : name, ftype, required,
                ftype == "choice" ? values : new())
            {
                Formula = ftype == "calculated" ? formula : "",
                Dated = dated,
            });
        }
        return fields;
    }

    /// <summary>
    /// A type's calculated fields may read each other, but never round in a
    /// circle: one that does is a problem naming the path ("Effort → Cost →
    /// Effort"), so a save is refused. Only the type's own fields are followed;
    /// a loop through other records (a hand-edited cycle in the tree) is caught
    /// when it is evaluated, and shows on the record instead.
    /// </summary>
    static void CheckFormulaCycles(List<Field> fields, string where, List<string> problems)
    {
        var calc = fields.Where(f => f.Calculated).ToList();
        if (calc.Count == 0) return;
        Field? Find(string reference)
        {
            var n = global::Formula.Norm(reference);
            return calc.FirstOrDefault(f => global::Formula.Norm(f.Name) == n || global::Formula.Norm(f.Label) == n);
        }
        var reads = calc.ToDictionary(f => f.Name, f =>
            global::Formula.PlainRefs(global::Formula.Parse(f.Formula)).Select(Find).OfType<Field>().Distinct().ToList());
        var reported = new HashSet<string>();
        foreach (var start in calc)
        {
            var path = new List<Field>();
            bool Walk(Field f)
            {
                if (path.Contains(f))
                {
                    var loop = path.SkipWhile(x => x != f).Append(f).Select(x => x.Label).ToList();
                    if (reported.Add(string.Join("|", loop.Order())))
                        problems.Add($"{where}: the calculated fields read each other in a circle: {string.Join(" → ", loop)}.");
                    return true;
                }
                path.Add(f);
                foreach (var next in reads[f.Name]) if (Walk(next)) return true;
                path.RemoveAt(path.Count - 1);
                return false;
            }
            Walk(start);
        }
    }

    /// <summary>
    /// A type of the project's own (STORY-0067): what <see cref="ParseType"/>
    /// reads for any type, plus what the type says about itself. <c>label</c> is
    /// required — it is how every list, picker and message names the type — and
    /// <c>plural</c> defaults to it with an s. A bad icon or colour is a problem
    /// and left out (the table then shows its defaults), never a reason to lose
    /// the type: records of it must keep reading.
    /// </summary>
    static TypeSpec ParseCustomType(string store, string type, JsonObject spec, string where, List<string> problems)
    {
        var parsed = ParseType(store, type, spec, where, problems, custom: true);
        var label = Str(spec["label"]);
        if (label.Length == 0)
        {
            problems.Add($"{where}: a type of the project's own needs a label.");
            label = type;
        }
        var plural = Str(spec["plural"]);
        var icon = Str(spec["icon"]);
        if (icon.Length > 0 && !IconRx.IsMatch(icon))
        {
            problems.Add($"{where}: the icon '{icon}' is not a Material Symbols name (lower case, digits and _).");
            icon = "";
        }
        var color = Str(spec["color"]);
        if (color.Length > 0 && !ColorRx.IsMatch(color))
        {
            problems.Add($"{where}: the colour '{color}' is not a #rrggbb colour.");
            color = "";
        }
        var from = Str(spec["from"]).ToLowerInvariant();
        if (from.Length > 0 && !NameRx.IsMatch(from)) from = "";
        var parents = new List<string>();
        if (spec["parents"] is JsonArray pa) parents.AddRange(pa.Select(Str).Select(x => x.ToLowerInvariant()).Where(x => x.Length > 0));
        else if (spec["parents"] is not null) problems.Add($"{where}.parents is not a list of type names; the type is top level.");
        var retired = spec["retired"] is JsonValue rv && rv.TryGetValue<bool>(out var r) && r;
        return parsed with
        {
            Meta = new TypeMeta(label, plural.Length > 0 ? plural : label + "s", icon, color.ToLowerInvariant(), from, parents, retired)
            {
                Children = ParseChildren(spec, where, problems),
                Lifecycle = ParseLifecycle(spec, where, problems) ?? true,
                OfferNew = ParseBool(spec, "offerNew", where, problems) ?? true,
            },
        };
    }

    /// <summary>
    /// What a BUILT-IN type's entry says about the type itself (STORY-0073): a
    /// label and plural (Chore can be called Maintenance), an icon, a colour,
    /// the types it sits under, and <c>"retired": true</c>. Every key is
    /// optional and stands for the seed's own when it is absent or blank, so an
    /// entry that says none of them is the seed, exactly. Checked as a custom
    /// type's are — a bad icon or colour is a problem and left out — and a
    /// built-in type can be retired but never deleted: its seed is in the code.
    /// </summary>
    static TypeLook ParseLook(JsonObject spec, string where, List<string> problems)
    {
        string? Opt(string key)
        {
            var v = Str(spec[key]);
            return v.Length > 0 ? v : null;
        }
        var icon = Opt("icon");
        if (icon is not null && !IconRx.IsMatch(icon))
        {
            problems.Add($"{where}: the icon '{icon}' is not a Material Symbols name (lower case, digits and _).");
            icon = null;
        }
        var color = Opt("color");
        if (color is not null && !ColorRx.IsMatch(color))
        {
            problems.Add($"{where}: the colour '{color}' is not a #rrggbb colour.");
            color = null;
        }
        List<string>? parents = null;
        if (spec["parents"] is JsonArray pa)
            parents = pa.Select(Str).Select(x => x.ToLowerInvariant()).Where(x => x.Length > 0).Distinct().ToList();
        else if (spec["parents"] is not null) problems.Add($"{where}.parents is not a list of type names; the built-in parents stand.");
        var retired = spec["retired"] is JsonValue rv && rv.TryGetValue<bool>(out var r) && r;
        return new TypeLook(Opt("label"), Opt("plural"), icon, color?.ToLowerInvariant(), parents, retired)
        {
            Children = ParseChildren(spec, where, problems),
            Lifecycle = ParseLifecycle(spec, where, problems),
            OfferNew = ParseBool(spec, "offerNew", where, problems),
        };
    }

    /// <summary>A type's <c>children</c> (STORY-0082): null when absent, else the
    /// lower-cased names; whether each is a type of the store is checked once
    /// every type is read (<see cref="CheckCustomTypes"/>).</summary>
    static List<string>? ParseChildren(JsonObject spec, string where, List<string> problems)
    {
        if (spec["children"] is null) return null;
        if (spec["children"] is JsonArray ca)
            return ca.Select(Str).Select(x => x.ToLowerInvariant()).Where(x => x.Length > 0).Distinct().ToList();
        problems.Add($"{where}.children is not a list of type names; any type may sit under it.");
        return null;
    }

    /// <summary>A type's <c>lifecycle</c> (STORY-0083): null when absent.</summary>
    static bool? ParseLifecycle(JsonObject spec, string where, List<string> problems)
    {
        if (spec["lifecycle"] is null) return null;
        if (spec["lifecycle"] is JsonValue lv && lv.TryGetValue<bool>(out var l)) return l;
        problems.Add($"{where}.lifecycle must be true or false; the type keeps its lifecycle.");
        return null;
    }

    /// <summary>A yes/no key of a type's entry: null when absent.</summary>
    static bool? ParseBool(JsonObject spec, string key, string where, List<string> problems)
    {
        if (spec[key] is null) return null;
        if (spec[key] is JsonValue v && v.TryGetValue<bool>(out var b)) return b;
        problems.Add($"{where}.{key} must be true or false; it is left as it was.");
        return null;
    }

    /// <summary><c>"resolutions": "*"</c> — any resolution in the catalogue.</summary>
    public const string AnyResolutions = "*";

    /// <summary>
    /// A status's <c>resolutions</c> (null when the key is absent: the whole
    /// catalogue; <c>Any</c> when it says so with <c>"*"</c>) and
    /// <c>resolution</c> (null when it names no default). Only a
    /// <paramref name="finished"/> status asks how a record ended, so either key
    /// on any other is a problem, and dropped. The words are lower-cased and
    /// checked for their shape here; whether each is in the store's catalogue is
    /// checked by the record-type table, which has the catalogue.
    /// </summary>
    static (IReadOnlyList<string>? List, string? Default, bool Any) ParseResolutions(JsonObject? node, bool finished, string where,
                                                                                     List<string> problems)
    {
        var listNode = node?["resolutions"];
        var defNode = node?["resolution"];
        if (listNode is null && defNode is null) return (null, null, false);
        if (!finished)
        {
            problems.Add($"{where}: only a finished status asks how a record ended, so it cannot list resolutions.");
            return (null, null, false);
        }
        List<string>? list = null;
        var any = listNode is JsonValue av && av.TryGetValue<string>(out var aw) && aw.Trim() == AnyResolutions;
        if (!any && listNode is JsonArray la)
        {
            list = new List<string>();
            foreach (var r in la.Select(Str).Select(x => x.ToLowerInvariant()))
            {
                if (!NameRx.IsMatch(r)) { problems.Add($"{where}: '{r}' is not a resolution name."); continue; }
                if (!list.Contains(r)) list.Add(r);
            }
            // A list whose every entry was a typo is not "asks for none": read
            // as the whole catalogue, so a typo cannot stop a record from being
            // closed. Only a list written empty asks for none.
            if (list.Count == 0 && la.Count > 0)
            {
                problems.Add($"{where}: no resolution name is left in its list; the whole catalogue is offered.");
                list = null;
                any = true;
            }
        }
        else if (!any && listNode is not null)
        {
            problems.Add($"{where}.resolutions is not a list of resolution names or \"*\"; the whole catalogue is offered.");
            any = true;
        }
        var def = Str(defNode).ToLowerInvariant();
        if (def.Length > 0 && list is { Count: 0 })
        {
            problems.Add($"{where}: it asks for no resolution, so it cannot have a default one.");
            def = "";
        }
        return (list, def.Length > 0 ? def : null, any);
    }

    /// <summary>
    /// A status's <c>role</c>: null when the key is absent, '' when it is blank
    /// (no role — how an override takes one away), else one of <see cref="Roles"/>.
    /// A word that is not a role is a problem, and the status keeps none.
    /// </summary>
    static string? ParseRole(JsonNode? node, string where, List<string> problems)
    {
        if (node is null) return null;
        var role = Str(node).ToLowerInvariant();
        if (role.Length == 0 || Roles.Contains(role)) return role;
        problems.Add($"{where}: role '{role}' is not one of {string.Join(", ", Roles)}.");
        return "";
    }

    /// <summary>
    /// Check one value against its field, and normalise it to what is written.
    /// Returns an error naming the field, or null.
    /// </summary>
    public static string? Check(Field f, string raw, out string value)
    {
        value = (raw ?? "").Replace('\r', ' ').Replace('\n', ' ').Trim();
        if (value.Length == 0) return null;
        switch (f.Type)
        {
            case "calculated":
                return $"{f.Label} is calculated from its formula; nothing can set it.";
            case "number":
                if (!double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out _))
                    return $"{f.Label} must be a number (got '{value}').";
                break;
            case "date":
                var d = BacklogItem.NormalizeDate(value);
                if (d.Length == 0) return $"{f.Label} must be a date, YYYY-MM-DD (got '{value}').";
                value = d;
                break;
            case "bool":
                var b = value.ToLowerInvariant();
                if (b is "true" or "yes" or "1") value = "true";
                else if (b is "false" or "no" or "0") value = "false";
                else return $"{f.Label} must be yes or no (got '{value}').";
                break;
            case "choice":
                var given = value;
                var match = f.Values.FirstOrDefault(v => v.Equals(given, StringComparison.OrdinalIgnoreCase));
                if (match is null) return $"{f.Label} must be one of {string.Join(", ", f.Values)} (got '{value}').";
                value = match;
                break;
        }
        return null;
    }

    /// <summary>The frontmatter text for a value: text is quoted (it may hold a
    /// colon or a leading bracket), everything else is written bare.</summary>
    public static string Render(Field f, string value) =>
        f.Type == "text" && value.Length > 0 ? $"\"{Md.Quote(value)}\"" : value;

    /// <summary>A record's custom frontmatter: every key its store does not use
    /// for itself, in file order. Kept whether or not the schema still names it.</summary>
    public static Dictionary<string, string> Extras(string store, Dictionary<string, string> fields) =>
        fields.Where(kv => !BuiltinKeys[store].Contains(kv.Key))
              .ToDictionary(kv => kv.Key, kv => kv.Value);
}
