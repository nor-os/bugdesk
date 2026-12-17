using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

/* ══════════════════════════════════════════════════════════════════════════
 * Planning (EPIC-0080): effort rows, the team's own fields, the project's
 * planning settings, and the calculator that gives every backlog record its
 * calculated fields.
 * ══════════════════════════════════════════════════════════════════════════ */

/// <summary>
/// One line of a record's <c>## Effort</c> section (STORY-0087):
/// <c>- 2027-01: 5</c>. The period is a day (<c>2027-01-05</c>), a month
/// (<c>2027-01</c>) or a year (<c>2027</c>) — one grain per record, chosen once
/// (its <c>grain</c> field) — and the amount is in the project's unit.
/// </summary>
sealed record EffortRow(string Period, double Amount)
{
    /// <summary>The first day of the period: what a dated lookup reads as of.</summary>
    public string Start => Effort.StartOf(Period);
}

static class Effort
{
    public const string Heading = "## Effort";
    public static readonly string[] Grains = { "day", "month", "year" };

    static readonly Regex Row = new(@"^\s*[-*]\s+(?<period>\d{4}(?:-\d{2}(?:-\d{2})?)?)\s*:\s*(?<amount>-?[0-9]+(?:\.[0-9]+)?)\s*$");
    static readonly Regex HeadingLine = new(@"(?m)^## Effort[ \t]*\r?$");

    /// <summary>The grain a period is written in, or null when it is none.</summary>
    public static string? GrainOf(string period) => period.Length switch
    {
        4 when int.TryParse(period, out _) => "year",
        7 when DateOnly.TryParseExact(period + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) => "month",
        10 when DateOnly.TryParseExact(period, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) => "day",
        _ => null,
    };

    public static string StartOf(string period) => period.Length switch
    {
        4 => period + "-01-01",
        7 => period + "-01",
        _ => period,
    };

    /// <summary>The last day of the period.</summary>
    public static string EndOf(string period)
    {
        var start = DateOnly.ParseExact(StartOf(period), "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var end = period.Length switch { 4 => start.AddYears(1).AddDays(-1), 7 => start.AddMonths(1).AddDays(-1), _ => start };
        return end.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    /// <summary>The section's rows, in file order. A line that is not a row (a
    /// note, a blank) is skipped, never an error: the section is markdown.</summary>
    public static List<EffortRow> Parse(string section)
    {
        var rows = new List<EffortRow>();
        foreach (var line in (section ?? "").Split('\n'))
        {
            var m = Row.Match(line.TrimEnd('\r'));
            if (!m.Success || GrainOf(m.Groups["period"].Value) is null) continue;
            rows.Add(new EffortRow(m.Groups["period"].Value,
                double.Parse(m.Groups["amount"].Value, CultureInfo.InvariantCulture)));
        }
        return rows;
    }

    /// <summary>Cut the <c>## Effort</c> section out of a content block (as
    /// Md.CarveSection does for History), matching the heading only at the start
    /// of a line, so a <c>### Effort</c> in a description is left alone.</summary>
    public static string Carve(string content, out string section)
    {
        section = "";
        var m = HeadingLine.Match(content);
        if (!m.Success) return content;
        var start = m.Index + m.Length;
        var next = Md.NextH2Index(content, start);
        var stop = next < 0 ? content.Length : next;
        section = content[start..stop].Trim();
        return content[..m.Index] + content[stop..];
    }

    public static string Render(IEnumerable<EffortRow> rows) =>
        string.Join("\n", rows.Select(r => $"- {r.Period}: {Formula.Show(r.Amount)}"));

    /// <summary>
    /// A record's text with its <c>## Effort</c> section replaced by
    /// <paramref name="rows"/>: inserted where Md.SetSection inserts (above the
    /// history, else the comments) when there was none, and taken out when there
    /// are no rows left, so a record never carries an empty section.
    /// </summary>
    public static string Set(string text, IReadOnlyList<EffortRow> rows)
    {
        var m = HeadingLine.Match(text);
        if (m.Success)
        {
            var next = Md.NextH2Index(text, m.Index + m.Length);
            var stop = next < 0 ? text.Length : next;
            var rest = text[stop..];
            text = text[..m.Index].TrimEnd() + "\n\n" + rest;
            if (rest.Length == 0) text = text.TrimEnd() + "\n";
        }
        if (rows.Count == 0) return text;
        return Md.SetSection(text, Heading, Render(rows));
    }

    /// <summary>Why <paramref name="rows"/> cannot be a record's effort in
    /// <paramref name="grain"/>, or null: every period in that grain, none twice.</summary>
    public static string? Problem(string grain, IEnumerable<EffortRow> rows)
    {
        var seen = new HashSet<string>();
        foreach (var r in rows)
        {
            var g = GrainOf(r.Period);
            if (g is null) return $"'{r.Period}' is not a period (2027, 2027-01 or 2027-01-05).";
            if (grain.Length > 0 && g != grain) return $"'{r.Period}' is a {g}, and this record's effort is entered by {grain}.";
            if (!seen.Add(r.Period)) return $"{r.Period} is entered twice.";
            if (double.IsNaN(r.Amount) || double.IsInfinity(r.Amount)) return $"The effort for {r.Period} is not a number.";
        }
        return null;
    }
}

/// <summary>
/// The project's planning settings (STORY-0086): <c>planning</c> in project.json.
/// <code>"planning": { "currency": "EUR", "unit": "day", "hoursPerDay": 8 }</code>
/// One currency per project, so every amount adds up without converting; one
/// unit for every effort. Absent: planning is off, and nothing about it shows.
/// </summary>
sealed record PlanningSettings(bool Enabled, string Currency, string Unit, double HoursPerDay)
{
    public static readonly PlanningSettings Off = new(false, "EUR", "day", 8);
    public static readonly string[] Units = { "day", "hour" };
    static readonly Regex CurrencyRx = new("^[A-Z]{3}$");

    public static PlanningSettings Read(JsonNode? node, List<string>? problems = null)
    {
        if (node is null) return Off;
        if (node is not JsonObject o)
        {
            problems?.Add("project.json: `planning` is not an object; planning is off.");
            return Off;
        }
        var currency = (Str(o["currency"]) is { Length: > 0 } c ? c : "EUR").ToUpperInvariant();
        if (!CurrencyRx.IsMatch(currency))
        {
            problems?.Add($"planning.currency '{currency}' is not a three-letter currency code; EUR is used.");
            currency = "EUR";
        }
        var unit = Str(o["unit"]).ToLowerInvariant();
        if (unit.Length == 0) unit = "day";
        if (!Units.Contains(unit))
        {
            problems?.Add($"planning.unit '{unit}' is not day or hour; day is used.");
            unit = "day";
        }
        var hpd = o["hoursPerDay"] is JsonValue hv && hv.TryGetValue<double>(out var h) && h > 0 && h <= 24 ? h : 8;
        return new PlanningSettings(true, currency, unit, hpd);
    }

    public JsonObject ToJson() => new() { ["currency"] = Currency, ["unit"] = Unit, ["hoursPerDay"] = HoursPerDay };

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
}

/// <summary>
/// The team as formulas and pickers see it (STORY-0084, STORY-0085): its own
/// fields (<c>team.fields</c>), the people on the roster (<c>collaborators</c>),
/// and the roles and teams that stand in for a person until one is chosen
/// (<c>team.roles</c>, <c>team.teams</c>).
/// <code>
/// "team": {
///   "fields": [ { "name": "day_rate", "label": "Day rate", "type": "number", "dated": true } ],
///   "roles":  [ { "name": "senior-dev", "label": "Senior developer", "fields": { "day_rate": [ { "value": "900", "from": "2026-01-01" } ] } } ],
///   "teams":  [ { "name": "platform", "label": "Platform", "fields": {} } ]
/// },
/// "collaborators": [ { "name": "norman", "fields": { "day_rate": [ … ] }, "roles": ["senior-dev"], "teams": ["platform"] } ]
/// </code>
/// A placeholder assignee is written <c>role:senior-dev</c> or
/// <c>team:platform</c>, so it can never be mistaken for a person.
/// </summary>
sealed class TeamDirectory
{
    public sealed record Member(string Kind, string Key, string Label, JsonObject Values,
                                IReadOnlyList<string> Roles, IReadOnlyList<string> Teams)
    {
        /// <summary>What an assignee field holds for this member.</summary>
        public string Assignee => Kind == "person" ? Key : $"{Kind}:{Key}";
    }

    public List<RecordSchema.Field> Fields { get; } = new();
    public List<Member> People { get; } = new();
    public List<Member> Roles { get; } = new();
    public List<Member> Teams { get; } = new();
    public List<string> Warnings { get; } = new();

    public static readonly TeamDirectory Empty = new();
    static readonly Regex KeyRx = new("^[a-z][a-z0-9_-]{0,39}$");

    public static TeamDirectory Read(JsonObject? doc, bool agentsAssignable = true)
    {
        var t = new TeamDirectory();
        if (doc is null) return t;
        var team = doc["team"] as JsonObject;
        if (doc["team"] is not null && team is null) t.Warnings.Add("project.json: `team` is not an object; the team has no fields, roles or teams.");
        t.Fields.AddRange(RecordSchema.ParseFields(team?["fields"], "team", t.Warnings, team: true));
        foreach (var (kind, list) in new[] { ("role", t.Roles), ("team", t.Teams) })
        {
            var key = kind + "s";
            if (team?[key] is null) continue;
            if (team[key] is not JsonArray arr) { t.Warnings.Add($"team.{key} is not a list."); continue; }
            var seen = new HashSet<string>();
            foreach (var n in arr)
            {
                var name = Str(n?["name"]).ToLowerInvariant();
                if (!KeyRx.IsMatch(name)) { t.Warnings.Add($"team.{key}: '{name}' is not a name (a-z, 0-9, - and _); skipped."); continue; }
                if (!seen.Add(name)) { t.Warnings.Add($"team.{key}: '{name}' is listed twice."); continue; }
                var label = Str(n?["label"]);
                list.Add(new Member(kind, name, label.Length > 0 ? label : name, n?["fields"] as JsonObject ?? new JsonObject(),
                    Array.Empty<string>(), Array.Empty<string>()));
            }
        }
        if (doc["collaborators"] is JsonArray people)
            foreach (var p in people)
            {
                var name = Str(p?["name"]);
                if (name.Length == 0) continue;
                t.People.Add(new Member("person", name, name, p?["fields"] as JsonObject ?? new JsonObject(),
                    Strings(p?["roles"]), Strings(p?["teams"])));
                // A person's agent is assigned as the person: same rate, same
                // roles — the work is still theirs to answer for.
                var agent = Str(p?["agent"]);
                if (agent.Length == 0 && agentsAssignable) agent = ProjectConfig.AgentNameFor(name);
                if (agent.Length > 0 && agentsAssignable)
                    t._agents[agent] = name;
            }
        return t;
    }

    readonly Dictionary<string, string> _agents = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Who an assignee field names: a person (or their agent), a role
    /// (<c>role:x</c>) or a team (<c>team:x</c>); null for nobody known.</summary>
    public Member? Resolve(string? assignee)
    {
        var a = (assignee ?? "").Trim();
        if (a.Length == 0) return null;
        if (a.StartsWith("role:", StringComparison.OrdinalIgnoreCase))
            return Roles.FirstOrDefault(r => r.Key.Equals(a[5..], StringComparison.OrdinalIgnoreCase));
        if (a.StartsWith("team:", StringComparison.OrdinalIgnoreCase))
            return Teams.FirstOrDefault(r => r.Key.Equals(a[5..], StringComparison.OrdinalIgnoreCase));
        if (_agents.TryGetValue(a, out var owner)) a = owner;
        return People.FirstOrDefault(p => p.Key.Equals(a, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Is this an assignee that stands in for a person (STORY-0085)?</summary>
    public static bool IsPlaceholder(string? assignee)
    {
        var a = (assignee ?? "").Trim();
        return a.StartsWith("role:", StringComparison.OrdinalIgnoreCase) || a.StartsWith("team:", StringComparison.OrdinalIgnoreCase);
    }

    public RecordSchema.Field? FieldNamed(string norm) =>
        Fields.FirstOrDefault(f => Formula.Norm(f.Name) == norm || Formula.Norm(f.Label) == norm);

    /// <summary>
    /// A member's value for a field as of <paramref name="date"/>: their own; for
    /// a person who has none, their first role's that has one, then their first
    /// team's — so a rate set on "Senior developer" holds for every senior
    /// developer who has no rate of their own.
    /// </summary>
    public string? ValueAt(Member m, RecordSchema.Field f, string date)
    {
        var own = Own(m, f, date);
        if (own is not null || m.Kind != "person") return own;
        foreach (var r in m.Roles)
            if (Roles.FirstOrDefault(x => x.Key == r) is { } role && Own(role, f, date) is { } v) return v;
        foreach (var tm in m.Teams)
            if (Teams.FirstOrDefault(x => x.Key == tm) is { } team && Own(team, f, date) is { } v) return v;
        return null;
    }

    static string? Own(Member m, RecordSchema.Field f, string date)
    {
        var node = m.Values[f.Name];
        if (node is null) return null;
        if (node is JsonValue) return Str(node) is { Length: > 0 } s ? s : null;
        if (node is not JsonArray list) return null;
        foreach (var e in list)
        {
            var from = Str(e?["from"]);
            var to = Str(e?["to"]);
            if (from.Length > 0 && string.CompareOrdinal(date, from) < 0) continue;
            if (to.Length > 0 && string.CompareOrdinal(date, to) > 0) continue;
            var v = Str(e?["value"]);
            return v.Length > 0 ? v : null;
        }
        return null;
    }

    /// <summary>
    /// Why a member's values cannot be saved, or null: each value must suit its
    /// field, and a dated field's ranges must be dates that do not overlap — two
    /// rates for the same day would make the cost depend on which is read first.
    /// </summary>
    public static string? ValuesProblem(IReadOnlyList<RecordSchema.Field> fields, JsonObject? values, string who)
    {
        if (values is null) return null;
        foreach (var (name, node) in values)
        {
            var f = fields.FirstOrDefault(x => x.Name == name);
            if (f is null) return $"{who}: '{name}' is not a team field.";
            if (!f.Dated)
            {
                if (node is not JsonValue) return $"{who}: {f.Label} is one value, not a list.";
                if (RecordSchema.Check(f, Str(node), out _) is { } e) return $"{who}: {e}";
                continue;
            }
            if (node is not JsonArray list) return $"{who}: {f.Label} changes over time, so it is a list of values with from/to dates.";
            var ranges = new List<(string From, string To)>();
            foreach (var e in list)
            {
                var from = Str(e?["from"]);
                var to = Str(e?["to"]);
                if (from.Length > 0 && BacklogItem.NormalizeDate(from).Length == 0) return $"{who}: {f.Label}'s 'from' must be a date, YYYY-MM-DD (got '{from}').";
                if (to.Length > 0 && BacklogItem.NormalizeDate(to).Length == 0) return $"{who}: {f.Label}'s 'to' must be a date, YYYY-MM-DD (got '{to}').";
                if (from.Length > 0 && to.Length > 0 && string.CompareOrdinal(from, to) > 0) return $"{who}: {f.Label} runs from {from} to {to}, which ends before it starts.";
                if (RecordSchema.Check(f, Str(e?["value"]), out _) is { } err) return $"{who}: {err}";
                ranges.Add((from.Length > 0 ? from : "0000-01-01", to.Length > 0 ? to : "9999-12-31"));
            }
            var sorted = ranges.OrderBy(r => r.From, StringComparer.Ordinal).ToList();
            for (var i = 1; i < sorted.Count; i++)
                if (string.CompareOrdinal(sorted[i].From, sorted[i - 1].To) <= 0)
                    return $"{who}: {f.Label} has two values for {sorted[i].From}; the from/to ranges overlap.";
        }
        return null;
    }

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim()
        : n is JsonValue nv && nv.TryGetValue<double>(out var d) ? d.ToString(CultureInfo.InvariantCulture) : "";

    static List<string> Strings(JsonNode? n) =>
        n is JsonArray a ? a.Select(Str).Where(s => s.Length > 0).Distinct().ToList() : new List<string>();

    public JsonObject ToJson() => new()
    {
        ["fields"] = RecordSchema.Schema.FieldsJson(Fields),
        ["roles"] = new JsonArray(Roles.Select(MemberJson).ToArray()),
        ["teams"] = new JsonArray(Teams.Select(MemberJson).ToArray()),
    };

    static JsonNode MemberJson(Member m) => new JsonObject
    {
        ["name"] = m.Key, ["label"] = m.Label, ["fields"] = m.Values.DeepClone(),
    };
}

/// <summary>
/// The calculated fields of a backlog (STORY-0081): for every record, the value
/// of each of its type's calculated fields, and why one could not be worked out.
///
/// <para>
/// COMPUTED WHEN READ, NEVER WRITTEN. A value is a function of records that
/// change under it — a child's effort, an assignee's rate — so a copy in the
/// parent's file would be wrong the moment anything below it moved. It is
/// cached instead, against the snapshot of the store RecordCache hands out
/// (the same list instance until a record's file changes: its mtime) and the
/// project's record-type table (rebuilt when project.json changes), and for the
/// day, since a dated lookup reads as of today.
/// </para>
///
/// <para>
/// Values are worked out lazily, record by record, children before their
/// parent. A field that reads itself through other records (a hand-edited loop
/// in the tree) is caught and reported on the record, never a stack overflow.
/// </para>
/// </summary>
sealed class BacklogCalc
{
    sealed class Holder
    {
        public object? Types;
        public string Day = "";
        public BacklogCalc? Calc;
    }
    static readonly ConditionalWeakTable<IReadOnlyList<BacklogItem>, Holder> Cache = new();

    public static BacklogCalc For(IReadOnlyList<BacklogItem> all, ProjectConfig project)
    {
        var types = project.RecordTypes();
        var today = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var holder = Cache.GetOrCreateValue(all);
        lock (holder)
        {
            if (holder.Calc is null || !ReferenceEquals(holder.Types, types) || holder.Day != today)
            {
                var doc = project.Document();
                holder.Calc = new BacklogCalc(all, types,
                    TeamDirectory.Read(doc, project.AgentsAssignable), PlanningSettings.Read(doc["planning"]), today);
                holder.Types = types;
                holder.Day = today;
            }
            return holder.Calc;
        }
    }

    readonly IReadOnlyList<BacklogItem> _all;
    readonly RecordTypes _types;
    readonly BacklogIndex _index;
    public TeamDirectory Team { get; }
    public PlanningSettings Planning { get; }
    readonly Formula.Env _env;
    readonly object _gate = new();
    readonly Dictionary<(int, string), object?> _values = new();
    readonly Dictionary<int, Dictionary<string, string>> _errors = new();
    readonly HashSet<(int, string)> _working = new();
    readonly Dictionary<string, Formula.Node> _parsed = new();

    BacklogCalc(IReadOnlyList<BacklogItem> all, RecordTypes types, TeamDirectory team, PlanningSettings planning, string today)
    {
        _all = all;
        _types = types;
        _index = BacklogIndex.For(all);
        Team = team;
        Planning = planning;
        _env = new Formula.Env(today, planning.HoursPerDay, planning.Unit);
    }

    List<RecordSchema.Field> FieldsOf(string type) => _types.Schema.For("backlog", type).Fields;

    /// <summary>A record's custom fields as the API sends them: what its file
    /// holds, with every calculated field's value laid over it (a stray line in
    /// the file under a calculated field's name never wins).</summary>
    public Dictionary<string, string> Fields(BacklogItem item)
    {
        var calc = FieldsOf(item.Type).Where(f => f.Calculated).ToList();
        if (calc.Count == 0) return item.Fields;
        var merged = new Dictionary<string, string>(item.Fields);
        foreach (var f in calc) merged[f.Name] = Formula.Show(Value(item, f));
        return merged;
    }

    /// <summary>Why each of a record's calculated fields that could not be
    /// worked out could not be, by field name; empty when they all could.</summary>
    public Dictionary<string, string> Errors(BacklogItem item)
    {
        foreach (var f in FieldsOf(item.Type).Where(f => f.Calculated)) Value(item, f);
        lock (_gate) return _errors.TryGetValue(item.Id, out var e) ? new(e) : new();
    }

    public object? Value(BacklogItem item, RecordSchema.Field f)
    {
        var key = (item.Id, f.Name);
        lock (_gate)
        {
            if (_values.TryGetValue(key, out var done)) return done;
            if (!_working.Add(key))
                throw new Formula.FormulaError($"{f.Label} of {item.Id} reads itself through the records around it.");
        }
        object? v = null;
        try
        {
            Formula.Node node;
            lock (_gate)
                if (!_parsed.TryGetValue(f.Formula, out node!)) _parsed[f.Formula] = node = Formula.Parse(f.Formula);
            v = Formula.Eval(node, new ItemScope(this, item), _env);
            if (v is double d && (double.IsNaN(d) || double.IsInfinity(d))) v = null;
        }
        catch (Formula.FormulaError e)
        {
            lock (_gate)
            {
                if (!_errors.TryGetValue(item.Id, out var errs)) _errors[item.Id] = errs = new();
                errs[f.Name] = e.Message;
            }
            v = null;
        }
        finally
        {
            lock (_gate) _working.Remove(key);
        }
        lock (_gate) _values[key] = v;
        return v;
    }

    /// <summary>
    /// A formula that is no field of any type — a view's column (Formula
    /// columns in the view editor) — worked out on one record: its value, or
    /// why there is none. It reads the record as a calculated field would,
    /// its calculated fields and roll-ups included.
    /// </summary>
    public (object? Value, string? Error) Evaluate(BacklogItem item, Formula.Node node)
    {
        try
        {
            var v = Formula.Eval(node, new ItemScope(this, item), _env);
            return (v is double d && !double.IsFinite(d) ? null : v, null);
        }
        catch (Formula.FormulaError e) { return (null, e.Message); }
    }

    BacklogItem? ById(int id) => _index.ById.GetValueOrDefault(id);
    IEnumerable<BacklogItem> Kids(int id) => _index.ByParent[id].Where(k => k.Id != id);

    /// <summary>The built-in values of a record a formula can name, as
    /// <see cref="ItemScope.Field"/> reads them: name, label and kind.</summary>
    public static readonly (string Name, string Label, string Kind)[] BuiltIns =
    {
        ("id", "ID", "number"), ("title", "Title", "text"), ("status", "Status", "text"), ("type", "Type", "text"),
        ("parent", "Parent", "number"), ("phase", "Phase", "text"), ("assignee", "Assignee", "text"),
        ("reporter", "Reporter", "text"), ("due", "Due", "date"), ("points", "Points", "number"),
        ("subsystem", "Subsystem", "text"), ("resolution", "Resolution", "text"),
        ("created", "Created", "date"), ("updated", "Updated", "date"),
    };

    /// <summary>The fields of one effort row, as <c>[Rows].[X]</c> reads them.</summary>
    public static readonly (string Name, string Label, string Kind)[] RowFields =
    {
        ("amount", "Amount", "number"), ("period", "Period", "text"), ("start", "Start", "date"), ("end", "End", "date"),
    };

    /// <summary>A record, as a formula reads it.</summary>
    sealed class ItemScope(BacklogCalc calc, BacklogItem item) : Formula.IScope
    {
        public string? Date => null;

        public object? Field(string norm)
        {
            switch (norm)
            {
                case "id": return (double)item.Id;
                case "title": return item.Title;
                case "status": return item.Status;
                case "type": return item.Type;
                case "parent": return item.Parent > 0 ? (double)item.Parent : null;
                case "phase": return item.Phase;
                case "assignee": return item.Assignee;
                case "reporter": return item.Reporter;
                case "due": return item.Due;
                case "points": case "estimate": return Formula.FromStored(item.Points);
                case "subsystem": return item.Subsystem;
                case "resolution": return item.Resolution;
                case "created": return item.Created;
                case "updated": return item.Updated;
            }
            foreach (var f in calc.FieldsOf(item.Type))
            {
                if (Formula.Norm(f.Name) != norm && Formula.Norm(f.Label) != norm) continue;
                return f.Calculated ? calc.Value(item, f) : Formula.FromStored(item.Fields.GetValueOrDefault(f.Name));
            }
            // A value in the file the schema does not name still reads.
            foreach (var (k, v) in item.Fields)
                if (Formula.Norm(k) == norm) return Formula.FromStored(v);
            // A field another type has, which this one lacks, is blank here —
            // what lets SUM([Children].[Effort]) add up children of every type.
            if (calc._types.Schema.Types.GetValueOrDefault("backlog")?.Values
                    .Any(s => s.Fields.Any(f => Formula.Norm(f.Name) == norm || Formula.Norm(f.Label) == norm)) == true)
                return null;
            return Formula.Missing;
        }

        public IReadOnlyList<Formula.IScope>? Collection(string norm)
        {
            if (norm == "children")
                return calc.Kids(item.Id).Select(k => (Formula.IScope)new ItemScope(calc, k)).ToList();
            if (norm is "rows" or "effortrows")
                return item.EffortRows().Select(r => (Formula.IScope)new RowScope(r)).ToList();
            var type = calc._types.TypesOf("backlog").FirstOrDefault(t =>
                Formula.Norm(t.Name) == norm || Formula.Norm(t.Label) == norm || Formula.Norm(t.Plural) == norm);
            if (type is null) return null;
            return calc.Kids(item.Id).Where(k => k.Type == type.Name).Select(k => (Formula.IScope)new ItemScope(calc, k)).ToList();
        }

        public Formula.IScope? Link(string norm, string date)
        {
            switch (norm)
            {
                case "parent":
                    return item.Parent > 0 && calc.ById(item.Parent) is { } p ? new ItemScope(calc, p) : Formula.Blank.It;
                case "assignee":
                case "reporter":
                    var who = calc.Team.Resolve(norm == "assignee" ? item.Assignee : item.Reporter);
                    return who is null ? Formula.Blank.It : new MemberScope(calc.Team, who, date);
            }
            return null;
        }
    }

    /// <summary>One effort row, as a roll-up over <c>[Rows]</c> reads it.</summary>
    sealed class RowScope(EffortRow row) : Formula.IScope
    {
        public string? Date => row.Start;
        public object? Field(string norm) => norm switch
        {
            "amount" => row.Amount,
            "period" => row.Period,
            "start" => row.Start,
            "end" => Effort.EndOf(row.Period),
            _ => Formula.Missing,
        };
        public IReadOnlyList<Formula.IScope>? Collection(string norm) => null;
        public Formula.IScope? Link(string norm, string date) => null;
    }

    /// <summary>A team member (a person, role or team) as of a date.</summary>
    public sealed class MemberScope(TeamDirectory team, TeamDirectory.Member who, string date) : Formula.IScope
    {
        public string? Date => date;
        public object? Field(string norm)
        {
            if (norm is "name") return who.Key;
            if (norm is "label") return who.Label;
            if (norm is "kind") return who.Kind;
            var f = team.FieldNamed(norm);
            return f is null ? Formula.Missing : Formula.FromStored(team.ValueAt(who, f, date));
        }
        public IReadOnlyList<Formula.IScope>? Collection(string norm) => null;
        public Formula.IScope? Link(string norm, string d) => null;
    }
}

/// <summary>
/// Calculated fields on bugs. A bug's formula reads the bug's own values and
/// fields, and through <c>[Assignee]</c> and <c>[Reporter]</c> the team (as of
/// today); a bug has no records below it, so there is nothing to roll up and
/// nothing to cache across the store: each bug is worked out when it is sent.
/// One per project table and day, as <see cref="BacklogCalc"/>.
/// </summary>
sealed class BugCalc
{
    sealed class Holder { public BugCalc? Calc; public string Day = ""; }
    static readonly ConditionalWeakTable<RecordTypes, Holder> Cache = new();

    public static BugCalc For(ProjectConfig project)
    {
        var types = project.RecordTypes();
        var today = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var holder = Cache.GetOrCreateValue(types);
        lock (holder)
        {
            if (holder.Calc is null || holder.Day != today)
            {
                var doc = project.Document();
                var planning = PlanningSettings.Read(doc["planning"]);
                holder.Calc = new BugCalc(types, TeamDirectory.Read(doc, project.AgentsAssignable),
                    new Formula.Env(today, planning.HoursPerDay, planning.Unit));
                holder.Day = today;
            }
            return holder.Calc;
        }
    }

    readonly RecordTypes _types;
    readonly TeamDirectory _team;
    readonly Formula.Env _env;
    readonly Dictionary<string, Formula.Node> _parsed = new();

    BugCalc(RecordTypes types, TeamDirectory team, Formula.Env env) { _types = types; _team = team; _env = env; }

    /// <summary>The built-in values of a bug a formula can name.</summary>
    public static readonly (string Name, string Label, string Kind)[] BuiltIns =
    {
        ("id", "ID", "number"), ("title", "Title", "text"), ("status", "Status", "text"), ("type", "Type", "text"),
        ("severity", "Severity", "text"), ("subsystem", "Subsystem", "text"), ("assignee", "Assignee", "text"),
        ("reporter", "Reporter", "text"), ("resolution", "Resolution", "text"), ("labels", "Labels", "text"),
        ("created", "Created", "date"), ("updated", "Updated", "date"),
    };

    List<RecordSchema.Field> FieldsOf(string type) => _types.Schema.For("bugs", type).Fields;

    /// <summary>The bug as it is sent: the file's, or — when its type has
    /// calculated fields — a copy with their values laid over its fields and
    /// why any could not be worked out. The cached record is never changed.</summary>
    public Bug With(Bug bug)
    {
        var calc = FieldsOf(bug.Type).Where(f => f.Calculated).ToList();
        if (calc.Count == 0) return bug;
        var one = new One(this, bug);
        var fields = new Dictionary<string, string>(bug.Fields);
        foreach (var f in calc) fields[f.Name] = Formula.Show(one.Value(f));
        return bug.WithCalculated(fields, one.Errors.Count > 0 ? one.Errors : null);
    }

    Formula.Node Parsed(string formula)
    {
        lock (_parsed)
        {
            if (!_parsed.TryGetValue(formula, out var n)) _parsed[formula] = n = Formula.Parse(formula);
            return n;
        }
    }

    /// <summary>One bug being worked out: its values so far, and a field
    /// reading itself (a loop the save would have refused) is reported.</summary>
    sealed class One(BugCalc calc, Bug bug) : Formula.IScope
    {
        readonly Dictionary<string, object?> _done = new();
        readonly HashSet<string> _working = new();
        public Dictionary<string, string> Errors { get; } = new();
        public string? Date => null;

        public object? Value(RecordSchema.Field f)
        {
            if (_done.TryGetValue(f.Name, out var v)) return v;
            if (!_working.Add(f.Name)) throw new Formula.FormulaError($"{f.Label} reads itself.");
            try
            {
                v = Formula.Eval(calc.Parsed(f.Formula), this, calc._env);
                if (v is double d && !double.IsFinite(d)) v = null;
            }
            catch (Formula.FormulaError e) { Errors[f.Name] = e.Message; v = null; }
            finally { _working.Remove(f.Name); }
            return _done[f.Name] = v;
        }

        public object? Field(string norm)
        {
            switch (norm)
            {
                case "id": return (double)bug.Id;
                case "title": return bug.Title;
                case "status": return bug.Status;
                case "type": return bug.Type;
                case "severity": return bug.Severity;
                case "subsystem": return bug.Subsystem;
                case "assignee": return bug.Assignee;
                case "reporter": return bug.Reporter;
                case "resolution": return bug.Resolution;
                case "labels": return string.Join(", ", bug.Labels);
                case "created": return bug.Created;
                case "updated": return bug.Updated;
            }
            foreach (var f in calc.FieldsOf(bug.Type))
            {
                if (Formula.Norm(f.Name) != norm && Formula.Norm(f.Label) != norm) continue;
                return f.Calculated ? Value(f) : Formula.FromStored(bug.Fields.GetValueOrDefault(f.Name));
            }
            foreach (var (k, v) in bug.Fields)
                if (Formula.Norm(k) == norm) return Formula.FromStored(v);
            if (calc._types.Schema.Types.GetValueOrDefault("bugs")?.Values
                    .Any(s => s.Fields.Any(f => Formula.Norm(f.Name) == norm || Formula.Norm(f.Label) == norm)) == true)
                return null;
            return Formula.Missing;
        }

        public IReadOnlyList<Formula.IScope>? Collection(string norm) => null;

        public Formula.IScope? Link(string norm, string date)
        {
            if (norm is not ("assignee" or "reporter")) return null;
            var who = calc._team.Resolve(norm == "assignee" ? bug.Assignee : bug.Reporter);
            return who is null ? Formula.Blank.It : new BacklogCalc.MemberScope(calc._team, who, date);
        }
    }
}

/// <summary>
/// What turning planning on sets up (STORY-0086, STORY-0087, STORY-0088), once,
/// and only where nothing is there yet — so turning it on again, or on a project
/// that already shaped any of it, changes nothing the project chose:
/// <list type="bullet">
/// <item><b>Allocation</b> (prefix ALLOC): who works how much, and when, on the
/// record it sits under. No lifecycle of its own; takes no children; its effort
/// rows are entered by day, month or year from a first period.</item>
/// <item><b>Booking</b> (prefix BOOK): effort actually spent, logged on the
/// parent with Log effort.</item>
/// <item>On every built-in type that holds work (project, epic, story, task):
/// Effort, Cost, Actual, Actual cost and Remaining, rolled up from what is below.</item>
/// <item>On the team: a Day rate and a Capacity (days a month), both dated.</item>
/// </list>
/// Everything it writes is an ordinary type, field or prefix of the project's,
/// edited in Settings like any other. Nothing rewrites a record.
/// </summary>
static class PlanningInstall
{
    static readonly string[] Holders = { "project", "epic", "story", "task" };
    static readonly string[] Hidden = { "phase", "due", "points", "subsystem", "labels", "links", "resolution" };

    static JsonObject F(string name, string label, string type, string? formula = null, string[]? values = null, bool dated = false)
    {
        var o = new JsonObject
        {
            ["name"] = name, ["label"] = label, ["type"] = type, ["required"] = false,
            ["values"] = new JsonArray((values ?? Array.Empty<string>()).Select(v => (JsonNode)JsonValue.Create(v)!).ToArray()),
        };
        if (formula is not null) o["formula"] = formula;
        if (dated) o["dated"] = true;
        return o;
    }

    static JsonArray Arr(params string[] xs) => new(xs.Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());

    public static JsonObject AllocationType() => new()
    {
        ["custom"] = true, ["label"] = "Allocation", ["plural"] = "Allocations", ["icon"] = "event_available", ["color"] = "#2e7d6b",
        ["parents"] = Arr("epic", "story", "task"), ["children"] = new JsonArray(), ["lifecycle"] = false, ["offerNew"] = false, ["retired"] = false,
        ["fields"] = new JsonArray(
            F("commitment", "Commitment", "choice", values: new[] { "tentative", "confirmed" }),
            F("grain", "Entered by", "choice", values: Effort.Grains),
            F("start", "First period", "text"),
            F("effort", "Effort", "calculated", "SUM([Rows].[Amount])"),
            F("rate", "Day rate", "calculated", "[Assignee].[Day rate]"),
            F("cost", "Cost", "calculated", "SUM(DAYS([Rows].[Amount]) * [Assignee].[Day rate])")),
        ["hidden"] = Arr(Hidden),
        ["statuses"] = new JsonArray(new JsonObject
        {
            ["name"] = "planned", ["label"] = "Planned", ["category"] = "finished", ["resolutions"] = new JsonArray(),
        }),
    };

    public static JsonObject BookingType() => new()
    {
        ["custom"] = true, ["label"] = "Booking", ["plural"] = "Bookings", ["icon"] = "schedule", ["color"] = "#6b5b95",
        ["parents"] = Arr("epic", "story", "task"), ["children"] = new JsonArray(), ["lifecycle"] = false, ["offerNew"] = false, ["retired"] = false,
        ["fields"] = new JsonArray(
            F("grain", "Entered by", "choice", values: Effort.Grains),
            F("actual", "Actual", "calculated", "SUM([Rows].[Amount])"),
            F("actual_cost", "Actual cost", "calculated", "SUM(DAYS([Rows].[Amount]) * [Assignee].[Day rate])")),
        ["hidden"] = Arr(Hidden),
        ["statuses"] = new JsonArray(new JsonObject
        {
            ["name"] = "logged", ["label"] = "Logged", ["category"] = "finished", ["resolutions"] = new JsonArray(),
        }),
    };

    static JsonObject[] RollUps() => new[]
    {
        F("effort", "Effort", "calculated", "SUM([Children].[Effort])"),
        F("cost", "Cost", "calculated", "SUM([Children].[Cost])"),
        F("actual", "Actual", "calculated", "SUM([Children].[Actual])"),
        F("actual_cost", "Actual cost", "calculated", "SUM([Children].[Actual cost])"),
        F("remaining", "Remaining", "calculated", "[Effort] - [Actual]"),
    };

    /// <summary>Set <paramref name="doc"/> up for planning, in place; why not, or null.</summary>
    public static string? Apply(JsonObject doc)
    {
        var before = Problems(doc);
        if (doc["schema"] is not null && doc["schema"] is not JsonObject) return "`schema` in project.json is not an object; fix it before turning planning on.";
        var schema = doc["schema"] as JsonObject ?? new JsonObject();
        if (schema["backlog"] is not null && schema["backlog"] is not JsonObject) return "`schema.backlog` in project.json is not an object; fix it before turning planning on.";
        var backlog = schema["backlog"] as JsonObject;
        if (backlog is null)
        {
            // The store was not configured, so every type had the default field
            // (Snooze until). Writing the store makes what is written the whole
            // story, so the default is written too, or it would vanish.
            backlog = new JsonObject();
            foreach (var t in RecordTypes.BuiltinTypes("backlog"))
                backlog[t] = new JsonObject { ["fields"] = RecordSchema.Schema.FieldsJson(new[] { RecordSchema.Snooze() }) };
        }
        // An unconfigured bug store keeps its defaults the same way.
        if (schema["bugs"] is null)
        {
            var bugs = new JsonObject();
            foreach (var t in RecordTypes.BuiltinTypes("bugs"))
                bugs[t] = new JsonObject { ["fields"] = RecordSchema.Schema.FieldsJson(new[] { RecordSchema.Snooze() }) };
            schema["bugs"] = bugs;
        }
        if (backlog["allocation"] is null) backlog["allocation"] = AllocationType();
        if (backlog["booking"] is null) backlog["booking"] = BookingType();
        foreach (var t in Holders)
        {
            if (backlog[t] is not null && backlog[t] is not JsonObject) continue;
            var entry = backlog[t] as JsonObject ?? new JsonObject();
            if (entry["fields"] is not null && entry["fields"] is not JsonArray) continue;
            var fields = entry["fields"] as JsonArray ?? new JsonArray();
            var have = fields.OfType<JsonObject>().Select(f => (f["name"]?.GetValue<string>() ?? "").ToLowerInvariant()).ToHashSet();
            foreach (var f in RollUps())
                if (!have.Contains(f["name"]!.GetValue<string>())) fields.Add(f);
            entry["fields"] = fields;
            backlog[t] = entry;
        }
        schema["backlog"] = backlog;
        doc["schema"] = schema;

        // The prefixes: ALLOC and BOOK, where the project has not named one and
        // no type already holds the word.
        var numbering = doc["numbering"] as JsonObject ?? (doc["numbering"] is null ? new JsonObject() : null);
        if (numbering is not null && (numbering["backlog"] is null || numbering["backlog"] is JsonObject))
        {
            var nb = numbering["backlog"] as JsonObject ?? new JsonObject();
            if (nb["prefix"] is null || nb["prefix"] is JsonObject)
            {
                var prefix = nb["prefix"] as JsonObject ?? new JsonObject();
                var taken = prefix.Select(kv => kv.Value is JsonValue v && v.TryGetValue<string>(out var s) ? s.ToUpperInvariant() : "").ToHashSet();
                foreach (var (type, word) in new[] { ("allocation", "ALLOC"), ("booking", "BOOK") })
                    if (prefix[type] is null && !taken.Contains(word)) prefix[type] = word;
                nb["prefix"] = prefix;
                numbering["backlog"] = nb;
                doc["numbering"] = numbering;
            }
        }

        // The team's day rate and capacity, dated.
        var team = doc["team"] as JsonObject ?? (doc["team"] is null ? new JsonObject() : null);
        if (team is not null && (team["fields"] is null || team["fields"] is JsonArray))
        {
            var tf = team["fields"] as JsonArray ?? new JsonArray();
            var have = tf.OfType<JsonObject>().Select(f => (f["name"]?.GetValue<string>() ?? "").ToLowerInvariant()).ToHashSet();
            if (!have.Contains("day_rate")) tf.Add(F("day_rate", "Day rate", "number", dated: true));
            if (!have.Contains("capacity")) tf.Add(F("capacity", "Capacity (days a month)", "number", dated: true));
            team["fields"] = tf;
            team["roles"] ??= new JsonArray();
            team["teams"] ??= new JsonArray();
            doc["team"] = team;
        }

        // What the project could read before must still read: a set-up that
        // adds a problem (a label or prefix the project already uses) is refused.
        var after = Problems(doc);
        var added = after.Except(before).ToList();
        return added.Count == 0 ? null : "Planning could not be set up: " + string.Join(" ", added);
    }

    static List<string> Problems(JsonObject doc)
    {
        var schema = RecordSchema.Parse(doc["schema"]);
        var numberingProblems = new List<string>();
        var numbering = Numbering.Parse(doc["numbering"], numberingProblems, schema.CustomTypes());
        var table = RecordTypes.Build(schema, numbering, doc["resolutions"]);
        return schema.Warnings.Concat(table.Warnings).Concat(table.TypeProblems).Concat(numberingProblems).ToList();
    }
}
