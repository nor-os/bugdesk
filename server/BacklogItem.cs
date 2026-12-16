using System.Text;

/// <summary>
/// One record in the backlog store — <c>PROJ-NNNN.md</c>, <c>EPIC-NNNN.md</c>,
/// <c>STORY-NNNN.md</c> or <c>TASK-NNNN.md</c>.
///
/// <para>
/// Hierarchy is <b>project → epic → story → task</b>, expressed by a single
/// <c>parent</c> field holding another item's numeric id. A "phase" is NOT a
/// record type: it is a plain milestone label on a project or an epic
/// (<c>phase: foundation</c>), which everything below inherits through its
/// ancestors. That keeps the store to four file prefixes while still letting you
/// ask "what is left in the foundation phase".
/// </para>
///
/// <para>
/// The hierarchy is not enforced as a type pair. A story may sit directly under
/// a project, a task directly under an epic: the intermediate level is often
/// ceremony, and refusing the arrangement would mean rejecting a store somebody
/// hand-arranged perfectly sensibly. What IS enforced is that a parent exists
/// and that the graph stays acyclic — the two failures that make the tree
/// unrenderable. The UI's picker preselects the conventional level, which is
/// where guidance belongs.
/// </para>
///
/// <para>
/// IDs are a SINGLE sequence shared by all four prefixes, so <c>parent: 7</c> is
/// unambiguous without also naming the type, and so is a bug's
/// <c>links: [implements STORY-7]</c>.
/// </para>
///
/// <para>
/// Lifecycle: draft → refined → in-progress → review → done, plus the off-ladder
/// terminal <c>dropped</c>. Refinement (see <c>skills/backlog/SKILL.md</c>) is
/// what moves an item from <c>draft</c> to <c>refined</c>: it is the point where
/// the item acquires acceptance criteria, an estimate and a parent.
/// </para>
/// </summary>
class BacklogItem
{
    /// <summary>
    /// The status VOCABULARY is shared by every type; the LADDER each type walks
    /// is not.
    /// <para>
    /// An epic is never "in review" — its stories are, and an epic reviewed as a
    /// unit is a status nobody can act on. A task inherits its story's acceptance
    /// criteria, so it has nothing of its own to refine and nothing separate to
    /// review. Sharing the vocabulary keeps one status enum in the UI's filter
    /// editor and one set of pills in its CSS; varying the ladder is what stops
    /// either surface offering a transition that means nothing.
    /// </para>
    /// <para>
    /// Both live in the record-type table (RecordTypes.cs), which seeds the four
    /// built-in types and their ladders; these read the table of the store the
    /// request is addressed to.
    /// </para>
    /// </summary>
    public static Dictionary<string, IReadOnlyList<string>> Ladders => RecordTypes.Current.Ladders("backlog");

    /// <summary>Every built-in status, including the off-ladder terminal.</summary>
    public static string[] Statuses => RecordTypes.Vocabulary("backlog");

    /// <summary>
    /// Canonical ORDER across types, used to clamp a status when an item is
    /// retyped onto a ladder that does not have it: the store's vocabulary
    /// without <c>dropped</c>.
    /// </summary>
    static string[] Canon => RecordTypes.Vocabulary("backlog", withDropped: false);

    /// <summary>A type's ladder. An unknown type is treated as a story (the full
    /// ladder), so a hand-edited file with a bad <c>type</c> still offers every
    /// transition rather than none.</summary>
    public static IReadOnlyList<string> LadderFor(string type) => RecordTypes.Current.LadderFor("backlog", type);

    /// <summary>Is this status on the type's ladder, or the type's off-ladder
    /// <c>dropped</c> one (its role, STORY-0066), which is always legal? (The
    /// statuses a project added are checked against its schema; see
    /// ItemStatusAllowed in Program.cs.)</summary>
    public static bool StatusAllowed(string type, string status) =>
        LadderFor(type).Contains(status) || RecordTypes.Current.StatusOf("backlog", type, "dropped") == status;

    /// <summary>
    /// The nearest status on <paramref name="type"/>'s ladder at or below where
    /// the item currently stands.
    /// <para>
    /// Retyping is the only way to end up holding a status your ladder does not
    /// have — a story in <c>review</c> demoted to a task, say. Clamping DOWN
    /// rather than to the nearest index is the honest move: a story in review is
    /// work in progress, so it becomes an in-progress task. Clamping by raw
    /// index would make it <c>done</c>, which nobody decided.
    /// </para>
    /// <para>
    /// The status is matched by what it MEANS before what it is called
    /// (STORY-0066): first the part it plays in <paramref name="fromType"/> (its
    /// role), when the new type has a status that plays it; then, for a built-in
    /// status, down the canonical order as above; then by its category — a
    /// finished or waiting one to the new type's first status of that category;
    /// and last, the new type's start. For the built-in types that is exactly
    /// where the clamp always landed: a role the new ladder lacks (a story's
    /// review, or its refined) falls through to the canonical order. A status the
    /// new type has — a custom one included — is kept. The rule itself is
    /// <see cref="RecordTypes.MapStatus"/>, which a bug retype and a convert
    /// share (STORY-0071); this is it with the backlog's canonical order.
    /// </para>
    /// </summary>
    public static string ClampStatus(string type, string status, string? fromType = null) =>
        RecordTypes.MapStatus(fromType is null ? null : RecordTypes.Current.For("backlog", fromType),
            RecordTypes.Current.For("backlog", type), status, Canon).Status;

    public int Id { get; set; }
    public string Type { get; set; } = "story";
    public string Title { get; set; } = "";
    public string Status { get; set; } = "draft";

    /// <summary>Owning item's id, or 0 for a top-level item (every epic, and any
    /// story/task not yet placed — an unparented story is precisely what
    /// refinement exists to resolve).</summary>
    public int Parent { get; set; }

    /// <summary>Milestone label. Authored on projects and epics; see
    /// <c>effectivePhase</c> in the summary for the inherited value.</summary>
    public string Phase { get; set; } = "";

    public string Assignee { get; set; } = "";

    /// <summary>
    /// Target date, <c>YYYY-MM-DD</c>, or empty for "no date set".
    /// <para>
    /// Empty is a real and distinct state, not a missing value: an item nobody
    /// has committed to a date for is exactly what a tracker exists to surface,
    /// so it must never be filled in with a default. Stored as the plain ISO
    /// string the rest of the frontmatter uses (<c>created</c>, <c>updated</c>)
    /// so a date sorts correctly as text and diffs readably.
    /// </para>
    /// </summary>
    public string Due { get; set; } = "";

    /// <summary>
    /// Who asked for this — the person the follow-up belongs to, which in
    /// TRACKER mode is the manager who assigned the work.
    /// <para>
    /// Distinct from <c>Assignee</c>, and the reason "what I assigned" is
    /// answerable at all: assignee says whose court it is in, reporter says
    /// whose list it is on. Set once, when the record is created, from the
    /// configured human name; empty on records written before it existed, which
    /// is why the dashboard's "by me" scope is a filter rather than the default.
    /// </para>
    /// </summary>
    public string Reporter { get; set; } = "";

    /// <summary>Relative estimate. Empty string means "not estimated", which is
    /// a real and distinct state from "estimated at 0" — refinement checks it.</summary>
    public string Points { get; set; } = "";

    public string Subsystem { get; set; } = "unsorted";
    public List<string> Labels { get; set; } = new();
    public List<string> Links { get; set; } = new();

    /// <summary>How it ended, once dropped or otherwise finished
    /// (RecordSchema.Resolutions) — '' when nobody said.</summary>
    public string Resolution { get; set; } = "";
    /// <summary>Custom fields: every frontmatter key an item does not use for itself
    /// (see RecordSchema), in file order — kept whether or not the schema names it.</summary>
    public Dictionary<string, string> Fields { get; set; } = new();

    /// <summary>Where this record was converted to, or from (the other store's
    /// reference) — written by POST /api/convert, read by the record page.</summary>
    public string ConvertedTo { get; set; } = "";
    public string ConvertedFrom { get; set; } = "";

    public string Created { get; set; } = "";
    public string Updated { get; set; } = "";

    public string Description { get; set; } = "";

    /// <summary>The raw <c>## Acceptance criteria</c> block (markdown, usually a
    /// task list). Empty until the item is refined.</summary>
    public string Acceptance { get; set; } = "";

    /// <summary>The raw <c>## Effort</c> block (STORY-0087): one line per period,
    /// <c>- 2027-01: 5</c>. Empty on every record that plans no effort.</summary>
    public string Effort { get; set; } = "";

    /// <summary>The effort rows, parsed (Planning.cs).</summary>
    public List<EffortRow> EffortRows() => _rows ??= global::Effort.Parse(Effort);
    List<EffortRow>? _rows;

    public List<Comment> Comments { get; set; } = new();

    /// <summary>The record's own audit trail: status, assignee and reporter
    /// transitions, oldest first. Parsed from <c>## History</c>; append-only.</summary>
    public List<HistoryEntry> History { get; set; } = new();

    /// <summary>Index within this item's OWN ladder; -1 for <c>dropped</c> or
    /// anything the type does not use.</summary>
    public int Stage => LadderFor(Type).ToList().IndexOf(Status);
    /// <summary>Finished with: its status is in the <c>finished</c> category for
    /// its type — done, dropped, or a finished status the project added.</summary>
    public bool Done => RecordTypes.Current.IsFinished("backlog", Type, Status);

    /// <summary>Sort weight: the record-type table's order — projects before
    /// epics before stories before tasks; an unknown type sorts with the last.</summary>
    public int TypeOrder => RecordTypes.Current.OrderOf("backlog", Type);

    /// <summary>The file this record was read from — kept, so a record written
    /// under an earlier prefix or padding is still found under its own name.</summary>
    public string SourceFile { get; set; } = "";

    /// <summary>Its file: the one it was read from, or, for a new record, the name
    /// the project's numbering gives it (Numbering.cs).</summary>
    public string FileName => SourceFile.Length > 0 ? SourceFile : Numbering.Current.FileName("backlog", Type, Id);

    /// <summary>The backlog type a file NAME's prefix stands for in the project's
    /// numbering (current, earlier or default prefix), or null for a name whose
    /// prefix no backlog type claims. Parse falls back to it, and a retype reads
    /// it to see whether the file still needs renaming.</summary>
    public static string? PrefixType(string fileName)
    {
        var dash = fileName.IndexOf('-');
        return dash > 0 && Numbering.Current.Resolve(fileName[..dash]) is ("backlog", { Length: > 0 } t) ? t : null;
    }

    /// <summary>
    /// Acceptance criteria as checklist rows, so the UI can show "3/5 met" without
    /// re-parsing markdown. Recognises `- [ ]` / `- [x]` at any indentation.
    /// </summary>
    public List<object> Criteria()
    {
        var rows = new List<object>();
        foreach (var line in Acceptance.Split('\n'))
        {
            var s = line.TrimStart();
            if (s.Length < 5 || (s[0] != '-' && s[0] != '*')) continue;
            if (!s[1..].TrimStart().StartsWith("[")) continue;
            var box = s[1..].TrimStart();
            if (box.Length < 3 || box[2] != ']') continue;
            rows.Add(new { done = box[1] is 'x' or 'X', text = box[3..].Trim() });
        }
        return rows;
    }

    /// <param name="phase">The inherited phase, resolved by the caller (which is
    /// the only place that can see the whole store).</param>
    /// <param name="effectiveDue">The inherited target date, likewise.</param>
    public object ToSummary(string phase, int childCount, string effectiveDue = "", BacklogCalc? calc = null) => new
    {
        id = Id, type = Type, title = Title, status = Status, stage = Stage,
        ladder = LadderFor(Type),
        parent = Parent, phase = Phase, effectivePhase = phase,
        assignee = Assignee, reporter = Reporter, due = Due, effectiveDue,
        points = Points, subsystem = Subsystem,
        labels = Labels, links = Links, resolution = Resolution, fields = calc?.Fields(this) ?? Fields, convertedTo = ConvertedTo, convertedFrom = ConvertedFrom, created = Created, updated = Updated,
        // The effort rows (STORY-0087), only on a record that has some: the
        // capacity view and the export read them from the list.
        rows = EffortRows().Count > 0 ? EffortRows().Select(r => new { period = r.Period, amount = r.Amount }).ToList() : null,
        typeOrder = TypeOrder, children = childCount,
        criteria = Criteria(), comments = Comments.Count, history = History.Count,
        lastCommentAuthor = Comments.Count > 0 ? Comments[^1].Author : null,
        lastCommentDate = Comments.Count > 0 ? Comments[^1].Date : null,
    };

    public static BacklogItem? Parse(string path) => ParseText(path, File.ReadAllText(path));

    // The item as `text` says, for the file at `path` — a save's text before it
    // is written, which a conversion in that save carries over (STORY-0077).
    public static BacklogItem? ParseText(string path, string text)
    {
        if (!Md.Split(text, out var front, out var rest)) return null;

        var item = new BacklogItem();
        var all = Md.Fields(front);
        item.Fields = RecordSchema.Extras("backlog", all);
        foreach (var (k, val) in all)
        {
            switch (k)
            {
                case "id": int.TryParse(val, out var id); item.Id = id; break;
                case "title": item.Title = val; break;
                case "status": item.Status = val; break;
                case "parent": item.Parent = ParseRef(val); break;
                case "phase": item.Phase = val; break;
                case "assignee": item.Assignee = val; break;
                case "due": item.Due = NormalizeDate(val); break;
                case "reporter": item.Reporter = val; break;
                case "points": item.Points = val; break;
                case "subsystem": item.Subsystem = val; break;
                case "created": item.Created = val; break;
                case "converted_to": item.ConvertedTo = val; break;
                case "converted_from": item.ConvertedFrom = val; break;
                case "updated": item.Updated = val; break;
                case "labels": item.Labels = Md.List(val); break;
                case "links": item.Links = Md.List(val); break;
                case "resolution": item.Resolution = val; break;
            }
        }
        // The type is what the record SAYS it is: its `type:` line, which every
        // record BugDesk writes carries and a retype rewrites — when the line
        // names a type the table knows. Otherwise the file's prefix decides,
        // resolved through the project's numbering (current, earlier and
        // default prefixes alike), so a type whose prefix is the project's own
        // reads as that type. That keeps a hand typo where it always was: a
        // STORY- file saying `type: widget` is still a story, labelled, sorted
        // and referenced as one. Only when neither names a known type does the
        // record keep the line's own unknown name (read as the fallback, a
        // story); a file with no line and no known prefix keeps the default.
        //
        // The one deliberate change from before (when the prefix always won):
        // a file whose line names a KNOWN type other than its prefix's — only
        // ever written by hand, since a retype renames the file — now reads as
        // its line says. The record cache keeps this answer until the file
        // changes, which is safe because neither half changes meaning: a
        // replaced prefix stays under `previous` for its type, no other type
        // may take it (Numbering.cs), and a built-in type never stops being
        // known.
        var name = Path.GetFileName(path);
        item.SourceFile = name;
        all.TryGetValue("type", out var typed);
        typed = (typed ?? "").Trim().ToLowerInvariant();
        if (!RecordTypes.Current.Has("backlog", typed) && PrefixType(name) is { } byPrefix) item.Type = byPrefix;
        else if (typed.Length > 0) item.Type = typed;

        // History is carved out of the content block BEFORE Acceptance is read:
        // Acceptance runs to the end of the content, so a section below it would
        // otherwise be swallowed into the criteria and written back over itself.
        var content = Md.CarveSection(Md.ContentBlock(rest), RecordHistory.Heading, out var history);
        item.History = RecordHistory.Parse(history);
        // Effort is carved out for the same reason (STORY-0087): it sits below
        // the criteria, which would otherwise read it as theirs.
        content = global::Effort.Carve(content, out var effort);
        item.Effort = effort;
        var ai = content.IndexOf("## Acceptance criteria", StringComparison.OrdinalIgnoreCase);
        if (ai >= 0)
        {
            item.Acceptance = content[(ai + "## Acceptance criteria".Length)..].Trim();
            content = content[..ai];
        }
        item.Description = Md.StripHeading(content, "## Description").Trim();
        item.Comments = Md.Comments(rest);
        return item;
    }

    /// <summary>
    /// A date the store will accept: <c>YYYY-MM-DD</c>, or empty.
    /// <para>
    /// Anything else reads as empty rather than being stored verbatim. A
    /// <c>due</c> that does not parse is worse than no due date at all: it looks
    /// set, so nothing flags it as missing, and it can never be overdue — it
    /// would sit in the one blind spot a tracker must not have.
    /// </para>
    /// </summary>
    public static string NormalizeDate(string? val)
    {
        var s = (val ?? "").Trim();
        if (s.Length == 0) return "";
        return DateOnly.TryParseExact(s, "yyyy-MM-dd",
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.None, out var d)
            ? d.ToString("yyyy-MM-dd")
            : "";
    }

    /// <summary>Is this a date the store will accept? Empty counts — clearing a
    /// target date is a legitimate edit, and only a malformed one is an error.</summary>
    public static bool IsValidDate(string? val) =>
        (val ?? "").Trim().Length == 0 || NormalizeDate(val).Length > 0;

    /// <summary>
    /// A parent/link target, written either bare ("7") or prefixed ("STORY-7",
    /// "EPIC-0001"). Both forms appear in hand-authored files, so both parse.
    /// </summary>
    public static int ParseRef(string? val)
    {
        var s = (val ?? "").Trim();
        if (s.Length == 0) return 0;
        var dash = s.LastIndexOf('-');
        if (dash >= 0) s = s[(dash + 1)..];
        return int.TryParse(s, out var n) ? n : 0;
    }

    /// <summary>Render a brand-new record. Only used on create; edits patch in place.</summary>
    public string Render()
    {
        var sb = new StringBuilder();
        sb.Append("---\n");
        void Field(string key, string value) => sb.Append(Md.Line(key, value)).Append('\n');
        Field("id", Id.ToString());
        Field("type", Type);
        Field("title", $"\"{Md.Quote(Title)}\"");
        Field("status", Status);
        Field("parent", Parent > 0 ? Parent.ToString() : "");
        Field("phase", Phase);
        Field("assignee", Assignee);
        Field("reporter", Reporter);
        Field("due", Due);
        Field("points", Points);
        Field("subsystem", Subsystem);
        Field("labels", Md.ListValue(Labels));
        Field("links", Md.ListValue(Links));
        foreach (var (k, v) in Fields) Field(k, v);
        Field("created", Created);
        Field("updated", Updated);
        sb.Append("---\n\n## Description\n\n");
        sb.Append(string.IsNullOrWhiteSpace(Description) ? "_(no description provided)_" : Description.Trim());
        sb.Append("\n\n## Acceptance criteria\n\n");
        sb.Append(string.IsNullOrWhiteSpace(Acceptance)
            ? "_(not refined yet)_"
            : Acceptance.Trim());
        sb.Append('\n');
        if (EffortRows().Count > 0) sb.Append('\n').Append(global::Effort.Heading).Append("\n\n").Append(global::Effort.Render(EffortRows())).Append('\n');
        return sb.ToString();
    }
}
