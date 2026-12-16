using System.Text.Json.Nodes;
using System.Threading.Channels;

/// <summary>
/// The roster learns a name the moment a record is assigned to it (STORY-0076).
///
/// <para>
/// A record can be assigned to anybody: a name typed into a picker, a flow, a
/// mass action, or an agent editing the file. A name that never reaches the
/// roster exists in one file only — no picker offers it, no "On them" filter
/// matches it — so BugDesk adds it as soon as it sees it, whichever way the
/// record was written.
/// </para>
///
/// <para>
/// WHY ON A CHANGE, NOT ON A SAVE. Removing someone from Team must stick: their
/// old records still name them, and re-adding them on every save of one of those
/// records would make Remove meaningless. So this remembers the assignee each
/// record had when last seen, and acts only when it CHANGES, or when a record
/// arrives that it has never seen. The first scan, when a project opens, only
/// fills that memory: what was already on disk is history, not an assignment
/// anybody just made. A record is known by its folder and number rather than its
/// path, because a retype renames the file and the assignee has not changed.
/// </para>
///
/// <para>
/// It is a side effect and must stay one. Every failure is logged and dropped:
/// the record's own write has already happened, and must never be failed by
/// the roster. A name whose add could not be written is tried again later
/// rather than lost. The one wait on a save: a NEW record saved while the
/// opening scan still runs awaits it (without holding a thread), because only
/// the scan knows whether a record by that number was seen before.
/// </para>
///
/// <para>
/// With commit after save on, project.json goes into the record's own commit
/// when the save added someone and the file had no other uncommitted change,
/// so the name travels with the record that named them (Store.CommitAfterSave).
/// </para>
/// </summary>
sealed class TeamGrowth
{
    readonly Store _store;
    readonly ILogger _log;
    readonly object _gate = new();
    /// <summary>"folder|id" → the assignee that record had when last seen, and
    /// when that was.</summary>
    readonly Dictionary<string, (string Assignee, DateTime At)> _known = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Records the opening scan left out because they were written while
    /// it ran. Their first sighting is compared with HEAD's copy rather than
    /// taken as new, so an outside edit in the first seconds after a project
    /// opens that keeps the assignee does not bring back somebody removed.</summary>
    readonly HashSet<string> _skipped = new(StringComparer.OrdinalIgnoreCase);
    DateTime _started = DateTime.UtcNow;
    /// <summary>Names a record was assigned to whose add could not be written
    /// (project.json did not parse, or was locked). The assignment has been
    /// remembered, so the next save of that record would not try again; these
    /// are tried again on every later change instead, and as soon as
    /// project.json itself changes.</summary>
    readonly HashSet<string> _retry = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Per record, how many times BugDesk wrote it (or took a write
    /// back). A sighting judged later, in the queue, remembers its assignee only
    /// if no save came in between: that save has judged newer text, and the
    /// sighting's older assignee would later bring back somebody removed.</summary>
    readonly Dictionary<string, int> _writes = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Per record, whom its last BugDesk write added to Team, so a
    /// write taken back (<see cref="TakenBack"/>) can say so.</summary>
    readonly Dictionary<string, string> _addedBy = new(StringComparer.OrdinalIgnoreCase);
    Task _seeded = Task.CompletedTask;
    /// <summary>
    /// The watcher's sightings, judged one at a time, in order, off the
    /// watcher's thread. Judging may ask git several questions per record, and
    /// the browsers must not wait for that to hear about a pull. In order,
    /// because two judgements of one record running side by side could leave
    /// the memory holding the older assignee, which would later bring back
    /// somebody removed from Team.
    /// </summary>
    readonly Channel<Action> _work = Channel.CreateUnbounded<Action>(new UnboundedChannelOptions { SingleReader = true });

    public TeamGrowth(Store store, ILogger log)
    {
        _store = store;
        _log = log;
        _ = Task.Run(async () =>
        {
            await foreach (var job in _work.Reader.ReadAllAsync())
            {
                try { job(); }
                catch (Exception ex) { _log.LogWarning(ex, "BugDesk: could not check a record's assignee against the team"); }
            }
        });
    }

    /// <summary>Stop judging: the store is being closed or rebuilt.</summary>
    public void Dispose() => _work.Writer.TryComplete();

    /// <summary>
    /// Learn every record's assignee as the project opens, adding nobody. Off
    /// the caller's thread: a large store must not hold up opening it.
    /// <para>
    /// A file written AFTER the scan started is left out: the scan may read it
    /// after the write, and would then remember the new assignee as if it were
    /// history, so the change would add nobody. Whoever wrote it reports it —
    /// <see cref="Wrote"/> for BugDesk, <see cref="Saw"/> for the watcher, which
    /// is listening before this starts.
    /// </para>
    /// <para>
    /// The trash is read too, newest first: a record restored from it after a
    /// restart is the assignment it always had, not a new one.
    /// </para>
    /// </summary>
    public void Seed()
    {
        var started = _started = DateTime.UtcNow;
        _seeded = Task.Run(() =>
        {
            // Every save of a new record and every sighting waits for this
            // task, so it must never end in a fault: one folder removed while
            // it is listed would otherwise stop the roster growing for the rest
            // of the session. What the scan did not reach counts as never seen.
            try
            {
                foreach (var dir in new[] { _store.BugsDir, _store.BacklogDir })
                {
                    if (dir.Length == 0 || !Directory.Exists(dir)) continue;
                    var folder = Folder(dir);
                    foreach (var path in Directory.EnumerateFiles(dir, "*-*.md"))
                        Learn(path, folder, Path.GetFileName(path), started, inStore: true);
                }
                var trash = Path.Combine(_store.ConfigDir, "trash");
                if (!Directory.Exists(trash)) return;
                // "20261215-220000-BUG-0042.md": the record's own name is after the stamp.
                foreach (var path in Directory.EnumerateFiles(trash, "*.md").OrderByDescending(p => p, StringComparer.Ordinal))
                {
                    var parts = Path.GetFileName(path).Split('-', 3);
                    if (parts.Length < 3 || FolderOf(parts[2]) is not { } folder) continue;
                    Learn(path, folder, parts[2], started, inStore: false);
                }
            }
            catch (Exception ex) { _log.LogWarning(ex, "BugDesk: the team scan stopped early"); }
        });
    }

    void Learn(string path, string folder, string name, DateTime started, bool inStore)
    {
        try
        {
            if (File.GetLastWriteTimeUtc(path) >= started)
            {
                if (inStore && IdOf(name) is > 0 and var id) lock (_gate) _skipped.Add($"{folder}|{id}");
                return;
            }
            if (Parse(File.ReadAllText(path), name) is { } r)
                lock (_gate) _known.TryAdd($"{folder}|{r.Id}", (r.Assignee, started));
        }
        catch (Exception ex) { _log.LogDebug(ex, "BugDesk: team scan skipped {path}", path); }
    }

    /// <summary>
    /// BugDesk wrote a record (Store.WriteRecord: edits, creates, mass actions,
    /// flows, convert). <paramref name="before"/> is what the file said, or null
    /// when there was no file at that path — a new record, or a retype's new
    /// name, which the memory still knows by folder and number. Comparing the
    /// file's own old and new text needs no memory, so a save made while the
    /// opening scan runs neither waits for it nor races it.
    /// </summary>
    /// <param name="wantCommit">would this save commit? Asked only when the
    /// assignee looks new, and inside this method's own guard: it reads
    /// project.json, and that read must not fail a save either.</param>
    /// <returns>project.json as this save wrote it, when the save added somebody
    /// and the file was otherwise clean, so it may go into the record's commit
    /// (if it still says exactly that by then); else null.</returns>
    public async Task<string?> Wrote(string path, string? before, string after, Func<bool> wantCommit)
    {
        try
        {
            RetryFailed();
            if (!path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return null;
            if (Read(path, after) is not { } now) return null;
            string? was = null;
            bool known;
            if (before is not null && Read(path, before) is { } b)
            {
                was = b.Assignee; known = true;
                Unreported(path, before, b);
            }
            else
            {
                await _seeded;
                lock (_gate)
                {
                    known = _known.TryGetValue(now.Key, out var k);
                    was = k.Assignee;
                    // A conversion's new record (STORY-0077) is a new file under a
                    // new number, but its assignee is the original's, carried
                    // over: nobody assigned it just now. Compared with the
                    // original's, so somebody removed from Team stays removed.
                    if (!known && ConvertedFromKey(after) is { } source && _known.TryGetValue(source, out var s))
                    {
                        known = true;
                        was = s.Assignee;
                    }
                }
            }
            lock (_gate)
            {
                _known[now.Key] = (now.Assignee, DateTime.UtcNow);
                _skipped.Remove(now.Key);
                _writes[now.Key] = _writes.GetValueOrDefault(now.Key) + 1;
                _addedBy.Remove(now.Key);
            }
            if (known && Same(was, now.Assignee)) return null;
            var roster = Add(now.Assignee, wantCommit, out var added);
            if (added) lock (_gate) _addedBy[now.Key] = now.Assignee.Trim();
            return roster;
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "BugDesk: could not check {path}'s assignee against the team", path);
            return null;
        }
    }

    /// <summary>
    /// The file BugDesk is about to overwrite says something the memory has not
    /// heard: somebody edited it (an agent setting the assignee) and the
    /// watcher has not reported it yet. It waits for a quiet moment first, and
    /// longer while git holds the index. Once BugDesk's write lands, the file
    /// is BugDesk's own text, so the watcher takes it for an echo, and a save
    /// that keeps the assignee would see no change: the agent's assignment
    /// would never be judged. So it is judged here, as the watcher would have.
    /// </summary>
    void Unreported(string path, string before, (string Key, string Assignee) b)
    {
        // While the scan runs, a record it has not reached yet looks unknown,
        // and there is no telling that from an outside edit.
        if (!_seeded.IsCompleted) return;
        bool known, skipped;
        DateTime at;
        lock (_gate)
        {
            known = _known.TryGetValue(b.Key, out var k);
            if (known && Same(k.Assignee, b.Assignee)) return;
            at = k.At;
            skipped = _skipped.Contains(b.Key);
        }
        var git = _store.Git;
        if (!known && skipped && git.Enabled && git.AtHead(path) is { } head
            && Parse(head, Path.GetFileName(path)) is { } h && Same(h.Assignee, b.Assignee)) return;
        Judge(path, before, b.Key, b.Assignee, known ? at : _started, 0, replay: true);
    }

    /// <summary>
    /// The watcher saw a file change that BugDesk did not make. <paramref name="content"/>
    /// is null when the file is gone: a deletion adds nobody, and the record is
    /// still remembered, so restoring it from the trash is not a new assignment.
    /// <para>
    /// A change git made — a pull, a branch switch, a rebase — updates the
    /// memory but adds nobody. Whoever assigned the record added the person on
    /// their side, and the commit carries that; adding them again here would
    /// leave every teammate who pulls with an edit to a tracked file they never
    /// made, and a branch switch would bring back people removed on this one.
    /// </para>
    /// <para>
    /// Telling the two apart: a file that matches HEAD is git's, unless the
    /// commit that put it there was made HERE since the record was last seen:
    /// an agent that edits a record and commits it at once (as the skills say)
    /// does so inside the watcher's quiet time, so by the time the file is read
    /// it already matches HEAD. Neither a locked index nor a merge, rebase,
    /// cherry-pick or revert under way decides anything by itself: any git
    /// status takes the lock for a moment, and an agent's own commit is
    /// rewritten by the <c>git pull --rebase</c> that follows it. So the file
    /// is looked at again once git is done, and until then the memory is left
    /// as it was. A git operation still under way after that is taken as git's.
    /// </para>
    /// <para>
    /// Queued, never judged on the watcher's thread (see <see cref="_work"/>).
    /// </para>
    /// </summary>
    public void Saw(string path, string? content) => _work.Writer.TryWrite(() => See(path, content, 0));

    /// <summary>How often, and how long apart, a change is looked at again
    /// while git holds the index or is part way through an operation: about
    /// five seconds in all. After that a lock is somebody's stale one and is
    /// ignored, and an operation still under way made the change.</summary>
    const int LockedRetries = 20;
    static readonly TimeSpan LockedWait = TimeSpan.FromMilliseconds(250);

    void See(string path, string? content, int attempt)
    {
        try
        {
            if (content is null) return;
            var git = _store.Git;
            if (string.Equals(Path.GetFullPath(path), Path.GetFullPath(_store.Project.Path), StringComparison.OrdinalIgnoreCase))
            {
                // A pull or checkout that is still writing, or that restored a
                // broken project.json, must not have BugDesk write into the
                // tracked file in the middle of it. The queued names wait for
                // the next record change, which tries them again.
                if (git.Enabled && (git.Busy() || git.Locked() || git.AsCommitted(path, content))) return;
                RetryFailed();
                return;
            }
            if (!path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return;
            if (Read(path, content) is not { } now) return;
            _seeded.Wait();   // the watcher's own thread, never a request's
            // The queue may be behind. A file that no longer says what the
            // watcher read was saved again since: a BugDesk save has judged
            // this text already (Unreported), or the watcher brings the newer.
            try { if (File.ReadAllText(path) != content) return; }
            catch (IOException) { return; }
            bool known, skipped;
            int writes;
            (string Assignee, DateTime At) was;
            lock (_gate)
            {
                writes = _writes.GetValueOrDefault(now.Key);
                known = _known.TryGetValue(now.Key, out was);
                skipped = _skipped.Contains(now.Key);
                if (known && Same(was.Assignee, now.Assignee))
                {
                    _known[now.Key] = (now.Assignee, DateTime.UtcNow);
                    return;
                }
            }
            if (!known && skipped && git.Enabled && git.AtHead(path) is { } head
                && Parse(head, Path.GetFileName(path)) is { } h && Same(h.Assignee, now.Assignee))
            {
                Remember(now.Key, now.Assignee, writes);
                return;
            }
            Judge(path, content, now.Key, now.Assignee, known ? was.At : _started, attempt, replay: false, writes);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "BugDesk: could not check {path}'s assignee against the team", path);
        }
    }

    /// <summary>
    /// A record's assignee changed outside BugDesk: was that somebody's edit
    /// (add the name) or git's doing (add nobody)? <paramref name="since"/> is
    /// when the record was last seen.
    /// </summary>
    /// <param name="replay">the text is what the file said before a BugDesk
    /// save overwrote it (<see cref="Unreported"/>). The memory has already
    /// moved on to that save's assignee, so it is left alone, and a second look
    /// judges this same text again rather than the file, which is now BugDesk's.</param>
    /// <param name="writes">for a sighting: how many BugDesk writes of the
    /// record it came after (<see cref="_writes"/>).</param>
    void Judge(string path, string text, string key, string assignee, DateTime since, int attempt, bool replay, int? writes = null)
    {
        // Nobody to add, so there is no need to ask git whose change it was.
        if (!Assignable(assignee) || _store.Project.Assignees().Any(a => Same(a, assignee.Trim())))
        {
            if (!replay) Remember(key, assignee, writes);
            RetryFailed();
            return;
        }
        var git = _store.Git;
        if (git.Enabled)
        {
            var busy = git.Busy();
            if ((busy || git.Locked()) && attempt < LockedRetries)
            {
                if (replay) JudgeAgain(path, text, key, assignee, since, attempt + 1);
                else LookAgain(path, attempt + 1);
                return;
            }
            if (busy)
            {
                if (!replay) Remember(key, assignee, writes);
                _log.LogDebug("BugDesk: {path} changed during a git operation; the team is left as it is", path);
                return;
            }
            if (git.AsCommitted(path, text) && !git.CommittedHereSince(path, since))
            {
                if (!replay) Remember(key, assignee, writes);
                _log.LogDebug("BugDesk: {path} came in through git; the team is left as it is", path);
                return;
            }
        }
        if (!replay) Remember(key, assignee, writes);
        RetryFailed();
        Add(assignee, null);
    }

    void Remember(string key, string assignee, int? writes = null)
    {
        lock (_gate)
        {
            if (writes is { } w && _writes.GetValueOrDefault(key) != w) return;
            _known[key] = (assignee, DateTime.UtcNow);
            _skipped.Remove(key);
        }
    }

    /// <summary>Read the file again shortly and judge it then, in the queue
    /// with every other sighting.</summary>
    void LookAgain(string path, int attempt)
    {
        _ = Task.Delay(LockedWait).ContinueWith(_ => _work.Writer.TryWrite(() =>
        {
            string? text;
            try { text = File.Exists(path) ? File.ReadAllText(path) : null; }
            catch (IOException)
            {
                // Still being written: try again, within the same budget.
                if (attempt < LockedRetries) LookAgain(path, attempt + 1);
                return;
            }
            if (text is not null) See(path, text, attempt);
        }), TaskScheduler.Default);
    }

    /// <summary>Judge the same overwritten text again shortly (see
    /// <see cref="Judge"/>'s replay).</summary>
    void JudgeAgain(string path, string text, string key, string assignee, DateTime since, int attempt)
    {
        _ = Task.Delay(LockedWait).ContinueWith(_ => _work.Writer.TryWrite(
            () => Judge(path, text, key, assignee, since, attempt, replay: true)), TaskScheduler.Default);
    }

    static bool Same(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// BugDesk took a record file back out (a convert whose original could not
    /// be written, a retype whose old file could not go). The memory goes back
    /// to <paramref name="kept"/>, the same record under its old name, or
    /// forgets the record; otherwise the next save would take the file's older
    /// assignee for an outside edit and could bring back somebody removed.
    /// </summary>
    /// <returns>whom the taken-back write added to Team, or null. They stay:
    /// somebody may have given them work since, so the caller says so instead.</returns>
    public string? TakenBack(string removed, string? kept = null)
    {
        try
        {
            var folder = Folder(Path.GetDirectoryName(Path.GetFullPath(removed)) ?? "");
            var key = $"{folder}|{IdOf(Path.GetFileName(removed))}";
            (string Key, string Assignee)? left = kept is not null && File.Exists(kept) ? Read(kept, File.ReadAllText(kept)) : null;
            lock (_gate)
            {
                _writes[key] = _writes.GetValueOrDefault(key) + 1;
                _addedBy.Remove(key, out var added);
                if (left is { } l) _known[l.Key] = (l.Assignee, DateTime.UtcNow);
                else _known.Remove(key);
                return added;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _log.LogWarning(ex, "BugDesk: could not forget {path} for the team", removed);
            return null;
        }
    }

    /// <returns>project.json as written, when the name was added and the file
    /// had no other uncommitted change before, so the record's commit may carry
    /// it; else null.</returns>
    string? Add(string name, Func<bool>? wantCommit) => Add(name, wantCommit, out _);

    /// <param name="added">whether project.json now has the name, written by this call</param>
    string? Add(string name, Func<bool>? wantCommit, out bool added)
    {
        added = false;
        if (!Assignable(name)) return null;
        var clean = name.Trim();
        // Asked only when the name looks new and a commit would follow: git
        // status is not free, and most saves keep somebody already on the team.
        // Only a project.json git tracks can go into the commit: git refuses
        // to add an ignored file, and that refusal would fail the record's
        // commit too. An ignored file also looks clean to git status.
        var clean0 = wantCommit is not null && !_store.Project.Assignees().Any(a => Same(a, clean))
            && wantCommit() && _store.Git.Tracked(_store.Project.Path) && !_store.Git.Dirty(_store.Project.Path);
        string? written;
        bool failed;
        try { written = _store.Project.AddPerson(clean, out failed); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _log.LogWarning(ex, "BugDesk: could not add {name} to the team; trying again on the next change", clean);
            written = null; failed = true;
        }
        lock (_gate) { if (failed) _retry.Add(clean); else _retry.Remove(clean); }
        if (failed) return null;
        if (written is null) return null;
        added = true;
        // Our own write: the browsers hear about it as "team", below, not as
        // project.json changing behind BugDesk's back.
        _store.Watcher.Note(_store.Project.Path, written);
        _log.LogInformation("BugDesk: {name} added to the team (a record was assigned to them)", clean);
        Announce(clean);
        return clean0 ? written : null;
    }

    void RetryFailed()
    {
        string[] names;
        lock (_gate) { if (_retry.Count == 0) return; names = _retry.ToArray(); }
        foreach (var n in names) Add(n, null);
    }

    /// <summary>
    /// Is this a PERSON worth a roster entry? Not an empty assignee in any of
    /// its spellings: "-", YAML's null and "~", and "none", which is what the
    /// assignee filters use for "nobody" (filters.js) — a person called none
    /// could never be filtered for. And not an assistant: a name ending in
    /// <c>_agent</c> is somebody's agent by the one naming rule BugDesk has
    /// (ProjectConfig.AgentNameFor), and a person called "bob_agent" in the
    /// people list is a row nobody can use. A collaborator's agent with any
    /// other name is caught by <see cref="ProjectConfig.AddPerson"/>, which
    /// knows the roster.
    /// </summary>
    static bool Assignable(string name)
    {
        var n = name.Trim();
        // A role or a team standing in for a person (STORY-0085) is not a person.
        return n.Length > 0 && !Unassigned.Contains(n) && !n.Equals("agent", StringComparison.OrdinalIgnoreCase)
            && !n.EndsWith("_agent", StringComparison.OrdinalIgnoreCase) && !TeamDirectory.IsPlaceholder(n);
    }

    static readonly HashSet<string> Unassigned = new(StringComparer.OrdinalIgnoreCase) { "-", "~", "null", "none" };

    /// <summary>Tell every open browser the roster changed, so the Team editors
    /// and the assignee pickers follow without a reload.</summary>
    public void Announce(string? added = null) =>
        _store.Watcher.Announce("team", new
        {
            added,
            collaborators = _store.Project.Collaborators(),
            assignees = _store.Project.Assignees(),
        });

    /// <summary>The record's key and its assignee, or null for a file that is
    /// not a record.</summary>
    static (string Key, string Assignee)? Read(string path, string text)
    {
        if (Parse(text, Path.GetFileName(path)) is not { } r) return null;
        return ($"{Folder(Path.GetDirectoryName(Path.GetFullPath(path)) ?? "")}|{r.Id}", r.Assignee);
    }

    /// <summary>The record's number and assignee; <paramref name="name"/> is the
    /// record's file name, for a file whose front matter has no id.</summary>
    static (int Id, string Assignee)? Parse(string text, string name)
    {
        if (!Md.Split(text, out var front, out _)) return null;
        var fields = Md.Fields(front);
        var id = fields.TryGetValue("id", out var v) && int.TryParse(v, out var n) && n > 0 ? n : IdOf(name);
        if (id <= 0) return null;
        var assignee = fields.TryGetValue("assignee", out var a) ? a.Trim() : "";
        // Md.Fields strips double quotes only. `assignee: 'vic'` is vic, and a
        // stray quote must not be copied into the shared roster for good.
        if (assignee.Length >= 2 && assignee[0] == '\'' && assignee[^1] == '\'') assignee = assignee[1..^1].Trim();
        return (id, assignee);
    }

    static string Folder(string dir) => Path.GetFullPath(dir).TrimEnd('\\', '/');

    /// <summary>The memory's key for the record this one was converted from
    /// (its <c>converted_from</c>, e.g. BUG-0042), or null when it was not
    /// converted or the original is not one of this store's records.</summary>
    string? ConvertedFromKey(string text)
    {
        if (!Md.Split(text, out var front, out _)) return null;
        var source = Md.Fields(front).GetValueOrDefault("converted_from")?.Trim() ?? "";
        if (source.Length == 0 || IdOf(source) is not (> 0 and var id) || FolderOf(source) is not { } folder) return null;
        return $"{folder}|{id}";
    }

    /// <summary>The store folder a record file name belongs in, by its prefix
    /// (BUG-, STORY-, a project's own); null for one this store does not number.</summary>
    string? FolderOf(string name)
    {
        var stem = Path.GetFileNameWithoutExtension(name);
        var dash = stem.LastIndexOf('-');
        if (dash <= 0) return null;
        return _store.Project.Numbering().Resolve(stem[..dash]) switch
        {
            ("bugs", _) when _store.BugsDir.Length > 0 => Folder(_store.BugsDir),
            ("backlog", _) when _store.BacklogDir.Length > 0 => Folder(_store.BacklogDir),
            _ => null,
        };
    }

    static int IdOf(string name)
    {
        var stem = Path.GetFileNameWithoutExtension(name);
        var dash = stem.LastIndexOf('-');
        return dash >= 0 && int.TryParse(stem[(dash + 1)..], out var n) ? n : 0;
    }
}
