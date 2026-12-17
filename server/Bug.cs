/// <summary>
/// One <c>BUG-NNNN.md</c> file in the bug store.
/// <para>
/// Lifecycle: open → investigation ⇄ testing → closed. See the README and
/// <c>skills/bugs/SKILL.md</c> for the authored format; this class only reads
/// and writes it.
/// </para>
/// </summary>
class Bug
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public string Status { get; set; } = "open";
    public string Severity { get; set; } = "medium";
    public string Type { get; set; } = "bug";
    public string Subsystem { get; set; } = "unsorted";
    public string Assignee { get; set; } = "";

    /// <summary>
    /// Who reported this — the person it goes back to when an agent hands it over.
    /// Distinct from Assignee: assignee says whose court it is in now, reporter says
    /// whose bug it has been all along. Set once, at file time; empty on records
    /// written before the field existed, which every reader resolves to the
    /// configured human rather than guessing a value into the file.
    /// </summary>
    public string Reporter { get; set; } = "";

    public List<string> Labels { get; set; } = new();

    /// <summary>How it ended, once closed (RecordSchema.Resolutions) — '' when
    /// nobody said, or while it is still open.</summary>
    public string Resolution { get; set; } = "";

    /// <summary>
    /// Relationships to other records, as "&lt;type&gt; &lt;id&gt;" tokens — e.g. "blocks 47".
    /// <para>
    /// Only the AUTHORED direction is ever stored. The inverse ("#47 is-blocked-by this") is
    /// derived by whoever is reading, so the two files can never drift out of agreement and
    /// removing a link only ever touches one file.
    /// </para>
    /// <para>
    /// A link may also point INTO the backlog with a prefixed target — "implements STORY-7" —
    /// which is how a bug says which backlog item it belongs to. Bare numeric targets mean
    /// another bug, as they always have.
    /// </para>
    /// </summary>
    public List<string> Links { get; set; } = new();

    /// <summary>Custom fields: every frontmatter key a bug does not use for itself
    /// (see RecordSchema), in file order — including ones the schema no longer names,
    /// which are shown as such and never dropped.</summary>
    public Dictionary<string, string> Fields { get; set; } = new();

    /// <summary>Where this record was converted to, or from (the other store's
    /// reference) — written by POST /api/convert, read by the record page.</summary>
    public string ConvertedTo { get; set; } = "";
    public string ConvertedFrom { get; set; } = "";

    /// <summary>Why each calculated field that could not be worked out could
    /// not be (BugCalc), by field name; null when there is nothing to say.</summary>
    public Dictionary<string, string>? CalcErrors { get; set; }

    /// <summary>A copy with the calculated fields' values laid over the
    /// fields — the cached record stays as its file is.</summary>
    public Bug WithCalculated(Dictionary<string, string> fields, Dictionary<string, string>? errors)
    {
        var copy = (Bug)MemberwiseClone();
        copy.Fields = fields;
        copy.CalcErrors = errors;
        return copy;
    }

    public string Created { get; set; } = "";
    public string Updated { get; set; } = "";
    public string Description { get; set; } = "";
    public List<Comment> Comments { get; set; } = new();

    /// <summary>The record's own audit trail: status, assignee and reporter
    /// transitions, oldest first. Parsed from <c>## History</c>; append-only.</summary>
    public List<HistoryEntry> History { get; set; } = new();

    // Lifecycle: open → investigation ⇄ testing → closed — the type's ladder in
    // the record-type table (RecordTypes.cs). A status off it (one the project
    // added, or a hand edit) stands at the start.
    public int Stage => Math.Max(0, RecordTypes.Current.LadderFor("bugs", Type).ToList().IndexOf(Status));
    public int Pri => Severity switch
    {
        "crash" => 1, "high" => 2, "medium" => 3, "low" => 4, _ => 3
    };

    public object ToSummary() => new
    {
        id = Id, title = Title, status = Status, severity = Severity, type = Type,
        subsystem = Subsystem, assignee = Assignee, reporter = Reporter,
        labels = Labels, links = Links, resolution = Resolution, fields = Fields, convertedTo = ConvertedTo, convertedFrom = ConvertedFrom,
        created = Created, updated = Updated, stage = Stage, pri = Pri,
        comments = Comments.Count, history = History.Count,
        // Last comment's author/date (or null) so the UI can build a
        // "needs my reply" filter from the summary list alone.
        lastCommentAuthor = Comments.Count > 0 ? Comments[^1].Author : null,
        lastCommentDate = Comments.Count > 0 ? Comments[^1].Date : null
    };

    public static Bug? Parse(string path) => ParseText(path, File.ReadAllText(path));

    // The bug as `text` says, for the file at `path` — a save's text before it
    // is written, which a conversion in that save carries over (STORY-0077).
    public static Bug? ParseText(string path, string text)
    {
        if (!Md.Split(text, out var front, out var rest)) return null;

        var bug = new Bug();
        var all = Md.Fields(front);
        bug.Fields = RecordSchema.Extras("bugs", all);
        foreach (var (k, val) in all)
        {
            switch (k)
            {
                case "id": int.TryParse(val, out var id); bug.Id = id; break;
                case "title": bug.Title = val; break;
                case "status": bug.Status = val; break;
                case "severity": bug.Severity = val; break;
                case "type": bug.Type = val; break;
                case "subsystem": bug.Subsystem = val; break;
                case "assignee": bug.Assignee = val; break;
                case "reporter": bug.Reporter = val; break;
                case "created": bug.Created = val; break;
                case "converted_to": bug.ConvertedTo = val; break;
                case "converted_from": bug.ConvertedFrom = val; break;
                case "updated": bug.Updated = val; break;
                case "labels": bug.Labels = Md.List(val); break;
                case "links": bug.Links = Md.List(val); break;
                case "resolution": bug.Resolution = val; break;
            }
        }

        // The type is the `type:` line when it names a type the record-type
        // table knows. Otherwise — no line, a blank one, or a name the table does
        // not know — the file's prefix decides, when it is a custom bug type's
        // own (Numbering.cs; STORY-0067): Q-0012.md with no line is a question.
        // The shared prefix names no one type, so a file under it keeps its
        // line's own name, or is a bug, exactly as before.
        all.TryGetValue("type", out var typed);
        typed = (typed ?? "").Trim();
        if (!RecordTypes.Current.Has("bugs", typed))
        {
            var name = Path.GetFileName(path);
            var dash = name.IndexOf('-');
            if (dash > 0 && Numbering.Current.Resolve(name[..dash]) is ("bugs", { Length: > 0 } t)) bug.Type = t;
        }

        // History is carved BEFORE Description is read: StripHeading returns everything
        // after "## Description", so a section below it would otherwise land inside the
        // description text and be rewritten over by the first SetSection edit.
        var content = Md.CarveSection(Md.ContentBlock(rest), RecordHistory.Heading, out var history);
        bug.History = RecordHistory.Parse(history);
        bug.Description = Md.StripHeading(content, "## Description").Trim();
        bug.Comments = Md.Comments(rest);
        return bug;
    }
}
