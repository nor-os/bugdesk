using System.Text.Json;
using System.Text.Json.Nodes;

/// <summary>
/// The project's SHARED config — <c>bugdesk.json</c>, beside the stores, and
/// committed.
///
/// <para>
/// This is the opposite of <see cref="UserStore"/>. That file is per-person and
/// git-ignored because two people must not overwrite each other's identity.
/// THIS one is the part everybody has to agree on: who works on this repo. An
/// assignee dropdown offering only "me and my agent" is useless the moment a
/// bug belongs to somebody else, and a list each person maintains privately
/// would have them assigning work to names their colleagues cannot see.
/// </para>
///
/// <code>
/// your-project/
///   bugs/ backlog/              tracked
///   .bugdesk/
///     .gitignore                ignores this directory EXCEPT project.json
///     project.json              tracked — the collaborator roster
///     user-alice.json           git-ignored — who *I* am, my filters, my layout
/// </code>
///
/// <para>
/// Both halves share one directory, and the <c>.gitignore</c> inside it is what
/// distinguishes them — at the exact point where the distinction has an effect.
/// A root <c>bugdesk.json</c> from before the move is still used when one
/// exists; see <c>ResolveProjectConfig</c> in Program.cs.
/// </para>
///
/// <para>
/// Each collaborator carries a human name and the name their AI assistant signs
/// comments with. The agent name defaults to <c>&lt;name&gt;_agent</c> — derived
/// rather than asked for, because "what should my agent be called" is a question
/// with no interesting answer and every project that had to answer it would
/// answer it differently.
/// </para>
///
/// <para>
/// The roster grows on its own: setting your name adds you, and assigning to a
/// name that is not on it adds that person. The <c>/bugs</c>, <c>/backlog</c>
/// and <c>/tracker</c> skills read it to know who they may assign to, and can
/// add people they find in the git history.
/// </para>
/// </summary>
class ProjectConfig
{
    readonly object _gate = new();

    public string Path { get; }

    /// <summary>
    /// Whether each person's assistant is a thing you can assign work TO.
    ///
    /// <para>
    /// False in TRACKER mode, and that is the whole difference. A tracker is a
    /// record of work handed to other PEOPLE — colleagues, vendors, counterparts
    /// — and none of them has an assistant in this store; a
    /// <c>&lt;name&gt;_agent</c> beside every one of them is an entry in every
    /// picker that can never legitimately be chosen. In a code repo it is the
    /// opposite: the agent is the half of the pair that does most of the work.
    /// </para>
    /// </summary>
    public bool AgentsAssignable { get; }

    public ProjectConfig(string path, bool agentsAssignable = true)
    {
        Path = path;
        AgentsAssignable = agentsAssignable;
    }

    /// <summary>The conventional agent name for a person. One rule, everywhere.</summary>
    public static string AgentNameFor(string human) =>
        string.IsNullOrWhiteSpace(human) ? "agent" : $"{UserStore.SlugOf(human)}_agent";

    /// <summary>
    /// The roster, oldest entry first. Never throws: a malformed or absent file
    /// reads as an empty roster, because a broken config must not take the whole
    /// UI's assignee picker down with it.
    /// </summary>
    public JsonArray Collaborators()
    {
        var doc = Read();
        return doc?["collaborators"] as JsonArray is { } arr
            ? (JsonArray)arr.DeepClone()
            : new JsonArray();
    }

    /// <summary>Every assignable name — each collaborator and their agent.</summary>
    public List<string> Assignees()
    {
        var names = new List<string>();
        foreach (var c in Collaborators())
        {
            var name = c?["name"]?.GetValue<string>();
            if (!string.IsNullOrWhiteSpace(name)) names.Add(name);
            if (!AgentsAssignable) continue;
            var agent = c?["agent"]?.GetValue<string>();
            if (!string.IsNullOrWhiteSpace(agent)) names.Add(agent);
        }
        return names.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>
    /// Add or update one collaborator, matched case-insensitively on the human
    /// name — "Alice" and "alice" are one person, and a second entry for them
    /// would silently split the assignee list in two.
    /// </summary>
    /// <returns>the stored entry, or null when project.json does not parse:
    /// it is never written over, or a hand edit gone wrong would cost the whole
    /// roster (and every other setting in the file) the next time anybody's
    /// name was synced. <paramref name="written"/> is the file as written, for a
    /// caller that tells the watcher the write was its own.</returns>
    public JsonObject? Upsert(string name, string? agent, out string? written)
    {
        written = null;
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out _)) return null;
            doc ??= new JsonObject();
            var list = doc["collaborators"] as JsonArray ?? new JsonArray();

            JsonObject? found = null;
            foreach (var c in list)
            {
                if (c is JsonObject o &&
                    string.Equals(o["name"]?.GetValue<string>(), name, StringComparison.OrdinalIgnoreCase))
                { found = o; break; }
            }

            // An unnamed agent is DERIVED where agents are assignable, so every
            // person's assistant has a distinguishable name. Where they are NOT
            // — a tracker, whose entries are colleagues and vendors — the field
            // is left empty rather than filled with a name for an assistant
            // nobody has. Writing one anyway is what put a `<name>_agent` beside
            // every person in a store that has no agents in it.
            var derived = AgentsAssignable ? AgentNameFor(name) : "";
            if (found is null)
            {
                found = new JsonObject
                {
                    ["name"] = name.Trim(),
                    ["agent"] = string.IsNullOrWhiteSpace(agent) ? derived : agent!.Trim(),
                    ["added"] = Md.Today(),
                };
                list.Add(found);
            }
            else
            {
                found["name"] = name.Trim();
                if (!string.IsNullOrWhiteSpace(agent)) found["agent"] = agent!.Trim();
                else if (string.IsNullOrWhiteSpace(found["agent"]?.GetValue<string>()))
                    found["agent"] = derived;
            }

            doc["collaborators"] = list;
            written = Write(doc);
            return (JsonObject)found.DeepClone();
        }
    }

    /// <summary>
    /// Add a person a record was just assigned to (TeamGrowth.cs, STORY-0076),
    /// unless the roster already knows the name — as a person, or as somebody's
    /// agent, compared case-insensitively. The entry has no agent: nobody chose
    /// one, and the Team editor offers the derived name when it is wanted.
    /// </summary>
    /// <returns>the file as written, or null when nothing was: the name was
    /// known (<paramref name="failed"/> false), or project.json does not parse
    /// and must not be written over (<paramref name="failed"/> true, so the
    /// caller can try again once it does).</returns>
    public string? AddPerson(string name, out bool failed)
    {
        failed = false;
        var clean = name.Trim();
        if (clean.Length == 0) return null;
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out _)) { failed = true; return null; }
            doc ??= new JsonObject();
            var list = doc["collaborators"] as JsonArray ?? new JsonArray();
            foreach (var c in list)
            {
                var who = (c?["name"]?.GetValue<string>() ?? "").Trim();
                var agent = (c?["agent"]?.GetValue<string>() ?? "").Trim();
                // An entry with no agent still has one where agents are
                // assignable: the derived name (Assignees(), SetCollaborators).
                if (agent.Length == 0 && AgentsAssignable && who.Length > 0) agent = AgentNameFor(who);
                if (string.Equals(who, clean, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(agent, clean, StringComparison.OrdinalIgnoreCase)) return null;
            }
            list.Add(new JsonObject { ["name"] = clean, ["added"] = Md.Today() });
            doc["collaborators"] = list;
            return Write(doc);
        }
    }

    /// <summary>Replace the whole roster — what the Settings editor saves.
    /// Refused, with the reason, when project.json does not parse (see
    /// <see cref="Upsert"/>).</summary>
    public (JsonArray? Saved, string? Why, string? Written) SetCollaborators(JsonArray next)
    {
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out var why)) return (null, why, null);
            doc ??= new JsonObject();
            var cleaned = new JsonArray();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var c in next)
            {
                var name = (c?["name"]?.GetValue<string>() ?? "").Trim();
                if (name.Length == 0 || !seen.Add(name)) continue;   // blank or duplicate
                var agent = (c?["agent"]?.GetValue<string>() ?? "").Trim();
                var entry = new JsonObject
                {
                    ["name"] = name,
                    ["agent"] = agent.Length > 0 ? agent : AgentNameFor(name),
                    ["added"] = c?["added"]?.GetValue<string>() ?? Md.Today(),
                };
                // A person's own team values, roles and teams (STORY-0084,
                // STORY-0085), only where they have some: an editor that knows
                // nothing of them sends none, and the file keeps what it had.
                var had = (doc["collaborators"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(o =>
                    string.Equals(o["name"]?.GetValue<string>()?.Trim(), name, StringComparison.OrdinalIgnoreCase));
                foreach (var key in new[] { "fields", "roles", "teams" })
                {
                    var node = c is JsonObject co && co.ContainsKey(key) ? c[key] : had?[key];
                    if (node is JsonObject { Count: > 0 } or JsonArray { Count: > 0 }) entry[key] = node.DeepClone();
                }
                cleaned.Add(entry);
            }
            doc["collaborators"] = cleaned;
            var written = Write(doc);
            return ((JsonArray)cleaned.DeepClone(), null, written);
        }
    }

    /// <summary>The record schema — custom fields, hidden built-ins and custom
    /// statuses per type (see <see cref="RecordSchema"/>). Read fresh every time,
    /// so a pulled change shows on the next reload with no restart.</summary>
    public RecordSchema.Schema Schema() => RecordSchema.Parse(Read()?["schema"]);

    /// <summary>
    /// Replace the schema and, when <paramref name="resolutions"/> is given, the
    /// resolution catalogue beside it (STORY-0064) — and, when
    /// <paramref name="numbering"/> is given, the numbering, which a new type's
    /// prefix is part of (STORY-0067) — in ONE write: a status may name a
    /// resolution the same save adds, and a type must never exist for a moment
    /// without the prefix it was created with. The caller has already validated
    /// all of it (<see cref="RecordSchema.Parse"/>, <see cref="global::RecordTypes.Build"/>,
    /// <see cref="global::Numbering.Clashes"/>); what is written is the schema's
    /// parsed form, so a key the editor does not know about never round-trips
    /// into the file. Returns why nothing was written — a project.json that does
    /// not parse is never written over — or null.
    /// <para>
    /// A store in <paramref name="keepSchema"/> (one the save did not name) is
    /// written back as the file has it, and so is its catalogue when it is in
    /// <paramref name="keepResolutions"/>: a page that shows one store must not
    /// normalise, or drop the hand edits of, a store it cannot even show.
    /// </para>
    /// </summary>
    public string? SetSchema(RecordSchema.Schema schema, JsonNode? resolutions = null, Numbering? numbering = null,
                             IReadOnlyCollection<string>? keepSchema = null, IReadOnlyCollection<string>? keepResolutions = null)
    {
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out var why)) return why;
            doc ??= new JsonObject();
            var hadSchema = doc["schema"] as JsonObject;
            var hadResolutions = doc["resolutions"] as JsonObject;
            var schemaJson = schema.ToJson();
            if (hadSchema is not null && keepSchema is not null)
                foreach (var store in keepSchema)
                    if (hadSchema[store] is { } raw) schemaJson[store] = raw.DeepClone();
            doc["schema"] = schemaJson;
            if (numbering is not null) doc["numbering"] = numbering.ToJson();
            if (resolutions is not null)
            {
                // Each entry as `{name, label}` and nothing else; a store with no
                // entries of its own is left out, so a project that never had a
                // catalogue does not gain an empty one.
                static string Text(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
                var kept = new JsonObject();
                if (resolutions is JsonObject byStore)
                    foreach (var (store, list) in byStore)
                    {
                        if (keepResolutions?.Contains(store) == true && hadResolutions?[store] is { } raw)
                        {
                            kept[store] = raw.DeepClone();
                            continue;
                        }
                        if (list is not JsonArray a || a.Count == 0) continue;
                        kept[store] = new JsonArray(a.OfType<JsonObject>().Select(e => (JsonNode)new JsonObject
                        {
                            ["name"] = Text(e["name"]).ToLowerInvariant(),
                            ["label"] = Text(e["label"]),
                        }).ToArray());
                    }
                if (kept.Count > 0) doc["resolutions"] = kept; else doc.Remove("resolutions");
            }
            Write(doc);
            return null;
        }
    }

    /// <summary>How the store names and numbers records (Numbering.cs), its
    /// custom types' prefixes included. Read on every reference resolved, so it
    /// is kept until the file changes.</summary>
    public Numbering Numbering()
    {
        DateTime stamp;
        try { stamp = File.Exists(Path) ? File.GetLastWriteTimeUtc(Path) : DateTime.MinValue; }
        catch (IOException) { stamp = DateTime.MinValue; }
        var cached = _numbering;
        if (cached is not null && cached.Stamp == stamp) return cached.Value;
        // The project's own types may have prefixes too, so the numbering is read
        // knowing which they are (RecordSchema: an entry that says custom).
        var doc = Read();
        var parsed = global::Numbering.Parse(doc?["numbering"], null, RecordSchema.Parse(doc?["schema"]).CustomTypes());
        _numbering = new NumberingCache(stamp, parsed);
        return parsed;
    }
    volatile NumberingCache? _numbering;

    // The two caches are held as immutable objects, swapped whole: requests read
    // and replace them with no lock, and a reference is read or written in one
    // piece where a tuple of a stamp and a value is not — a reader could see
    // one half of another request's write, or a cache that says it holds a
    // table and holds null.
    sealed record NumberingCache(DateTime Stamp, Numbering Value);
    sealed record TypesCache(DateTime Stamp, long Checked, RecordTypes Value);

    /// <summary>
    /// The record-type table (RecordTypes.cs): the built-in types overlaid with
    /// this file's schema, numbering and resolution catalogue. Kept until the
    /// file changes, as the numbering is, and dropped by any write made here.
    /// <para>
    /// It is read far more often than the numbering — per record for its stage
    /// and ladder, and per COMPARISON while the tree is sorted — so even the
    /// file's timestamp is looked at no more than once every
    /// <see cref="TypesRecheck"/>. An edit made outside BugDesk (a pull, a hand
    /// edit) therefore shows a moment later; the store watcher waits longer than
    /// that before it tells a page to reload.
    /// </para>
    /// </summary>
    public RecordTypes RecordTypes()
    {
        var cached = _types;
        var now = Environment.TickCount64;
        if (cached is not null && now - cached.Checked < TypesRecheck) return cached.Value;
        DateTime stamp;
        try { stamp = File.Exists(Path) ? File.GetLastWriteTimeUtc(Path) : DateTime.MinValue; }
        catch (IOException) { stamp = DateTime.MinValue; }
        if (cached is not null && cached.Stamp == stamp)
        {
            _types = cached with { Checked = now };
            return cached.Value;
        }
        var doc = Read();
        global::RecordTypes built;
        // Every record path reads this table, so a project.json it cannot make
        // sense of must not take the lists down: the built-in table stands in,
        // and is kept under the same stamp so the file is not re-read per call.
        try { built = global::RecordTypes.Build(RecordSchema.Parse(doc?["schema"]), Numbering(), doc?["resolutions"]); }
        catch (Exception ex) when (ex is InvalidOperationException or FormatException or KeyNotFoundException or ArgumentException)
        {
            Console.Error.WriteLine($"project.json: the record types could not be read ({ex.Message}); using the built-in types.");
            built = global::RecordTypes.Seed;
        }
        _types = new TypesCache(stamp, now, built);
        return built;
    }
    volatile TypesCache? _types;
    const long TypesRecheck = 100;   // ms

    /// <summary>Replace the numbering; the caller has checked it.</summary>
    public void SetNumbering(Numbering next)
    {
        lock (_gate)
        {
            var doc = Read() ?? new JsonObject();
            doc["numbering"] = next.ToJson();
            Write(doc);
            _numbering = null;
        }
    }

    /// <summary>The workflow — move tables, their flows and the custom actions
    /// (see <see cref="RecordWorkflow"/>) — as stored, or null.</summary>
    public JsonNode? Workflow() => Read()?["workflow"]?.DeepClone();

    /// <summary>Replace the workflow. The caller has checked it.</summary>
    public void SetWorkflow(JsonNode? workflow)
    {
        lock (_gate)
        {
            var doc = Read() ?? new JsonObject();
            if (workflow is null || (workflow is JsonObject o && o.Count == 0)) doc.Remove("workflow");
            else doc["workflow"] = workflow.DeepClone();
            Write(doc);
        }
    }

    /// <summary>
    /// The shared dashboards (EPIC-0033) — the raw <c>dashboards</c> array, never
    /// interpreted here: the UI decides which entries it can read and shows the
    /// rest as broken. <c>Broken</c> says why the whole key cannot be read (the
    /// file does not parse, or the key is not a list); it is null otherwise.
    /// </summary>
    public (JsonArray List, string? Broken) Dashboards() => Entries("dashboards");

    /// <summary>Add or replace ONE dashboard (see <see cref="UpsertEntry"/>).</summary>
    public string? UpsertDashboard(JsonObject entry) => UpsertEntry("dashboards", entry);

    /// <summary>Remove the dashboard with this id (see <see cref="RemoveEntry"/>).</summary>
    public string? RemoveDashboard(string id) => RemoveEntry("dashboards", id);

    /// <summary>
    /// The project views: saved filters everyone on the repo shares, beside each
    /// person's own (the personal views, in the profile). The raw <c>views</c>
    /// array, kept exactly like the dashboards.
    /// </summary>
    public (JsonArray List, string? Broken) Views() => Entries("views");

    public string? UpsertView(JsonObject entry) => UpsertEntry("views", entry);

    public string? RemoveView(string id) => RemoveEntry("views", id);

    /// <summary>
    /// A top-level list of entries with a string <c>id</c> each, as the UI wrote
    /// it. <c>Broken</c> says why the whole key cannot be read (the file does not
    /// parse, or the key is not a list); it is null otherwise.
    /// </summary>
    (JsonArray List, string? Broken) Entries(string key)
    {
        if (!TryReadStrict(out var doc, out var why)) return (new JsonArray(), why);
        var node = doc?[key];
        if (node is null) return (new JsonArray(), null);
        if (node is not JsonArray arr) return (new JsonArray(), $"`{key}` in project.json is not a list");
        return ((JsonArray)arr.DeepClone(), null);
    }

    /// <summary>
    /// Add or replace ONE entry of <paramref name="key"/>, matched on its string
    /// <c>id</c>. Every other element — including ones nobody can read — is
    /// written back untouched, so a hand edit gone wrong is never dropped by
    /// somebody else's save. Refuses (returns the reason) rather than writing
    /// when the file or the key cannot be read: overwriting would lose whatever
    /// is in them.
    /// </summary>
    string? UpsertEntry(string key, JsonObject entry)
    {
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out var why)) return why;
            doc ??= new JsonObject();
            var node = doc[key];
            if (node is not null && node is not JsonArray) return $"`{key}` in project.json is not a list";
            var list = node as JsonArray ?? new JsonArray();
            var id = entry["id"]?.GetValue<string>();
            var at = IndexOfId(list, id);
            if (at >= 0) list[at] = entry.DeepClone();
            else list.Add(entry.DeepClone());
            doc[key] = list;
            Write(doc);
            return null;
        }
    }

    /// <summary>Remove the entry of <paramref name="key"/> with this id. Null on
    /// success (also when there was none), else why the file could not be changed.</summary>
    string? RemoveEntry(string key, string id)
    {
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out var why)) return why;
            if (doc?[key] is not JsonArray list) return doc?[key] is null ? null : $"`{key}` in project.json is not a list";
            var at = IndexOfId(list, id);
            if (at < 0) return null;
            list.RemoveAt(at);
            Write(doc!);
            return null;
        }
    }

    static int IndexOfId(JsonArray list, string? id)
    {
        if (string.IsNullOrEmpty(id)) return -1;
        for (var i = 0; i < list.Count; i++)
        {
            if (list[i] is JsonObject o && o["id"] is JsonValue v
                && v.TryGetValue<string>(out var s) && s == id) return i;
        }
        return -1;
    }

    /// <summary>Like <see cref="Read"/>, but tells "absent" (true, null) from
    /// "present and unreadable" (false, with the reason).</summary>
    bool TryReadStrict(out JsonObject? doc, out string? why)
    {
        doc = null; why = null;
        if (!File.Exists(Path)) return true;
        try
        {
            // Read sharing writes: an editor or git holding the file must not
            // turn a read into an exception for the caller to catch.
            doc = JsonNode.Parse(ReadShared()) as JsonObject;
            if (doc is null) { why = "project.json is not a JSON object"; return false; }
            return true;
        }
        catch (JsonException e) { why = $"project.json does not parse: {e.Message}"; return false; }
    }

    /// <summary>
    /// Change the document under the lock, strictly: refused, with why, when
    /// project.json does not parse (it is never written over), or when
    /// <paramref name="change"/> says no. Null on success.
    /// </summary>
    public string? Update(Func<JsonObject, string?> change)
    {
        lock (_gate)
        {
            if (!TryReadStrict(out var doc, out var why)) return why;
            doc ??= new JsonObject { ["collaborators"] = new JsonArray() };
            if (change(doc) is { } no) return no;
            Write(doc);
            return null;
        }
    }

    /// <summary>Set one top-level key of the document (a settings block).</summary>
    public void SetKey(string key, JsonNode value)
    {
        lock (_gate)
        {
            var doc = Read() ?? new JsonObject();
            doc[key] = value.DeepClone();
            Write(doc);
        }
    }

    /// <summary>Set several top-level keys in one write, for blocks that must
    /// change together (the automations and the triggers that run them).</summary>
    public void SetKeys(params (string Key, JsonNode Value)[] keys)
    {
        lock (_gate)
        {
            var doc = Read() ?? new JsonObject();
            foreach (var (key, value) in keys) doc[key] = value.DeepClone();
            Write(doc);
        }
    }

    /// <summary>The whole document, for the UI to render and for future keys.</summary>
    public JsonObject Document() => Read() ?? new JsonObject { ["collaborators"] = new JsonArray() };

    /// <summary>Run <paramref name="work"/> while no other roster write can
    /// happen: for a check of the file followed by something that relies on it
    /// still holding (Store.CommitAfterSave).</summary>
    public T Exclusive<T>(Func<T> work)
    {
        lock (_gate) return work();
    }

    /// <summary>The file's text as it is now, or null when there is none or it
    /// cannot be read.</summary>
    public string? Text()
    {
        try { return File.Exists(Path) ? ReadShared() : null; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return null; }
    }

    JsonObject? Read()
    {
        if (!File.Exists(Path)) return null;
        try { return JsonNode.Parse(ReadShared()) as JsonObject; }
        catch (JsonException) { return null; }
        catch (FileNotFoundException) { return null; }
    }

    /// <summary>
    /// The file's text, sharing it with whoever else has it open. Every request
    /// reads project.json, and BugDesk itself writes it as a side effect of
    /// saving a record (TeamGrowth.cs): a read that met that write, or an
    /// editor or git holding the file, used to throw and answer 500 for a
    /// request that had nothing to do with it. A lock that outlasts the retries
    /// is somebody else's long write, and is still an error.
    /// </summary>
    string ReadShared()
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var fs = new FileStream(Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                using var sr = new StreamReader(fs);
                return sr.ReadToEnd();
            }
            catch (IOException) when (attempt < 8 && File.Exists(Path))
            {
                Thread.Sleep(15 * (attempt + 1));
            }
        }
    }

    /// <returns>the text written, for a caller that tells the watcher it was ours.</returns>
    string Write(JsonObject doc)
    {
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(Path)!);
        var text = doc.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n";
        WriteAtomically(text);
        // A write inside the file's own timestamp tick would otherwise leave the
        // table, or the numbering it is built with, as they were before.
        _types = null;
        _numbering = null;
        return text;
    }

    /// <summary>
    /// Write the whole file at once: into a temporary file beside it, then
    /// renamed over it. A reader sees the old file or the new one, never half of
    /// one, and is never locked out while it is written. The temporary name does
    /// not match the watcher's filter, so only the rename is seen. Where the
    /// rename is refused (another program has the file open without sharing
    /// deletes), it is written in place as before.
    /// </summary>
    void WriteAtomically(string text)
    {
        var tmp = $"{Path}.{Environment.ProcessId}.{Guid.NewGuid():N}.tmp";
        try
        {
            File.WriteAllText(tmp, text);
            for (var attempt = 0; ; attempt++)
            {
                try { File.Move(tmp, Path, overwrite: true); return; }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException && attempt < 5)
                {
                    Thread.Sleep(15 * (attempt + 1));
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            try { File.Delete(tmp); } catch (Exception) { /* left behind; harmless */ }
            File.WriteAllText(Path, text);
        }
    }
}
