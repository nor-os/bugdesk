using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

// The server is a method rather than top-level statements, so that the desktop
// app (desktop/BugDesk.Desktop) can run it inside its own process and stop it
// cleanly when its window closes. Entry.cs is the console entry point. The body
// below is deliberately NOT re-indented: it was top-level statements, its
// helpers are still local functions, and re-indenting 2,700 lines would bury
// every other change to this file.
public static class BugDeskServer
{
/// <summary>
/// Run BugDesk until it is stopped. <paramref name="built"/> is handed the app
/// once it is built, before it starts listening: the desktop app keeps it, to
/// call <c>StopAsync</c> when its window closes.
/// </summary>
public static void Run(string[] args, Action<WebApplication>? built = null)
{

// BugDesk bridge: serves the FlexDesk UI and exposes directories of markdown
// records as JSON. The markdown files are the source of truth; this process only
// reads and writes them.
//
// WHERE those directories are depends on the MODE — see the block below.

// ---- Mode ------------------------------------------------------------------
// BugDesk runs in one of two modes, chosen at launch and never switched at
// runtime — it decides what the app is FOR, and a toggle inside the UI would
// invite flipping it per tab. Resolved FIRST, because every path below depends
// on it.
//
//   bugs      (default) a bug tracker with a backlog beside it, both inside the
//             project repo, both committed. What BugDesk has always been.
//   tracker   a follow-up tracker: work you have handed to other people. It is
//             NOT about the code in any repo, so it does not live in one — see
//             ResolveTrackerBase. Adds the `project` level above epics, target
//             dates, and the dashboard that answers "what did I assign, and
//             what is late".
string mode = ResolveMode(args);

// Our own flags are stripped before the host sees them: ASP.NET's command-line
// configuration provider wants `--key=value` or `--key value`, and a bare
// `--tracker` makes it throw before a line of this file runs.
var builder = WebApplication.CreateBuilder(HostArgs(args));

// ---- Locate our own assets -------------------------------------------------
// Walked UP from both the content root and the binary, rather than assumed to
// be "one above the working directory". That assumption held only while BugDesk
// was always started by run.sh, which cd's into server/ first. A tracker is
// started from wherever the user happens to be — that directory is what names
// the tracker — so the working directory is no longer a reliable anchor, and
// getting this wrong means silently serving no UI at all.
string uiDir = FindNear(Path.Combine("ui", "index.html"),
                        builder.Environment.ContentRootPath, AppContext.BaseDirectory)
               is { } indexHtml
    ? Path.GetDirectoryName(indexHtml)!
    : Path.GetFullPath(Path.Combine(builder.Environment.ContentRootPath, "..", "ui"));

// ---- Locate the stores ----------------------------------------------------
// Which projects there are, and where the one global tracker lives, is
// projects.toml's business — see ProjectsFile.cs. It sits in the BugDesk
// checkout beside ui/, git-ignored, because the folders it names are this
// machine's. Each project is served at /p/<name>/ and the tracker at /t/, so a
// request says which store it means in its own URL; see the routing below.
var projectsFile = new ProjectsFile(Env("BUGDESK_PROJECTS")
    ?? Path.Combine(Path.GetDirectoryName(uiDir)!, "projects.toml"));

// The command line still names stores the way it always did (--bugs-dir,
// BUGDESK_BUGS, and the backlog beside them). The FIRST run after upgrading
// writes that store into a new projects.toml, so the repo BugDesk was already
// serving becomes its first project and nothing moves. After that the file
// decides; a store named explicitly on the command line that the file does not
// list is served for this run too, without being written into it.
bool explicitStores = ArgValue(args, "--bugs-dir") is not null || Env("BUGDESK_BUGS") is not null
                   || ArgValue(args, "--backlog-dir") is not null || Env("BUGDESK_BACKLOG") is not null;
string cliBugsDir = ResolveBugsDir(builder.Environment.ContentRootPath, args);
string cliBacklogDir = ResolveBacklogPath(cliBugsDir, args);
string cliProjectName = Path.GetFileName(Path.GetDirectoryName(cliBugsDir)!.TrimEnd('\\', '/')) is { Length: > 0 } dirName
    ? dirName : "default";

// Written whenever it is missing — the first run, a run in either mode, and a
// file deleted while BugDesk is up (ProjectsFile.Seed). The checkout's own
// store is the first project in both modes, so a file first written by
// standalone TicketDesk still gives BugDesk something to open; in tracker mode
// the tracker it opened is recorded too, so the same one shows in every project.
string? seedTracker = null;
projectsFile.Seed = () => SeedProjectsToml(cliProjectName, cliBugsDir, cliBacklogDir,
    mode == "tracker" ? seedTracker ??= ResolveTrackerBase(args) : null);
projectsFile.Seeded += () =>
    Console.WriteLine($"BugDesk: wrote {projectsFile.Path} — edit it to add projects and the tracker");
_ = projectsFile.Current;

// ---- Port ------------------------------------------------------------------
// A tracker is a personal tool you open when you want it, often alongside a
// BugDesk already running on a repo — so a fixed port would collide with the
// thing you were already using. Take the next free one instead, and only when
// nothing more specific was asked for: an explicit ASPNETCORE_URLS is a
// deliberate choice and must not be second-guessed.
if (mode == "tracker" && string.IsNullOrEmpty(Env("ASPNETCORE_URLS")))
{
    var port = FirstFreePort(8766);
    if (port > 0) builder.WebHost.UseUrls($"http://127.0.0.1:{port}");
}

// Nothing here needs a long drain: requests are short, and the live-update
// streams are ended explicitly when the app stops (see /api/events). This is
// only the backstop for something that does not listen.
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(5));

var app = builder.Build();

var stores = new StoreRegistry(projectsFile, app.Logger, ResolveStateDir(app.Environment.ContentRootPath));
// Close the stores on the way out, so a record cache's pending write is flushed
// rather than dropped with the process.
app.Lifetime.ApplicationStopped.Register(() => { foreach (var s in stores.Open()) s.Dispose(); });
if (mode == "tracker")
{
    stores.Standalone = true;
    // Standalone TicketDesk. The tracker is the one in projects.toml, unless the
    // command line names one (--project, BUGDESK_TRACKER_PROJECT) or the file has
    // none — then it is found the way it always was, by name under the tracker
    // root.
    var named = ArgValue(args, "--project") is not null || Env("BUGDESK_TRACKER_PROJECT") is not null;
    if (named || projectsFile.Current.TrackerPath is null) stores.TrackerOverride = ResolveTrackerBase(args);
}
else if (explicitStores)
{
    var same = stores.Definitions.FirstOrDefault(d =>
        (d.Bugs is { } b && SamePath(projectsFile.Resolve(b), cliBugsDir))
        || (d.Backlog is { } k && SamePath(projectsFile.Resolve(k), cliBacklogDir)));
    if (same is null)
        stores.Transient = new ProjectsFile.ProjectDef(cliProjectName, cliBugsDir, cliBacklogDir, Env("BUGDESK_CONFIG"), null);
    stores.Preferred = same?.Name ?? cliProjectName;
}

app.Logger.LogInformation("BugDesk: mode={mode} projects={file} ({n} project(s)) tracker={tracker} ui={ui}",
    mode, projectsFile.Path, stores.Definitions.Count, stores.TrackerPath ?? "(none)", uiDir);
if (projectsFile.Error is { } projectsError)
    app.Logger.LogWarning("BugDesk: {file}: {error}", projectsFile.Path, projectsError);

// `--seed` for a tracker is applied HERE rather than in run.sh, because run.sh
// does not know where a tracker's records live — the server owns that path, and
// two places computing it is two places to get it wrong. Never overwrites: a
// store with anything in it is left exactly as it is.
if (mode == "tracker" && Env("BUGDESK_SEED_TRACKER") is not null && stores.Tracker() is { } seedInto)
{
    var backlogDir = seedInto.BacklogDir;
    var samples = FindNear(Path.Combine("examples", "tracker"),
                           builder.Environment.ContentRootPath, AppContext.BaseDirectory) ?? "";
    var existing = Directory.EnumerateFiles(backlogDir, "*.md").Any();
    if (existing)
        app.Logger.LogInformation("BugDesk: {dir} already has records — skipping --seed", backlogDir);
    else if (samples.Length == 0 || !Directory.Exists(samples))
        app.Logger.LogInformation("BugDesk: no examples at {dir} — nothing to seed", samples);
    else
    {
        var n = 0;
        foreach (var file in Directory.EnumerateFiles(samples, "*.md"))
        {
            File.Copy(file, Path.Combine(backlogDir, Path.GetFileName(file)), overwrite: false);
            n++;
        }
        app.Logger.LogInformation("BugDesk: seeded {dir} with {n} example ticket(s)", backlogDir, n);
        // And a personal dashboard over them (EPIC-0033), for whoever seeded:
        // personal dashboards live in the profile's state, never in config, and a
        // profile that already has any is left alone.
        var personal = FindNear(Path.Combine("examples", "tracker-dashboards.json"),
                                builder.Environment.ContentRootPath, AppContext.BaseDirectory);
        if (personal is not null && seedInto.Users.ReadState("dashboards.json") is null)
        {
            var doc = new JsonObject { ["version"] = 1, ["dashboards"] = JsonNode.Parse(File.ReadAllText(personal)) };
            if (seedInto.Users.WriteState("dashboards.json", doc.ToJsonString(new JsonSerializerOptions { WriteIndented = true })))
                app.Logger.LogInformation("BugDesk: seeded a personal example dashboard");
        }
    }
}

// The example's shared dashboards (STORY-0039). run.sh / run.ps1 copy the example
// records and set BUGDESK_SEED_DASHBOARDS when they copied any; the dashboards go
// HERE because only the server knows which project.json that store reads (a
// legacy bugdesk.json, a [config] in projects.toml). Never overwrites: an id the
// file already has is left as it is.
if (mode != "tracker" && Env("BUGDESK_SEED_DASHBOARDS") is not null)
{
    var def = stores.Definitions.FirstOrDefault(d =>
        (d.Bugs is { } b && SamePath(projectsFile.Resolve(b), cliBugsDir))
        || (d.Backlog is { } k && SamePath(projectsFile.Resolve(k), cliBacklogDir)));
    var file = FindNear(Path.Combine("examples", "dashboards.json"),
                        builder.Environment.ContentRootPath, AppContext.BaseDirectory);
    var target = def is null ? null : stores.Project(def.Name);
    if (target is null || file is null)
        app.Logger.LogInformation("BugDesk: no example dashboards or no seeded project — dashboards not seeded");
    else
    {
        var (have, broken) = target.Project.Dashboards();
        var ids = have.OfType<JsonObject>().Select(o => o["id"] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null).ToHashSet();
        var added = 0;
        foreach (var entry in (JsonNode.Parse(File.ReadAllText(file)) as JsonArray ?? new JsonArray()).OfType<JsonObject>())
        {
            if (broken is not null || ids.Contains(entry["id"]?.GetValue<string>())) continue;
            if (target.Project.UpsertDashboard(entry) is null) added++;
        }
        app.Logger.LogInformation("BugDesk: seeded {file} with {n} example dashboard(s){why}", target.Project.Path, added,
            broken is null ? "" : $" ({broken})");
    }
}

// ---- Authorship (configurable — see README "Authorship") ------------------
// BugDesk's lifecycle assumes exactly two roles: a human who files/triages/tests
// records through this UI, and an agent who investigates them (typically an AI
// coding assistant driven through the /bugs and /backlog skills). Neither name is
// fixed. The name is `[user]` in projects.toml — ONE name in every project and in
// the tracker — and each store's per-user PROFILE follows it (see
// StoreRegistry.Sync); the profiles still hold that store's filters and layout.
// BUGDESK_HUMAN/BUGDESK_AGENT SEED a profile when there is none yet (a scripted
// deployment, CI). BUGDESK_USER picks a different profile per process, for two
// people sharing one checkout, and leaves the file alone.

// Pre-profile UI state: a single shared filters.json. Read once, folded into
// whichever profile is active, and never written again.
string legacyFiltersPath = Path.Combine(ResolveStateDir(app.Environment.ContentRootPath), "filters.json");
if (mode != "tracker" && stores.DefaultProject is { } firstProject)
    stores.Project(firstProject.Name)?.Users.MigrateLegacyFilters(legacyFiltersPath);

// ---- Host secret -----------------------------------------------------------
// A host that runs BugDesk as a sidecar on a loopback port (AI Desk) puts its
// own sign-in in front of it, in its proxy. The port itself has none, so any
// local process could skip the host's checks by talking to it directly.
// BUGDESK_HOST_SECRET closes that: once set, a request is answered only if it
// carries the same value in X-BugDesk-Host-Secret — the API, the event stream
// and the UI's own files alike — and everything else gets a bare 401. The host
// generates the secret per start, adds the header in its proxy and strips any
// copy a browser sent. Unset or empty, nothing changes.
//
// FIRST in the pipeline, before the routing below can redirect or 404 and so
// tell a stranger which projects exist. The value is never logged, and it is
// taken out of this process's environment once read, so git and its hooks do
// not inherit it.
const string HostSecretHeader = "X-BugDesk-Host-Secret";
// Behind a host, the browser's address is the host's (X-Forwarded-Host): the
// automation endpoints' cross-site check compares with it (Automations.CrossSite).
bool hostSecretOn = Env("BUGDESK_HOST_SECRET") is not null;
if (Env("BUGDESK_HOST_SECRET") is { } hostSecret)
{
    Environment.SetEnvironmentVariable("BUGDESK_HOST_SECRET", null);
    // Compared as hashes, in constant time: a plain string compare returns at
    // the first wrong character, and FixedTimeEquals on the raw bytes still
    // returns early on a wrong LENGTH.
    var expected = System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(hostSecret));
    app.Logger.LogInformation("BugDesk: host-secret mode is on — every request must carry {header}", HostSecretHeader);
    app.Use(async (http, next) =>
    {
        var given = http.Request.Headers[HostSecretHeader];
        var ok = given.Count == 1 && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
            System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(given[0] ?? "")), expected);
        if (!ok) { await Fail(http, 401, $"this BugDesk answers only its host (missing or wrong {HostSecretHeader})"); return; }
        // Nothing past here needs it, so nothing past here can echo it.
        http.Request.Headers.Remove(HostSecretHeader);
        await next();
    });
}

// ---- The names BugDesk answers to (HostNames.cs) ---------------------------
// Against DNS rebinding: a web page whose own name was re-pointed at this
// machine would otherwise reach every endpoint as if it were BugDesk's own page
// — allow a script and run it, among the rest. Every request, before routing.
// Behind a host's secret, the host's proxy alone gets in, and names itself.
if (!hostSecretOn)
{
    app.Use(async (http, next) =>
    {
        if (HostNames.Problem(http.Request.Headers.Host.ToString()) is { } wrongHost)
        {
            app.Logger.LogWarning("BugDesk: refused a request for the host name {host}; to answer to it, add it to BUGDESK_ALLOWED_HOSTS",
                http.Request.Host.Value);
            await Fail(http, 421, wrongHost);
            return;
        }
        await next();
    });
}

// ---- Requests from another site --------------------------------------------
// Any web page the user opens can POST to BugDesk on their machine: a
// text/plain body needs no permission from the browser. Every request that
// changes something must come from BugDesk's own page (or from no browser
// page at all: a script, the skills, a test) — Automations.CrossSite says how
// that is told. Without this, a page could rewrite a flow or a record title,
// and so choose what a later automation run inserts into a command or sends.
app.Use(async (http, next) =>
{
    if (!HttpMethods.IsGet(http.Request.Method) && !HttpMethods.IsHead(http.Request.Method) && !HttpMethods.IsOptions(http.Request.Method)
        && Automations.CrossSite(http.Request, hostSecretOn, needsBody: false) is { } crossSite)
    {
        app.Logger.LogWarning("BugDesk: refused a {method} from another site", http.Request.Method);
        await Fail(http, 403, crossSite);
        return;
    }
    await next();
});

// ---- A host's signed-in user (STORY-0058, README "Behind a host's sign-in") ----------
// BugDesk has ONE user per process. A host that puts its own sign-in in front
// of it (AI Desk's proxy) can name the signed-in user per request in a header
// it sets itself — BUGDESK_TRUSTED_USER_HEADER says which. Opt-in, and only
// while every address BugDesk listens on is loopback: anybody who can reach the
// port can send any header, so off the machine it would let anyone be anyone.
// Which addresses those are is known only once the server has bound them, which
// is also before the first request can arrive — so it is decided on first use,
// and at start-up, whichever comes first, and said once.
string? trustedUserSetting = Env("BUGDESK_TRUSTED_USER_HEADER");
var trustedUserHeader = new Lazy<string?>(() =>
{
    if (trustedUserSetting is null) return null;
    if (!trustedUserSetting.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'))
    {
        app.Logger.LogWarning("BugDesk: BUGDESK_TRUSTED_USER_HEADER '{header}' is not a header name — ignored; every request is the process user",
            trustedUserSetting);
        return null;
    }
    var addresses = app.Services.GetRequiredService<Microsoft.AspNetCore.Hosting.Server.IServer>()
        .Features.Get<Microsoft.AspNetCore.Hosting.Server.Features.IServerAddressesFeature>()?.Addresses.ToList() ?? new();
    var open = addresses.Where(a => !IsLoopbackAddress(a)).ToList();
    if (addresses.Count == 0 || open.Count > 0)
    {
        app.Logger.LogWarning("BugDesk: BUGDESK_TRUSTED_USER_HEADER is set, but BugDesk listens on {addresses}, not only on loopback — "
            + "the {header} header is NOT honoured; every request is the process user",
            addresses.Count == 0 ? "(unknown)" : string.Join(", ", open), trustedUserSetting);
        return null;
    }
    app.Logger.LogInformation("BugDesk: requests name their user in {header} (BUGDESK_TRUSTED_USER_HEADER); without it, the process user",
        trustedUserSetting);
    return trustedUserSetting;
}, LazyThreadSafetyMode.ExecutionAndPublication);
if (trustedUserSetting is not null) app.Lifetime.ApplicationStarted.Register(() => _ = trustedUserHeader.Value);
// The ports BugDesk listens on, known once it has bound them: an API automation
// may not call them (Automations.OwnPorts).
app.Lifetime.ApplicationStarted.Register(() =>
{
    var bound = app.Services.GetRequiredService<Microsoft.AspNetCore.Hosting.Server.IServer>()
        .Features.Get<Microsoft.AspNetCore.Hosting.Server.Features.IServerAddressesFeature>()?.Addresses ?? Array.Empty<string>();
    Automations.OwnPorts = bound.Select(a => Uri.TryCreate(a.Replace("://*", "://0.0.0.0").Replace("://+", "://0.0.0.0"), UriKind.Absolute, out var u) ? u.Port : 0)
        .Where(p => p > 0).Distinct().ToArray();
});

// ---- Routing: which store a request is for ---------------------------------
// The UI is served UNDER its store's prefix — /p/bugdesk/, /t/ — and addresses
// its API relatively, so everything a page asks for reaches the store it was
// opened on without a single call site knowing which one that is. The prefix is
// moved into PathBase here, so the static files and every endpoint below see the
// same paths they always did, and the store travels with the request in
// Req.Store.
//
// A bare address opens a project — the one used last — and an unprefixed /api
// call (a script, an old tab) goes to that same project. In standalone tracker
// mode there is only the tracker, and everything is it.
app.Use(async (http, next) =>
{
    var path = http.Request.Path.Value ?? "/";
    Store? store;
    if (path.StartsWith("/p/", StringComparison.Ordinal))
    {
        var rest = path[3..];
        var slash = rest.IndexOf('/');
        var name = Uri.UnescapeDataString(slash < 0 ? rest : rest[..slash]);
        // Relative URLs need the trailing slash, or `api/config` resolves to /p/api/config.
        if (slash < 0) { http.Response.Redirect($"/p/{Uri.EscapeDataString(name)}/{http.Request.QueryString}"); return; }
        var tail = rest[slash..];
        store = stores.Project(name);
        if (store is null)
        {
            if (tail.StartsWith("/api/", StringComparison.Ordinal))
                await Fail(http, 404, $"no project called '{name}' in {projectsFile.Path}");
            else
                http.Response.Redirect("/");
            return;
        }
        http.Request.PathBase = path[..(3 + slash)];
        http.Request.Path = tail;
        if (tail is "/" or "/index.html") stores.MarkUsed(store.Name);
    }
    else if (path == "/t" || path.StartsWith("/t/", StringComparison.Ordinal))
    {
        if (path == "/t") { http.Response.Redirect("/t/"); return; }
        store = stores.Tracker();
        if (store is null) { await Fail(http, 404, stores.TrackerPath is null
            ? $"no tracker configured — set [tracker] path in {projectsFile.Path}"
            : $"the tracker is switched off — [tracker] enabled = false in {projectsFile.Path}"); return; }
        http.Request.PathBase = "/t";
        http.Request.Path = path[2..];
    }
    else if (mode == "tracker")
    {
        store = stores.Tracker();
    }
    else
    {
        var def = stores.DefaultProject;
        if (path is "/" or "/index.html")
        {
            if (def is null) { await Fail(http, 404, $"no projects yet — add one to {projectsFile.Path}"); return; }
            http.Response.Redirect($"/p/{Uri.EscapeDataString(def.Name)}/{http.Request.QueryString}");
            return;
        }
        store = def is null ? null : stores.Project(def.Name);
    }

    // A project need not have both stores, and the endpoints of the one it lacks
    // must not run against an empty path — a bug path with no folder in front of
    // it resolves against the server's working directory.
    var api = http.Request.Path.Value ?? "";
    if (api.StartsWith("/api/", StringComparison.Ordinal) && !api.StartsWith("/api/projects", StringComparison.Ordinal))
    {
        if (store is null) { await Fail(http, 404, $"no projects yet — add one to {projectsFile.Path}"); return; }
        if (!store.HasBugs && (api.StartsWith("/api/bugs", StringComparison.Ordinal) || api == "/api/meta"))
        { await Fail(http, 404, $"{store.Name} has no bug store"); return; }
        if (!store.HasBacklog && api.StartsWith("/api/backlog", StringComparison.Ordinal))
        { await Fail(http, 404, $"{store.Name} has no backlog"); return; }
    }

    // The TRACKER'S COPY of the record modules. A project page shows the global
    // tracker beside its own stores by loading ui/js/ticketdesk/ a second time
    // from this alias: a different URL is a separate module instance, with its
    // own records, its own API address and its own page kinds, while everything
    // outside ticketdesk/ (the window manager, the taxonomy, settings) resolves
    // to the same URLs and stays shared. See ui/js/ticketdesk/instance.js.
    if (http.Request.Path.Value is { } js && js.StartsWith("/js/ticketdesk@t/", StringComparison.Ordinal))
        http.Request.Path = "/js/ticketdesk/" + js["/js/ticketdesk@t/".Length..];

    // Missing or empty: the process user, exactly as without the setting. A
    // value that cannot be a name — too long, a control character, the header
    // twice — is refused rather than quietly filed under somebody else. The
    // limit is the host's, not the name prompt's 60: AI Desk names a Tables
    // user by a path-safe form of their sign-in of up to 128 characters, and a
    // shorter limit here would lock a long one out of BugDesk altogether.
    string? user = null;
    if (trustedUserHeader.Value is { } header && http.Request.Headers.TryGetValue(header, out var named))
    {
        var value = named.Count == 1 ? (named[0] ?? "").Trim() : null;
        if (value is null || value.Length > UserStore.MaxHostNamedLength || value.Any(char.IsControl))
        {
            await Fail(http, 400, $"the {header} header must name one user, {UserStore.MaxHostNamedLength} characters or fewer");
            return;
        }
        if (value.Length > 0) user = value;
    }

    Req.Maybe = store;
    Req.User = user;
    // A write an automation's own run makes through the API names its run by
    // its secret token (BUGDESK_RUN_TOKEN): such a write fires no triggers
    // (Triggers.cs), so two triggers cannot set each other off for ever.
    var automationRun = http.Request.Headers[RecordEvents.RunHeader].ToString().Trim();
    Req.AutomationRun = automationRun.Length is > 0 and <= 64 ? automationRun : null;
    // The triggers this request's writes set off start once it has ended, so a
    // record it wrote and then took back (a convert that could not finish)
    // starts nothing (PendingEvents, Triggers.cs).
    var pending = new PendingEvents();
    RecordEvents.Pending.Value = pending;
    try { await next(); }
    finally { pending.Flush(); }
});
// Explicit, and AFTER the rewrite: left implicit, WebApplication matches routes
// at the very start of the pipeline — against the path WITH its /p/<name>
// prefix — and no endpoint below would ever match a prefixed request.
app.UseRouting();

// ---- Static UI ------------------------------------------------------------
if (Directory.Exists(uiDir))
{
    var files = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(uiDir);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files, RequestPath = "" });
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = files,
        RequestPath = "",
        ServeUnknownFileTypes = true, // .js modules, .css, etc. all served
        OnPrepareResponse = ctx =>
        {
            ctx.Context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
        }
    });
}

// ---- Attachments ----------------------------------------------------------
// Images pasted or dropped into a description / comment land in the store's
// attachments folder (<bugs>/attachments in a project, beside the tickets in the
// tracker) and are referenced from the markdown as `/attachments/<name>`. They
// live WITH the store on purpose: a screenshot is part of the record, and keeping
// it beside the .md means the two travel together in git rather than rotting as
// a dead link.
//
// The reference is ROOT-relative and names no store, and it stays that way: it is
// written into records, and a record must not change meaning when it is read from
// another page. The names are content hashes, so the same name is the same image
// wherever it is found — the request's own store is asked first, then the
// tracker, then every other open store.
app.MapGet("/attachments/{name}", (string name) =>
{
    var type = ImageContentType(name);
    if (type is null || name.Contains("..") || name.IndexOfAny(new[] { '/', '\\' }) >= 0)
        return Results.NotFound();
    var candidates = new List<Store>();
    if (Req.Maybe is { } own) candidates.Add(own);
    if (stores.Tracker() is { } tracker) candidates.Add(tracker);
    candidates.AddRange(stores.Open());
    foreach (var s in candidates.Distinct())
    {
        var full = Path.Combine(s.AttachDir, name);
        if (File.Exists(full)) return Results.File(full, type);
    }
    return Results.NotFound();
});

// ---- API ------------------------------------------------------------------
var json = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = false };

// Upload one image. Body: { name, contentType, data } where `data` is base64
// (the UI reads pasted/dropped files with FileReader, so there is no multipart
// path to maintain). Returns the URL to reference from markdown.
app.MapPost("/api/attachments", async (HttpRequest req) =>
{
    using var doc = await JsonDocument.ParseAsync(req.Body);
    var root = doc.RootElement;
    var b64 = root.TryGetProperty("data", out var d) ? d.GetString() : null;
    if (string.IsNullOrEmpty(b64))
        return Results.Json(new { ok = false, error = "no data" }, json, statusCode: 400);

    var contentType = root.TryGetProperty("contentType", out var ct) ? ct.GetString() ?? "" : "";
    var ext = ExtensionForImage(contentType, root.TryGetProperty("name", out var n) ? n.GetString() : null);
    if (ext is null)
        return Results.Json(new { ok = false, error = "unsupported image type" }, json, statusCode: 415);

    byte[] bytes;
    try { bytes = Convert.FromBase64String(b64); }
    catch (FormatException) { return Results.Json(new { ok = false, error = "data is not base64" }, json, statusCode: 400); }
    if (bytes.Length > 12 * 1024 * 1024)
        return Results.Json(new { ok = false, error = "image larger than 12 MB" }, json, statusCode: 413);

    // Content-addressed: the same screenshot pasted twice is stored once, and
    // the name can never collide or escape the directory.
    var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes))[..16].ToLowerInvariant();
    var fileName = $"{hash}{ext}";
    var full = Path.Combine(Req.Store.AttachDir, fileName);
    if (!File.Exists(full)) await File.WriteAllBytesAsync(full, bytes);

    return Results.Json(new { ok = true, url = $"/attachments/{fileName}", name = fileName }, json);
});

// ---- Auto-save (STORY-0020) ------------------------------------------------
// An auto-save says which version of the record it started from (`expectUpdated`,
// the record's `updated` stamp when the page loaded it or last saved it). If the
// file has moved on since — an agent's edit, a pull — the save is refused with a
// 409 rather than written over it, and the page shows the conflict. An auto-save
// also writes WITHOUT committing (`autosave: true`); the page settles the record
// — one commit — when it is left, or after five quiet minutes.

static string? StaleAgainst(string text, Dictionary<string, JsonElement> patch)
{
    if (!patch.TryGetValue("expectUpdated", out var ev) || ev.ValueKind != JsonValueKind.String) return null;
    var expected = (ev.GetString() ?? "").Trim();
    var actual = (Md.GetFrontmatter(text, "updated") ?? "").Trim();
    return expected.Length > 0 && actual != expected
        ? $"the record changed on disk since it was opened (it now says updated {actual}); not saved over it"
        : null;
}
static bool IsAutosave(Dictionary<string, JsonElement> patch) =>
    patch.TryGetValue("autosave", out var a) && a.ValueKind == JsonValueKind.True;

// ---- Custom fields ----------------------------------------------------------
// See RecordSchema.cs. A request carries custom values as `fields: {name: value}`;
// each is checked against the record type's schema and written as its own
// frontmatter line, or its line removed when the value is cleared.

// The record-type table (RecordTypes.cs) rides along as `recordTypes` — every
// type of each store, in order, with its label, prefix, icon, parents and
// statuses — and `resolutions`, each store's catalogue. `types` keeps the name
// it always had: the schema's per-type fields, hidden built-ins and statuses.
object SchemaPayload(RecordTypes table) => new
{
    types = table.Schema.ToJson(),
    warnings = table.Schema.Warnings.Concat(table.Warnings).Concat(table.TypeProblems).ToList(),
    hideable = RecordSchema.Hideable,
    builtinStatuses = RecordSchema.BuiltinStatuses.ToDictionary(
        kv => kv.Key, kv => kv.Value.Select(x => new { name = x.Name, category = x.Category })),
    fieldTypes = RecordSchema.FieldTypes,
    categories = RecordSchema.Categories,
    ruleBuiltins = RecordSchema.RuleBuiltins,
    recordTypes = table.ToJson(),
    resolutions = table.ResolutionsJson(),
};

/// <summary>
/// Why a record may not stand in the status a save leaves it in: a field that
/// status's rule (<c>enter</c>, Settings › Record types › Status rules) requires
/// is empty. Asked only when the save moves it there, or makes it there, so a
/// rule added later never stops an edit of a record already in the status.
/// </summary>
string? EnterRuleProblem(string store, string type, string text)
{
    var status = (Md.GetFrontmatter(text, "status") ?? "").Trim();
    var spec = Req.Store.Project.Schema().For(store, type);
    string Label(string name) => spec.Fields.FirstOrDefault(f => f.Name == name)?.Label
        ?? (name.Length > 0 ? char.ToUpperInvariant(name[0]) + name[1..] : name);
    return RecordSchema.EnterProblem(Req.Store.Project.Schema(), store, type, status, text, Label);
}

/// <summary>
/// Apply a request's <c>fields</c> object to a record's text. Returns an error
/// naming the field, or null. <paramref name="creating"/> also requires every
/// required field; an edit only refuses a required field it is CLEARING, so a
/// record written before the field existed still saves.
/// </summary>
string? ApplyFields(ref string text, string store, string type, Dictionary<string, JsonElement> body, bool creating,
                    string? anchor = null)
{
    var spec = Req.Store.Project.Schema().For(store, type);
    var given = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    if (body.TryGetValue("fields", out var fv) && fv.ValueKind == JsonValueKind.Object)
        foreach (var p in fv.EnumerateObject())
            given[p.Name] = p.Value.ValueKind switch
            {
                JsonValueKind.String => p.Value.GetString() ?? "",
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                JsonValueKind.Null => "",
                _ => p.Value.GetRawText(),
            };

    foreach (var f in spec.Fields)
    {
        var present = given.TryGetValue(f.Name, out var raw);
        // A calculated value is the formula's (STORY-0081): whatever a page,
        // a flow or a convert sends for it is not written. A page sends back
        // what it was shown; refusing that would refuse the whole save.
        if (f.Calculated) continue;
        if (creating && f.Required && (!present || string.IsNullOrWhiteSpace(raw)))
            return $"{f.Label} is required.";
        if (!present) continue;
        if (RecordSchema.Check(f, raw!, out var value) is { } error) return error;
        if (value.Length == 0)
        {
            if (f.Required) return $"{f.Label} is required.";
            text = Md.RemoveFrontmatter(text, f.Name);
        }
        else
        {
            var line = RecordSchema.Render(f, value);
            text = anchor is not null && Md.GetFrontmatter(text, f.Name) is null
                ? Md.SetFrontmatterAfter(text, f.Name, line, anchor)
                : Md.SetFrontmatter(text, f.Name, line);
        }
    }
    // A value for a field the schema does not name is refused, not written: the
    // form only offers schema fields, so one arriving here is a typo or a stale
    // client, and writing it would create a field nobody configured.
    foreach (var name in given.Keys)
        if (!spec.Fields.Any(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
            return $"'{name}' is not a field of {type} records.";
    return null;
}

// ---- Conversion ------------------------------------------------------------
// A record that turns out to be something else becomes a NEW record of another
// type, in either store: a bug that is feature work becomes a story, a Question
// that was settled becomes a Decision (STORY-0077). ONE act: the new record is
// written FIRST — a failure there leaves the original exactly as it was — and
// only then is the original dealt with, in one of three ways:
//
//   status  kept, and moved to a status of its own type — its `dropped` one, or
//           `done` where it has none, unless the caller names another — with a
//           resolution when that status asks for one;
//   delete  moved to the trash folder beside the store, as Delete moves it;
//   keep    left as it is.
//
// A kept original gets a `converted_to` line its page reads and a comment
// naming the new home; the new record always gets `converted_from` and, when
// asked, a link to the original (`relates-to 12`). The new record carries the
// title, description, reporter, assignee, labels, subsystem, the fields its
// type has, the comment thread and the history, and one conversion comment
// listing every value it has no field for, so nothing is lost silently.
//
// POST /api/convert is the record page's Convert. A caller that says nothing
// about the original — every caller before STORY-0077 — gets what a convert
// always did: the other store, the original put down with no resolution and
// linked `duplicates <new>`. A flow's "Convert to another type" step goes
// through the record's own save instead (`convert` in the patch, ConvertFromPatch
// below), so the rest of its action lands in the same request.
app.MapPost("/api/convert", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    string Get(string k) => body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
    IResult Bad(string error, int code = 400) => Results.Json(new { ok = false, error }, json, statusCode: code);
    var actor = CleanActor(Get("actor"));
    if (actor.Length == 0) actor = Req.Store.Users.HumanAuthor;
    var r = Refs.Parse(Get("from"), "bugs");
    if (!r.Ok) return Bad("from: a record reference is required");
    var store = Req.Store;
    var table = store.Project.RecordTypes();
    // No store named: the other one, which is all a convert could do before.
    var toStore = Get("store").ToLowerInvariant();
    if (toStore.Length == 0)
    {
        if (!store.HasBugs || !store.HasBacklog) return Bad("this project has only one store, so there is nothing to convert to");
        toStore = r.Store == "bugs" ? "backlog" : "bugs";
    }
    var legacy = PatchKey(body, "original") is null;
    var original = legacy ? "status" : Get("original").ToLowerInvariant();
    if (original is not ("status" or "delete" or "keep")) return Bad("original must be status, delete or keep");
    var link = Get("link").ToLowerInvariant();
    if (original == "delete" && link.Length > 0) return Bad("a deleted original cannot be linked to");

    // From here until the original is written, no other conversion runs (HoldConvertGate).
    using var gate = await HoldConvertGate(true);
    // The original, and where it goes — worked out, and refused, before anything is written.
    string srcPath, srcType, srcStatus;
    if (r.Store == "bugs")
    {
        if (LoadOne(store.BugsDir, r.Id) is not { } bug) return Bad($"no bug #{r.Id}", 404);
        (srcPath, srcType, srcStatus) = (BugPath(store.BugsDir, r.Id), bug.Type, bug.Status);
    }
    else
    {
        if (LoadBacklog(store.BacklogDir).FirstOrDefault(i => i.Id == r.Id) is not { } item) return Bad($"no backlog item #{r.Id}", 404);
        (srcPath, srcType, srcStatus) = (Path.Combine(store.BacklogDir, item.FileName), item.Type, item.Status);
    }
    // No other save of the original from this read to its write, or what it
    // added in between (a comment) would be written over (Store.HoldRecord).
    using var hold = await store.HoldRecord(srcPath);
    var srcText = await Store.ReadRecordText(srcPath);
    var entry = table.For(r.Store, srcType);
    var final = srcStatus;
    var resolution = "";
    // A kept original moved to a status that asks for no resolution (one not
    // finished: a closed bug moved back to open) has not ended any more, so an
    // old resolution goes, as a reopening move clears it (workflow.js planMove).
    var clearResolution = false;
    if (original == "status")
    {
        final = Get("status");
        if (final.Length == 0) final = entry.PutDown;
        if (entry.Status(final) is not { } st)
            return Bad($"{(Article(entry.Word) == "an" ? "An" : "A")} {entry.Word} cannot be '{final}' — its statuses are {string.Join(", ", entry.Statuses.Select(s => s.Name))}");
        clearResolution = !st.Finished || table.AllowedResolutions(r.Store, st).Count == 0;
        // A resolution only where the status asks for one. A caller that named
        // none gets what the dialog proposes (workflow.js convertEnding): it
        // lives on in the new record, so `duplicate` where allowed, else the
        // status's own default — but an old caller none, as a convert never set one.
        if (st.Finished && table.AllowedResolutions(r.Store, st) is { Count: > 0 } allowed)
        {
            resolution = Get("resolution").ToLowerInvariant();
            if (resolution.Length == 0 && !legacy)
                resolution = allowed.Contains("duplicate") ? "duplicate" : st.Resolution.Length > 0 ? st.Resolution : allowed[0];
            if (resolution.Length > 0 && table.ResolutionProblem(r.Store, srcType, final, resolution) is { } problem) return Bad(problem);
        }
    }
    if (original == "delete" && ConvertDeleteProblem(r) is { } kept) return Bad(kept);

    var (convertError, made) = await WriteConverted(r, toStore, Get("type").ToLowerInvariant(), Get("title"), Get("severity"), link,
        original == "delete" ? "was deleted" : $"is now {final}", mapStatus: true, body, actor);
    if (convertError is not null || made is null) return Bad(convertError ?? "the conversion failed");

    // ── the original, only once the new record exists ──
    if (original == "delete")
    {
        if (await WriteOriginal(made, () => TrashConverted(srcPath, Md.SetFrontmatter(srcText, "converted_to", made.Ref))) is { } trashError)
            return Bad(trashError, 500);
        return Results.Json(new { ok = true, created = made.Json, deleted = true }, json);
    }
    var text = srcText;
    if (legacy)
    {
        var token = $"duplicates {Refs.Format(new RecordRef(made.Store, made.Id), r.Store, made.Type)}";
        var links = Md.List(Md.GetFrontmatter(srcText, "links"));
        if (!links.Contains(token)) links.Add(token);
        text = Md.SetFrontmatter(text, "links", Md.ListValue(links));
    }
    if (srcStatus != final)
    {
        text = Md.SetFrontmatter(text, "status", final);
        text = RecordHistory.Append(text, actor, new[] { new FieldChange("status", srcStatus, final) });
    }
    if (resolution.Length > 0) text = Md.SetFrontmatterAfter(text, "resolution", resolution, "status");
    else if (clearResolution && (Md.GetFrontmatter(text, "resolution") ?? "").Trim().Length > 0) text = Md.RemoveFrontmatter(text, "resolution");
    text = MarkConverted(text, made, actor, srcStatus != final ? $"status: {srcStatus} -> {final}" : null);
    if (await WriteOriginal(made, () => store.WriteRecord(srcPath, text, held: hold)) is { } writeError) return Bad(writeError, 500);

    return Results.Json(new { ok = true, created = made.Json }, json);
});

// The original's write, once its conversion's new record exists (STORY-0077).
// The new record was written — and committed — first, so if the original then
// cannot be written (a read-only file, a rename or the trash failing), the new
// record is taken back out: the save is refused and, as for a new record that
// could not be written, nothing has changed. Null when the write worked.
async Task<string?> WriteOriginal(Converted made, Func<Task> write)
{
    try { await write(); return null; }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        app.Logger.LogWarning(ex, "BugDesk: converted to {path}, but the original could not be written; taking the new record back", made.Path);
        // The original's write cleans up after itself (RenameRecordFile,
        // TrashConverted); what it could not clean up is named, so the answer
        // does not claim nothing changed.
        var leftover = ex is LeftoverFileException left ? $"; a copy of the original was left at {left.LeftPath}: delete it by hand" : "";
        try
        {
            Req.Store.Watcher.NoteDeletion(made.Path);
            File.Delete(made.Path);
            // Never there, as far as the triggers go: its `created` does not
            // fire, and its number, if given out again, makes a new record.
            Req.Store.Events?.TakenBack(made.Path);
            // Somebody its assignee added to Team stays there (TeamGrowth.TakenBack),
            // so the answer must not claim nothing changed.
            if (Req.Store.Team?.TakenBack(made.Path) is { } addedToTeam)
                leftover += $"; {addedToTeam} was added to Team by it and is still there";
            Req.Store.CommitAfterSave(new[] { made.Path });
        }
        catch (Exception undo) when (undo is IOException or UnauthorizedAccessException)
        {
            app.Logger.LogWarning(undo, "BugDesk: could not take back {path}", made.Path);
            return $"the original could not be written ({ex.Message}), and {made.Ref} could not be taken back: delete it by hand{leftover}";
        }
        return leftover.Length > 0
            ? $"the original could not be written ({ex.Message}); {made.Ref} was taken back{leftover}"
            : $"the original could not be written ({ex.Message}); {made.Ref} was taken back, so nothing changed";
    }
}

// Conversions one at a time (STORY-0077). A record converted once is refused a
// second conversion (`converted_to`, WriteConverted), but two requests reading
// the original at the same moment would both see it unconverted and both make
// a new record, the second orphaned. A request that converts holds this from
// before it reads the original until the original is written; other saves do
// not wait. One gate for every project: conversions are rare and quick.
static async Task<IDisposable> HoldConvertGate(bool converts)
{
    if (!converts) return new GateHold(null);
    await GateHold.Convert.WaitAsync();
    return new GateHold(GateHold.Convert);
}

// A save that renames a record's file (a retype into a type with a prefix of its
// own): the NEW file first, then the old one goes, so an interruption leaves the
// record twice (visible, fixable) rather than gone. When the old one cannot be
// deleted (read-only, held open), the new one goes again, so the record is left
// once, as it was, and the error says the save failed. One commit holds both.
async Task RenameRecordFile(string next, string path, string text, bool commit, RecordHold? held = null)
{
    // The caller holds the old file (Store.HoldRecord); passed on in case the
    // two names are one file after all, which would otherwise wait on itself.
    await Req.Store.WriteRecord(next, text, commit: false, held: held);
    try { File.Delete(path); }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        try
        {
            Req.Store.Watcher.NoteDeletion(next);
            File.Delete(next);
            // The record is as it was, under its old name: so are the triggers
            // and the roster's memory.
            Req.Store.Events?.TakenBack(next, path);
            Req.Store.Team?.TakenBack(next, path);
        }
        catch (Exception undo) when (undo is IOException or UnauthorizedAccessException)
        {
            app.Logger.LogWarning(undo, "BugDesk: could not remove {next} after {path} could not be deleted", next, path);
            throw new LeftoverFileException(ex.Message, next, ex);
        }
        throw;
    }
    // Once the caller lets go of the record, as a save's own commit is.
    if (commit) Req.Store.CommitAfterSave(new[] { next, path }, held);
}

// A converted original that is to be deleted, and cannot be: a backlog item with
// items under it, which Delete would ask about. A conversion asks nothing, so it
// refuses, and the user keeps the original or moves them first.
string? ConvertDeleteProblem(RecordRef r)
{
    if (r.Store != "backlog") return null;
    var all = LoadBacklog(Req.Store.BacklogDir);
    var kids = all.Count(i => i.Parent == r.Id);
    if (kids == 0) return null;
    var item = all.First(i => i.Id == r.Id);
    return $"{Refs.Display(r, item.Type)} has {kids} item{(kids == 1 ? "" : "s")} under it, so a conversion cannot delete it. Keep it, or move them first.";
}

// The original once the new record exists: where it went, and a comment saying so.
static string MarkConverted(string text, Converted made, string actor, string? note) =>
    Md.AppendComment(Md.SetFrontmatter(text, "converted_to", made.Ref), actor,
        $"Converted to {made.Ref} — {made.Title}. Carry on there; this record stays for its links.", note);

// A converted original the user chose to delete goes where Delete puts a record:
// the trash folder beside the store. Its `converted_to` line goes with it, so the
// trashed file still says where it went. When the original cannot be deleted,
// the trash copy goes again: the new record it names is taken back
// (WriteOriginal), and its number may go to another record next.
async Task TrashConverted(string path, string text)
{
    var trash = Path.Combine(Req.Store.ConfigDir, "trash");
    Directory.CreateDirectory(trash);
    var copy = Path.Combine(trash, $"{DateTime.Now:yyyyMMdd-HHmmss}-{Path.GetFileName(path)}");
    await File.WriteAllTextAsync(copy, text);
    try
    {
        Req.Store.Watcher.NoteDeletion(path);
        File.Delete(path);
    }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        try { File.Delete(copy); }
        catch (Exception undo) when (undo is IOException or UnauthorizedAccessException)
        {
            app.Logger.LogWarning(undo, "BugDesk: could not remove the trash copy {copy}", copy);
            throw new LeftoverFileException(ex.Message, copy, ex);
        }
        throw;
    }
    app.Logger.LogInformation("BugDesk: converted and deleted {path} to {trash}", path, trash);
}

// A flow's "Convert to another type" step (STORY-0077), as a record's save
// carries it: `convert: {store, type, title, original, status, link, severity}` in the
// patch. Called once every other check of the save has passed and before the
// record itself is written, so the order is the one /api/convert keeps: the new
// record first, and the original — `text`, the record as this save leaves it,
// its status and resolution already the step's — only once that worked. Null
// with no error when the patch converts nothing. `Deletes` says the caller is
// to trash the original instead of writing it. `Text` is the original as the
// caller is to write it.
//
// `original: status` says where the original is kept in `convert.status`, and
// the save must leave it there: the step's status is already in the patch, or
// the record stood in it before. The client always names it — a record that is
// already in the step's status has no `status` in its patch, and that must not
// read as "nothing said". Only a caller that names NO status (an agent, say)
// has the original put down here, as /api/convert does: kept and moved, never
// kept where it stood with nothing said about how it ended.
//
// The new record is made from `text`, not from the file: what the same save
// collected before the step (its message, a comment, a field a question set)
// is part of what carries over, and with Delete it would otherwise live only
// in the trash.
async Task<(string? Error, Converted? Made, bool Deletes, string Text)> ConvertFromPatch(string selfStore, int id, string text,
    string statusBefore, string type, Dictionary<string, JsonElement> patch, string actor)
{
    if (PatchKey(patch, "convert") is not { } spec) return (null, null, false, text);
    if (spec.ValueKind != JsonValueKind.Object) return ("convert must be an object: {store, type, title, original, link}", null, false, text);
    string S(string k) => spec.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
    var original = S("original").ToLowerInvariant();
    if (original.Length == 0) original = "status";
    if (original is not ("status" or "delete" or "keep")) return ("convert: original must be status, delete or keep", null, false, text);
    var link = S("link").ToLowerInvariant();
    if (original == "delete" && link.Length > 0) return ("convert: a deleted original cannot be linked to", null, false, text);
    var self = new RecordRef(selfStore, id);
    if (original == "delete" && ConvertDeleteProblem(self) is { } kept) return (kept, null, false, text);
    var status = (Md.GetFrontmatter(text, "status") ?? "").Trim();
    var named = S("status");
    if (original == "status" && named.Length > 0)
    {
        if (named != status)
            return ($"convert: the original is to be kept in '{named}', but this save leaves it in '{status}'; send status '{named}' with it",
                null, false, text);
    }
    else if (original == "status" && status == statusBefore)
    {
        var table = Req.Store.Project.RecordTypes();
        var entry = table.For(selfStore, type);
        var down = entry.PutDown;
        if (down.Length > 0 && down != status && entry.Status(down) is { } st)
        {
            text = Md.SetFrontmatter(text, "status", down);
            text = RecordHistory.Append(text, actor, new[] { new FieldChange("status", status, down) });
            if (st.Finished && table.AllowedResolutions(selfStore, st) is { Count: > 0 } allowed)
            {
                var how = allowed.Contains("duplicate") ? "duplicate" : st.Resolution.Length > 0 ? st.Resolution : allowed[0];
                text = Md.SetFrontmatterAfter(text, "resolution", how, "status");
            }
            status = down;
        }
    }
    var (error, made) = await WriteConverted(self, S("store").ToLowerInvariant(), S("type").ToLowerInvariant(), S("title"), S("severity"),
        link, original == "delete" ? "was deleted" : $"is now {status}", mapStatus: false, null, actor, patched: text, asType: type);
    return (error, made, original == "delete", text);
}

// Write the new record of a conversion of `r` into `toStore`'s `toType`, or
// nothing and why not. `fate` finishes the conversion comment's sentence about
// the original ("is now closed", "was deleted"). With `mapStatus` the new
// record's status is mapped the way the page's Convert always mapped it
// (STORY-0071); without, it starts where its type starts, as a flow's step does.
// `patched`, when given, is the original as the save that converts it leaves
// it: its title, fields, comments and history are what carry over. Its type and
// the status it had are still the file's, for the list of values left behind.
// `asType` is the type that save leaves it with: a save that retypes a question
// to a decision cannot also convert it into a decision.
//
// A record converted once already (`converted_to`) is refused: its page says
// "carry on there", and a second target would replace the first in that line,
// leaving the earlier one only in a comment. Convert the new record instead.
async Task<(string? Error, Converted? Made)> WriteConverted(RecordRef r, string toStore, string toType, string newTitle,
    string severityGiven, string link, string fate, bool mapStatus, Dictionary<string, JsonElement>? body, string actor,
    string? patched = null, string? asType = null)
{
    // A title is one frontmatter line: a template or an answer with a line
    // break in it would split the file, so it is joined, as a field value is.
    newTitle = System.Text.RegularExpressions.Regex.Replace(newTitle, @"[\r\n]+", " ").Trim();
    var store = Req.Store;
    var types = store.Project.RecordTypes();
    if (toStore is not ("bugs" or "backlog")) return ("convert: the store must be bugs or backlog", null);
    if (toStore == "bugs" ? !store.HasBugs : !store.HasBacklog)
        return ($"this project has no {(toStore == "bugs" ? "bug store" : "backlog")} to convert into", null);
    if (!types.Has(toStore, toType))
        return ($"type must be one of {string.Join(", ", types.Names(toStore))}", null);
    if (types.CreateProblem(toStore, toType) is { } retiredType) return (retiredType, null);
    if (link.Length > 0 && !RecordWorkflow.LinkVerbs.Contains(link))
        return ($"'{link}' is not a link ({string.Join(", ", RecordWorkflow.LinkVerbs)})", null);

    // The parts both stores share, read off the original.
    string srcPath, srcText, title, description, assignee, reporter, subsystem, srcRef, srcStatus, srcType;
    List<string> labels;
    var leftover = new List<string>();     // "severity: high" — values with no field in the new record
    Dictionary<string, string> extras;
    // What carries over only within a store: a bug's severity, an item's place in the plan.
    string severityWas = "", points = "", phase = "", due = "", acceptance = "";
    var parent = 0;
    if (r.Store == "bugs")
    {
        var bug = LoadOne(store.BugsDir, r.Id);
        if (bug is null) return ($"no bug #{r.Id}", null);
        srcPath = BugPath(store.BugsDir, r.Id); srcText = patched ?? await Store.ReadRecordText(srcPath);
        var now = patched is null ? bug : Bug.ParseText(srcPath, patched) ?? bug;
        (title, description, assignee, reporter, subsystem, labels, extras, srcStatus, srcType) =
            (now.Title, now.Description, now.Assignee, now.Reporter, now.Subsystem, now.Labels, now.Fields, bug.Status, bug.Type);
        // A bug type of the project's own may have a prefix of its own (STORY-0067).
        srcRef = Refs.Display(new RecordRef("bugs", r.Id), bug.Type);
        if (toStore == "bugs") severityWas = now.Severity;
        else leftover.Add($"severity: {now.Severity}");
        leftover.Add($"type: {bug.Type}");
        leftover.Add($"status: {bug.Status}");
    }
    else
    {
        var all = LoadBacklog(store.BacklogDir);
        var item = all.FirstOrDefault(i => i.Id == r.Id);
        if (item is null) return ($"no backlog item #{r.Id}", null);
        srcPath = Path.Combine(store.BacklogDir, item.FileName); srcText = patched ?? await Store.ReadRecordText(srcPath);
        var was = item;
        if (patched is not null && BacklogItem.ParseText(srcPath, patched) is { } now) item = now;
        (title, description, assignee, reporter, subsystem, labels, extras, srcStatus, srcType) =
            (item.Title, item.Description, item.Assignee, item.Reporter, item.Subsystem, item.Labels, item.Fields, was.Status, was.Type);
        srcRef = Refs.Display(r, was.Type);
        if (toStore == "backlog")
        {
            // Another backlog item stays where the original stood in the plan.
            (points, phase, due, parent, acceptance) = (item.Points, item.Phase, item.Due, item.Parent, item.Acceptance);
            leftover.Add($"type: {was.Type}");
            leftover.Add($"status: {was.Status}");
        }
        else
        {
            foreach (var (k, v) in new[] { ("type", was.Type), ("status", was.Status), ("points", item.Points),
                                           ("phase", item.Phase), ("due", item.Due),
                                           // A bare number would read as a BUG in the bug store.
                                           ("parent", all.FirstOrDefault(i => i.Id == item.Parent) is { } par
                                               ? Refs.Display(new RecordRef("backlog", par.Id), par.Type) : "") })
                if (v.Length > 0) leftover.Add($"{k}: {v}");
            if (!string.IsNullOrWhiteSpace(item.Acceptance) && !item.Acceptance.Contains("_(not refined yet)_"))
                description = description.TrimEnd() + "\n\n### Acceptance criteria (from " + srcRef + ")\n\n" + item.Acceptance.Trim();
        }
    }
    if (toStore == r.Store && toType == (asType ?? srcType))
        return (asType is not null && asType != srcType
            ? $"this save makes {srcRef} {Article(types.For(toStore, toType).Word)} {types.For(toStore, toType).Word} already, so it cannot also convert it into one"
            : $"{srcRef} is already {Article(types.For(toStore, toType).Word)} {types.For(toStore, toType).Word}", null);
    if ((Md.GetFrontmatter(srcText, "converted_to") ?? "").Trim().Trim('"') is { Length: > 0 } went)
        return ($"{srcRef} was converted to {went} already; convert {went} instead", null);
    if (newTitle.Length > 0) title = newTitle;

    // Custom fields cross over when the target type has a field of that name;
    // the rest are listed with the other leftovers.
    var targetSpec = store.Project.Schema().For(toStore, toType);
    var carried = new Dictionary<string, string>();
    foreach (var (k, v) in extras)
    {
        if (targetSpec.Fields.Any(f => f.Name == k)) carried[k] = v;
        else if (v.Length > 0) leftover.Add($"{k}: {v}");
    }

    // Where the new record starts (STORY-0071). Between the built-in types it
    // starts where its type starts, as a convert always filed it. With a type
    // of the project's own on either side, the status is mapped the way a
    // retype maps it — by role, then by category, else the start — so a
    // Question being answered becomes a bug under investigation; a client
    // that asked the user sends `statusMap`, as a retype does. Worked out, and
    // refused, before anything is written. The map is read only where there is
    // something to map — a custom type involved and a status the new type
    // lacks — exactly as a retype reads it: a status the new type has is kept,
    // and between built-ins the start stays the start whatever a client sends.
    // A flow's step (no `mapStatus`) always starts the new record at its start:
    // the step makes something new of the record, it does not carry it on.
    var fromEntry = types.For(r.Store, srcType);
    var toEntry = types.For(toStore, toType);
    var maps = mapStatus && (fromEntry.Custom || toEntry.Custom);
    var (convertMapError, convertChosen) = maps && body is not null && !toEntry.Allows(srcStatus)
        ? StatusMapChoice(body, srcStatus, toEntry) : (null, null);
    if (convertMapError is not null) return (convertMapError, null);
    var startAt = convertChosen
        ?? (maps ? RecordTypes.MapStatus(fromEntry, toEntry, srcStatus).Status : toEntry.Start);
    // The link to the original, in the new record's own terms (bare in the same store).
    var newLinks = link.Length > 0 ? new List<string> { $"{link} {Refs.Format(r, toStore, srcType)}" } : new List<string>();

    // The thread and the audit trail move with it, as written.
    var content = Md.CarveSection(Md.ContentBlock(Md.Split(srcText, out _, out var srcBody) ? srcBody : ""), RecordHistory.Heading, out var history);
    var ci = srcText.IndexOf("\n## Comments", StringComparison.Ordinal);
    var thread = ci >= 0 ? srcText[(ci + "\n## Comments".Length)..].Trim() : "";

    // ── the new record ──
    string newPath, newRef, newText;
    int newId;
    if (toStore == "backlog")
    {
        var all = LoadBacklog(store.BacklogDir);
        newId = RecordIds.NextFor("backlog", store.BacklogDir, Path.Combine(store.ConfigDir, "trash"), all.Select(i => i.Id));
        var item = new BacklogItem
        {
            // Where its type starts (its `start` role: draft, for a built-in), or
            // where a type of the project's own maps the original's status.
            Id = newId, Type = toType, Title = title, Status = startAt, Assignee = assignee,
            Reporter = reporter.Length > 0 ? reporter : store.Users.HumanAuthor, Subsystem = subsystem,
            Labels = labels, Links = newLinks, Created = Md.Today(), Updated = Md.Now(),
            Description = description, Fields = carried,
            Parent = parent, Points = points, Phase = phase, Due = due, Acceptance = acceptance,
        };
        newPath = Path.Combine(store.BacklogDir, item.FileName);
        newRef = Refs.Display(new RecordRef("backlog", newId), toType);
        newText = item.Render();
    }
    else
    {
        newId = RecordIds.NextFor("bugs", store.BugsDir, Path.Combine(store.ConfigDir, "trash"), LoadAll(store.BugsDir).Select(b => b.Id));
        // The severity asked for; another bug keeps its own; else medium.
        static bool Known(string s) => s is "crash" or "high" or "medium" or "low";
        var severity = Known(severityGiven) ? severityGiven : Known(severityWas) ? severityWas : "medium";
        var sb = new StringBuilder();
        sb.Append("---\n");
        sb.Append($"id: {newId}\n");
        sb.Append($"title: \"{Md.Quote(title)}\"\n");
        sb.Append($"status: {startAt}\n");
        sb.Append($"severity: {severity}\n");
        sb.Append($"type: {toType}\n");
        sb.Append($"subsystem: {(subsystem.Length > 0 ? subsystem : "unsorted")}\n");
        sb.Append(Md.Line("assignee", assignee)).Append('\n');
        sb.Append($"reporter: {(reporter.Length > 0 ? reporter : store.Users.HumanAuthor)}\n");
        sb.Append($"labels: {Md.ListValue(labels)}\n");
        sb.Append($"links: {Md.ListValue(newLinks)}\n");
        foreach (var (k, v) in carried) sb.Append(Md.Line(k, v)).Append('\n');
        sb.Append($"created: {Md.Today()}\n");
        sb.Append($"updated: {Md.Now()}\n");
        sb.Append("---\n\n## Description\n\n");
        sb.Append(string.IsNullOrWhiteSpace(description) ? "_(no description provided)_" : description.Trim());
        sb.Append('\n');
        newPath = BugPath(store.BugsDir, newId, toType);
        newRef = Refs.Display(new RecordRef("bugs", newId), toType);
        newText = sb.ToString();
    }
    newText = Md.SetFrontmatter(newText, "converted_from", srcRef);
    if (history.Trim().Length > 0) newText = newText.TrimEnd() + "\n\n" + RecordHistory.Heading + "\n\n" + history.Trim() + "\n";
    if (thread.Length > 0) newText = newText.TrimEnd() + "\n\n## Comments\n\n" + thread + "\n";
    var note = $"Converted from {srcRef}, which {fate}. Its comments and history are carried over above."
        + (leftover.Count > 0 ? "\n\nValues with no field here:\n\n" + string.Join("\n", leftover.Select(l => $"- {l}")) : "");
    newText = Md.AppendComment(newText, actor, note);
    // The new record is the first thing written. If it cannot be, the answer
    // says so and the original is never touched: nothing has changed.
    try { await store.WriteRecord(newPath, newText); }
    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
    {
        app.Logger.LogWarning(ex, "BugDesk: could not write the converted record {path}", newPath);
        return ($"the new record could not be written ({ex.Message}); nothing was changed", null);
    }
    return (null, new Converted(toStore, newId, newRef, toType, title, newPath));
}

// ---- Links and resolutions a flow writes (STORY-0050) ----------------------
// A move or an action is ONE save. When its flow has an "Add a link" step, the
// save carries `addLinks: [{verb, target, note}]`: each target is resolved before
// anything is written (a record that does not exist, or the record itself, refuses
// the whole save), the tokens are MERGED into the record's links — the patch's
// `links` array is full-replace, which is exactly what a flow must not do — and
// each `note` is a comment for the linked record, written only after the record
// itself, the way the duplicate-of acts below write their courtesy comment.

(string? Error, string Text, List<(string Path, string Display, string Note)> Notes) AddLinks(
    string text, string selfStore, int selfId, Dictionary<string, JsonElement> patch)
{
    var notes = new List<(string Path, string Display, string Note)>();
    if (!patch.TryGetValue("addLinks", out var al) || al.ValueKind != JsonValueKind.Array) return (null, text, notes);
    var links = Md.List(Md.GetFrontmatter(text, "links"));
    foreach (var e in al.EnumerateArray())
    {
        string Str(string key) => e.ValueKind == JsonValueKind.Object && e.TryGetProperty(key, out var v)
            && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
        var verb = Str("verb").ToLowerInvariant();
        var raw = Str("target");
        if (!RecordWorkflow.LinkVerbs.Contains(verb))
            return ($"'{verb}' is not a link ({string.Join(", ", RecordWorkflow.LinkVerbs)})", text, notes);
        if (raw.Length == 0) return ("a link needs a record to point at", text, notes);
        var r = Refs.Parse(raw, selfStore);
        if (!r.Ok) return ($"'{raw}' is not a record reference", text, notes);
        if (r.Store == selfStore && r.Id == selfId) return ("a record cannot be linked to itself", text, notes);
        string type, path, display;
        if (r.Store == "bugs")
        {
            if (LoadOne(Req.Store.BugsDir, r.Id) is not { } targetBug) return ($"no bug #{r.Id} to link to", text, notes);
            type = targetBug.Type;   // a bug type's own prefix, when it has one
            path = BugPath(Req.Store.BugsDir, r.Id);
        }
        else
        {
            var target = LoadBacklog(Req.Store.BacklogDir).FirstOrDefault(i => i.Id == r.Id);
            if (target is null) return ($"no backlog item #{r.Id} to link to", text, notes);
            type = target.Type;
            path = Path.Combine(Req.Store.BacklogDir, target.FileName);
        }
        display = Refs.Display(r, type);
        var token = $"{verb} {Refs.Format(r, selfStore, type)}";
        if (!links.Any(l => string.Equals(l.Trim(), token, StringComparison.OrdinalIgnoreCase))) links.Add(token);
        var note = Str("note");
        if (note.Length > 0) notes.Add((path, display, note));
    }
    return (null, Md.SetFrontmatter(text, "links", Md.ListValue(links)), notes);
}

// The courtesy comments, after the record's own write. A failure leaves the
// record linked and the other record merely uninformed, and is only logged.
async Task WriteLinkNotes(IEnumerable<(string Path, string Display, string Note)> notes, string actor)
{
    foreach (var (path, display, note) in notes)
    {
        try { await Req.Store.UpdateRecord(path, t => Md.AppendComment(t, actor, note)); }
        catch (Exception ex) { app.Logger.LogWarning(ex, "could not leave the link's comment on {Ref}", display); }
    }
}

// `resolution: <word>`, or empty to take the line out. Placed after `status`,
// where a person reads how the record ended.
//
// RESOLUTIONS BELONG TO FINISHED STATUSES (STORY-0064). The word is checked
// against the status the record is LEFT in — `text` is the record as this
// request has changed it, so a move into `closed` and the resolution it asked
// for, sent together, are checked together whichever key came first: it must be
// in the store's catalogue, and in what that status allows (RecordTypes
// .ResolutionProblem). A record whose resolution is not what its status allows
// today (set by hand, or before the project narrowed the list) keeps it: a
// value the record already holds is never refused, so an ordinary save of the
// edit mask, which re-sends it, still saves. Only a CHANGE is checked — and a
// change is the word, or a move INTO a finished status (or a retype that lands
// on one). `loaded` is the record as it was read from disk, so a move into
// `answered` that re-sends a leftover `fixed` is checked against `answered` like
// any other move: the pair the record ends up with is new, even though the word
// is not. A move to a status that is not finished keeps the word unchecked, as
// before: reopening a record never fails over how it once ended.
(string? Error, string Text) SetResolution(string loaded, string text, string value, string store, string? type)
{
    var v = value.Trim().ToLowerInvariant();
    if (v.Length == 0) return (null, Md.RemoveFrontmatter(text, "resolution"));
    var had = (Md.GetFrontmatter(text, "resolution") ?? "").Trim().ToLowerInvariant();
    var status = (Md.GetFrontmatter(text, "status") ?? "").Trim();
    static string Fm(string t, string key) => (Md.GetFrontmatter(t, key) ?? "").Trim().ToLowerInvariant();
    if (v == had)
    {
        var stayed = Fm(loaded, "status") == Fm(text, "status") && Fm(loaded, "type") == Fm(text, "type");
        var ends = Req.Store.Project.RecordTypes().For(store, type).Status(status)?.Finished ?? false;
        if (stayed || !ends) return (null, text);
    }
    if (Req.Store.Project.RecordTypes().ResolutionProblem(store, type, status, v) is { } problem)
        return (problem, text);
    return (null, Md.SetFrontmatterAfter(text, "resolution", v, "status"));
}

// A patch's key, matched as the patch loops match theirs: ignoring case.
static JsonElement? PatchKey(Dictionary<string, JsonElement> patch, string key) =>
    patch.FirstOrDefault(kv => kv.Key.Equals(key, StringComparison.OrdinalIgnoreCase)) is { Key: not null } hit ? hit.Value : null;

// Where a retype or a convert lands a status the new type has no match for, as
// the CLIENT chose it (STORY-0071): `statusMap: { "pondering": "refined" }`,
// from the status the record stands in to one of the new type's. The bridge
// maps a status on its own (RecordTypes.MapStatus) — by role, then by category,
// else to the new type's start — and the start is a guess, so a page asks the
// user and sends the answer here. An entry for another status is ignored (a
// map may say more than this record needs); a target the new type does not
// have is refused before anything is written, naming the type's statuses as a
// refused status does. No entry: null, and the bridge maps it itself.
static (string? Error, string? Status) StatusMapChoice(Dictionary<string, JsonElement> body, string status, RecordTypes.TypeEntry to)
{
    if (PatchKey(body, "statusMap") is not { ValueKind: JsonValueKind.Object } map) return (null, null);
    foreach (var entry in map.EnumerateObject())
    {
        if (entry.Name.Trim() != status) continue;
        var chosen = entry.Value.ValueKind == JsonValueKind.String ? (entry.Value.GetString() ?? "").Trim() : "";
        if (chosen.Length == 0) return (null, null);
        if (!to.Allows(chosen))
            return ($"statusMap sends '{status}' to '{chosen}', but {Article(to.Word)} {to.Word} cannot be '{chosen}' — its statuses are {string.Join(", ", to.Statuses.Select(s => s.Name))}", null);
        return (null, chosen);
    }
    return (null, null);
}

// The duplicate acts end a record in its type's put-down status with the
// resolution `duplicate`, so that status must allow it. A project that narrowed
// the list (a Decision's `superseded` allows only superseded) is told so before
// anything is written, rather than left with a duplicate that has no resolution.
string? DuplicateProblem(string store, string? type, string ended)
{
    var table = Req.Store.Project.RecordTypes();
    if (table.ResolutionProblem(store, type, ended, "duplicate") is null) return null;
    var entry = table.For(store, type);
    var label = entry.Status(ended)?.Label ?? ended;
    return $"{(entry.Word.Length > 0 && "aeiou".Contains(entry.Word[0]) ? "an" : "a")} {entry.Word} is marked a duplicate by moving it to {label}, "
        + $"and {label} does not allow the resolution duplicate. Add duplicate to {label}'s resolutions in Settings › Record types.";
}

// ---- Bugs -----------------------------------------------------------------

app.MapGet("/api/bugs", () =>
{
    var calc = BugCalc.For(Req.Store.Project);
    var list = LoadAll(Req.Store.BugsDir).OrderBy(b => b.Pri).ThenByDescending(b => b.Updated).Select(b => calc.With(b).ToSummary()).ToList();
    return Results.Json(new { ok = true, bugs = list }, json);
});

app.MapGet("/api/bugs/{id:int}", (int id) =>
{
    var bug = LoadOne(Req.Store.BugsDir, id);
    return bug is null
        ? Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404)
        : Results.Json(new { ok = true, bug = BugCalc.For(Req.Store.Project).With(bug) }, json);
});

// An unset field acquiring its own default is not a decision somebody made, so
// it is not an audit entry. `assignee:` empty on a legacy record becoming the
// configured human on the first ordinary save is exactly that, and a line
// recording it would be a reassignment nobody performed.
bool IsDefaultFill(string key, string was, string now) =>
    (key is "assignee" or "reporter") && was.Length == 0 && now == Req.Store.Users.HumanAuthor;

// An actor name goes into a history line as `- <date> · <actor> · …`, so the two
// characters it must not contain are a newline and the separator itself. A
// newline is the damaging one: it emits a second, flush-left line inside
// `## History`, and SetFrontmatter's document-wide `^key:` match will then latch
// onto that line instead of inserting into the frontmatter — the next honest
// write reports success and changes nothing. The leading bullet is what protects
// the format, and an embedded newline is precisely what gets past it.
static string CleanActor(string? raw) =>
    System.Text.RegularExpressions.Regex.Replace(raw ?? "", @"[\r\n·]+", " ").Trim();

app.MapPost("/api/bugs/{id:int}", async (int id, HttpRequest req) =>
{
    var path = BugPath(Req.Store.BugsDir, id);
    if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var patch = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    // A save that converts reads and writes the bug with conversions held off (HoldConvertGate).
    using var gate = await HoldConvertGate(PatchKey(patch, "convert") is not null);
    // No other save of this record from the read to the write: a comment or a
    // move saved at the same moment would otherwise be written over (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var text = await Store.ReadRecordText(path);
    var loaded = text;      // as on disk: SetResolution tells a re-sent word from a moved one
    if (StaleAgainst(text, patch) is { } stale)
        return Results.Json(new { ok = false, conflict = true, error = stale }, json, statusCode: 409);

    // Who is making the change. NEVER written to frontmatter — it is only ever the
    // actor column of a history line — and it defaults to the human because this API
    // is the human's UI; an agent says so explicitly. An old client sending no
    // `actor` still works. Same trust model as the comment endpoints' `author`: a
    // local tool over files a person can edit anyway.
    var actor = patch.TryGetValue("actor", out var av) && av.ValueKind == JsonValueKind.String
        ? CleanActor(av.GetString()) : "";
    if (actor.Length == 0) actor = Req.Store.Users.HumanAuthor;

    var changes = new List<FieldChange>();
    foreach (var (k, v) in patch)
    {
        var key = k.ToLowerInvariant();
        // assignee and reporter are EXPLICIT — set by the user, never derived.
        if (key is "status" or "severity" or "subsystem" or "type" or "title" or "assignee" or "reporter")
        {
            var val = (v.ValueKind == JsonValueKind.String ? v.GetString()! : v.ToString()).Trim();
            // Read the OLD value off the text we are about to change. Every key is
            // written once, so this is always what the file had on disk — and a
            // history entry records a TRANSITION, so a save that re-sends the value
            // it already had writes nothing: the mask posts most fields on every
            // save, and a line per save is not a history.
            var was = (Md.GetFrontmatter(text, key) ?? "").Trim();
            if (RecordHistory.Tracked(key) && was != val && !IsDefaultFill(key, was, val))
                changes.Add(new FieldChange(key, was, val));
            text = key == "reporter"
                ? Md.SetFrontmatterAfter(text, "reporter", val, "assignee")
                : Md.SetFrontmatter(text, key, val);
        }
        else if (key is "labels" or "links" && v.ValueKind == JsonValueKind.Array)
            text = Md.SetFrontmatter(text, key, Md.ListValue(v.EnumerateArray().Select(e => e.GetString() ?? "")));
    }
    string? bugRenameTo = null;     // set when a retype moves the file to another prefix
    // The bug's type when its line names none the table knows and its file is
    // under a custom bug type's own prefix — Bug.Parse's reading — so the
    // resolution and field checks below see the type the record IS. Null
    // otherwise: they read the line as they always did.
    string? prefixType = null;
    // Bug statuses and types stay as lenient as they always were for the
    // built-in types — any word is written. A bug of a type of the project's own
    // walks that type's statuses (STORY-0067), so a change that leaves it on a
    // status its type does not have is refused; and a bug may not be retyped
    // INTO a retired type, which is making one more of it.
    {
        var table = Req.Store.Project.RecordTypes();
        // The type as Bug.Parse reads it: a line naming no type the table knows
        // (or none at all) gives way to a custom bug type's own prefix.
        var fileName = Path.GetFileName(path);
        var dash = fileName.IndexOf('-');
        var byPrefix = dash > 0 && Numbering.Current.Resolve(fileName[..dash]) is ("bugs", { Length: > 0 } pt) ? pt : "";
        string TypeIn(string t)
        {
            var line = (Md.GetFrontmatter(t, "type") ?? "").Trim();
            return table.Has("bugs", line) || byPrefix.Length == 0 ? (line.Length > 0 ? line : "bug") : byPrefix;
        }
        var nowType = TypeIn(text);
        var wasType = TypeIn(loaded);
        if (byPrefix.Length > 0 && nowType == byPrefix && !table.Has("bugs", (Md.GetFrontmatter(text, "type") ?? "").Trim()))
            prefixType = byPrefix;
        var nowStatus = (Md.GetFrontmatter(text, "status") ?? "").Trim();
        var wasStatus = (Md.GetFrontmatter(loaded, "status") ?? "").Trim();
        if (nowType != wasType && table.CreateProblem("bugs", nowType) is { } retiredType)
            return Results.Json(new { ok = false, error = retiredType }, json, statusCode: 400);
        // A RETYPE MAPS THE STATUS (STORY-0071), as a backlog retype does: a
        // status the new type lacks goes where it means the same — its role,
        // then its category, else the new type's start, or where the client's
        // `statusMap` says. Only the status the bug STOOD in is mapped (the mask
        // re-sends it on every save); one this patch moves it to is the
        // client's own choice and is checked below as it always was. And only
        // where the type has a lifecycle to map along: into a type of the
        // project's own, or from a status the old type has (or had). Between the
        // built-in bug types, which share every status, nothing ever needs it,
        // and a word nobody configured stays exactly as lenient as before.
        if (nowType != wasType && nowStatus == wasStatus)
        {
            var to = table.For("bugs", nowType);
            var from = table.For("bugs", wasType);
            // Known, not Allows: a built-in status the old type took off
            // (STORY-0073) that the bug still stands in has a seeded role and
            // category to map by, as a backlog retype maps it.
            if (!to.Allows(nowStatus) && (to.Custom || from.Known(nowStatus) is not null))
            {
                var (mapError, chosen) = StatusMapChoice(patch, nowStatus, to);
                if (mapError is not null) return Results.Json(new { ok = false, error = mapError }, json, statusCode: 400);
                var landed = chosen ?? RecordTypes.MapStatus(from, to, nowStatus).Status;
                text = Md.SetFrontmatter(text, "status", landed);
                var si = changes.FindIndex(c => c.Field == "status");
                if (si >= 0) changes[si] = changes[si] with { To = landed };
                else changes.Add(new FieldChange("status", wasStatus, landed));
                nowStatus = landed;
            }
        }
        // A bug type with a prefix of its own is filed under it (STORY-0067), so
        // a retype into or out of one renames the file, as a backlog retype
        // does — by the file's own prefix, never onto its own name. Between
        // types that share the bug store's prefix nothing moves, so a project
        // that gave no type a prefix of its own renames nothing, as before.
        if (PatchKey(patch, "type") is not null
            && (nowType != wasType || (byPrefix.Length > 0 && byPrefix != nowType))
            && (byPrefix.Length > 0 || Numbering.Current.BugTypePrefix.ContainsKey(nowType)))
        {
            var target = Numbering.Current.FileName("bugs", nowType, id);
            if (!string.Equals(target, fileName, StringComparison.OrdinalIgnoreCase))
                bugRenameTo = Path.Combine(Req.Store.BugsDir, target);
        }
        // A built-in bug type takes any word, as it always has — except one the
        // project took off it (STORY-0073): no move goes into a status the type
        // no longer walks. A bug that already stands there stays, unchecked.
        if (table.Find("bugs", nowType) is { Custom: false } builtinType && builtinType.Removed.Contains(nowStatus)
            && (nowType != wasType || nowStatus != wasStatus))
            return Results.Json(new { ok = false, error = $"{(Article(builtinType.Word) == "an" ? "An" : "A")} {builtinType.Word} cannot be '{nowStatus}' any more — it was taken off the type in Settings › Record types. Its statuses are {string.Join(", ", builtinType.Statuses.Select(s => s.Name))}" }, json, statusCode: 400);
        if (table.Find("bugs", nowType) is { Custom: true } own && (nowType != wasType || nowStatus != wasStatus) && !own.Allows(nowStatus))
            return Results.Json(new { ok = false, error = $"{(Article(own.Word) == "an" ? "An" : "A")} {own.Word} cannot be '{nowStatus}' — its statuses are {string.Join(", ", own.Statuses.Select(s => s.Name))}" }, json, statusCode: 400);
    }
    // The resolution after every other key, so it is checked against the status
    // and the type this patch leaves the bug with (STORY-0064).
    if (PatchKey(patch, "resolution") is { ValueKind: JsonValueKind.String } resv)
    {
        var resType = (Md.GetFrontmatter(text, "type") ?? "").Trim();
        var (resError, withRes) = SetResolution(loaded, text, resv.GetString() ?? "", "bugs", prefixType ?? (resType.Length > 0 ? resType : "bug"));
        if (resError is not null) return Results.Json(new { ok = false, error = resError }, json, statusCode: 400);
        text = withRes;
    }
    // After the loop, so a `links` array in the same patch is merged into, not over.
    var (linkError, linked, linkNotes) = AddLinks(text, "bugs", id, patch);
    if (linkError is not null) return Results.Json(new { ok = false, error = linkError }, json, statusCode: 400);
    text = linked;

    var bugType = prefixType ?? (Md.GetFrontmatter(text, "type") ?? "bug").Trim();
    if (ApplyFields(ref text, "bugs", bugType, patch, creating: false) is { } fieldError)
        return Results.Json(new { ok = false, error = fieldError }, json, statusCode: 400);
    if (changes.Any(c => c.Field == "status") && EnterRuleProblem("bugs", bugType, text) is { } ruleError)
        return Results.Json(new { ok = false, error = ruleError }, json, statusCode: 400);

    text = RecordHistory.Append(text, actor, changes);
    text = Md.SetFrontmatter(text, "updated", Md.Now());

    // A STATUS CHANGE AND ITS MESSAGE. Close, reopen, hand to testing, back to
    // investigation and back to open each come with a message, shown in the
    // comment thread with a status tag (`status: testing -> closed` in the
    // header's note). Either the request carries the message, and it is written
    // here in the same write, or the actor commented moments ago
    // (`tagRecentComment`), and that comment becomes the message.
    //
    // FOR THE FUTURE: on a platform with a workflow engine, the engine should own
    // this — which transitions need a message, the five-minute window, and the
    // link between a transition and its message — and this bridge should only
    // store what it is told. Until then it lives here, at write time, as the
    // smallest thing that works: a note in a header the format already had.
    var statusChange = changes.FirstOrDefault(c => c.Field == "status");
    var statusNote = statusChange is null ? null : $"status: {statusChange.From} -> {statusChange.To}";
    // A comment with no move may still carry a note: a custom action tags its
    // comment ("blocked") the way a move tags its message.
    var commentNote = statusNote ?? (patch.TryGetValue("commentNote", out var cnv) && cnv.ValueKind == JsonValueKind.String
        && !string.IsNullOrWhiteSpace(cnv.GetString()) ? cnv.GetString()!.Trim() : null);
    if (patch.TryGetValue("comment", out var cv) && cv.ValueKind == JsonValueKind.String
        && !string.IsNullOrWhiteSpace(cv.GetString()))
        text = Md.AppendComment(text, actor, cv.GetString()!, commentNote);
    else if (statusNote is not null && patch.TryGetValue("tagRecentComment", out var tv) && tv.ValueKind == JsonValueKind.True)
        text = Md.TagRecentComment(text, actor, statusNote, DateTime.UtcNow).Text;
    // A flow's "Convert to another type" step (STORY-0077): every check above
    // has passed, the new record is written now, and the bug only after it — or
    // not at all, when the step deletes it: it goes to the trash as it stands.
    var (convError, converted, convDeletes, convText) = await ConvertFromPatch("bugs", id, text,
        (Md.GetFrontmatter(loaded, "status") ?? "").Trim(), bugType, patch, actor);
    if (convError is not null) return Results.Json(new { ok = false, error = convError }, json, statusCode: 400);
    text = convText;
    if (converted is not null && convDeletes)
    {
        // The rest of the action still happens: an "Add a link" step's comment
        // on the other record is written, as after any save. The answer has no
        // bug: it is in the trash now, and the page goes to the new record.
        var trashed = Md.SetFrontmatter(text, "converted_to", converted.Ref);
        if (await WriteOriginal(converted, () => TrashConverted(path, trashed)) is { } trashError)
            return Results.Json(new { ok = false, error = trashError }, json, statusCode: 500);
        hold.Dispose();     // before writing other records (Store.HoldRecord)
        await WriteLinkNotes(linkNotes, actor);
        return Results.Json(new { ok = true, deleted = true, converted = converted.Json }, json);
    }
    if (converted is not null) text = MarkConverted(text, converted, actor, null);
    async Task WriteBug()
    {
        if (bugRenameTo is not null)
        {
            // The new file, then the old one goes; a failure leaves it as it was.
            await RenameRecordFile(bugRenameTo, path, text, commit: !IsAutosave(patch), hold);
        }
        else
        {
            await Req.Store.WriteRecord(path, text, commit: !IsAutosave(patch), held: hold);
        }
    }
    // After a conversion, a bug that cannot be written takes the new record back.
    if (converted is null) await WriteBug();
    else if (await WriteOriginal(converted, WriteBug) is { } writeError)
        return Results.Json(new { ok = false, error = writeError }, json, statusCode: 500);
    hold.Dispose();     // before writing other records (Store.HoldRecord)
    await WriteLinkNotes(linkNotes, actor);
    return Results.Json(new { ok = true, bug = SentBug(LoadOne(Req.Store.BugsDir, id)), converted = converted?.Json }, json);
});

// Marking a duplicate is ONE act, not four requests a client can get half-way
// through: the link, the close, the history line, a comment saying what this was
// folded into, and a comment on the master saying what arrived. Named for the
// assertion it makes, not for copying anything.
//
// Two records are in play and the master may be of either kind, so every local
// below is named for its ROLE: `self` is the record being closed (the one this
// route is addressed to), `targetBug` / `targetItem` the resolved master. A bare
// `item` reads correctly whichever of the two the writer meant, which is exactly
// why it is not used.
app.MapPost("/api/bugs/{id:int}/duplicate-of", async (int id, HttpRequest req) =>
{
    var path = BugPath(Req.Store.BugsDir, id);        // `self`'s file — the only one the pipeline below writes
    if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);

    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var raw = (body.TryGetValue("target", out var tv) ? tv.ValueKind switch
    {
        JsonValueKind.String => tv.GetString() ?? "",
        JsonValueKind.Number => tv.TryGetInt32(out var tn) ? tn.ToString() : "",
        _ => "",
    } : "").Trim();
    // Accepted and never persisted: `actor` is only ever the actor column of a
    // history line. Same trust model the comment endpoints' `author` already has.
    var actor = body.TryGetValue("actor", out var av) && av.ValueKind == JsonValueKind.String
        ? CleanActor(av.GetString()) : "";
    if (actor.Length == 0) actor = Req.Store.Users.HumanAuthor;
    var note = body.TryGetValue("comment", out var cv) && cv.ValueKind == JsonValueKind.String
        ? (cv.GetString() ?? "").Trim() : "";

    if (raw.Length == 0) return Results.Json(new { ok = false, error = "target required" }, json, statusCode: 400);
    var r = Refs.Parse(raw, "bugs");        // the MASTER's ref, never self's
    if (!r.Ok) return Results.Json(new { ok = false, error = $"'{raw}' is not a record reference" }, json, statusCode: 400);
    if (r.Store == "bugs" && r.Id == id)
        return Results.Json(new { ok = false, error = "a bug cannot be a duplicate of itself" }, json, statusCode: 400);

    // Resolve the master before writing anything: the response owes the client a
    // title, and the FOUND record's type is what supplies the prefix, so a stale
    // `STORY-7` aimed at an epic is recorded as EPIC-0007 rather than preserved
    // as whatever somebody typed.
    string targetTitle, targetType, targetPath;
    if (r.Store == "bugs")
    {
        var targetBug = LoadOne(Req.Store.BugsDir, r.Id);
        if (targetBug is null) return Results.Json(new { ok = false, error = $"no bug #{r.Id} to point at" }, json, statusCode: 404);
        targetTitle = targetBug.Title;
        targetType = targetBug.Type;   // a bug type's own prefix, when it has one
        targetPath = BugPath(Req.Store.BugsDir, r.Id);
    }
    else
    {
        var targetItem = LoadBacklog(Req.Store.BacklogDir).FirstOrDefault(i => i.Id == r.Id);
        if (targetItem is null) return Results.Json(new { ok = false, error = $"no backlog item #{r.Id} to point at" }, json, statusCode: 404);
        targetTitle = targetItem.Title;
        targetType = targetItem.Type;
        targetPath = Path.Combine(Req.Store.BacklogDir, targetItem.FileName);
    }
    var token = $"duplicates {Refs.Format(r, "bugs", targetType)}";
    var targetDisplay = Refs.Display(r, targetType);
    // The type as Bug.Parse reads it: a file under a custom bug type's own
    // prefix with no (or an unknown) `type:` line is that type, not a bug.
    var selfRead = LoadOne(Req.Store.BugsDir, id)?.Type ?? "";
    var selfDisplay = Refs.Display(new RecordRef("bugs", id), selfRead);

    // No other save of this bug from the read to the write (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var text = await Store.ReadRecordText(path);
    // Merge rather than replace: the patch endpoint's array semantics are
    // full-replace, so the merge has to happen here or an existing link is lost.
    var links = Md.List(Md.GetFrontmatter(text, "links"));
    if (!links.Any(l => string.Equals(l.Trim(), token, StringComparison.OrdinalIgnoreCase))) links.Add(token);
    text = Md.SetFrontmatter(text, "links", Md.ListValue(links));

    // `assignee` is deliberately untouched: closing a duplicate is not a handback.
    // Where it ends is its type's to say (a role, STORY-0066): a bug type has no
    // `dropped`, so a duplicate goes to its `done` status — `closed`, for a built-in.
    var selfType = selfRead.Trim();
    var selfEntry = Req.Store.Project.RecordTypes().For("bugs", selfType.Length > 0 ? selfType : "bug");
    var ended = selfEntry.PutDown;
    if (DuplicateProblem("bugs", selfEntry.Name, ended) is { } dupError)
        return Results.Json(new { ok = false, error = dupError }, json, statusCode: 400);
    var was = (Md.GetFrontmatter(text, "status") ?? selfEntry.Start).Trim();
    if (was != ended)
    {
        text = Md.SetFrontmatter(text, "status", ended);
        text = RecordHistory.Append(text, actor, new[] { new FieldChange("status", was, ended) });
    }
    text = Md.SetFrontmatterAfter(text, "resolution", "duplicate", "status");     // STORY-0050: how it ended
    // AppendComment is LAST in any multi-step write: it appends at end of file and
    // bumps `updated`, and History must already be above the thread.
    text = Md.AppendComment(text, actor,
        note.Length > 0 ? note : $"Closed as a duplicate of {targetDisplay} — {targetTitle}.");
    await Req.Store.WriteRecord(path, text, held: hold);
    hold.Dispose();     // before writing the master (Store.HoldRecord)

    // A courtesy comment on the master, never a reverse link — only the authored
    // direction of a relationship is ever stored. The duplicate is written FIRST
    // on purpose: an interruption between the two leaves a correctly closed,
    // correctly linked duplicate and a master merely uninformed, rather than a
    // master announcing a merge that never happened.
    var targetNoted = false;
    try
    {
        await Req.Store.UpdateRecord(targetPath, t => Md.AppendComment(t, actor,
            $"{selfDisplay} was closed as a duplicate of this."));
        targetNoted = true;
    }
    catch (Exception ex) { app.Logger.LogWarning(ex, "could not note the duplicate on {Ref}", targetDisplay); }

    // The master comes back as store + id + ref + title rather than as a record:
    // it may be a Bug or a BacklogItem, and a polymorphic field is a shape the
    // client would have to sniff.
    return Results.Json(new
    {
        ok = true,
        bug = LoadOne(Req.Store.BugsDir, id),                 // `self`, re-read after the write
        target = new { store = r.Store, id = r.Id, @ref = targetDisplay, title = targetTitle },
        targetNoted,
    }, json);
});

app.MapPost("/api/bugs/{id:int}/comments", async (int id, HttpRequest req) =>
{
    var path = BugPath(Req.Store.BugsDir, id);
    if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var author = body.TryGetValue("author", out var a) ? a.GetString() : Req.Store.Users.HumanAuthor;
    var comment = body.TryGetValue("body", out var b) ? b.GetString() : "";
    if (string.IsNullOrWhiteSpace(comment)) return Results.Json(new { ok = false, error = "empty comment" }, json, statusCode: 400);

    // Read and written with no other save of the bug in between: two comments
    // at the same moment both stay (Store.UpdateRecord).
    await Req.Store.UpdateRecord(path, t => Md.AppendComment(t, author ?? Req.Store.Users.HumanAuthor, comment!));
    return Results.Json(new { ok = true, bug = SentBug(LoadOne(Req.Store.BugsDir, id)) }, json);
});

// Edit one comment's text. Addressed by its position in the thread (oldest first)
// AND the date and author the client saw there, so an edit can never land on a
// different comment after the file moved underneath the page. The header is left
// alone — who wrote it, when, and which status move it was the message for.
app.MapPost("/api/bugs/{id:int}/comments/{index:int}", async (int id, int index, HttpRequest req) =>
{
    var path = BugPath(Req.Store.BugsDir, id);
    if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    // No other save of the record from the read to the write (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var (text, error) = await EditCommentIn(path, index, req);
    if (text is null) return Results.Json(new { ok = false, error }, json, statusCode: 409);
    await Req.Store.WriteRecord(path, text, held: hold);
    return Results.Json(new { ok = true, bug = SentBug(LoadOne(Req.Store.BugsDir, id)) }, json);
});

// Delete a bug: the file moves to the store's trash, beside it rather than in it
// (see DELETE /api/backlog/{id} for why), so a mis-click is a file move away from
// undone even where the store is not in git. Links other records hold to it are
// left as they are and show as "(no such bug)" — rewriting somebody else's record
// is not part of deleting this one.
app.MapDelete("/api/bugs/{id:int}", async (int id) =>
{
    var path = BugPath(Req.Store.BugsDir, id);
    if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var trash = Path.Combine(Req.Store.ConfigDir, "trash");
    Directory.CreateDirectory(trash);
    // Not in the middle of a save of it (Store.HoldRecord): that save would
    // write the file again after the move, and the record would be back.
    using (await Req.Store.HoldRecord(path))
    {
        if (!File.Exists(path)) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
        Req.Store.Watcher.NoteDeletion(path);
        var to = Path.Combine(trash, $"{DateTime.Now:yyyyMMdd-HHmmss}-{Path.GetFileName(path)}");
        File.Move(path, to, overwrite: true);
    }
    app.Logger.LogInformation("BugDesk: deleted bug #{id} to {trash}", id, trash);
    return Results.Json(new { ok = true, deleted = id, trash }, json);
});

// Create a new bug. The ID is assigned automatically (above every id ever seen — see RecordIds.cs) — the client
// never supplies it. Returns the created bug (with its new id) so the UI can open it.
app.MapPost("/api/bugs", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    string Get(string k, string def = "") =>
        body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : def;

    var title = Get("title").Trim();
    if (string.IsNullOrWhiteSpace(title))
        return Results.Json(new { ok = false, error = "title required" }, json, statusCode: 400);
    // A bug's type is as lenient as it always was — any word is written — but
    // a retired type takes no new records (STORY-0067).
    if (Req.Store.Project.RecordTypes().CreateProblem("bugs", Get("type", "bug")) is { } retiredType)
        return Results.Json(new { ok = false, error = retiredType }, json, statusCode: 400);

    // Above every bug id this checkout has ever seen, not just the folder's — see RecordIds.cs.
    var nextId = RecordIds.NextFor("bugs", Req.Store.BugsDir, Path.Combine(Req.Store.ConfigDir, "trash"),
        LoadAll(Req.Store.BugsDir).Select(b => b.Id));
    var labels = body.TryGetValue("labels", out var lv) && lv.ValueKind == JsonValueKind.Array
        ? string.Join(", ", lv.EnumerateArray().Select(e => e.GetString()))
        : "";
    // Relationships can be set while filing, so a bug can be born "duplicates #52".
    var links = body.TryGetValue("links", out var kv) && kv.ValueKind == JsonValueKind.Array
        ? string.Join(", ", kv.EnumerateArray().Select(e => e.GetString()))
        : "";
    var description = Get("description").Trim();

    // A new bug starts where its type starts (its `start` role): `open`, for a built-in.
    var sb = new StringBuilder();
    sb.Append("---\n");
    sb.Append($"id: {nextId}\n");
    sb.Append($"title: \"{Md.Quote(title)}\"\n");
    sb.Append($"status: {Req.Store.Project.RecordTypes().StartOf("bugs", Get("type", "bug"))}\n");
    sb.Append($"severity: {Get("severity", "medium")}\n");
    sb.Append($"type: {Get("type", "bug")}\n");
    sb.Append($"subsystem: {Get("subsystem", "unsorted")}\n");
    sb.Append($"assignee: {Get("assignee", Req.Store.Users.HumanAuthor)}\n");
    // Who it goes BACK to. Set once here and never derived: "the human" is not a
    // stable answer in a project with a roster, and a handback that guesses hands
    // somebody else's bug to the wrong person.
    sb.Append($"reporter: {Get("reporter", Req.Store.Users.HumanAuthor)}\n");
    sb.Append($"labels: [{labels}]\n");
    sb.Append($"links: [{links}]\n");
    sb.Append($"created: {Md.Today()}\n");
    sb.Append($"updated: {Md.Now()}\n");
    sb.Append("---\n\n## Description\n\n");
    sb.Append(string.IsNullOrWhiteSpace(description) ? "_(no description provided)_" : description);
    sb.Append('\n');

    // Custom fields go after `links`, where a person would type them, and before
    // the dates that close every record's frontmatter.
    var created = sb.ToString();
    if (ApplyFields(ref created, "bugs", Get("type", "bug"), body, creating: true, anchor: "links") is { } fieldError)
        return Results.Json(new { ok = false, error = fieldError }, json, statusCode: 400);
    if (EnterRuleProblem("bugs", Get("type", "bug"), created) is { } ruleError)
        return Results.Json(new { ok = false, error = ruleError }, json, statusCode: 400);

    // Under its type's prefix: the shared one, or a custom type's own.
    await Req.Store.WriteRecord(BugPath(Req.Store.BugsDir, nextId, Get("type", "bug")), created);
    return Results.Json(new { ok = true, bug = SentBug(LoadOne(Req.Store.BugsDir, nextId)) }, json);
});

app.MapGet("/api/meta", () =>
{
    var all = LoadAll(Req.Store.BugsDir);
    return Results.Json(new
    {
        ok = true,
        count = all.Count,
        byStatus = all.GroupBy(b => b.Status).ToDictionary(g => g.Key, g => g.Count()),
        bySubsystem = all.GroupBy(b => b.Subsystem).ToDictionary(g => g.Key, g => g.Count()),
        byAssignee = all.GroupBy(b => b.Assignee).ToDictionary(g => g.Key, g => g.Count()),
        bySeverity = all.GroupBy(b => b.Severity).ToDictionary(g => g.Key, g => g.Count()),
    }, json);
});

// A backlog status is legal when the type has it in the record-type table: on
// its ladder, `dropped`, or one the project added to that type (RecordSchema).
// An unknown type has the story's statuses. ItemStatusProblem says why it is not.
bool ItemStatusAllowed(string type, string status) =>
    Req.Store.Project.RecordTypes().For("backlog", type).Allows(status);

// What a refused backlog status says. A built-in type is named by its name and
// its ladder, as it always was ("a story cannot be 'parked' — its lifecycle is
// draft → …"). A type of the project's own is named by its label, as the bug
// side names an incident, and lists every status it has — its lifecycle is
// its statuses, `dropped` included, and its name may be `follow_up` where the
// people reading this call it a follow-up (STORY-0070).
string ItemStatusProblem(string type, string status)
{
    if (Req.Store.Project.RecordTypes().Find("backlog", type) is { Custom: true } own)
        return $"{(Article(own.Word) == "an" ? "An" : "A")} {own.Word} cannot be '{status}' — its statuses are {string.Join(", ", own.Statuses.Select(s => s.Name))}";
    return $"{Article(type)} {type} cannot be '{status}' — its lifecycle is {string.Join(" → ", BacklogItem.LadderFor(type))}";
}

// ---- Backlog --------------------------------------------------------------
// Epics → stories → tasks in one id space. See BacklogItem.cs for the record
// shape and skills/backlog/SKILL.md for the workflow it serves.

app.MapGet("/api/backlog", () =>
    Results.Json(new { ok = true, items = BacklogSummaries(Req.Store.BacklogDir) }, json));

app.MapGet("/api/backlog/meta", () =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var phases = all.ToDictionary(i => i.Id, i => EffectivePhase(all, i));
    return Results.Json(new
    {
        ok = true,
        count = all.Count,
        byStatus = all.GroupBy(i => i.Status).ToDictionary(g => g.Key, g => g.Count()),
        byType = all.GroupBy(i => i.Type).ToDictionary(g => g.Key, g => g.Count()),
        byAssignee = all.Where(i => i.Assignee.Length > 0).GroupBy(i => i.Assignee).ToDictionary(g => g.Key, g => g.Count()),
        // Phases are the milestone axis the backlog page groups by, so the UI
        // needs the vocabulary even for phases whose epics are all done.
        phases = all.Select(i => phases[i.Id]).Where(p => p.Length > 0).Distinct().OrderBy(p => p).ToList(),
        // The lifecycle table, so the UI renders chevrons and transition
        // buttons from the server's definition instead of a second copy that
        // gets to disagree about which types skip `review`.
        ladders = Req.Store.Project.RecordTypes().Ladders("backlog"),
        statuses = BacklogItem.Statuses,
        types = Req.Store.Project.RecordTypes().Names("backlog"),
        prefixes = Req.Store.Project.RecordTypes().TypesOf("backlog").ToDictionary(t => t.Name, t => t.Prefix),
        // How much of the store has a target date at all. The dashboard leads
        // with the gap rather than the schedule: items nobody has dated are
        // invisible to every "what is due" question asked of them.
        dated = all.Count(i => i.Due.Length > 0),
        byPhase = all.Where(i => phases[i.Id].Length > 0).GroupBy(i => phases[i.Id]).ToDictionary(g => g.Key, g => g.Count()),
    }, json);
});

app.MapGet("/api/backlog/{id:int}", (int id) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    return Results.Json(new { ok = true, item = FullItem(all, item) }, json);
});

app.MapPost("/api/backlog", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    string Get(string k, string def = "") =>
        body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : def;
    List<string> GetList(string k) =>
        body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Select(e => e.GetString() ?? "").Where(s => s.Length > 0).ToList()
            : new();

    var title = Get("title").Trim();
    if (title.Length == 0)
        return Results.Json(new { ok = false, error = "title required" }, json, statusCode: 400);

    var type = Get("type", "story").ToLowerInvariant();
    if (!Req.Store.Project.RecordTypes().Has("backlog", type))
        return Results.Json(new { ok = false, error = $"type must be one of {string.Join(", ", Req.Store.Project.RecordTypes().Names("backlog"))}" }, json, statusCode: 400);
    if (Req.Store.Project.RecordTypes().CreateProblem("backlog", type) is { } retiredType)
        return Results.Json(new { ok = false, error = retiredType }, json, statusCode: 400);

    var all = LoadBacklog(Req.Store.BacklogDir);
    var parent = body.TryGetValue("parent", out var pv)
        ? (pv.ValueKind == JsonValueKind.Number ? pv.GetInt32() : BacklogItem.ParseRef(pv.GetString()))
        : 0;
    // A parent that does not exist would produce an item that renders nowhere in
    // the tree, so it is rejected rather than stored and quietly orphaned.
    if (parent > 0 && all.All(i => i.Id != parent))
        return Results.Json(new { ok = false, error = $"no backlog item #{parent} to parent this to" }, json, statusCode: 400);
    // A parent whose type names the children it takes says which (STORY-0082).
    if (parent > 0 && Req.Store.Project.RecordTypes().ChildProblem("backlog", all.First(i => i.Id == parent).Type, type) is { } notChild)
        return Results.Json(new { ok = false, error = notChild }, json, statusCode: 400);

    // Unless the request names one, a new item starts where its type starts: its
    // `start` role, which is `draft` for every built-in type.
    var status = Get("status", "");
    if (status.Length == 0) status = Req.Store.Project.RecordTypes().StartOf("backlog", type);
    if (!ItemStatusAllowed(type, status))
        return Results.Json(new { ok = false, error = ItemStatusProblem(type, status) }, json, statusCode: 400);

    var due = Get("due");
    if (!BacklogItem.IsValidDate(due))
        return Results.Json(new { ok = false, error = $"due must be YYYY-MM-DD (got '{due}')" }, json, statusCode: 400);

    var item = new BacklogItem
    {
        // One sequence across every prefix, above every id ever seen — see RecordIds.cs.
        Id = RecordIds.NextFor("backlog", Req.Store.BacklogDir, Path.Combine(Req.Store.ConfigDir, "trash"),
            all.Select(i => i.Id)),
        Type = type,
        Title = title,
        Status = status,
        Parent = parent,
        Phase = Get("phase"),
        Assignee = Get("assignee"),
        // Who is following this up. Defaults to whoever is running BugDesk —
        // in tracker mode that is the whole point of the record, and asking
        // "who are you filing this as" of a single-operator tool would be a
        // question with one possible answer.
        Reporter = Get("reporter", Req.Store.Users.HumanAuthor),
        Due = BacklogItem.NormalizeDate(due),
        Points = Get("points"),
        Subsystem = Get("subsystem", "unsorted"),
        Labels = GetList("labels"),
        Links = GetList("links"),
        Created = Md.Today(),
        Updated = Md.Now(),
        Description = Get("description"),
        Acceptance = Get("acceptance"),
    };
    var rendered = item.Render();
    if (ApplyFields(ref rendered, "backlog", type, body, creating: true, anchor: "links") is { } fieldError)
        return Results.Json(new { ok = false, error = fieldError }, json, statusCode: 400);
    if (EnterRuleProblem("backlog", type, rendered) is { } ruleError)
        return Results.Json(new { ok = false, error = ruleError }, json, statusCode: 400);
    await Req.Store.WriteRecord(Path.Combine(Req.Store.BacklogDir, item.FileName), rendered);

    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == item.Id)) }, json);
});

app.MapPost("/api/backlog/{id:int}", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var path = Path.Combine(Req.Store.BacklogDir, item.FileName);

    // The status the record had BEFORE this request. The retype clamp below can
    // move the status with no `status` key in the patch at all, and this is the
    // only value that makes such a move visible.
    var statusBefore = item.Status.Trim();
    var changes = new List<FieldChange>();

    var patch = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();

    // Who is making the change. NEVER written to frontmatter — it is only ever the
    // actor column of a history line — and it defaults to the human because this API
    // is the human's UI; an agent says so explicitly. An old client sending no
    // `actor` still works. Same trust model as the comment endpoints' `author`.
    var actor = patch.TryGetValue("actor", out var av) && av.ValueKind == JsonValueKind.String
        ? CleanActor(av.GetString()) : "";
    if (actor.Length == 0) actor = Req.Store.Users.HumanAuthor;

    // A save that converts reads and writes the item with conversions held off
    // (HoldConvertGate): another conversion that got there first has left its
    // `converted_to` in the file read below, and this one is refused.
    using var gate = await HoldConvertGate(PatchKey(patch, "convert") is not null);
    // No other save of this record from the read to the write: a comment or a
    // move saved at the same moment would otherwise be written over (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var text = await Store.ReadRecordText(path);
    var loaded = text;      // as on disk: SetResolution tells a re-sent word from a moved one
    if (StaleAgainst(text, patch) is { } stale)
        return Results.Json(new { ok = false, conflict = true, error = stale }, json, statusCode: 409);
    string? retype = null;      // set when the patch changes the item's type
    string? newStatus = null;   // set when the patch changes the status

    foreach (var (k, v) in patch)
    {
        var key = k.ToLowerInvariant();
        var str = v.ValueKind == JsonValueKind.String ? v.GetString()! : v.ToString();
        switch (key)
        {
            case "status":
            {
                // Against the type this patch LEAVES the item with, not the one
                // it had: a single request may legitimately carry both
                // `{type: task, status: in-progress}`.
                var forType = retype ?? item.Type;
                // A status the type no longer walks (STORY-0073) that the item
                // already holds is kept as it is: the page re-sends the status
                // on every save, and nothing rewrites a record. Moving INTO one
                // is refused like any status the type lacks. "Already" is by the
                // type the item ENDS with, so a patch that re-sends its unchanged
                // type ahead of the status keeps it too, whatever the key order.
                var keeps = forType == item.Type && str == item.Status
                    && Req.Store.Project.RecordTypes().For("backlog", forType).Removed.Contains(str);
                if (!keeps && !ItemStatusAllowed(forType, str))
                    return Results.Json(new { ok = false, error = ItemStatusProblem(forType, str) }, json, statusCode: 400);
                // Read off the text we are about to change: a save that re-sends the
                // status it already had is not a transition and writes no line.
                var wasStatus = (Md.GetFrontmatter(text, "status") ?? "").Trim();
                if (wasStatus != str.Trim()) changes.Add(new FieldChange("status", wasStatus, str.Trim()));
                text = Md.SetFrontmatter(text, "status", str);
                newStatus = str;
                break;
            }
            case "phase" or "assignee" or "reporter" or "points" or "subsystem" or "title":
            {
                var was = (Md.GetFrontmatter(text, key) ?? "").Trim();
                if (RecordHistory.Tracked(key) && was != str.Trim() && !IsDefaultFill(key, was, str.Trim()))
                    changes.Add(new FieldChange(key, was, str.Trim()));
                // `reporter` is anchored after `assignee` the same way the bug
                // handler anchors it, because that is where Render() puts it. A
                // plain SetFrontmatter would insert an absent key just before the
                // closing `---`, so the same field would sit in two different
                // places depending on whether the record was created by the API
                // or backfilled by a patch.
                text = key == "reporter"
                    ? Md.SetFrontmatterAfter(text, "reporter", str.Trim(), "assignee")
                    : Md.SetFrontmatter(text, key, key == "title" ? $"\"{Md.Quote(str)}\"" : str);
                break;
            }
            case "due":
            {
                // Rejected rather than silently dropped: a target date the user
                // typed and the tracker quietly discarded is the one edit whose
                // failure they would never notice.
                if (!BacklogItem.IsValidDate(str))
                    return Results.Json(new { ok = false, error = $"due must be YYYY-MM-DD (got '{str}')" }, json, statusCode: 400);
                text = Md.SetFrontmatter(text, "due", BacklogItem.NormalizeDate(str));
                break;
            }
            case "type":
            {
                // The `type:` line is what the record is (BacklogItem.Parse), and
                // the FILE NAME's prefix says it too. Rename the file below, so
                // the two never disagree: a STORY- file holding a task reads
                // correctly, but every person and tool scanning the folder by
                // prefix would be misled by it.
                var next = str.Trim().ToLowerInvariant();
                if (!Req.Store.Project.RecordTypes().Has("backlog", next))
                    return Results.Json(new { ok = false, error = $"type must be one of {string.Join(", ", Req.Store.Project.RecordTypes().Names("backlog"))}" }, json, statusCode: 400);
                // Retyping INTO a retired type makes one more of it, which is what
                // retiring stops (STORY-0067). A record already of the type keeps
                // it, and the edit mask re-sends it on every save.
                if (next != item.Type && Req.Store.Project.RecordTypes().CreateProblem("backlog", next) is { } retiredType)
                    return Results.Json(new { ok = false, error = retiredType }, json, statusCode: 400);
                text = Md.SetFrontmatter(text, "type", next);
                retype = next;
                break;
            }
            case "parent":
            {
                var target = v.ValueKind == JsonValueKind.Number ? v.GetInt32() : BacklogItem.ParseRef(str);
                if (target == id)
                    return Results.Json(new { ok = false, error = "an item cannot be its own parent" }, json, statusCode: 400);
                if (target > 0 && all.All(i => i.Id != target))
                    return Results.Json(new { ok = false, error = $"no backlog item #{target}" }, json, statusCode: 400);
                // Walking UP from the proposed parent is what catches a cycle:
                // re-parenting an epic under its own grandchild is otherwise a
                // perfectly valid-looking single edit that makes the tree
                // unrenderable and the "all descendants" walk non-terminating.
                if (target > 0 && Ancestors(all, target).Contains(id))
                    return Results.Json(new { ok = false, error = $"#{target} is already below #{id} — that would make a cycle" }, json, statusCode: 400);
                text = Md.SetFrontmatter(text, "parent", target > 0 ? target.ToString() : "");
                break;
            }
            case "labels" or "links" when v.ValueKind == JsonValueKind.Array:
                text = Md.SetFrontmatter(text, key, Md.ListValue(v.EnumerateArray().Select(e => e.GetString() ?? "")));
                break;
            case "description":
                text = Md.SetSection(text, "## Description", str);
                break;
            // Refinement is mostly the act of writing these, so they are
            // patchable from the UI the way frontmatter is.
            case "acceptance":
                text = Md.SetSection(text, "## Acceptance criteria", str);
                break;
        }
    }

    // Where the patch leaves the item must be a place its type may sit
    // (STORY-0082) — checked only when the patch moves or retypes it, so a
    // record already under a parent that no longer takes it still saves.
    {
        var finalParent = BacklogItem.ParseRef(Md.GetFrontmatter(text, "parent"));
        var finalType = retype ?? item.Type;
        if (finalParent > 0 && (finalParent != item.Parent || finalType != item.Type)
            && all.FirstOrDefault(i => i.Id == finalParent) is { } host
            && Req.Store.Project.RecordTypes().ChildProblem("backlog", host.Type, finalType) is { } notChild)
            return Results.Json(new { ok = false, error = notChild }, json, statusCode: 400);
    }

    // After the loop, so a `links` array in the same patch is merged into, not over.
    var (linkError, linked, linkNotes) = AddLinks(text, "backlog", id, patch);
    if (linkError is not null) return Results.Json(new { ok = false, error = linkError }, json, statusCode: 400);
    text = linked;

    // A retype can strand the item on a status its new ladder does not have —
    // a story in `review` demoted to a task. Clamp AFTER the loop: JSON object
    // keys have no order, so "did the status also change" is only answerable
    // once every key has been applied.
    // Where it lands is mapped by what the status MEANS (STORY-0071): its role,
    // then for a built-in status down the canonical order, then its category,
    // else the new type's start — unless the client chose (`statusMap`), which a
    // page does when nothing matched and the start would be a guess.
    if (retype is not null && retype != item.Type)
    {
        var effective = newStatus ?? item.Status;
        var to = Req.Store.Project.RecordTypes().For("backlog", retype);
        var (mapError, chosen) = to.Allows(effective) ? (null, null) : StatusMapChoice(patch, effective, to);
        if (mapError is not null) return Results.Json(new { ok = false, error = mapError }, json, statusCode: 400);
        var clamped = chosen ?? BacklogItem.ClampStatus(retype, effective, item.Type);
        if (clamped != effective) text = Md.SetFrontmatter(text, "status", clamped);
    }

    // The clamp can move the status on its own: a patch of {type:'task'} alone on a
    // story in `review` demotes it to `in-progress` with no `status` key anywhere in
    // the request. Comparing against the record AS LOADED is the only way to see
    // that — the one status change a reader cannot explain from the frontmatter is
    // exactly the one an audit trail must not omit. Reconcile by comparison, never
    // by patching an entry that may not exist.
    var finalStatus = (Md.GetFrontmatter(text, "status") ?? "").Trim();
    var si = changes.FindIndex(c => c.Field == "status");
    if (finalStatus != statusBefore)
    {
        if (si >= 0) changes[si] = changes[si] with { To = finalStatus };
        else changes.Add(new FieldChange("status", statusBefore, finalStatus));
    }
    else if (si >= 0) changes.RemoveAt(si);      // clamped straight back: nothing happened

    // The resolution after the status and the clamp, so it is checked against
    // where this patch leaves the item, in the type it leaves it (STORY-0064).
    if (PatchKey(patch, "resolution") is { ValueKind: JsonValueKind.String } resv)
    {
        var (resError, withRes) = SetResolution(loaded, text, resv.GetString() ?? "", "backlog", retype ?? item.Type);
        if (resError is not null) return Results.Json(new { ok = false, error = resError }, json, statusCode: 400);
        text = withRes;
    }

    if (ApplyFields(ref text, "backlog", retype ?? item.Type, patch, creating: false) is { } fieldError)
        return Results.Json(new { ok = false, error = fieldError }, json, statusCode: 400);
    if ((Md.GetFrontmatter(text, "status") ?? "").Trim() != statusBefore
        && EnterRuleProblem("backlog", retype ?? item.Type, text) is { } ruleError)
        return Results.Json(new { ok = false, error = ruleError }, json, statusCode: 400);

    // A move's message, or a flow's comment, written in the SAME save as the
    // move — as on a bug — so a configured move is one write, all or nothing.
    if (patch.TryGetValue("comment", out var icv) && icv.ValueKind == JsonValueKind.String
        && !string.IsNullOrWhiteSpace(icv.GetString()))
    {
        var moved = (Md.GetFrontmatter(text, "status") ?? "").Trim();
        var note = moved != statusBefore ? $"status: {statusBefore} -> {moved}"
            : patch.TryGetValue("commentNote", out var inv) && inv.ValueKind == JsonValueKind.String ? inv.GetString()?.Trim() : null;
        text = Md.AppendComment(text, actor, icv.GetString()!, string.IsNullOrWhiteSpace(note) ? null : note);
    }

    // Before the retype branch below, so the same `text` is what gets written to
    // whichever path the record ends up at.
    text = RecordHistory.Append(text, actor, changes);
    text = Md.SetFrontmatter(text, "updated", Md.Now());

    // A flow's "Convert to another type" step (STORY-0077), as on a bug: the
    // new record first, then this item — or the trash, when the step deletes it.
    var (convError, converted, convDeletes, convText) = await ConvertFromPatch("backlog", id, text, statusBefore,
        retype ?? item.Type, patch, actor);
    if (convError is not null) return Results.Json(new { ok = false, error = convError }, json, statusCode: 400);
    text = convText;
    if (converted is not null && convDeletes)
    {
        // As on a bug: the link's comment on the other record is still written,
        // and the answer has no item — it is in the trash now.
        var trashed = Md.SetFrontmatter(text, "converted_to", converted.Ref);
        if (await WriteOriginal(converted, () => TrashConverted(path, trashed)) is { } trashError)
            return Results.Json(new { ok = false, error = trashError }, json, statusCode: 500);
        hold.Dispose();     // before writing other records (Store.HoldRecord)
        await WriteLinkNotes(linkNotes, actor);
        return Results.Json(new { ok = true, deleted = true, converted = converted.Json }, json);
    }
    if (converted is not null) text = MarkConverted(text, converted, actor, null);

    // Whether the FILE must move is the file's own prefix's question, not the
    // record's: the `type:` line wins over the prefix (BacklogItem.Parse), so a
    // hand-edited STORY- file saying `type: task` reads as a task, and setting
    // it back to story changes the type but must not "rename" STORY-0004.md
    // onto itself — writing the new file and deleting the old one would then
    // delete the record. A file under an earlier prefix of the same type stays
    // where it is, as a prefix change never renames a file. The name compare
    // ignores case: on Windows a story-0004.md IS STORY-0004.md, and anywhere
    // else leaving its case alone loses nothing.
    var renameTo = retype is null ? null
        : Path.Combine(Req.Store.BacklogDir, Numbering.Current.FileName("backlog", retype, id));
    async Task WriteItem()
    {
        if (renameTo is not null
            && (retype != item.Type || (BacklogItem.PrefixType(item.FileName) is { } fileType && fileType != retype))
            && !string.Equals(Path.GetFileName(renameTo), Path.GetFileName(path), StringComparison.OrdinalIgnoreCase))
        {
            // Write the NEW file first, then drop the old one: an interruption
            // between the two leaves the record duplicated (visible, fixable by
            // hand) rather than deleted (gone); a failed delete takes the new
            // file back. The rename is one commit.
            await RenameRecordFile(renameTo, path, text, commit: !IsAutosave(patch), hold);
        }
        else
        {
            await Req.Store.WriteRecord(path, text, commit: !IsAutosave(patch), held: hold);
        }
    }
    // After a conversion, an item that cannot be written takes the new record back.
    if (converted is null) await WriteItem();
    else if (await WriteOriginal(converted, WriteItem) is { } writeError)
        return Results.Json(new { ok = false, error = writeError }, json, statusCode: 500);
    hold.Dispose();     // before writing other records (Store.HoldRecord)
    await WriteLinkNotes(linkNotes, actor);

    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)), converted = converted?.Json }, json);
});

// Acceptance criteria as a real checklist. One line at a time, addressed by
// its position among the section's checkboxes, so ticking a box rewrites that
// box and nothing else — the section is hand-authored markdown and may carry
// context the UI never parsed.
app.MapPost("/api/backlog/{id:int}/criteria", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var path = Path.Combine(Req.Store.BacklogDir, item.FileName);

    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var op = body.TryGetValue("op", out var o) ? (o.GetString() ?? "").ToLowerInvariant() : "";
    var index = body.TryGetValue("index", out var ix) && ix.ValueKind == JsonValueKind.Number ? ix.GetInt32() : -1;
    var value = body.TryGetValue("value", out var v)
        ? (v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : v.ToString())
        : "";

    if (op is not ("toggle" or "edit" or "remove" or "add"))
        return Results.Json(new { ok = false, error = "op must be toggle, edit, remove or add" }, json, statusCode: 400);
    if (op is "add" or "edit" && value.Trim().Length == 0)
        return Results.Json(new { ok = false, error = "a criterion needs some text" }, json, statusCode: 400);

    // No other save of the item from the read to the write (Store.HoldRecord).
    using (var hold = await Req.Store.HoldRecord(path))
    {
        var text = await Store.ReadRecordText(path);
        // The section is created on demand: an item that has never been refined has
        // no "## Acceptance criteria" heading, and adding the first criterion is
        // exactly how it acquires one.
        if (op == "add" && !text.Contains("## Acceptance criteria", StringComparison.OrdinalIgnoreCase))
            text = Md.SetSection(text, "## Acceptance criteria", "");

        var next = Md.EditChecklist(text, "## Acceptance criteria", op, index, value);
        if (next is null)
            return Results.Json(new { ok = false, error = $"no criterion at position {index}" }, json, statusCode: 400);

        await Req.Store.WriteRecord(path, Md.SetFrontmatter(next, "updated", Md.Now()), held: hold);
    }

    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// ---- Deleting a record -----------------------------------------------------
// The one destructive operation in the API, and the only one that needs an
// answer about what happens to what was underneath it.
//
// `children=cascade` deletes the whole subtree; `children=promote` keeps the
// descendants and hands them the deleted item's own parent, so the tree closes
// over the gap instead of scattering. Called with neither on an item that HAS
// descendants, it refuses and reports the count — that is a decision the caller
// has to make, and guessing either way loses somebody's work or leaves a mess.
//
// NOTHING IS UNLINKED. The file moves to a `trash/` folder in BugDesk's own
// config directory — never inside the store, which the watcher is pointed at. A bug store
// lives in a git repo and a delete there is one `git checkout` from coming back,
// but a TRACKER's store deliberately lives outside any repo (see
// ResolveTrackerBase), so an unlink there is final — and this is a personal
// follow-up list where a mis-click costs a project with everything under it.
app.MapDelete("/api/backlog/{id:int}", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);

    var kids = Descendants(all, id);
    var howChildren = (req.Query["children"].ToString() ?? "").Trim().ToLowerInvariant();
    if (kids.Count > 0 && howChildren is not ("cascade" or "promote"))
    {
        return Results.Json(new
        {
            ok = false,
            error = $"#{id} has {kids.Count} item{(kids.Count == 1 ? "" : "s")} under it — "
                  + "pass children=cascade to delete them too, or children=promote to keep them",
            descendants = kids.Count,
            children = all.Count(i => i.Parent == id),
        }, json, statusCode: 409);
    }

    // BESIDE the store, never inside it: the watcher is pointed at the store
    // directory, so a file moved into a `.trash/` within it reads as a brand-new
    // record — our own delete would announce itself to every open browser as an
    // arrival. It also keeps out of git, in both modes: in a repo the config
    // directory is already self-ignoring, and a tracker is not in a repo at all.
    var trash = Path.Combine(Req.Store.ConfigDir, "trash");
    Directory.CreateDirectory(trash);
    var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");

    var doomed = new List<BacklogItem> { item };
    if (howChildren == "cascade") doomed.AddRange(kids.Select(k => all.First(i => i.Id == k)));

    var promoted = new List<int>();
    if (howChildren == "promote")
    {
        // Direct children only: everything deeper keeps the parent it has, and
        // the subtree travels with the child rather than being flattened.
        foreach (var child in all.Where(i => i.Parent == id))
        {
            var path = Path.Combine(Req.Store.BacklogDir, child.FileName);
            await Req.Store.UpdateRecord(path, t => Md.SetFrontmatter(
                Md.SetFrontmatter(t, "parent", item.Parent > 0 ? item.Parent.ToString() : ""), "updated", Md.Now()));
            promoted.Add(child.Id);
        }
    }

    foreach (var doom in doomed)
    {
        var from = Path.Combine(Req.Store.BacklogDir, doom.FileName);
        if (!File.Exists(from)) continue;
        // Not in the middle of a save of it (Store.HoldRecord), one record at
        // a time: holding one while waiting for the next could wait for ever.
        using (await Req.Store.HoldRecord(from))
        {
            if (!File.Exists(from)) continue;
            Req.Store.Watcher.NoteDeletion(from);
            File.Move(from, Path.Combine(trash, $"{stamp}-{doom.FileName}"), overwrite: true);
        }
    }

    app.Logger.LogInformation("BugDesk: deleted {n} record(s) to {trash}", doomed.Count, trash);
    return Results.Json(new
    {
        ok = true,
        deleted = doomed.Select(d => d.Id).ToList(),
        promoted,
        trash,
    }, json);
});

app.MapPost("/api/backlog/{id:int}/comments", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var path = Path.Combine(Req.Store.BacklogDir, item.FileName);

    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var author = body.TryGetValue("author", out var a) ? a.GetString() : Req.Store.Users.HumanAuthor;
    var comment = body.TryGetValue("body", out var b) ? b.GetString() : "";
    if (string.IsNullOrWhiteSpace(comment)) return Results.Json(new { ok = false, error = "empty comment" }, json, statusCode: 400);

    // Read and written with no other save of the item in between: two comments
    // at the same moment both stay (Store.UpdateRecord).
    await Req.Store.UpdateRecord(path, t => Md.AppendComment(t, author ?? Req.Store.Users.HumanAuthor, comment!));

    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// The backlog half of editing a comment — same contract as the bug endpoint.
app.MapPost("/api/backlog/{id:int}/comments/{index:int}", async (int id, int index, HttpRequest req) =>
{
    var item = LoadBacklog(Req.Store.BacklogDir).FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var path = Path.Combine(Req.Store.BacklogDir, item.FileName);
    // No other save of the record from the read to the write (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var (text, error) = await EditCommentIn(path, index, req);
    if (text is null) return Results.Json(new { ok = false, error }, json, statusCode: 409);
    await Req.Store.WriteRecord(path, text, held: hold);
    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// The backlog half of the duplicate-of act. Same shape as the bug endpoint, with
// two differences that matter: the terminal status is `dropped` — the only one
// every backlog type's ladder admits, and the only one that does not claim the
// work was finished — and BOTH records here may be BacklogItems, which is why
// `self` (the record being dropped) and `targetItem` (the resolved master) never
// share a name.
app.MapPost("/api/backlog/{id:int}/duplicate-of", async (int id, HttpRequest req) =>
{
    var self = LoadBacklog(Req.Store.BacklogDir).FirstOrDefault(i => i.Id == id);
    if (self is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    // A type with no lifecycle of its own (an Allocation, STORY-0083) is in no
    // workflow: it has one status and is never put down as a duplicate.
    if (Req.Store.Project.RecordTypes().Find("backlog", self.Type) is { Lifecycle: false } noLife)
        return Results.Json(new { ok = false, error = $"{noLife.Label} has no lifecycle of its own: it cannot be marked a duplicate" }, json, statusCode: 400);
    var path = Path.Combine(Req.Store.BacklogDir, self.FileName);

    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var raw = (body.TryGetValue("target", out var tv) ? tv.ValueKind switch
    {
        JsonValueKind.String => tv.GetString() ?? "",
        JsonValueKind.Number => tv.TryGetInt32(out var tn) ? tn.ToString() : "",
        _ => "",
    } : "").Trim();
    // Accepted and never persisted: `actor` is only ever the actor column of a
    // history line. Same trust model the comment endpoints' `author` already has.
    var actor = body.TryGetValue("actor", out var av) && av.ValueKind == JsonValueKind.String
        ? CleanActor(av.GetString()) : "";
    if (actor.Length == 0) actor = Req.Store.Users.HumanAuthor;
    var note = body.TryGetValue("comment", out var cv) && cv.ValueKind == JsonValueKind.String
        ? (cv.GetString() ?? "").Trim() : "";

    if (raw.Length == 0) return Results.Json(new { ok = false, error = "target required" }, json, statusCode: 400);
    var r = Refs.Parse(raw, "backlog");     // the MASTER's ref, never self's
    if (!r.Ok) return Results.Json(new { ok = false, error = $"'{raw}' is not a record reference" }, json, statusCode: 400);
    if (r.Store == "backlog" && r.Id == id)
        return Results.Json(new { ok = false, error = "an item cannot be a duplicate of itself" }, json, statusCode: 400);

    // An item may be a duplicate of a bug, so the master is resolved out of either
    // store, and the FOUND record's type is what supplies the prefix.
    string targetTitle, targetType, targetPath;
    if (r.Store == "bugs")
    {
        var targetBug = LoadOne(Req.Store.BugsDir, r.Id);
        if (targetBug is null) return Results.Json(new { ok = false, error = $"no bug #{r.Id} to point at" }, json, statusCode: 404);
        targetTitle = targetBug.Title;
        targetType = targetBug.Type;   // a bug type's own prefix, when it has one
        targetPath = BugPath(Req.Store.BugsDir, r.Id);
    }
    else
    {
        var targetItem = LoadBacklog(Req.Store.BacklogDir).FirstOrDefault(i => i.Id == r.Id);
        if (targetItem is null) return Results.Json(new { ok = false, error = $"no backlog item #{r.Id} to point at" }, json, statusCode: 404);
        targetTitle = targetItem.Title;
        targetType = targetItem.Type;
        targetPath = Path.Combine(Req.Store.BacklogDir, targetItem.FileName);
    }
    var token = $"duplicates {Refs.Format(r, "backlog", targetType)}";
    var targetDisplay = Refs.Display(r, targetType);
    // self.Type, because this string names `self` in the MASTER's comment.
    var selfDisplay = Refs.Display(new RecordRef("backlog", id), self.Type);

    // No other save of this item from the read to the write (Store.HoldRecord).
    using var hold = await Req.Store.HoldRecord(path);
    var text = await Store.ReadRecordText(path);
    // Merge rather than replace: the patch endpoint's array semantics are
    // full-replace, so the merge has to happen here or an existing link is lost.
    var links = Md.List(Md.GetFrontmatter(text, "links"));
    if (!links.Any(l => string.Equals(l.Trim(), token, StringComparison.OrdinalIgnoreCase))) links.Add(token);
    text = Md.SetFrontmatter(text, "links", Md.ListValue(links));

    // `assignee` is deliberately untouched: dropping a duplicate is not a handback.
    // The type's `dropped` status (a role, STORY-0066), else its `done` one.
    var ended = Req.Store.Project.RecordTypes().For("backlog", self.Type).PutDown;
    if (DuplicateProblem("backlog", self.Type, ended) is { } dupError)
        return Results.Json(new { ok = false, error = dupError }, json, statusCode: 400);
    var was = (Md.GetFrontmatter(text, "status") ?? "").Trim();
    if (was != ended)
    {
        text = Md.SetFrontmatter(text, "status", ended);
        text = RecordHistory.Append(text, actor, new[] { new FieldChange("status", was, ended) });
    }
    text = Md.SetFrontmatterAfter(text, "resolution", "duplicate", "status");     // STORY-0050: how it ended
    // AppendComment is LAST in any multi-step write: it appends at end of file and
    // bumps `updated`, and History must already be above the thread.
    text = Md.AppendComment(text, actor,
        note.Length > 0 ? note : $"Dropped as a duplicate of {targetDisplay} — {targetTitle}.");
    await Req.Store.WriteRecord(path, text, held: hold);
    hold.Dispose();     // before writing the master (Store.HoldRecord)

    // A courtesy comment on the master, never a reverse link. The duplicate is
    // written FIRST on purpose: an interruption between the two leaves a correctly
    // dropped, correctly linked duplicate and a master merely uninformed, rather
    // than a master announcing a merge that never happened.
    var targetNoted = false;
    try
    {
        await Req.Store.UpdateRecord(targetPath, t => Md.AppendComment(t, actor,
            $"{selfDisplay} was dropped as a duplicate of this."));
        targetNoted = true;
    }
    catch (Exception ex) { app.Logger.LogWarning(ex, "could not note the duplicate on {Ref}", targetDisplay); }

    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new
    {
        ok = true,
        item = FullItem(reloaded, reloaded.First(i => i.Id == id)),   // `self`, re-read after the write
        target = new { store = r.Store, id = r.Id, @ref = targetDisplay, title = targetTitle },
        targetNoted,
    }, json);
});

// ---- Search ----------------------------------------------------------------
// FULLTEXT, across BOTH stores, over what is actually IN the files — the title
// and the reference, yes, but also the description, the acceptance criteria and
// every comment. That is the difference between a search and a title filter:
// the thing you remember about a bug three weeks later is usually a phrase
// somebody wrote in a comment, not its summary line.
//
// Server-side because the browser does not have the bodies. The list endpoints
// return summaries — deliberately, they feed tables — so a client-side search
// can only ever match the columns. Here the records are already parsed.
//
// Small-store assumptions, stated so nobody is surprised later: every record is
// read and scanned on every query. A store is a few hundred markdown files a
// human triages by hand; when that stops being true this wants an index, and
// the endpoint is the place to put one.
app.MapGet("/api/search", (string? q, int? limit) =>
{
    var terms = (q ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(t => t.ToLowerInvariant()).ToArray();
    if (terms.Length == 0)
        return Results.Json(new { ok = true, query = q ?? "", count = 0, results = Array.Empty<object>() }, json);

    var take = Math.Clamp(limit ?? 40, 1, 1000);
    var hits = new List<SearchHit>();

    // "#42" is bug 42 and "#STORY-0007" is that item: ONE record, not every
    // record whose text happens to contain the digits. A bare number means a
    // bug here whichever page you search from, because that is how a bug is
    // named everywhere in the UI. Anything after "#" that is not a reference
    // ("#todo") is searched as ordinary text.
    var trimmed = (q ?? "").Trim();
    var exact = trimmed.StartsWith('#') ? Refs.Parse(trimmed[1..], "bugs") : default;

    void Consider(SearchDoc doc)
    {
        if (exact.Ok)
        {
            if (doc.Store == exact.Store && doc.Id == exact.Id)
                hits.Add(new SearchHit(doc, 0, "reference", Snippet(doc.Title, doc.Ref)));
            return;
        }
        if (Match(doc, terms) is { } hit) hits.Add(hit);
    }

    foreach (var bug in LoadAll(Req.Store.BugsDir))
    {
        Consider(new SearchDoc(
            Store: "bugs", Id: bug.Id, Ref: Numbering.Current.Format("bugs", bug.Type, bug.Id), Type: bug.Type,
            Title: bug.Title, Status: bug.Status, Assignee: bug.Assignee, Updated: bug.Updated,
            Description: bug.Description,
            Extra: string.Join(' ', bug.Labels.Concat(new[] { bug.Subsystem, bug.Severity }).Concat(bug.Fields.Values)),
            Comments: bug.Comments));
    }

    var all = LoadBacklog(Req.Store.BacklogDir);
    foreach (var item in all)
    {
        Consider(new SearchDoc(
            Store: "backlog", Id: item.Id, Ref: Numbering.Current.Format("backlog", item.Type, item.Id),
            Type: item.Type, Title: item.Title, Status: item.Status, Assignee: item.Assignee,
            Updated: item.Updated, Description: item.Description,
            Extra: string.Join(' ', item.Labels.Concat(new[] { item.Subsystem, item.Phase, item.Points, item.Acceptance }).Concat(item.Fields.Values)),
            Comments: item.Comments));
    }

    // Best field first, then most recently touched — what you were working on
    // is what you are most likely looking for.
    //
    // Each hit says what its type is CALLED and which glyph it wears, from
    // this store's record-type table (EPIC-0063, STORY-0068), and whether it
    // is a type of the project's own: the search page's Type column reads
    // "Question", not "question", and a Question in the dropdown wears its
    // own icon. The table is this
    // copy's, so the tracker's hits (asked of /t/api) carry the tracker's
    // words. A type the table does not know keeps its own name and no icon.
    // `customStatus` says the status is not one of the store's built-in
    // vocabulary: the UI shows the labels only for a type of the project's own
    // or a status of the project's own, so an unconfigured project's results
    // read exactly as they did ("task", "in-progress"). A built-in type or
    // status the project RELABELLED (STORY-0073: Chore called Maintenance, its
    // `investigation` Doing) says so with `typeRelabelled` / `statusRelabelled`
    // — its label differs from the seed's — and is shown by that label too, as
    // every list and picker shows it.
    var types = RecordTypes.Current;
    var seed = RecordTypes.Seed;
    var results = hits
        .OrderBy(h => h.Rank)
        .ThenByDescending(h => h.Doc.Updated, StringComparer.Ordinal)
        .Take(take)
        .Select(h =>
        {
            var entry = types.Find(h.Doc.Store, h.Doc.Type);
            var seedEntry = entry?.Custom == true ? null : seed.Find(h.Doc.Store, h.Doc.Type);
            var statusLabel = types.For(h.Doc.Store, h.Doc.Type).Known(h.Doc.Status)?.Label ?? h.Doc.Status;
            var seedStatus = seedEntry?.Known(h.Doc.Status);
            return new
            {
                store = h.Doc.Store, id = h.Doc.Id, @ref = h.Doc.Ref, type = h.Doc.Type,
                typeLabel = entry?.Label ?? h.Doc.Type, typeIcon = entry?.Icon ?? "", custom = entry?.Custom == true,
                title = h.Doc.Title, status = h.Doc.Status,
                typeRelabelled = entry is not null && seedEntry is not null && entry.Label != seedEntry.Label,
                statusLabel,
                customStatus = !RecordTypes.BuiltinStatuses(h.Doc.Store).Any(s => s.Name == h.Doc.Status),
                statusRelabelled = seedStatus is not null && statusLabel != seedStatus.Label,
                assignee = h.Doc.Assignee,
                updated = h.Doc.Updated, where = h.Where, snippet = h.Snippet,
            };
        })
        .ToList();

    return Results.Json(new { ok = true, query = q, count = hits.Count, results }, json);
});

// ---- Identity -------------------------------------------------------------
// The client fetches this once, before it renders anything, so every "who is
// posting this comment" / "on me" / "on the agent" default reflects the
// configured names instead of a hardcoded pair. `configured: false` is what
// triggers the first-run name prompt. See ui/index.html.
// The payload both config endpoints answer with: who you are, the store this
// page is on, and the projects and tracker around it.
object ConfigPayload(Store s, string? slug = null) => new
{
    ok = true,
    // Which app this page is. The UI reads it before it evaluates a single page
    // module (see ui/index.html) because the taxonomy — which top-nav chips
    // exist, and what they are called — is built at module load.
    mode = s.IsTracker ? "tracker" : "bugs",
    // Which APP this is — decided by how the server was STARTED, never by the
    // page: `--tracker` is TicketDesk, everything else is BugDesk, including
    // the tracker's own page (/t/) inside a BugDesk.
    app = mode == "tracker" ? "ticketdesk" : "bugdesk",
    // The build's version and commit, for the About dialog: package.json's
    // version, and the commit the SDK appends after a `+`.
    version = AppVersion.Version,
    commit = AppVersion.Commit,
    // Whether `<name>_agent` is a thing you can assign work to here.
    agentsAssignable = s.AgentsAssignable,
    humanAuthor = s.Users.HumanAuthor,
    agentAuthor = s.Users.AgentAuthor,
    configured = s.Users.Configured,
    user = slug ?? s.Users.ActiveSlug,
    profiles = s.Users.Profiles(),
    configDir = s.Users.ConfigDir,
    collaborators = s.Project.Collaborators(),
    assignees = s.Project.Assignees(),
    // Custom fields, hidden built-ins and custom statuses per record type, and
    // what was wrong with them — read at module load, like the roster.
    schema = SchemaPayload(s.Project.RecordTypes()),
    // The move tables, their flows and the custom actions (RecordWorkflow.cs).
    workflow = s.Project.Workflow(),
    // How references are written: prefixes, padding, and every prefix still read.
    numbering = s.Project.Numbering().ToJson(),
    // Commit after save and push after commit (the project's), and auto-save
    // (this person's, or the project's until they choose one) — GitService.cs.
    saving = GitSettings.Parse(s.Project.Document()["git"]).ForUser(s.Users.Settings()),
    // Alert rules (STORY-0005): evaluated in the page, on every store change.
    alerts = s.Project.Document()["alerts"]?.DeepClone() ?? new JsonArray(),
    // Automations (STORY-0078): the flow editor offers them to its "Run an
    // automation" step. Whether this machine may run each is /api/automations'.
    automations = s.Project.Document()["automations"]?.DeepClone() ?? new JsonArray(),
    // Planning (STORY-0086): currency and unit, or null while it is off.
    planning = PlanningSettings.Read(s.Project.Document()["planning"]) is { Enabled: true } pl ? pl.ToJson() : null,
    // The team's roles and teams (STORY-0085): an assignee picker offers them.
    team = TeamDirectory.Read(s.Project.Document(), s.AgentsAssignable).ToJson(),
    // The store this page is on, and which of its two halves exist.
    store = new { kind = s.Kind, name = s.Name, hasBugs = s.HasBugs, hasBacklog = s.HasBacklog, @base = s.UrlBase },
    projects = ProjectList(),
    tracker = TrackerPayload(slug ?? s.Users.ActiveSlug),
    projectsFile = projectsFile.Path,
    projectsError = projectsFile.Error,
};

// The tracker as this person sees it (STORY-0043). `available` is what the
// page goes by: there is a tracker, projects.toml has not switched it off for
// the machine (`machineOff`), and the person has not switched it off for
// themselves (`switchedOff`, Settings › You). Standalone TicketDesk is the
// tracker, so neither switch applies there.
object TrackerPayload(string? slug)
{
    var shown = mode == "tracker" || stores.TrackerShown(slug);
    return new
    {
        available = stores.TrackerAvailable && shown,
        @base = "/t/",
        path = stores.TrackerPath,
        switchedOff = !shown,
        machineOff = stores.TrackerPath is not null && !stores.TrackerAvailable,
    };
}

// The client fetches this once, before it renders anything, so every "who is
// posting this comment" / "on me" / "on the agent" default reflects the
// configured names instead of a hardcoded pair. `configured: false` is what
// triggers the first-run name prompt. See ui/index.html.
app.MapGet("/api/config", () => Results.Json(ConfigPayload(Req.Store), json));

// First run (or "switch user"): who you are, in every project and the tracker.
// Written to projects.toml's [user] — ONE name — and adopted by this store's
// profile on the spot; every other store follows on its next request (see
// StoreRegistry.Sync).
app.MapPost("/api/config/user", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var name = body.TryGetValue("name", out var n) ? (n.GetString() ?? "").Trim() : "";
    if (name.Length == 0)
        return Results.Json(new { ok = false, error = "name required" }, json, statusCode: 400);
    if (name.Length > 60)
        return Results.Json(new { ok = false, error = "name must be 60 characters or fewer" }, json, statusCode: 400);

    // The host named this request's user (STORY-0058): who they are is the
    // host's business, and this endpoint would rename the PROCESS user.
    if (Req.User is not null)
        return Results.Json(new { ok = false, error = "your name is set by the host you signed in to; nothing was changed" },
            json, statusCode: 409);

    var typed = body.TryGetValue("agentName", out var a) ? (a.GetString() ?? "").Trim() : "";
    var s = Req.Store;
    // An unnamed agent is DERIVED, not left generic: every person's assistant
    // needs a distinguishable name or two people's agents sign the same way.
    // Except in the tracker, where nobody in the store has an assistant and a
    // `<name>_agent` beside every person is an entry no picker can use. Only a
    // name the person TYPED goes into projects.toml; a derived one is derived
    // again per store.
    var agent = typed.Length > 0 ? typed : s.AgentsAssignable ? ProjectConfig.AgentNameFor(name) : null;
    if (Environment.GetEnvironmentVariable("BUGDESK_USER") is not { Length: > 0 })
        projectsFile.SetUser(name, typed.Length > 0 ? typed : null);
    var slug = s.Users.SelectOrCreate(name, agent);
    s.Users.MigrateLegacyFilters(legacyFiltersPath);
    s.Project.Upsert(name, agent, out var wrote);
    s.NoteRoster(wrote);
    if (wrote is not null) s.Team?.Announce();
    app.Logger.LogInformation("BugDesk: user profile {slug} selected", slug);

    return Results.Json(ConfigPayload(s, slug), json);
});

// ---- Projects ---------------------------------------------------------------
// The switcher's list, and adding or removing an entry. These edit
// projects.toml and nothing else: removing a project never touches its folders.
List<object> ProjectList() => stores.Definitions.Select(d => (object)new
{
    name = d.Name,
    bugs = d.Bugs is { } b ? projectsFile.Resolve(b) : null,
    backlog = d.Backlog is { } k ? projectsFile.Resolve(k) : null,
    hasBugs = d.Bugs is not null,
    hasBacklog = d.Backlog is not null,
    @base = $"/p/{Uri.EscapeDataString(d.Name)}/",
    // Named on the command line and not in the file: nothing to remove.
    transient = stores.Transient is { } t && t.Name == d.Name && !projectsFile.Current.Projects.Any(p => p.Name == d.Name),
}).ToList();

object ProjectsPayload() => new
{
    ok = true,
    file = projectsFile.Path,
    error = projectsFile.Error,
    projects = ProjectList(),
    tracker = new { available = stores.TrackerAvailable, path = stores.TrackerPath },
};

app.MapGet("/api/projects", () => Results.Json(ProjectsPayload(), json));

app.MapPost("/api/projects", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    string Get(string k) => body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
    var name = Get("name");
    if (name.Length == 0 || name.Length > 60)
        return Results.Json(new { ok = false, error = "a project needs a name of 1–60 characters" }, json, statusCode: 400);
    if (name.IndexOfAny(new[] { '/', '\\', '"', '\'' }) >= 0 || name.Any(char.IsControl))
        return Results.Json(new { ok = false, error = "a project name cannot contain / \\ or quotes" }, json, statusCode: 400);
    if (stores.Definitions.Any(d => string.Equals(d.Name, name, StringComparison.OrdinalIgnoreCase)))
        return Results.Json(new { ok = false, error = $"there is already a project called {name}" }, json, statusCode: 409);

    var bugs = Get("bugs");
    var backlog = Get("backlog");
    if (bugs.Length == 0 && backlog.Length == 0)
        return Results.Json(new { ok = false, error = "give a bugs folder, a backlog folder, or both" }, json, statusCode: 400);
    // A folder the store can be made in: the store itself may be new, its parent
    // may not — that is what catches a mistyped path before it is saved.
    foreach (var (label, dir) in new[] { ("bugs", bugs), ("backlog", backlog) })
    {
        if (dir.Length == 0) continue;
        if (!Path.IsPathFullyQualified(dir))
            return Results.Json(new { ok = false, error = $"the {label} folder must be a full path" }, json, statusCode: 400);
        if (File.Exists(dir))
            return Results.Json(new { ok = false, error = $"{dir} is a file, not a folder" }, json, statusCode: 400);
        if (!Directory.Exists(dir) && !Directory.Exists(Path.GetDirectoryName(Path.GetFullPath(dir))))
            return Results.Json(new { ok = false, error = $"{Path.GetDirectoryName(Path.GetFullPath(dir))} does not exist" }, json, statusCode: 400);
    }

    projectsFile.AddProject(name, bugs.Length > 0 ? bugs : null, backlog.Length > 0 ? backlog : null);
    app.Logger.LogInformation("BugDesk: added project {name} to {file}", name, projectsFile.Path);
    return Results.Json(ProjectsPayload(), json);
});

app.MapDelete("/api/projects/{name}", (string name) =>
{
    var def = projectsFile.Current.Projects.FirstOrDefault(d => string.Equals(d.Name, name, StringComparison.OrdinalIgnoreCase));
    if (def is null)
        return Results.Json(new { ok = false, error = $"{name} is not in {projectsFile.Path}" }, json, statusCode: 404);
    if (projectsFile.Current.Projects.Count == 1 && stores.Transient is null)
        return Results.Json(new { ok = false, error = "that is the only project — add another before removing it" }, json, statusCode: 409);
    projectsFile.RemoveProject(def.Name);
    app.Logger.LogInformation("BugDesk: removed project {name} from {file}", def.Name, projectsFile.Path);
    return Results.Json(ProjectsPayload(), json);
});

// ---- The shared roster -----------------------------------------------------
// Managed from Settings, and by the /bugs and /backlog skills, which can add
// the people they find in the git history.
app.MapGet("/api/project", () => Results.Json(new
{
    ok = true,
    path = Req.Store.Project.Path,
    config = Req.Store.Project.Document(),
    assignees = Req.Store.Project.Assignees(),
}, json));

app.MapPost("/api/project/collaborators", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("collaborators", out var list) || list.ValueKind != JsonValueKind.Array)
        return Results.Json(new { ok = false, error = "collaborators array required" }, json, statusCode: 400);
    var incoming = JsonNode.Parse(list.GetRawText())!.AsArray();
    // A person's team values, roles and teams (STORY-0084/0085) must suit the
    // team's fields and name roles and teams it has: checked before anything is written.
    var team = TeamDirectory.Read(Req.Store.Project.Document(), Req.Store.Project.AgentsAssignable);
    foreach (var c in incoming.OfType<JsonObject>())
    {
        var who = c["name"]?.GetValue<string>()?.Trim() ?? "";
        if (c["fields"] is JsonObject vals && TeamDirectory.ValuesProblem(team.Fields, vals, who) is { } bad)
            return Results.Json(new { ok = false, error = bad }, json, statusCode: 400);
        foreach (var (key, known) in new[] { ("roles", team.Roles), ("teams", team.Teams) })
            if (c[key] is JsonArray names)
                foreach (var n in names.Select(x => x?.GetValue<string>() ?? ""))
                    if (!known.Any(k => k.Key == n))
                        return Results.Json(new { ok = false, error = $"{who}: there is no {key[..^1]} '{n}' on the team." }, json, statusCode: 400);
    }
    var (saved, why, wrote) = Req.Store.Project.SetCollaborators(incoming);
    if (why is not null) return Results.Json(new { ok = false, error = why }, json, statusCode: 409);
    // Our own write: the browsers hear it once, as "team" below, not a second
    // time as project.json changing behind BugDesk's back.
    Req.Store.NoteRoster(wrote);
    // Every other open window's Team editor and pickers follow (STORY-0076).
    Req.Store.Team?.Announce();
    return Results.Json(new { ok = true, collaborators = saved, assignees = Req.Store.Project.Assignees() }, json);
});

// ---- Team fields, roles and teams (STORY-0084, STORY-0085) ------------------
// `team` in project.json: the fields every person, role and team can have, and
// the roles and teams that stand in for a person as an assignee. A person's own
// values ride with the roster (POST /api/project/collaborators).

app.MapGet("/api/project/team", () =>
{
    var doc = Req.Store.Project.Document();
    var team = TeamDirectory.Read(doc, Req.Store.Project.AgentsAssignable);
    return Results.Json(new
    {
        ok = true, team = team.ToJson(), warnings = team.Warnings,
        collaborators = Req.Store.Project.Collaborators(),
        planning = PlanningSettings.Read(doc["planning"]) is { Enabled: true } p ? p.ToJson() : null,
    }, json);
});

app.MapPost("/api/project/team", async (HttpRequest req) =>
{
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject;
    if (body is null) return Results.Json(new { ok = false, error = "a team object is required" }, json, statusCode: 400);
    var next = new JsonObject
    {
        ["fields"] = body["fields"]?.DeepClone() ?? new JsonArray(),
        ["roles"] = body["roles"]?.DeepClone() ?? new JsonArray(),
        ["teams"] = body["teams"]?.DeepClone() ?? new JsonArray(),
    };
    // Read as it would be read: any problem refuses the whole save.
    var check = TeamDirectory.Read(new JsonObject { ["team"] = next.DeepClone() });
    if (check.Warnings.Count > 0) return Results.Json(new { ok = false, error = string.Join(" ", check.Warnings) }, json, statusCode: 400);
    foreach (var m in check.Roles.Concat(check.Teams))
        if (TeamDirectory.ValuesProblem(check.Fields, m.Values, m.Label) is { } bad)
            return Results.Json(new { ok = false, error = bad }, json, statusCode: 400);
    var why = Req.Store.Project.Update(doc =>
    {
        // A field the team no longer has, or a role or team that is gone, is
        // refused while a person still holds a value or membership for it: the
        // value would stay in the file with nothing to show it.
        foreach (var p in (doc["collaborators"] as JsonArray ?? new()).OfType<JsonObject>())
        {
            var who = p["name"]?.GetValue<string>() ?? "";
            if (p["fields"] is JsonObject vals)
                foreach (var (name, _) in vals)
                    if (!check.Fields.Any(f => f.Name == name))
                        return $"{who} still has a value for '{name}'; clear it in Team before removing the field.";
            foreach (var (key, known) in new[] { ("roles", check.Roles), ("teams", check.Teams) })
                if (p[key] is JsonArray names)
                    foreach (var n in names.Select(x => x?.GetValue<string>() ?? ""))
                        if (!known.Any(k => k.Key == n))
                            return $"{who} still belongs to the {key[..^1]} '{n}'; take them out of it first.";
        }
        doc["team"] = next;
        return null;
    });
    if (why is not null) return Results.Json(new { ok = false, error = why }, json, statusCode: 400);
    Req.Store.Team?.Announce();
    return Results.Json(new { ok = true, team = check.ToJson() }, json);
});

// ---- Planning (STORY-0086) ----------------------------------------------------
// `planning` in project.json: the project's currency and effort unit. Turning
// planning on also sets the project up for it, once and only where nothing is
// there yet (Planning.Install): the Allocation and Booking types, Effort, Cost,
// Actual and Remaining on epics, stories, tasks and projects, and a dated day
// rate and capacity on the team. All of it is the project's to change after.

app.MapGet("/api/project/planning", () =>
{
    var doc = Req.Store.Project.Document();
    var p = PlanningSettings.Read(doc["planning"]);
    return Results.Json(new { ok = true, enabled = p.Enabled, planning = p.ToJson(), units = PlanningSettings.Units }, json);
});

app.MapPost("/api/project/planning", async (HttpRequest req) =>
{
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    var problems = new List<string>();
    var settings = PlanningSettings.Read(body["planning"] ?? new JsonObject(), problems);
    if (problems.Count > 0) return Results.Json(new { ok = false, error = string.Join(" ", problems) }, json, statusCode: 400);
    var install = body["install"] is JsonValue iv && iv.TryGetValue<bool>(out var ib) && ib;
    var why = Req.Store.Project.Update(doc =>
    {
        doc["planning"] = settings.ToJson();
        return install ? PlanningInstall.Apply(doc) : null;
    });
    if (why is not null) return Results.Json(new { ok = false, error = why }, json, statusCode: 400);
    Req.Store.Team?.Announce();
    return Results.Json(new { ok = true, enabled = true, planning = settings.ToJson() }, json);
});

// ---- Formulas (STORY-0081) ----------------------------------------------------
// Settings checks a formula as it is typed: whether it reads, and, given a
// record, what it gives there.

app.MapPost("/api/formula/check", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var formula = body.TryGetValue("formula", out var f) && f.ValueKind == JsonValueKind.String ? f.GetString() ?? "" : "";
    if (Formula.Problem(formula) is { } bad)
        return Results.Json(new { ok = false, error = bad.Message, pos = bad.Pos, len = bad.Len }, json);
    return Results.Json(new { ok = true }, json);
});

// A view's formula columns, worked out on every
// backlog record: `{ formulas: [{ id, formula }] }` → `{ values: { <record id>:
// { <column id>: shown } }, kinds: { <column id>: "number" | "text" },
// errors: { <column id>: { <record id>: why } }, problems: { <column id>:
// { error, pos, len } } }`. A formula that cannot be read is a problem of its
// column and gives no values; one that fails on a record leaves that cell
// blank with the reason. Nothing is stored: a view keeps the formulas, and
// they are worked out whenever it is shown, as the calculated fields are.
app.MapPost("/api/backlog/formulas", async (HttpRequest req) =>
{
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    if (body["formulas"] is not JsonArray list || list.Count > 32)
        return Results.Json(new { ok = false, error = "formulas: a list of at most 32 { id, formula }" }, json, statusCode: 400);
    var all = LoadBacklog(Req.Store.BacklogDir);
    var calc = BacklogCalc.For(all, Req.Store.Project);
    var values = new Dictionary<string, Dictionary<string, string>>();
    var kinds = new Dictionary<string, string>();
    var errors = new Dictionary<string, Dictionary<string, string>>();
    var problems = new Dictionary<string, object>();
    foreach (var entry in list.OfType<JsonObject>())
    {
        var id = entry["id"]?.GetValue<string>() ?? "";
        var text = entry["formula"]?.GetValue<string>() ?? "";
        if (id.Length == 0 || id.Length > 40) continue;
        if (Formula.Problem(text) is { } bad)
        {
            problems[id] = new { error = bad.Message, pos = bad.Pos, len = bad.Len };
            continue;
        }
        var node = Formula.Parse(text);
        var numeric = true;
        foreach (var item in all)
        {
            var (v, err) = calc.Evaluate(item, node);
            if (err is not null)
            {
                if (!errors.TryGetValue(id, out var e)) errors[id] = e = new();
                e[item.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)] = err;
            }
            if (Formula.IsBlank(v)) continue;
            if (v is not double) numeric = false;
            var key = item.Id.ToString(System.Globalization.CultureInfo.InvariantCulture);
            if (!values.TryGetValue(key, out var row)) values[key] = row = new();
            row[id] = Formula.Show(v);
        }
        kinds[id] = numeric ? "number" : "text";
    }
    return Results.Json(new { ok = true, values, kinds, errors, problems }, json);
});

// What the formula editor offers as you type: the functions, with their calls
// and what they give, and the names a formula of the store can read — the
// record's own values and fields, the links (Parent, Assignee, Reporter) and
// what is behind them, and the collections a roll-up goes over.
app.MapGet("/api/formula/catalogue", (string? store) =>
{
    store = store == "bugs" ? "bugs" : "backlog";
    var types = Req.Store.Project.RecordTypes();
    var doc = Req.Store.Project.Document();
    var team = TeamDirectory.Read(doc, Req.Store.Project.AgentsAssignable);
    object Ref(string name, string label, string kind, string? detail = null) => new { name, label, kind, detail };
    // Every field a type of the store has, once, with the types that have it.
    var fields = types.TypesOf(store)
        .SelectMany(t => types.Schema.For(store, t.Name).Fields.Select(f => (t, f)))
        .GroupBy(x => x.f.Name)
        .Select(g => Ref(g.Key, g.First().f.Label, g.First().f.Type,
            string.Join(", ", g.Select(x => x.t.Label).Distinct())))
        .ToList();
    var bugs = store == "bugs";
    var builtIns = (bugs ? BugCalc.BuiltIns : BacklogCalc.BuiltIns).Select(b => Ref(b.Name, b.Label, b.Kind)).ToList();
    var member = new[] { Ref("name", "Name", "text"), Ref("label", "Label", "text"), Ref("kind", "Kind", "text") }
        .Concat(team.Fields.Select(f => Ref(f.Name, f.Label, f.Type, f.Dated ? "dated: read as of the row's period" : null)))
        .ToList();
    return Results.Json(new
    {
        ok = true,
        functions = Formula.Docs.Select(d => new
        {
            name = d.Name, signature = d.Signature, description = d.Description, category = d.Category,
            @params = d.Params,
        }),
        keywords = Formula.Keywords,
        fields = builtIns.Concat(fields),
        // A bug sits under nothing and has nothing below it: no Parent, no roll-ups.
        links = (bugs ? Array.Empty<object>() : new object[]
        {
            new { name = "Parent", label = "Parent", detail = "the record this one sits under", fields = builtIns.Concat(fields) },
        }).Concat(new object[]
        {
            new { name = "Assignee", label = "Assignee", detail = "the person, role or team assigned (Settings › Team)", fields = member },
            new { name = "Reporter", label = "Reporter", detail = "who follows it up (Settings › Team)", fields = member },
        }),
        collections = bugs ? Enumerable.Empty<object>() : new object[]
        {
            new { name = "Children", label = "Children", detail = "every record directly below", fields = builtIns.Concat(fields) },
            new { name = "Rows", label = "Rows", detail = "the record's effort rows", fields = BacklogCalc.RowFields.Select(r => Ref(r.Name, r.Label, r.Kind)) },
        }.Concat(types.TypesOf(store).Where(t => !t.Retired).Select(t => (object)new
        {
            name = t.Plural, label = t.Plural, detail = $"the {t.Label.ToLowerInvariant()} records directly below",
            fields = BacklogCalc.BuiltIns.Select(b => Ref(b.Name, b.Label, b.Kind))
                .Concat(types.Schema.For(store, t.Name).Fields.Select(f => Ref(f.Name, f.Label, f.Type))),
        })),
    }, json);
});

// ---- Effort (STORY-0087, STORY-0088, STORY-0090) -------------------------------

// Replace a record's effort rows: `{ rows: [{ period, amount }] }`, each in the
// record's grain (its `grain` field), none twice. An empty list removes the
// section. The rows the record's page shows as a grid are this list.
app.MapPost("/api/backlog/{id:int}/effort", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    var (rows, rowError) = EffortRowsOf(body["rows"]);
    if (rowError is not null) return Results.Json(new { ok = false, error = rowError }, json, statusCode: 400);
    var grain = item.Fields.GetValueOrDefault("grain", "").Trim().ToLowerInvariant();
    if (Effort.Problem(grain, rows) is { } bad) return Results.Json(new { ok = false, error = bad }, json, statusCode: 400);
    var path = Path.Combine(Req.Store.BacklogDir, item.FileName);
    using (var hold = await Req.Store.HoldRecord(path))
    {
        var text = await Store.ReadRecordText(path);
        // A grid opened before somebody else's save is not saved over it.
        var expected = body["expectUpdated"] is JsonValue ev && ev.TryGetValue<string>(out var es) ? es.Trim() : "";
        var actual = (Md.GetFrontmatter(text, "updated") ?? "").Trim();
        if (expected.Length > 0 && actual != expected)
            return Results.Json(new { ok = false, conflict = true, error = $"the record changed on disk since it was opened (it now says updated {actual}); not saved over it" }, json, statusCode: 409);
        await Req.Store.WriteRecord(path, Md.SetFrontmatter(Effort.Set(text, rows), "updated", Md.Now()), held: hold);
    }
    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// The allocation table of a record, saved as one (STORY-0087): `{ grain, start,
// lines: [{ id, assignee, commitment, expectUpdated, rows }], remove: [id] }`.
// One table is one grain and one first period: every line takes both. A line
// with no id files a new allocation under the record; `remove` sends the ones
// taken off the table to the trash. Everything is checked before anything is
// written, so a refused save changes nothing.
app.MapPost("/api/backlog/{id:int}/allocations", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    IResult Bad(string error, int code = 400) => Results.Json(new { ok = false, error }, json, statusCode: code);
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";

    var types = Req.Store.Project.RecordTypes();
    if (types.Find("backlog", "allocation") is null)
        return Bad("this project has no Allocation type; turn planning on in Settings › Planning");
    if (types.ChildProblem("backlog", item.Type, "allocation") is { } notChild) return Bad(notChild);

    var grain = Str(body["grain"]).ToLowerInvariant();
    if (!Effort.Grains.Contains(grain)) return Bad("grain must be day, month or year");
    var start = Str(body["start"]);
    if (Effort.GrainOf(start) != grain) return Bad($"the first period '{start}' is not a {grain}");

    var mine = all.Where(i => i.Parent == id && i.Type == "allocation").ToDictionary(i => i.Id);
    var plans = new List<(BacklogItem? Old, string Assignee, string Commitment, string Expect, List<EffortRow> Rows, Dictionary<string, JsonElement>? Fields)>();
    if (body["lines"] is not null && body["lines"] is not JsonArray) return Bad("lines must be a list");
    foreach (var line in (body["lines"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
    {
        var lineId = line["id"] is JsonValue iv && iv.TryGetValue<int>(out var n) ? n : 0;
        BacklogItem? old = null;
        if (lineId > 0 && !mine.TryGetValue(lineId, out old)) return Bad($"#{lineId} is not an allocation under #{id}");
        var commitment = Str(line["commitment"]).ToLowerInvariant();
        if (commitment is not ("" or "tentative" or "confirmed")) return Bad($"commitment '{commitment}' is neither tentative nor confirmed");
        var (rows, rowError) = EffortRowsOf(line["rows"]);
        if (rowError is not null) return Bad(rowError);
        if (Effort.Problem(grain, rows) is { } bad) return Bad(bad);
        // The line's own fields (the table's columns between Status and the
        // periods), checked now on a scratch copy and written below.
        Dictionary<string, JsonElement>? fieldPatch = null;
        if (line["fields"] is JsonObject fo)
        {
            fieldPatch = new() { ["fields"] = JsonDocument.Parse(fo.ToJsonString()).RootElement.Clone() };
            var scratch = old is null ? "---\n---\n" : await Store.ReadRecordText(Path.Combine(Req.Store.BacklogDir, old.FileName));
            if (ApplyFields(ref scratch, "backlog", "allocation", fieldPatch, creating: old is null) is { } fieldError)
                return Bad($"{(old is null ? "A new line" : $"#{old.Id}")}: {fieldError}");
        }
        plans.Add((old, Str(line["assignee"]), commitment, Str(line["expectUpdated"]), rows, fieldPatch));
    }
    var remove = new List<BacklogItem>();
    foreach (var r in (body["remove"] as JsonArray ?? new JsonArray()))
    {
        var rid = r is JsonValue rv && rv.TryGetValue<int>(out var rn) ? rn : 0;
        if (!mine.TryGetValue(rid, out var doomed)) return Bad($"#{rid} is not an allocation under #{id}");
        if (all.Any(i => i.Parent == rid)) return Bad($"#{rid} has records under it; open it to move them first");
        if (plans.Any(p => p.Old?.Id == rid)) return Bad($"#{rid} is both kept and removed");
        remove.Add(doomed);
    }
    // Somebody else's save since the table was opened is not saved over.
    foreach (var p in plans.Where(p => p.Old is not null && p.Expect.Length > 0))
    {
        var text = await Store.ReadRecordText(Path.Combine(Req.Store.BacklogDir, p.Old!.FileName));
        var actual = (Md.GetFrontmatter(text, "updated") ?? "").Trim();
        if (actual != p.Expect)
            return Results.Json(new { ok = false, conflict = true, error = $"#{p.Old.Id} changed on disk since the table was opened; not saved over it" }, json, statusCode: 409);
    }

    string TitleFor(string who) => $"{(who.Length > 0 ? who : "Someone")} on {item.Title}";
    var taken = all.Select(i => i.Id).ToList();
    foreach (var p in plans)
    {
        if (p.Old is null)
        {
            var nextId = RecordIds.NextFor("backlog", Req.Store.BacklogDir, Path.Combine(Req.Store.ConfigDir, "trash"), taken);
            taken.Add(nextId);
            var fresh = new BacklogItem
            {
                Id = nextId, Type = "allocation", Title = TitleFor(p.Assignee),
                Status = types.StartOf("backlog", "allocation"), Parent = id, Assignee = p.Assignee,
                Reporter = Req.Store.Users.HumanAuthor, Subsystem = item.Subsystem,
                Created = Md.Today(), Updated = Md.Now(), Effort = Effort.Render(p.Rows),
            };
            fresh.Fields["grain"] = grain;
            fresh.Fields["start"] = start;
            if (p.Commitment.Length > 0) fresh.Fields["commitment"] = p.Commitment;
            var freshText = fresh.Render();
            if (p.Fields is not null) ApplyFields(ref freshText, "backlog", "allocation", p.Fields, creating: true);
            await Req.Store.WriteRecord(Path.Combine(Req.Store.BacklogDir, fresh.FileName), freshText);
            continue;
        }
        var old = p.Old;
        await Req.Store.UpdateRecord(Path.Combine(Req.Store.BacklogDir, old.FileName), t =>
        {
            t = Effort.Set(t, p.Rows);
            t = Md.SetFrontmatter(t, "grain", grain);
            t = Md.SetFrontmatter(t, "start", start);
            t = p.Commitment.Length > 0 ? Md.SetFrontmatter(t, "commitment", p.Commitment) : Md.RemoveFrontmatter(t, "commitment");
            if (!string.Equals(old.Assignee.Trim(), p.Assignee, StringComparison.Ordinal))
            {
                t = Md.SetFrontmatter(t, "assignee", p.Assignee);
                // A title the table made follows its assignee; one a person wrote stays.
                if (old.Title == TitleFor(old.Assignee.Trim())) t = Md.SetFrontmatter(t, "title", TitleFor(p.Assignee));
            }
            if (p.Fields is not null) ApplyFields(ref t, "backlog", "allocation", p.Fields, creating: false);
            return Md.SetFrontmatter(t, "updated", Md.Now());
        });
    }
    if (remove.Count > 0)
    {
        var trash = Path.Combine(Req.Store.ConfigDir, "trash");
        Directory.CreateDirectory(trash);
        var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
        foreach (var doom in remove)
        {
            var from = Path.Combine(Req.Store.BacklogDir, doom.FileName);
            using (await Req.Store.HoldRecord(from))
            {
                if (!File.Exists(from)) continue;
                Req.Store.Watcher.NoteDeletion(from);
                File.Move(from, Path.Combine(trash, $"{stamp}-{doom.FileName}"), overwrite: true);
            }
        }
    }
    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// The booking assistant (STORY-0088): one person's bookings across every
// record, a window of periods at a time. GET lists the records they can book
// on — the open ones assigned to them that take a booking, and any that
// already hold one of theirs in the window — with what is booked there.
app.MapGet("/api/backlog/bookings", (string? assignee, string? grain, string? from, string? to) =>
{
    var who = (assignee ?? "").Trim();
    if (who.Length == 0) who = Req.Store.Users.HumanAuthor;
    var g = (grain ?? "day").Trim().ToLowerInvariant();
    if (!Effort.Grains.Contains(g)) return Results.Json(new { ok = false, error = "grain must be day, month or year" }, json, statusCode: 400);
    var lo = (from ?? "").Trim();
    var hi = (to ?? "").Trim();
    if (Effort.GrainOf(lo) != g || Effort.GrainOf(hi) != g)
        return Results.Json(new { ok = false, error = $"from and to must both be a {g}" }, json, statusCode: 400);
    var all = LoadBacklog(Req.Store.BacklogDir);
    var types = Req.Store.Project.RecordTypes();
    bool Mine(BacklogItem i) => string.Equals(i.Assignee.Trim(), who, StringComparison.OrdinalIgnoreCase);
    var books = all.Where(i => i.Type == "booking" && Mine(i) && i.Fields.GetValueOrDefault("grain", "").Trim().ToLowerInvariant() == g).ToList();
    var cells = books.SelectMany(b => b.EffortRows().Where(r => string.CompareOrdinal(r.Period, lo) >= 0 && string.CompareOrdinal(r.Period, hi) <= 0)
                                       .Select(r => new { id = b.Parent, period = r.Period, amount = r.Amount }))
                     .GroupBy(c => (c.id, c.period)).Select(x => new { id = x.Key.id, period = x.Key.period, amount = x.Sum(c => c.amount) }).ToList();
    var held = cells.Select(c => c.id).ToHashSet();
    var items = all.Where(i => types.ChildProblem("backlog", i.Type, "booking") is null && types.Find("backlog", i.Type)?.Lifecycle != false
                               && ((Mine(i) && !types.IsFinished("backlog", i.Type, i.Status)) || held.Contains(i.Id)))
                   .OrderBy(i => i.Id)
                   .Select(i => new { id = i.Id, type = i.Type, title = i.Title, status = i.Status, parent = i.Parent,
                                      assigned = Mine(i), finished = types.IsFinished("backlog", i.Type, i.Status) })
                   .ToList();
    return Results.Json(new { ok = true, assignee = who, grain = g, items, cells }, json);
});

// What the booking assistant saves: `{ assignee, grain, cells: [{ id, period,
// amount }] }`. Each amount is SET (0 or empty takes the period off) in that
// person's booking of that grain under the record; one is filed where there is
// none, and one left with nothing booked goes to the trash. Every cell is
// checked before anything is written.
app.MapPost("/api/backlog/bookings", async (HttpRequest req) =>
{
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
    IResult Bad(string error) => Results.Json(new { ok = false, error }, json, statusCode: 400);
    var who = Str(body["assignee"]);
    if (who.Length == 0) who = Req.Store.Users.HumanAuthor;
    var grain = Str(body["grain"]).ToLowerInvariant();
    if (!Effort.Grains.Contains(grain)) return Bad("grain must be day, month or year");
    var all = LoadBacklog(Req.Store.BacklogDir);
    var types = Req.Store.Project.RecordTypes();
    if (types.Find("backlog", "booking") is null) return Bad("this project has no Booking type; turn planning on in Settings › Planning");
    var byId = all.ToDictionary(i => i.Id);
    var wanted = new Dictionary<int, Dictionary<string, double>>();
    if (body["cells"] is not JsonArray arr) return Bad("cells must be a list of { id, period, amount }");
    foreach (var c in arr.OfType<JsonObject>())
    {
        var id = c["id"] is JsonValue iv && iv.TryGetValue<int>(out var n) ? n : 0;
        if (!byId.TryGetValue(id, out var rec)) return Bad($"#{id} is not a record");
        if (types.ChildProblem("backlog", rec.Type, "booking") is { } notChild) return Bad($"#{id}: {notChild}");
        var period = Str(c["period"]);
        if (Effort.GrainOf(period) != grain) return Bad($"'{period}' is not a {grain}");
        double amount = 0;
        if (c["amount"] is JsonValue av && av.TryGetValue<double>(out var ad)) amount = ad;
        else if (Str(c["amount"]) is { Length: > 0 } s && !double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out amount))
            return Bad($"the amount for #{id} in {period} is not a number");
        if (amount < 0 || double.IsNaN(amount) || double.IsInfinity(amount)) return Bad($"the amount for #{id} in {period} is not an amount");
        (wanted.TryGetValue(id, out var m) ? m : wanted[id] = new())[period] = amount;
    }
    var taken = all.Select(i => i.Id).ToList();
    var trash = Path.Combine(Req.Store.ConfigDir, "trash");
    foreach (var (id, set) in wanted)
    {
        var rec = byId[id];
        var booking = all.Where(i => i.Parent == id && i.Type == "booking"
                                     && string.Equals(i.Assignee.Trim(), who, StringComparison.OrdinalIgnoreCase)
                                     && i.Fields.GetValueOrDefault("grain", "").Trim().ToLowerInvariant() == grain)
                         .OrderBy(i => i.Id).FirstOrDefault();
        List<EffortRow> Merge(IEnumerable<EffortRow> current) => current.Where(r => !set.ContainsKey(r.Period))
            .Concat(set.Where(kv => kv.Value > 0).Select(kv => new EffortRow(kv.Key, kv.Value)))
            .OrderBy(r => r.Period, StringComparer.Ordinal).ToList();
        if (booking is null)
        {
            var rows = Merge(Array.Empty<EffortRow>());
            if (rows.Count == 0) continue;
            var nextId = RecordIds.NextFor("backlog", Req.Store.BacklogDir, trash, taken);
            taken.Add(nextId);
            var fresh = new BacklogItem
            {
                Id = nextId, Type = "booking", Title = $"{who} on {rec.Title}",
                Status = types.StartOf("backlog", "booking"), Parent = id, Assignee = who,
                Reporter = Req.Store.Users.HumanAuthor, Subsystem = rec.Subsystem,
                Created = Md.Today(), Updated = Md.Now(), Effort = Effort.Render(rows),
            };
            fresh.Fields["grain"] = grain;
            await Req.Store.WriteRecord(Path.Combine(Req.Store.BacklogDir, fresh.FileName), fresh.Render());
            continue;
        }
        var path = Path.Combine(Req.Store.BacklogDir, booking.FileName);
        var empty = false;
        await Req.Store.UpdateRecord(path, t =>
        {
            var rows = Merge(BacklogItem.ParseText(path, t)?.EffortRows() ?? new List<EffortRow>());
            empty = rows.Count == 0;
            return Md.SetFrontmatter(Effort.Set(t, rows), "updated", Md.Now());
        });
        // A booking with nothing booked in it is no booking: it goes, unless records sit under it.
        if (empty && !all.Any(i => i.Parent == booking.Id))
        {
            Directory.CreateDirectory(trash);
            using (await Req.Store.HoldRecord(path))
            {
                if (File.Exists(path))
                {
                    Req.Store.Watcher.NoteDeletion(path);
                    File.Move(path, Path.Combine(trash, $"{DateTime.Now:yyyyMMdd-HHmmss}-{booking.FileName}"), overwrite: true);
                }
            }
        }
    }
    return Results.Json(new { ok = true, saved = wanted.Sum(w => w.Value.Count) }, json);
});

// Log effort on a record without opening a child (STORY-0088): `{ assignee,
// period, amount }` adds the amount to that period of the assignee's booking
// under the record — the first one in the period's grain — and files a booking
// when there is none. Its answer is the record the effort was logged ON.
app.MapPost("/api/backlog/{id:int}/log-effort", async (int id, HttpRequest req) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var item = all.FirstOrDefault(i => i.Id == id);
    if (item is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    string S(string k) => body[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
    var who = S("assignee");
    if (who.Length == 0) who = Req.Store.Users.HumanAuthor;
    var period = S("period");
    var grain = Effort.GrainOf(period);
    if (grain is null) return Results.Json(new { ok = false, error = $"'{period}' is not a period (2027, 2027-01 or 2027-01-05)." }, json, statusCode: 400);
    double amount;
    if (body["amount"] is JsonValue av && av.TryGetValue<double>(out var ad)) amount = ad;
    else if (!double.TryParse(S("amount"), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out amount))
        return Results.Json(new { ok = false, error = "amount must be a number" }, json, statusCode: 400);
    if (amount <= 0) return Results.Json(new { ok = false, error = "amount must be more than 0" }, json, statusCode: 400);

    var types = Req.Store.Project.RecordTypes();
    var bookingType = types.Find("backlog", "booking");
    if (bookingType is null)
        return Results.Json(new { ok = false, error = "this project has no Booking type; turn planning on in Settings › Planning" }, json, statusCode: 400);
    if (types.ChildProblem("backlog", item.Type, "booking") is { } notChild)
        return Results.Json(new { ok = false, error = notChild }, json, statusCode: 400);

    var booking = all.Where(i => i.Parent == id && i.Type == "booking"
                                 && string.Equals(i.Assignee.Trim(), who, StringComparison.OrdinalIgnoreCase)
                                 && i.Fields.GetValueOrDefault("grain", "").Trim().ToLowerInvariant() == grain)
                     .OrderBy(i => i.Id).FirstOrDefault();
    if (booking is null)
    {
        var fresh = new BacklogItem
        {
            Id = RecordIds.NextFor("backlog", Req.Store.BacklogDir, Path.Combine(Req.Store.ConfigDir, "trash"), all.Select(i => i.Id)),
            Type = "booking",
            Title = $"{who} on {item.Title}",
            Status = types.StartOf("backlog", "booking"),
            Parent = id,
            Assignee = who,
            Reporter = Req.Store.Users.HumanAuthor,
            Subsystem = item.Subsystem,
            Created = Md.Today(),
            Updated = Md.Now(),
            Effort = Effort.Render(new[] { new EffortRow(period, amount) }),
        };
        fresh.Fields["grain"] = grain;
        await Req.Store.WriteRecord(Path.Combine(Req.Store.BacklogDir, fresh.FileName), fresh.Render());
    }
    else
    {
        var path = Path.Combine(Req.Store.BacklogDir, booking.FileName);
        using var hold = await Req.Store.HoldRecord(path);
        var text = await Store.ReadRecordText(path);
        var current = BacklogItem.ParseText(path, text)?.EffortRows() ?? new List<EffortRow>();
        var rows = current.Any(r => r.Period == period)
            ? current.Select(r => r.Period == period ? r with { Amount = r.Amount + amount } : r).ToList()
            : current.Append(new EffortRow(period, amount)).OrderBy(r => r.Period, StringComparer.Ordinal).ToList();
        await Req.Store.WriteRecord(path, Md.SetFrontmatter(Effort.Set(text, rows), "updated", Md.Now()), held: hold);
    }
    var reloaded = LoadBacklog(Req.Store.BacklogDir);
    return Results.Json(new { ok = true, item = FullItem(reloaded, reloaded.First(i => i.Id == id)) }, json);
});

// Every effort row as CSV (STORY-0090): the whole backlog, or `root`'s subtree.
// One line per row, planned (allocations) and actual (bookings) told apart, with
// the record it sits under and that record's epic, so the totals can be checked
// against the epic's own Effort and Cost.
app.MapGet("/api/backlog/effort.csv", (int? root) =>
{
    var all = LoadBacklog(Req.Store.BacklogDir);
    var calc = BacklogCalc.For(all, Req.Store.Project);
    var byId = BacklogIndex.For(all).ById;
    var inScope = root is > 0 ? Descendants(all, root.Value).Append(root.Value).ToHashSet() : null;
    var sb = new StringBuilder();
    static string Cell(string s) => s.IndexOfAny(new[] { ',', '"', '\n', '\r' }) >= 0 ? $"\"{s.Replace("\"", "\"\"")}\"" : s;
    sb.Append("record,type,kind,title,parent,parent_title,epic,assignee,commitment,period,start,effort,rate,cost,currency\r\n");
    var rateField = calc.Team.FieldNamed("dayrate");
    foreach (var i in all.OrderBy(x => x.Id))
    {
        if (inScope is not null && !inScope.Contains(i.Id)) continue;
        var rows = i.EffortRows();
        if (rows.Count == 0) continue;
        var parent = byId.GetValueOrDefault(i.Parent);
        var epic = Ancestors(all, i.Id).Select(a => byId.GetValueOrDefault(a)).FirstOrDefault(a => a?.Type == "epic");
        var who = calc.Team.Resolve(i.Assignee);
        var kind = i.Type == "booking" ? "actual" : "planned";
        foreach (var r in rows)
        {
            var rateText = who is not null && rateField is not null ? calc.Team.ValueAt(who, rateField, r.Start) ?? "" : "";
            var days = calc.Planning.Unit == "hour" ? r.Amount / calc.Planning.HoursPerDay : r.Amount;
            var cost = double.TryParse(rateText, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var rate)
                ? Formula.Show(days * rate) : "";
            sb.Append(string.Join(",", new[]
            {
                Numbering.Current.Format("backlog", i.Type, i.Id), i.Type, kind, i.Title,
                parent is null ? "" : Numbering.Current.Format("backlog", parent.Type, parent.Id), parent?.Title ?? "",
                epic is null ? "" : Numbering.Current.Format("backlog", epic.Type, epic.Id),
                i.Assignee, i.Fields.GetValueOrDefault("commitment", ""), r.Period, r.Start,
                Formula.Show(r.Amount), rateText, cost, calc.Planning.Currency,
            }.Select(Cell))).Append("\r\n");
        }
    }
    var name = root is > 0 && byId.GetValueOrDefault(root.Value) is { } rt ? $"effort-{Numbering.Current.Format("backlog", rt.Type, rt.Id)}.csv" : "effort.csv";
    return Results.File(Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray(), "text/csv; charset=utf-8", name);
});

// The record schema, saved from Settings. Checked strictly: any problem refuses
// the whole save with every problem listed, so a half-applied schema never lands
// in a committed file. Removing a custom status that records still hold is
// refused with the count — those records would otherwise hold a status nothing
// knows the category of.
//
// `resolutions` (STORY-0064), when the request carries it, is each store's own
// part of the resolution catalogue — `{ bugs: [{name, label}], backlog: [...] }`,
// never the six built-in words — and is saved in the same write: a status may
// allow a resolution this very save adds. Without it the catalogue stays as it
// is, and so does a store the request leaves out. Removing an entry rewrites no
// record; a status that still allows it is refused, like any other name the
// catalogue lacks.
// One field added to one type (STORY-0083: a column added in an allocation
// table): `{ store, type, field: { name, label, type, values?, formula? } }`.
// The rest of the schema is left as the file has it; the field is checked as a
// save from Settings › Record types would check it.
app.MapPost("/api/project/schema/field", async (HttpRequest req) =>
{
    IResult Bad(string error) => Results.Json(new { ok = false, error }, json, statusCode: 400);
    var body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) as JsonObject ?? new JsonObject();
    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : "";
    var store = Str(body["store"]).ToLowerInvariant();
    var type = Str(body["type"]).ToLowerInvariant();
    if (!RecordTypes.Stores.Contains(store)) return Bad("store must be bugs or backlog");
    if (Req.Store.Project.RecordTypes().Find(store, type) is null) return Bad($"'{type}' is not a {store} type");
    if (body["field"] is not JsonObject field) return Bad("field object required");
    var schemaNode = Req.Store.Project.Document()["schema"]?.DeepClone() as JsonObject ?? new JsonObject();
    var storeNode = schemaNode[store] as JsonObject ?? new JsonObject();
    schemaNode[store] = storeNode;
    var entry = storeNode[type] as JsonObject ?? new JsonObject();
    storeNode[type] = entry;
    var fields = entry["fields"] as JsonArray ?? new JsonArray();
    entry["fields"] = fields;
    fields.Add(field.DeepClone());
    var before = RecordSchema.Parse(Req.Store.Project.Document()["schema"]);
    var next = RecordSchema.Parse(schemaNode);
    var problems = next.Warnings.Except(before.Warnings).ToList();
    if (problems.Count > 0) return Bad(string.Join("\n", problems));
    if (Req.Store.Project.SetSchema(next) is { } unwritable)
        return Results.Json(new { ok = false, error = $"{unwritable}; fix the file by hand first" }, json, statusCode: 409);
    return Results.Json(new
    {
        ok = true, schema = SchemaPayload(Req.Store.Project.RecordTypes()), numbering = Req.Store.Project.Numbering().ToJson(),
    }, json);
});

app.MapPost("/api/project/schema", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("schema", out var sv) || sv.ValueKind != JsonValueKind.Object)
        return Results.Json(new { ok = false, error = "schema object required" }, json, statusCode: 400);
    // A store the request does not name keeps what the file has, as the
    // catalogue below does. A page that shows one store (a backlog-only clone,
    // tracker mode) sends that store alone, and must not take the other store's
    // fields, statuses and types out of a shared project.json — least of all
    // its types of the project's own, which would read as deleted, with
    // records nobody here can count.
    var schemaNode = JsonNode.Parse(sv.GetRawText())!.AsObject();
    // The stores this save leaves as the file has them. They are written back
    // byte for byte (SetSchema), and a problem they ALREADY have — a hand edit
    // the page cannot show, let alone fix — does not refuse the save: only what
    // this save brings is refused, as with numbering below.
    var untouched = RecordTypes.Stores.Where(st => !schemaNode.ContainsKey(st)).ToList();
    var keptSchema = new JsonObject();
    if (Req.Store.Project.Document()["schema"] is JsonObject hadSchema)
        foreach (var store in untouched)
            if (hadSchema[store] is { } kept)
            {
                schemaNode[store] = kept.DeepClone();
                keptSchema[store] = kept.DeepClone();
            }
    var next = RecordSchema.Parse(schemaNode);
    var keptParsed = RecordSchema.Parse(keptSchema);
    var schemaProblems = next.Warnings.Except(keptParsed.Warnings).ToList();
    if (schemaProblems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", schemaProblems), problems = schemaProblems }, json, statusCode: 400);
    JsonNode? nextResolutions = null;
    HashSet<string>? sentResolutions = null;
    if (body.TryGetValue("resolutions", out var rv) && rv.ValueKind != JsonValueKind.Null)
    {
        if (rv.ValueKind != JsonValueKind.Object)
            return Results.Json(new { ok = false, error = "resolutions must be an object of lists by store" }, json, statusCode: 400);
        nextResolutions = JsonNode.Parse(rv.GetRawText());
        sentResolutions = nextResolutions!.AsObject().Select(kv => kv.Key).ToHashSet();
        var unknownStore = nextResolutions!.AsObject().Select(kv => kv.Key).Where(k => !RecordTypes.Stores.Contains(k)).ToList();
        if (unknownStore.Count > 0)
            return Results.Json(new { ok = false, error = $"resolutions: unknown store '{unknownStore[0]}' (expected bugs or backlog)" }, json, statusCode: 400);
        // A store the request does not name keeps what the file has. A page
        // that shows one store (a backlog-only clone, tracker mode) sends that
        // store's catalogue alone, and must not take the other store's entries
        // out of a shared project.json it cannot even show.
        if (Req.Store.Project.Document()["resolutions"] is JsonObject had)
            foreach (var (store, list) in had)
                if (RecordTypes.Stores.Contains(store) && !nextResolutions.AsObject().ContainsKey(store) && list is not null)
                    nextResolutions[store] = list.DeepClone();
    }
    // A TYPE'S PREFIX (STORY-0067) is part of the type from the moment it
    // exists, so a new type's is saved in this same write: `numbering` in the
    // request is `{ bugs: { <type>: "INC" }, backlog: { <type>: "Q" } }`, for
    // the project's own types only — a built-in type's prefix is the Numbering
    // section's. A backlog type given none files under its name in capitals; a
    // bug type given none (or "") shares the bug store's prefix.
    var before = Req.Store.Project.Schema();
    var beforeCustom = before.CustomTypes();
    var nextCustom = next.CustomTypes();
    var numberingNode = Req.Store.Project.Document()["numbering"]?.DeepClone() as JsonObject ?? new JsonObject();
    var numberingChanged = false;
    JsonObject StoreNode(string store) => numberingNode[store] as JsonObject ?? (JsonObject)(numberingNode[store] = new JsonObject());
    // A type this save deletes leaves the prefix map (it is no type to file
    // under any more), but nothing it filed under is forgotten: Carry moves its
    // prefix into `previous` — the bug store's flat list, or the backlog's
    // `previous.<type>`, which keeps what the type had there too. Its records
    // may be in the trash or in git history, and an id is never reused
    // (Numbering.cs), so those prefixes keep counting and keep their meaning.
    foreach (var store in RecordTypes.Stores)
        foreach (var gone in (beforeCustom.GetValueOrDefault(store) ?? Array.Empty<string>()).Except(nextCustom.GetValueOrDefault(store) ?? Array.Empty<string>()))
        {
            numberingChanged = true;
            if (StoreNode(store)["prefix"] is JsonObject pm) pm.Remove(gone);
        }
    if (body.TryGetValue("numbering", out var nbv) && nbv.ValueKind == JsonValueKind.Object)
    {
        var bad = new List<string>();
        foreach (var storeProp in nbv.EnumerateObject())
        {
            var store = storeProp.Name;
            if (!RecordTypes.Stores.Contains(store) || storeProp.Value.ValueKind != JsonValueKind.Object)
            {
                bad.Add($"numbering: '{store}' is not bugs or backlog, with a prefix per type.");
                continue;
            }
            foreach (var tp in storeProp.Value.EnumerateObject())
            {
                if (!(nextCustom.GetValueOrDefault(store) ?? Array.Empty<string>()).Contains(tp.Name))
                {
                    bad.Add($"numbering.{store}: '{tp.Name}' is not a {store} type of the project's own; a built-in type's prefix is set under Name and number.");
                    continue;
                }
                var prefix = tp.Value.ValueKind == JsonValueKind.String ? (tp.Value.GetString() ?? "").Trim() : "";
                var sn = StoreNode(store);
                if (store == "backlog")
                {
                    var map = sn["prefix"] as JsonObject ?? (JsonObject)(sn["prefix"] = new JsonObject());
                    if (prefix.Length > 0) map[tp.Name] = prefix; else map.Remove(tp.Name);
                }
                else
                {
                    // The bug store's one string becomes `{ "*": … }` the first
                    // time a bug type has a prefix of its own.
                    if (sn["prefix"] is not JsonObject map)
                    {
                        var shared = sn["prefix"] is JsonValue pv0 && pv0.TryGetValue<string>(out var s0) && s0.Trim().Length > 0 ? s0.Trim() : RecordTypes.BugPrefix;
                        map = new JsonObject { ["*"] = shared };
                        sn["prefix"] = map;
                    }
                    if (prefix.Length > 0) map[tp.Name] = prefix; else map.Remove(tp.Name);
                }
                numberingChanged = true;
            }
        }
        if (bad.Count > 0)
            return Results.Json(new { ok = false, error = string.Join("\n", bad), problems = bad }, json, statusCode: 400);
    }
    var numberingProblems = new List<string>();
    var nextNumbering = Numbering.Parse(numberingNode, numberingProblems, nextCustom);
    var savedNumbering = Numbering.Carry(Req.Store.Project.Numbering(), nextNumbering);
    // Every prefix in play is checked, not only the ones this save sent: a new
    // custom type's DEFAULT prefix may be one another type already reads.
    numberingProblems.AddRange(savedNumbering.Clashes());
    // ...but only what THIS save brings is refused. A problem the file already
    // has — a hand-typed pad, a clash an older numbering save let through — is
    // the Name and number section's to fix, and must not stop someone adding a
    // field to Story.
    var hadProblems = new List<string>();
    hadProblems.AddRange(Numbering.Parse(Req.Store.Project.Document()["numbering"], hadProblems, beforeCustom).Clashes());
    numberingProblems = numberingProblems.Except(hadProblems).ToList();
    if (numberingProblems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", numberingProblems), problems = numberingProblems }, json, statusCode: 400);

    // The role rules (STORY-0066) and the resolution rules (STORY-0064) need each
    // type's whole lifecycle — its built-in statuses, what the overrides change
    // and the statuses this save adds — and the catalogue it is saved with, so
    // they are checked on the table the save WOULD give, before anything is written.
    var nextTable = RecordTypes.Build(next, savedNumbering,
        nextResolutions ?? Req.Store.Project.Document()["resolutions"]);
    // What the stores this save touches in neither half (schema, catalogue)
    // already break, read alone: the file's problem, not this save's.
    var untouchedBoth = untouched.Where(st => sentResolutions is null || !sentResolutions.Contains(st)).ToList();
    var keptBothSchema = new JsonObject();
    foreach (var st in untouchedBoth)
        if (keptSchema[st] is { } ks) keptBothSchema[st] = ks.DeepClone();
    var keptBothResolutions = new JsonObject();
    if (Req.Store.Project.Document()["resolutions"] is JsonObject hadRes)
        foreach (var st in untouchedBoth)
            if (hadRes[st] is { } kr) keptBothResolutions[st] = kr.DeepClone();
    var keptTable = RecordTypes.Build(RecordSchema.Parse(keptBothSchema), savedNumbering, keptBothResolutions);
    var tableProblems = nextTable.Warnings.Except(keptTable.Warnings).ToList();
    if (nextResolutions is not null && tableProblems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", tableProblems), problems = tableProblems }, json, statusCode: 400);
    var typeProblems = nextTable.TypeProblems.Except(keptTable.TypeProblems).ToList();
    if (typeProblems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", typeProblems), problems = typeProblems }, json, statusCode: 400);

    var held = new List<string>();
    var table = Req.Store.Project.RecordTypes();
    foreach (var (store, types) in before.Types)
    {
        var records = store == "bugs"
            ? (Req.Store.HasBugs ? LoadAll(Req.Store.BugsDir).Select(b => (b.Type, b.Status)).ToList() : new())
            : (Req.Store.HasBacklog ? LoadBacklog(Req.Store.BacklogDir).Select(i => (i.Type, i.Status)).ToList() : new());
        foreach (var (type, spec) in types)
        {
            // A type of the project's own that still has records cannot be
            // deleted (STORY-0067): its records would read as a type nobody
            // knows. Retiring it keeps them, and stops new ones.
            if (spec.IsCustom && !next.For(store, type).IsCustom)
            {
                var entry = table.Find(store, type);
                // Whether it still has records is only known where its store is.
                if (store == "bugs" ? !Req.Store.HasBugs : !Req.Store.HasBacklog)
                {
                    held.Add($"{entry?.Label ?? type} cannot be deleted here: this project has no {store} folder, so its records cannot be counted. Delete it where the {store} are, or retire it.");
                    continue;
                }
                var count = records.Count(r => r.Type == type);
                var plural = (count == 1 ? entry?.Word : entry?.Plural.ToLowerInvariant()) ?? type;
                if (count > 0) held.Add($"{entry?.Label ?? type} cannot be deleted: {count} {plural} still {(count == 1 ? "has" : "have")} it as their type. Retire it instead — its records keep reading, and no new ones can be made.");
                continue;
            }
            foreach (var st in spec.Statuses)
            {
                if (next.HasStatus(store, type, st.Name)) continue;
                var n = records.Count(r => r.Type == type && r.Status == st.Name);
                if (n > 0) held.Add($"'{st.Name}' is held by {n} {type} record{(n == 1 ? "" : "s")}; move them to another status first.");
            }
            // A BUILT-IN status this save takes off the type (STORY-0073) is held
            // to the same rule: records that stand in it would be left in a
            // status their type no longer walks, and nothing rewrites a record.
            // Only what this save removes is counted — one removed before, that
            // a record came to hold since (a pull), stops no other change.
            if (spec.IsCustom) continue;
            var entry0 = table.Find(store, type);
            foreach (var (sname, o) in next.For(store, type).Overrides)
            {
                if (!o.Removed || spec.Overrides.GetValueOrDefault(sname)?.Removed == true) continue;
                if (store == "bugs" ? !Req.Store.HasBugs : !Req.Store.HasBacklog) continue;
                var n = records.Count(r => r.Type == type && r.Status == sname);
                if (n == 0) continue;
                var what = n == 1 ? entry0?.Word ?? type : entry0?.Plural.ToLowerInvariant() ?? type;
                var stLabel = entry0?.Status(sname)?.Label ?? sname;
                held.Add($"{entry0?.Label ?? type}: {stLabel} cannot be removed — {n} {what} still {(n == 1 ? "holds" : "hold")} it. Move {(n == 1 ? "it" : "them")} to another status first, or keep the status.");
            }
        }
    }
    // A trigger (STORY-0079) names types and statuses. Taking one away that a
    // trigger names would leave it never firing, with nobody told, and every
    // later save of the automations refused until somebody found out why. So
    // it is refused here, with the trigger named, as taking away an automation
    // a trigger runs is. Only what this save would break counts: a trigger
    // already broken by a hand edit is Settings › Automations' to fix.
    if (Req.Store.Project.Document()["triggers"] is JsonArray triggerList && triggerList.Count > 0)
    {
        var automationIds = Automations.List(Req.Store.Project.Document()["automations"]).Select(a => a.Id).ToHashSet();
        var (_, nowProblems) = Triggers.Check(triggerList, table, Req.Store.HasBugs, Req.Store.HasBacklog, automationIds);
        var (_, nextProblems) = Triggers.Check(triggerList, nextTable, Req.Store.HasBugs, Req.Store.HasBacklog, automationIds);
        foreach (var p in nextProblems.Except(nowProblems))
            held.Add($"Triggers: {p} Change the trigger in Settings › Automations first, or keep it.");
    }
    if (held.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", held), problems = held }, json, statusCode: 409);

    if (Req.Store.Project.SetSchema(next, nextResolutions, numberingChanged ? savedNumbering : null,
            keepSchema: untouched,
            keepResolutions: RecordTypes.Stores.Where(st => sentResolutions is null || !sentResolutions.Contains(st)).ToList()) is { } unwritable)
        return Results.Json(new { ok = false, error = $"{unwritable}; fix the file by hand first" }, json, statusCode: 409);
    // A record read by its prefix may be of another type now.
    Records.Reparse(Req.Store);
    return Results.Json(new
    {
        ok = true, schema = SchemaPayload(Req.Store.Project.RecordTypes()), numbering = Req.Store.Project.Numbering().ToJson(),
    }, json);
});

// The record-type table, as the UI and the skills read it (docs/record-types.md):
// every type of each store with its label, prefix, icon, parents and statuses —
// roles and resolutions included — each store's resolution catalogue, the schema
// it was built from, and what was wrong with the file. The same `recordTypes` and
// `resolutions` ride in /api/config's `schema`; this is for a reader that wants
// the table alone, like an agent with the bridge running (STORY-0072).
//
// What an agent needs besides the table is here too, so one read is enough:
// `numbering`, because a file is named by its type's prefix AND the store's
// padding, which the table does not carry; and `path`, the project.json the
// table was read from. The skills forbid taking an answer from a bridge that
// may be serving some other project, so they read this one only after
// checking that `path` is the file they resolved themselves — the same field
// GET /api/project has always sent. Served at /t/api/project/schema for the
// tracker, whose project.json is its own.
app.MapGet("/api/project/schema", () =>
{
    var table = Req.Store.Project.RecordTypes();
    return Results.Json(new
    {
        ok = true,
        path = Req.Store.Project.Path,
        recordTypes = table.ToJson(),
        resolutions = table.ResolutionsJson(),
        schema = table.Schema.ToJson(),
        numbering = Req.Store.Project.Numbering().ToJson(),
        warnings = table.Schema.Warnings.Concat(table.Warnings).Concat(table.TypeProblems).ToList(),
    }, json);
});

// The numbering, saved from Settings › Record types. A prefix the save replaces is
// kept as a previous one, so records written under it stay reachable.
app.MapPost("/api/project/numbering", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("numbering", out var nv) || nv.ValueKind != JsonValueKind.Object)
        return Results.Json(new { ok = false, error = "numbering object required" }, json, statusCode: 400);
    var problems = new List<string>();
    // The project's own types may hold prefixes too (STORY-0067).
    var next = Numbering.Parse(JsonNode.Parse(nv.GetRawText()), problems, Req.Store.Project.Schema().CustomTypes());
    if (problems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", problems), problems }, json, statusCode: 400);
    var saved = Numbering.Carry(Req.Store.Project.Numbering(), next);
    // A prefix still READ by one store or type — a default, or one an earlier
    // save replaced — cannot become another's: `STORY-7` written last year would
    // then name a bug. A clash the file already holds (an older save checked
    // less) is not this save's doing, so it does not stop it; a save that
    // changes nothing about it leaves it as it was.
    problems.AddRange(saved.Clashes().Except(Req.Store.Project.Numbering().Clashes()));
    if (problems.Count > 0)
        return Results.Json(new { ok = false, error = string.Join("\n", problems.Distinct()), problems = problems.Distinct() }, json, statusCode: 400);
    Req.Store.Project.SetNumbering(saved);
    Records.Reparse(Req.Store);
    return Results.Json(new { ok = true, numbering = saved.ToJson() }, json);
});

// ---- Git: the Changes pane and "commit after save" (GitService.cs) ---------

object GitPayload(Store s) => new
{
    ok = true,
    enabled = s.Git.Enabled,
    reason = s.Git.Enabled ? null : "This store is not in a git repository, so there is nothing to commit or push.",
    root = s.Git.Root,
    // Where Initialize git would put the repository, for the warning to name.
    home = s.GitHome,
    // No remotes at all is not "the branch has no upstream" (ahead -1): the
    // first is warned about, the second only said in the pane (STORY-0049).
    remotes = s.Git.Remotes(),
    branch = s.Git.Branch(),
    ahead = s.Git.Ahead(),
    settings = GitSettings.Parse(s.Project.Document()["git"]).ToJson(),
    files = s.Git.Changes().Select(c => GitFile(s, c.Path, c.Status)),
    others = s.Git.Others(),
    pushing = s.Git.Pushing,
    lastPush = s.Git.LastPush is { } lp ? new { at = lp.At.ToString("O"), ok = lp.Ok, message = lp.Message } : null,
};

// One changed record as the pane lists it: which half of the store it is in, its
// ref (the file's name, so it reads as the record does everywhere else) and its
// title — from the file, or from HEAD when the change is its deletion.
object GitFile(Store s, string rel, string status)
{
    var full = s.Git.Root is { } root ? Path.GetFullPath(Path.Combine(root, rel)) : rel;
    var store = s.HasBugs && string.Equals(Path.GetDirectoryName(full), Path.GetFullPath(s.BugsDir), StringComparison.OrdinalIgnoreCase)
        ? "bugs" : "backlog";
    var text = File.Exists(full) ? File.ReadAllText(full) : s.Git.Committed(rel);
    return new { path = rel, status, store, @ref = Path.GetFileNameWithoutExtension(full), title = FrontMatterTitle(text) };
}

// The `title:` line of a record's front matter, unquoted; "" when there is none.
static string FrontMatterTitle(string text)
{
    var lines = text.Replace("\r\n", "\n").Split('\n');
    if (lines.Length == 0 || lines[0].Trim() != "---") return "";
    for (var i = 1; i < lines.Length && lines[i].Trim() != "---"; i++)
    {
        if (!lines[i].StartsWith("title:", StringComparison.Ordinal)) continue;
        var v = lines[i]["title:".Length..].Trim();
        if (v.Length >= 2 && (v[0] == '"' || v[0] == '\'') && v[^1] == v[0]) v = v[1..^1].Replace("\\\"", "\"");
        return v;
    }
    return "";
}

app.MapGet("/api/git", () =>
{
    Req.Store.RefreshGit();
    return Results.Json(GitPayload(Req.Store), json);
});

// Initialize git / Add remote… (STORY-0049): only ever because somebody pressed
// it — in a warning, the Changes pane or Settings › Git. BugDesk never puts a
// store under git, or gives it a remote, by itself.
app.MapPost("/api/git/init", () =>
{
    var store = Req.Store;
    store.RefreshGit();
    if (store.Git.Enabled) return Results.Json(new { ok = false, error = $"This store is already in a git repository ({store.Git.Root})." }, json, statusCode: 409);
    var error = GitService.Init(store.GitHome);
    if (error is not null) return Results.Json(new { ok = false, error }, json, statusCode: 409);
    store.RefreshGit();
    store.Watcher.Broadcast("git", "{}");
    return Results.Json(GitPayload(store), json);
});

app.MapPost("/api/git/remote", async (HttpRequest req) =>
{
    Dictionary<string, JsonElement> body;
    try { body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new(); }
    catch (JsonException) { return Results.Json(new { ok = false, error = "the body must be JSON, with the remote's url" }, json, statusCode: 400); }
    var store = Req.Store;
    store.RefreshGit();
    if (!store.Git.Enabled) return Results.Json(new { ok = false, error = "this store is not in a git repository" }, json, statusCode: 409);
    var url = body.TryGetValue("url", out var uv) && uv.ValueKind == JsonValueKind.String ? uv.GetString() ?? "" : "";
    var error = store.Git.AddRemote(url);
    if (error is not null) return Results.Json(new { ok = false, error }, json, statusCode: 400);
    store.Watcher.Broadcast("git", "{}");
    return Results.Json(GitPayload(store), json);
});

// The diff, and both whole versions: the pane reads the front matter of each to
// say "Severity: high → critical" rather than show two YAML lines.
app.MapGet("/api/git/diff", (string? path) =>
{
    var git = Req.Store.Git;
    var rel = path ?? "";
    var full = git.Root is { } root ? Path.Combine(root, rel) : "";
    var after = full.Length > 0 && git.IsRecord(full) && File.Exists(full) ? File.ReadAllText(full) : "";
    return Results.Json(new { ok = true, path, diff = git.Diff(rel), before = git.Committed(rel), after }, json);
});

// Throw away one record's uncommitted changes (GitService.Discard). The page
// asks first; a new file goes to the trash, not away.
app.MapPost("/api/git/discard", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var store = Req.Store;
    if (!store.Git.Enabled) return Results.Json(new { ok = false, error = "this store is not in a git repository" }, json, statusCode: 409);
    var rel = body.TryGetValue("path", out var pv) && pv.ValueKind == JsonValueKind.String ? pv.GetString() ?? "" : "";
    if (rel.Length == 0) return Results.Json(new { ok = false, error = "path required" }, json, statusCode: 400);
    var error = store.Git.Discard(rel, Path.Combine(store.ConfigDir, "trash"));
    if (error is not null) return Results.Json(new { ok = false, error }, json, statusCode: 409);
    store.Watcher.Broadcast("git", "{}");
    return Results.Json(GitPayload(store), json);
});

// Commit the files the pane lists (or the ones named), with the message typed.
app.MapPost("/api/git/commit", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var git = Req.Store.Git;
    if (!git.Enabled) return Results.Json(new { ok = false, error = "this store is not in a git repository" }, json, statusCode: 409);
    var message = body.TryGetValue("message", out var mv) && mv.ValueKind == JsonValueKind.String ? (mv.GetString() ?? "").Trim() : "";
    var files = body.TryGetValue("files", out var fv) && fv.ValueKind == JsonValueKind.Array
        ? fv.EnumerateArray().Select(e => e.GetString() ?? "").Where(f => f.Length > 0).ToList()
        : git.Changes().Select(c => c.Path).ToList();
    if (files.Count == 0) return Results.Json(new { ok = false, error = "nothing to commit" }, json, statusCode: 400);
    if (message.Length == 0)
        message = files.Count == 1 ? $"{Path.GetFileNameWithoutExtension(files[0])}: record edits from the UI" : "Record edits from the UI";
    var error = git.Commit(files, message);
    if (error is not null) return Results.Json(new { ok = false, error }, json, statusCode: 409);
    Req.Store.Watcher.Broadcast("git", "{}");
    return Results.Json(GitPayload(Req.Store), json);
});

// After auto-saves: the record is left, or quiet for five minutes — ONE commit
// for everything it auto-saved, if the project commits after save.
app.MapPost("/api/git/settle", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var r = Refs.Parse(body.TryGetValue("ref", out var rv) && rv.ValueKind == JsonValueKind.String ? rv.GetString() : "", "bugs");
    if (!r.Ok) return Results.Json(new { ok = false, error = "ref required" }, json, statusCode: 400);
    var store = Req.Store;
    var path = r.Store == "bugs" ? Numbering.Current.Find(store.BugsDir, "bugs", r.Id)
                                 : Numbering.Current.Find(store.BacklogDir, "backlog", r.Id);
    if (path is null) return Results.Json(new { ok = false, error = "not found" }, json, statusCode: 404);
    var error = store.CommitAfterSave(new[] { path });
    return error is null ? Results.Json(new { ok = true }, json) : Results.Json(new { ok = false, error }, json, statusCode: 409);
});

// Push in the background; the pane asks again (or hears the `git` event) for the result.
app.MapPost("/api/git/push", () =>
{
    var store = Req.Store;
    if (!store.Git.Enabled) return Results.Json(new { ok = false, error = "this store is not in a git repository" }, json, statusCode: 409);
    store.Git.PushInBackground(() => store.Watcher.Broadcast("git", "{}"));
    return Results.Json(GitPayload(store), json);
});

app.MapPost("/api/project/git", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    bool B(string k) => body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.True;
    // Auto-save is per person now (Settings › Behaviour, STORY-0032): a save that
    // does not mention it keeps the project's, which still applies to anyone who
    // has not chosen their own.
    var was = GitSettings.Parse(Req.Store.Project.Document()["git"]);
    var mode = body.TryGetValue("autosave", out var am) && am.ValueKind == JsonValueKind.String ? am.GetString() ?? "off" : was.Autosave;
    var secs = body.TryGetValue("autosaveSeconds", out var asv) && asv.ValueKind == JsonValueKind.Number && asv.TryGetInt32(out var n) ? n : was.AutosaveSeconds;
    var next = new GitSettings(B("commitAfterSave"), B("pushAfterCommit") && B("commitAfterSave"), mode, secs).Normalised();
    Req.Store.Project.SetKey("git", next.ToJson());
    return Results.Json(GitPayload(Req.Store), json);
});

// Alert rules, saved from Settings › Alerts. A rule is a name, a store, a
// condition (the filter editor's expression), a level and how it is shown. The
// rules are checked here for shape; the page evaluates them (alerts.js).
app.MapPost("/api/project/alerts", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("alerts", out var av) || av.ValueKind != JsonValueKind.Array)
        return Results.Json(new { ok = false, error = "alerts array required" }, json, statusCode: 400);
    var problems = new List<string>();
    var cleaned = new JsonArray();
    var ids = new HashSet<string>();
    var n = 0;
    foreach (var r in av.EnumerateArray())
    {
        n++;
        string S(string k) => r.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
        bool B(string k) => r.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.True;
        var name = S("name");
        var store = S("store");
        var level = S("level");
        var id = S("id").Length > 0 ? S("id") : $"rule-{n}";
        if (name.Length == 0) { problems.Add($"rule {n}: it needs a name."); continue; }
        if (store is not ("bugs" or "backlog")) problems.Add($"'{name}': store must be bugs or backlog.");
        if (level is not ("info" or "warning" or "alert")) problems.Add($"'{name}': level must be info, warning or alert.");
        if (!r.TryGetProperty("expr", out var ex) || ex.ValueKind != JsonValueKind.Object || !ex.TryGetProperty("kind", out _))
            problems.Add($"'{name}': it needs a condition.");
        if (!ids.Add(id)) problems.Add($"two rules have the id '{id}'.");
        cleaned.Add(new JsonObject
        {
            ["id"] = id, ["name"] = name, ["store"] = store, ["level"] = level,
            ["toast"] = B("toast"), ["sticky"] = B("sticky"), ["enabled"] = !r.TryGetProperty("enabled", out var en) || en.ValueKind != JsonValueKind.False,
            ["expr"] = r.TryGetProperty("expr", out var e2) ? JsonNode.Parse(e2.GetRawText()) : null,
        });
    }
    if (problems.Count > 0) return Results.Json(new { ok = false, error = string.Join("\n", problems), problems }, json, statusCode: 400);
    Req.Store.Project.SetKey("alerts", cleaned);
    return Results.Json(new { ok = true, alerts = cleaned }, json);
});

// The workflow, saved from Settings › Workflow. Checked against the schema and
// refused whole on any problem, each with where it is and, for a flow step, the
// step's id — the editor shows them in its findings strip with Go to it.
app.MapPost("/api/project/workflow", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("workflow", out var wv) || wv.ValueKind is not (JsonValueKind.Object or JsonValueKind.Null))
        return Results.Json(new { ok = false, error = "workflow object required" }, json, statusCode: 400);
    var node = wv.ValueKind == JsonValueKind.Null ? null : JsonNode.Parse(wv.GetRawText());
    var problems = RecordWorkflow.Check(node, Req.Store.Project.RecordTypes());
    // A "Run an automation" step must name one the project has (STORY-0078).
    var automationIds = Automations.List(Req.Store.Project.Document()["automations"]).Select(a => a.Id).ToHashSet();
    foreach (var (where, message, nodeId) in Automations.MissingInSteps(node, automationIds))
        problems.Add(new(where, message, nodeId));
    if (problems.Count > 0)
        return Results.Json(new
        {
            ok = false,
            error = string.Join("\n", problems.Select(p => p.Message)),
            problems = problems.Select(p => new { where = p.Where, message = p.Message, node_id = p.NodeId }),
        }, json, statusCode: 400);
    Req.Store.Project.SetWorkflow(node);
    return Results.Json(new { ok = true, workflow = Req.Store.Project.Workflow() }, json);
});

// ---- Automations (STORY-0078, docs/automations.md) -------------------------
// A script or an API call a flow step runs. Defined in the committed
// project.json; a script runs on THIS machine only once allowed here, in
// projects.toml (Automations.cs says why). Every endpoint that changes them,
// changes an allowance or starts a run refuses a request from another site
// (Automations.CrossSite) — as every request that changes anything does (see
// "Requests from another site" above) — and, here, one whose body is not
// JSON. A page that re-points its own
// name at this machine (DNS rebinding) passes that check, and is stopped
// earlier, for every endpoint, by the Host check (HostNames.cs).
string AllowanceKeyOf(Store s) => ProjectsFile.AllowanceKey(s.IsTracker, s.Name);
var automationLogs = new System.Collections.Concurrent.ConcurrentDictionary<string, AutomationLog>();
string automationStateDir = ResolveStateDir(app.Environment.ContentRootPath);
AutomationLog LogOf(Store s) => automationLogs.GetOrAdd(AllowanceKeyOf(s), k => new AutomationLog(automationStateDir, k));
var automationSlots = new SemaphoreSlim(Automations.MaxConcurrentRuns);
var waitedAutomationSlots = new SemaphoreSlim(Automations.MaxConcurrentRuns);
var automationsWaiting = 0;
IResult Refused(string why, int status = 403) => Results.Json(new { ok = false, error = why }, json, statusCode: status);

async Task<object> AutomationsPayload(Store s)
{
    var allowed = projectsFile.Current.AllowedFor(AllowanceKeyOf(s));
    var root = s.GitHome;
    var defs = Automations.List(s.Project.Document()["automations"]);
    // Asked of all at once: an API call's may need its name looked up.
    var needsAll = await Task.WhenAll(defs.Select(Automations.NeedsAllowanceAsync));
    return new
    {
        ok = true,
        // BUGDESK_AUTOMATIONS=off: nothing runs on this machine.
        off = Automations.Off,
        // Several people behind one host: allowing is the host's, in its file.
        hostManaged = trustedUserHeader.Value is not null,
        projectsFile = projectsFile.Path,
        table = ProjectsFile.AllowanceHeader(s.IsTracker, s.Name),
        automations = defs.Select((d, i) =>
        {
            var needs = needsAll[i];
            var hash = needs ? Automations.Hash(d, root) : null;
            return new
            {
                id = d.Id,
                label = d.Label,
                kind = d.Kind,
                commandLine = d.Kind == "script" ? Automations.CommandLine(d) : null,
                method = d.Kind == "http" ? d.Method : null,
                url = d.Kind == "http" ? d.Url : null,
                // As the server read them: the card shows these, not
                // project.json as written, so what is allowed is what runs.
                headers = d.Kind == "http" ? d.Headers.Select(h => new[] { h.Key, h.Value }) : null,
                body = d.Kind == "http" ? d.Body : null,
                timeout = d.Timeout,
                // A script, an API call that sends a secret, and one to this
                // machine or the local network, run only once allowed here.
                needsAllowance = needs,
                // The project's own files the allowance also covers (a script
                // named in the arguments): a change to one asks again.
                files = d.Kind == "script" ? Automations.PinnedFiles(d, root) : new List<string>(),
                state = Automations.AllowState(d, needs, allowed, root),
                hash,
                line = hash is null ? null : ProjectsFile.AllowanceLine(d.Id, hash),
            };
        }),
        config = s.Project.Document()["automations"]?.DeepClone() ?? new JsonArray(),
        // The record events that run them (STORY-0079), as project.json holds them.
        triggers = s.Project.Document()["triggers"]?.DeepClone() ?? new JsonArray(),
        triggersPerMinute = Triggers.PerMinute,
    };
}

/// The record a run is about, as the API sends it, with its reference, type
/// and status — or the reason there is none.
/// <paramref name="backlog"/>, when given, is the backlog already read (for a
/// batch of trigger events), so it is not read again for each.
(JsonObject? Record, string Ref, string Type, string Status, string? Error) AutomationRecord(Store s, string store, int id,
    IReadOnlyList<BacklogItem>? backlog = null)
{
    if (store == "bugs")
    {
        if (!s.HasBugs) return (null, "", "", "", $"{s.Name} has no bug store");
        var bug = LoadOne(s.BugsDir, id);
        if (bug is null) return (null, "", "", "", "no such record");
        var node = JsonSerializer.SerializeToNode(BugCalc.For(s.Project).With(bug), json) as JsonObject;
        var bugRef = Path.GetFileNameWithoutExtension(BugPath(s.BugsDir, id));
        if (node is not null) node["ref"] = bugRef;
        return (node, bugRef, bug.Type, bug.Status, null);
    }
    if (store == "backlog")
    {
        if (!s.HasBacklog) return (null, "", "", "", $"{s.Name} has no backlog");
        var all = backlog ?? LoadBacklog(s.BacklogDir);
        var item = all.FirstOrDefault(i => i.Id == id);
        if (item is null) return (null, "", "", "", "no such record");
        var node = JsonSerializer.SerializeToNode(FullItem(all, item), json) as JsonObject;
        var itemRef = Path.GetFileNameWithoutExtension(item.FileName);
        if (node is not null) node["ref"] = itemRef;
        return (node, itemRef, item.Type, item.Status, null);
    }
    return (null, "", "", "", "store must be bugs or backlog");
}

/// Run one automation, or say why it may not run; log it, and tell every open
/// page (live.js), which raises an alert when it failed.
async Task<(JsonObject Entry, Automations.RunResult Result)> ExecuteAutomation(Store s, Automations.Def d, Automations.RunInput input, bool waited, string? by)
{
    // Asked once for the run: it may need a name looked up.
    var needs = await Automations.NeedsAllowanceAsync(d);
    // The automation's name is not in these: every place that shows one (the
    // action's error, the alert, Recent runs) puts the name in front itself.
    Automations.RunResult? Refusal()
    {
        if (Automations.Off)
            return new(false, "off", "", "", false, null, null, 0, "automations are off on this machine (BUGDESK_AUTOMATIONS=off)");
        var state = Automations.AllowState(d, needs, projectsFile.Current.AllowedFor(AllowanceKeyOf(s)), input.Root);
        return state == "allowed" ? null : new(false, "not-allowed", "", "", false, null, null, 0, state == "changed"
            ? "it changed since it was allowed on this machine. Look at it and allow it again in Settings › Automations."
            : "it is not allowed on this machine. Allow it in Settings › Automations.");
    }
    var r = Refusal();
    if (r is null)
    {
        // A few at a time: a mass action or a burst of saves must not start a
        // process per record all at once. The rest wait their turn — runs
        // somebody waits for (an action they clicked) in a line of their own,
        // so they never wait behind a pile of background runs, and only so long.
        var slots = waited ? waitedAutomationSlots : automationSlots;
        if (!waited && Interlocked.Increment(ref automationsWaiting) > Automations.MaxQueuedRuns)
        {
            Interlocked.Decrement(ref automationsWaiting);
            r = new(false, "busy", "", "", false, null, null, 0,
                $"more than {Automations.MaxQueuedRuns} runs are waiting on this machine, so this one was not started");
        }
        else
        {
            bool turn;
            try
            {
                turn = await slots.WaitAsync(waited ? TimeSpan.FromSeconds(Automations.WaitedQueueSeconds) : Timeout.InfiniteTimeSpan,
                    app.Lifetime.ApplicationStopping);
            }
            finally { if (!waited) Interlocked.Decrement(ref automationsWaiting); }
            if (!turn)
                r = new(false, "busy", "", "", false, null, null, 0,
                    $"{Automations.MaxConcurrentRuns} runs were already going on this machine, and none ended within {Automations.WaitedQueueSeconds} s. Try again in a moment.");
            else
                try
                {
                    // Checked again now that it is its turn: a pull while it
                    // waited may have changed the script, or taken it away.
                    // Allowed here, an API call may reach the local network.
                    r = Refusal();
                    if (r is null)
                    {
                        // From the moment it starts, a record write that names
                        // this run fires no triggers, and an outside edit made
                        // while it goes fires none on the record it is about,
                        // nor any trigger that runs it again (Triggers.cs).
                        Triggers.NoteRun(AllowanceKeyOf(s), input.RunId);
                        using var going = Triggers.RunningOn(AllowanceKeyOf(s), input.Ref, d.Id);
                        r = await Automations.Run(d, input with { MayReachLocal = needs }, app.Lifetime.ApplicationStopping);
                    }
                }
                finally { slots.Release(); }
        }
    }
    // The answer to a call that sends a secret is not kept, nor sent to every
    // open page: it may hold what the secret unlocked (an access token), which
    // the [secret] scrub cannot know. Whoever waited for it still gets it.
    var entry = LogOf(s).Add(d, d.Id, input, r, waited, by, keepOutput: !Automations.SendsSecret(d));
    // Names and outcomes only: never an address, a header or a value, any of
    // which may carry a secret.
    app.Logger.LogInformation("BugDesk: automation {id} ({kind}) for {ref}: {outcome} in {ms} ms",
        d.Id, d.Kind, input.Ref.Length > 0 ? input.Ref : "no record", r.Outcome, r.Ms);
    // Several people behind one host: the others see that it ran and how it
    // went, not what it said (GET /api/automations/runs gives that to whoever started it).
    var announced = trustedUserHeader.Value is null ? entry : WithoutOutput(entry);
    try { s.Watcher.Announce("automation", announced); } catch { /* nobody listening */ }
    return (entry, r);
}

// ---- Triggers (STORY-0079, Triggers.cs) -------------------------------------
// A record was created, changed status or assignee, or got a comment
// (RecordEvents.cs says how that is known). Each enabled trigger that matches
// starts its automation once, in the background, after the write: the save has
// already answered, and nothing here can fail it. A change picked up from disk
// fires only a trigger that says `external: true`. The changes come a batch at
// a time (one request's, or what the watcher saw together), so a mass action
// or a pull reads the backlog once, not once per record.
RecordEvents.Handler = FireTriggers;

async Task FireTriggers(Store s, IReadOnlyList<RecordChange> changes)
{
    // In the background there is no request: the record types are this store's.
    Req.Maybe = s;
    var doc = s.Project.Document();
    var all = Triggers.List(doc["triggers"]).Where(t => t.Enabled).ToList();
    if (all.Count == 0) return;
    var defs = Automations.List(doc["automations"]);
    var project = AllowanceKeyOf(s);
    // Read once for the batch, and only if some change needs it.
    IReadOnlyList<BacklogItem>? backlog = null;
    // May each automation run on this machine? Asked once for the batch.
    var mayRun = new Dictionary<string, string?>(StringComparer.Ordinal);
    async Task<string?> WhyNotHere(Automations.Def d)
    {
        if (mayRun.TryGetValue(d.Id, out var known)) return known;
        var state = Automations.Off ? "off"
            : Automations.AllowState(d, await Automations.NeedsAllowanceAsync(d), projectsFile.Current.AllowedFor(project), s.GitHome);
        return mayRun[d.Id] = state == "allowed" ? null : state;
    }
    void Log(Automations.Def? d, string automation, Automations.RunInput input, Automations.RunResult r, string? by)
    {
        var entry = LogOf(s).Add(d, automation, input, r, waited: false, by);
        app.Logger.LogInformation("BugDesk: trigger {trigger} for {ref}: {outcome}", input.Trigger, input.Ref, r.Outcome);
        try { s.Watcher.Announce("automation", trustedUserHeader.Value is null ? entry : WithoutOutput(entry)); } catch { /* nobody listening */ }
    }
    // A run that had its turn but never started (the machine's queue was full,
    // or it stopped being allowed while it waited) gives the turn back: only
    // runs that really start count against the minute's 30.
    async Task RunCounted(Automations.Def d, Automations.RunInput input, string? by)
    {
        try
        {
            var (_, result) = await ExecuteAutomation(s, d, input, false, by);
            if (result.Outcome is "busy" or "off" or "not-allowed") Triggers.GiveTurnBack(project);
        }
        catch (Exception ex) { app.Logger.LogWarning(ex, "BugDesk: trigger {trigger} for {ref} could not run", input.Trigger, input.Ref); }
    }

    foreach (var change in changes)
    {
        try
        {
            // What could fire, before the record is read: the type is the only
            // thing that needs it.
            var candidates = all.Where(t => (!change.External || t.External)
                && Triggers.Matches(t, change.Store, null, change.Event, change.From, change.To)).ToList();
            if (candidates.Count == 0) continue;
            // An outside edit made while a run on that record went is most
            // likely that run's own script writing it: starting it again could
            // go on for ever. Asked by when the edit was made, not now.
            var at = change.At == default ? DateTime.UtcNow : change.At;
            var seen = change.Seen == default ? at : change.Seen;
            if (change.External && Triggers.IsRunningOn(project, change.Ref, at, seen))
            {
                app.Logger.LogInformation("BugDesk: {ref} changed on disk while an automation ran on it; no triggers fire", change.Ref);
                continue;
            }
            // Nor does it start an automation that was running at the time, on
            // any record: its script may edit other records' files (a parent, a
            // linked record), and their triggers would start it again, in a
            // ring that only the rate limit would stop. A change somebody else
            // made at that moment (a pull) is held back too, so it is listed as
            // skipped, once in a while per trigger, for somebody to see what did
            // not run; the record's own guard above is the script's own edit,
            // and is not listed.
            if (change.External)
            {
                var looping = candidates.Where(t => Triggers.IsAutomationRunning(project, t.Automation, at, seen)).ToList();
                foreach (var t in looping)
                {
                    app.Logger.LogInformation("BugDesk: {ref} changed on disk while {automation} ran; trigger {trigger} does not fire",
                        change.Ref, t.Automation, t.Id);
                    if (!Triggers.SayNow($"{project}|{t.Id}|loop")) continue;
                    var d = defs.FirstOrDefault(a => a.Id == t.Automation);
                    var input = new Automations.RunInput(s.Name, change.Store, null, change.Ref, "", "",
                        new Dictionary<string, string>(), change.Event, Guid.NewGuid().ToString("N")[..12], s.GitHome,
                        EventFrom: change.From, EventTo: change.To, Trigger: t.Id);
                    Log(d, t.Automation, input, new(false, "skipped", "", "", false, null, null, 0,
                        $"skipped (loop guard): {change.Ref} changed on disk while {t.Automation} was running, and that may be its own script's edit. Its other skips for this reason in the next {Triggers.NotAllowedEvery.TotalMinutes:0} minutes are not listed."), change.By);
                }
                candidates = candidates.Except(looping).ToList();
                if (candidates.Count == 0) continue;
            }
            // Those that may not run on this machine go now, before anything is
            // read or counted. The trigger is in the shared project.json and the
            // allowance is this machine's, so "not allowed here" is often meant:
            // it is listed now and then, quietly (no alert), and never counted
            // against the rate limit. Automations switched off: nothing at all.
            // A trigger whose automation is gone (a merge can leave one: one
            // branch takes the automation out, another adds a trigger for it)
            // is a real problem, but one that every change would report again:
            // it too is listed, with an alert, once in a while.
            var runnable = new List<(Triggers.Def T, Automations.Def? D)>();
            foreach (var t in candidates)
            {
                var d = defs.FirstOrDefault(a => a.Id == t.Automation);
                var why = d is null ? null : await WhyNotHere(d);
                if (why == "off") continue;
                if (why is not null && !Triggers.MaySay($"{project}|{t.Id}"))
                {
                    app.Logger.LogDebug("BugDesk: trigger {trigger} for {ref}: not allowed here", t.Id, change.Ref);
                    continue;
                }
                if (d is null && !Triggers.MaySay($"{project}|{t.Id}|missing"))
                {
                    app.Logger.LogDebug("BugDesk: trigger {trigger} for {ref}: its automation is gone", t.Id, change.Ref);
                    continue;
                }
                runnable.Add((t, d));
            }
            if (runnable.Count == 0) continue;

            // The record as it is now. Gone already (a save taken back): nothing
            // fires. Read while no save of it is going: on Windows a save that
            // arrived during the read would fail (Store.ReadingRecords).
            var recordPath = Path.Combine(change.Store == "bugs" ? s.BugsDir : s.BacklogDir, change.Ref + ".md");
            if (change.Store == "backlog" && s.HasBacklog && backlog is null)
            {
                var dir = s.BacklogDir;
                var paths = changes.Where(c => c.Store == "backlog").Select(c => Path.Combine(dir, c.Ref + ".md"));
                backlog = await s.ReadingRecords(paths, () => LoadBacklog(dir));
            }
            var (record, recRef, type, status, missing) = change.Store == "bugs"
                ? await s.ReadingRecords(new[] { recordPath }, () => AutomationRecord(s, change.Store, change.Id, backlog))
                : AutomationRecord(s, change.Store, change.Id, backlog);
            if (missing is not null || record is null) continue;
            foreach (var (t, d) in runnable.Where(x => Triggers.Matches(x.T, change.Store, type, change.Event, change.From, change.To)))
            {
                var input = new Automations.RunInput(s.Name, change.Store, record, recRef, type, status,
                    new Dictionary<string, string>(), change.Event, Guid.NewGuid().ToString("N")[..12], s.GitHome,
                    EventFrom: change.From, EventTo: change.To, Trigger: t.Id);
                // The params are templates over the record and the event.
                var parameters = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var (k, v) in t.Params)
                    if (Automations.ParamName.IsMatch(k))
                        try { parameters[k] = Automations.Render(v, input); }
                        catch (InvalidOperationException) { parameters[k] = ""; }
                input = input with { Params = parameters };
                if (d is null)
                {
                    if (!Triggers.SayNow($"{project}|{t.Id}|missing")) continue;
                    Log(null, t.Automation, input, new(false, "failed", "", "", false, null, null, 0,
                        $"the trigger '{t.Id}' runs the automation '{t.Automation}', which this project does not have. Change the trigger in Settings › Automations. Its other misses in the next {Triggers.NotAllowedEvery.TotalMinutes:0} minutes are not listed."), change.By);
                    continue;
                }
                if (await WhyNotHere(d) is { } notHere)
                {
                    if (!Triggers.SayNow($"{project}|{t.Id}")) continue;
                    Log(d, t.Automation, input, new(false, "not-allowed", "", "", false, null, null, 0, notHere == "changed"
                        ? $"it changed since it was allowed on this machine, so it did not run here. Look at it and allow it again in Settings › Automations if it should run here. Its other misses in the next {Triggers.NotAllowedEvery.TotalMinutes:0} minutes are not listed."
                        : $"it is not allowed on this machine, so it did not run here. Allow it in Settings › Automations if it should run here. Its other misses in the next {Triggers.NotAllowedEvery.TotalMinutes:0} minutes are not listed."), change.By);
                    continue;
                }
                if (!Triggers.TakeTurn(project))
                {
                    Log(d, t.Automation, input, new(false, "skipped", "", "", false, null, null, 0,
                        $"skipped (rate limit): more than {Triggers.PerMinute} trigger runs in a minute in this project"), change.By);
                    continue;
                }
                _ = RunCounted(d, input, change.By);
            }
        }
        catch (Exception ex)
        {
            app.Logger.LogWarning(ex, "BugDesk: the triggers for {ref} could not be started", change.Ref);
        }
    }
}

JsonObject WithoutOutput(JsonObject entry)
{
    var copy = (JsonObject)entry.DeepClone();
    copy["output"] = "";
    copy["errors"] = "";
    copy["outputHidden"] = true;
    return copy;
}

app.MapGet("/api/automations", async () => Results.Json(await AutomationsPayload(Req.Store), json));

app.MapGet("/api/automations/runs", () =>
{
    var runs = LogOf(Req.Store).All();
    // Several people behind one host: what a run said is shown only to whoever started it.
    // A trigger run is the save's: it is shown to whoever made it. One that
    // nobody signed in set off (an outside edit) is shown to nobody, rather
    // than to any request that came without the header.
    var me = Req.User ?? "";
    JsonNode? Shown(JsonNode? r)
    {
        if (trustedUserHeader.Value is null || r is not JsonObject o) return r?.DeepClone();
        var by = (o["by"] as JsonValue)?.GetValue<string>() ?? "";
        var trigger = (o["trigger"] as JsonValue)?.GetValue<string>() ?? "";
        return by == me && (by.Length > 0 || trigger.Length == 0) ? o.DeepClone() : WithoutOutput(o);
    }
    return Results.Json(new { ok = true, runs = new JsonArray(runs.Reverse().Select(Shown).ToArray()) }, json);
});

// Saved from Settings › Automations. Checked whole, like the workflow: any
// problem refuses the save with every problem listed. Taking away an
// automation a flow step still runs is refused too, with the step named.
app.MapPost("/api/project/automations", async (HttpRequest req) =>
{
    if (Automations.CrossSite(req, hostSecretOn) is { } refused) return Refused(refused);
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("automations", out var av) || av.ValueKind != JsonValueKind.Array)
        return Refused("automations array required", 400);
    var (clean, problems) = Automations.Check(JsonNode.Parse(av.GetRawText())!.AsArray());
    var ids = clean.Select(a => (a?["id"] as JsonValue)?.GetValue<string>() ?? "").ToHashSet();
    foreach (var (_, message, _) in Automations.MissingInSteps(Req.Store.Project.Workflow(), ids))
        problems.Add($"Workflow: {message} Take the step out first, or keep the automation.");
    // The triggers (STORY-0079) are saved with them, and checked against the
    // automations this save leaves. A save without them keeps the file's,
    // which must still name automations that exist.
    var sentTriggers = body.TryGetValue("triggers", out var tv) && tv.ValueKind != JsonValueKind.Null;
    if (sentTriggers && tv.ValueKind != JsonValueKind.Array) return Refused("triggers is a list", 400);
    var cleanTriggers = new JsonArray();
    if (sentTriggers)
    {
        List<string> triggerProblems;
        (cleanTriggers, triggerProblems) = Triggers.Check(JsonNode.Parse(tv.GetRawText())!.AsArray(), Req.Store.Project.RecordTypes(),
            Req.Store.HasBugs, Req.Store.HasBacklog, ids);
        problems.AddRange(triggerProblems.Select(p => $"Triggers: {p}"));
    }
    else
        foreach (var t in Triggers.List(Req.Store.Project.Document()["triggers"]).Where(t => !ids.Contains(t.Automation)))
            problems.Add($"Triggers: the trigger '{t.Id}' runs the automation '{t.Automation}'. Change the trigger first, or keep the automation.");
    if (problems.Count > 0) return Results.Json(new { ok = false, error = string.Join("\n", problems), problems }, json, statusCode: 400);
    // In one write: a trigger read in between must never see the new
    // automations with the old triggers.
    if (sentTriggers) Req.Store.Project.SetKeys(("automations", clean), ("triggers", cleanTriggers));
    else Req.Store.Project.SetKey("automations", clean);
    app.Logger.LogInformation("BugDesk: {count} automation(s) and {triggers} trigger(s) saved for {store}", clean.Count, cleanTriggers.Count, Req.Store.Name);
    return Results.Json(await AutomationsPayload(Req.Store), json);
});

// Allow a script on this machine, or take that away. projects.toml is this
// machine's; behind a host with several people (BUGDESK_TRUSTED_USER_HEADER)
// it is the host's, and nobody allows anything from a browser.
async Task<IResult> SetAllowance(HttpRequest req, string id, bool allow)
{
    if (Automations.CrossSite(req, hostSecretOn) is { } refused) return Refused(refused);
    var s = Req.Store;
    if (trustedUserHeader.Value is not null)
        return Refused($"automations are allowed on the host, not from here: add the line to {ProjectsFile.AllowanceHeader(s.IsTracker, s.Name)} in projects.toml on the host", 409);
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var d = Automations.List(s.Project.Document()["automations"]).FirstOrDefault(a => a.Id == id);
    if (allow)
    {
        if (d is null) return Refused($"there is no automation '{id}'", 404);
        if (!await Automations.NeedsAllowanceAsync(d)) return Refused($"'{d.Label}' calls an API on the internet and sends no secret; it needs no allowing", 400);
        var hash = Automations.Hash(d, s.GitHome);
        // What the person looked at must be what is allowed: project.json, or
        // a script it runs, may have changed (a pull) since the page showed it.
        // So the page must say what it showed; without that nothing is allowed.
        if (!body.TryGetValue("hash", out var seen) || seen.ValueKind != JsonValueKind.String || (seen.GetString() ?? "").Length == 0)
            return Refused("say which version to allow: send the hash the page showed", 400);
        if (seen.GetString() != hash)
            return Refused($"'{d.Label}' changed since the page showed it; look at it again", 409);
        projectsFile.Allow(s.IsTracker, s.Name, d.Id, hash);
        app.Logger.LogInformation("BugDesk: automation {id} allowed on this machine for {store}", d.Id, s.Name);
    }
    else
    {
        projectsFile.Disallow(s.IsTracker, s.Name, id);
        app.Logger.LogInformation("BugDesk: automation {id} no longer allowed on this machine for {store}", id, s.Name);
    }
    return Results.Json(await AutomationsPayload(s), json);
}
app.MapPost("/api/automations/{id}/allow", (HttpRequest req, string id) => SetAllowance(req, id, true));
app.MapPost("/api/automations/{id}/disallow", (HttpRequest req, string id) => SetAllowance(req, id, false));

// Start a run: a flow's step (waiting or not), or Settings' Test run.
// `{automation, store?, id?, params?, wait?, event?}`. Waiting, the answer is
// the run's outcome and output; not waiting, it is sent as the run starts,
// and how it went reaches the page as an `automation` event and the log.
app.MapPost("/api/automations/run", async (HttpRequest req) =>
{
    if (Automations.CrossSite(req, hostSecretOn) is { } refused) return Refused(refused);
    var s = Req.Store;
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    string S(string k) => body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";
    var id = S("automation");
    var d = Automations.List(s.Project.Document()["automations"]).FirstOrDefault(a => a.Id == id);
    if (d is null) return Refused($"there is no automation '{id}' in this project", 404);
    var ev = S("event");
    if (ev.Length == 0) ev = "flow";
    if (ev.Length > 40 || !ev.All(c => char.IsAsciiLetterLower(c) || c == '-')) return Refused("event is a word like flow or test", 400);

    var parameters = new Dictionary<string, string>(StringComparer.Ordinal);
    if (body.TryGetValue("params", out var pv) && pv.ValueKind == JsonValueKind.Object)
        foreach (var p in pv.EnumerateObject())
        {
            if (!Automations.ParamName.IsMatch(p.Name))
                return Refused($"'{p.Name}' is not a param name", 400);
            var value = p.Value.ValueKind == JsonValueKind.String ? p.Value.GetString() ?? "" : p.Value.GetRawText();
            if (value.Length > Automations.OutputCap) return Refused($"the param {p.Name} is too long", 400);
            parameters[p.Name] = value;
        }

    JsonObject? record = null;
    string recRef = "", recType = "", recStatus = "", recStore = S("store");
    if (recStore.Length > 0)
    {
        if (!body.TryGetValue("id", out var iv) || !iv.TryGetInt32(out var recId)) return Refused("id is the record's number", 400);
        var (rec, r, t, st, why) = AutomationRecord(s, recStore, recId);
        if (why is not null) return Refused(why, 404);
        (record, recRef, recType, recStatus) = (rec, r, t, st);
    }
    // A script runs in the project's root — the folder its stores sit in —
    // and nowhere else: a relative path in its command means the same there
    // on every machine.
    var input = new Automations.RunInput(s.Name, recStore, record, recRef, recType, recStatus, parameters, ev,
        Guid.NewGuid().ToString("N")[..12], s.GitHome);
    var wait = body.TryGetValue("wait", out var w) && w.ValueKind == JsonValueKind.True;
    if (!wait)
    {
        var by = Req.User;
        _ = Task.Run(() => ExecuteAutomation(s, d, input, false, by));
        return Results.Json(new { ok = true, runId = input.RunId, started = true }, json);
    }
    var (entry, result) = await ExecuteAutomation(s, d, input, true, Req.User);
    return Results.Json(new
    {
        ok = result.Ok, runId = input.RunId, outcome = result.Outcome, error = result.Error,
        output = result.Output, errors = result.Errors, truncated = result.Truncated, run = entry,
    }, json);
});

// The shared dashboards (EPIC-0033), in the committed project.json beside the
// schema and the workflow. Saved ONE dashboard at a time, so every other entry —
// a hand-edited one the UI cannot read included — stays exactly as it is.
app.MapGet("/api/project/dashboards", () =>
{
    var (list, broken) = Req.Store.Project.Dashboards();
    return Results.Json(new { ok = true, dashboards = list, broken }, json);
});
app.MapPost("/api/project/dashboards", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("dashboard", out var dv) || dv.ValueKind != JsonValueKind.Object)
        return Results.Json(new { ok = false, error = "dashboard object required" }, json, statusCode: 400);
    var entry = JsonNode.Parse(dv.GetRawText())!.AsObject();
    var id = entry["id"] is JsonValue iv && iv.TryGetValue<string>(out var s) ? s : "";
    var name = entry["name"] is JsonValue nv && nv.TryGetValue<string>(out var n) ? n.Trim() : "";
    if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$") || name.Length == 0
        || (entry["tiles"] is not null && entry["tiles"] is not JsonArray))
        return Results.Json(new { ok = false, error = "a dashboard needs an id, a name and a list of tiles" }, json, statusCode: 400);
    var refused = Req.Store.Project.UpsertDashboard(entry);
    return refused is null
        ? Results.Json(new { ok = true, dashboard = entry }, json)
        : Results.Json(new { ok = false, error = refused }, json, statusCode: 409);
});
app.MapDelete("/api/project/dashboards/{id}", (string id) =>
{
    var refused = Req.Store.Project.RemoveDashboard(id);
    return refused is null
        ? Results.Json(new { ok = true }, json)
        : Results.Json(new { ok = false, error = refused }, json, statusCode: 409);
});
// The project views: saved filters shared through the committed project.json,
// beside each person's own (/api/filters, in the profile). Kept like the
// dashboards, one view at a time; the expression is the UI's business, so only
// what makes a view listable is checked here.
app.MapGet("/api/project/views", () =>
{
    var (list, broken) = Req.Store.Project.Views();
    return Results.Json(new { ok = true, views = list, broken }, json);
});
app.MapPost("/api/project/views", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("view", out var vv) || vv.ValueKind != JsonValueKind.Object)
        return Results.Json(new { ok = false, error = "view object required" }, json, statusCode: 400);
    var entry = JsonNode.Parse(vv.GetRawText())!.AsObject();
    var id = entry["id"] is JsonValue iv && iv.TryGetValue<string>(out var s) ? s : "";
    var label = entry["label"] is JsonValue lv && lv.TryGetValue<string>(out var l) ? l.Trim() : "";
    var scope = entry["scope"] is JsonValue sv && sv.TryGetValue<string>(out var sc) ? sc : "";
    if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$") || label.Length == 0
        || (scope != "bugs" && scope != "backlog") || entry["expr"] is not JsonObject)
        return Results.Json(new { ok = false, error = "a view needs an id, a label, a scope (bugs or backlog) and an expression" }, json, statusCode: 400);
    var refused = Req.Store.Project.UpsertView(entry);
    if (refused is not null) return Results.Json(new { ok = false, error = refused }, json, statusCode: 409);
    var (list, broken) = Req.Store.Project.Views();
    return Results.Json(new { ok = true, view = entry, views = list, broken }, json);
});
app.MapDelete("/api/project/views/{id}", (string id) =>
{
    var refused = Req.Store.Project.RemoveView(id);
    if (refused is not null) return Results.Json(new { ok = false, error = refused }, json, statusCode: 409);
    var (list, broken) = Req.Store.Project.Views();
    return Results.Json(new { ok = true, views = list, broken }, json);
});
// Every record's status changes (its History section), by id — what a dashboard
// tile needs to say WHEN something was finished. One request for the store
// rather than one per record; the summaries carry only a count.
app.MapGet("/api/dashboards/status_history", (string? store) =>
{
    static object Rows(List<HistoryEntry> h) =>
        h.Where(e => e.Field == "status").Select(e => new { date = e.Date, from = e.From, to = e.To }).ToList();
    var history = store == "backlog"
        ? LoadBacklog(Req.Store.BacklogDir).GroupBy(i => i.Id).ToDictionary(g => g.Key.ToString(), g => Rows(g.First().History))
        : LoadAll(Req.Store.BugsDir).GroupBy(b => b.Id).ToDictionary(g => g.Key.ToString(), g => Rows(g.First().History));
    return Results.Json(new { ok = true, history }, json);
});

// Add or update ONE person without having to send the whole roster — what an
// agent does when it notices a name that is not on the list yet.
app.MapPost("/api/project/collaborator", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var name = body.TryGetValue("name", out var n) ? (n.GetString() ?? "").Trim() : "";
    if (name.Length == 0)
        return Results.Json(new { ok = false, error = "name required" }, json, statusCode: 400);
    var agent = body.TryGetValue("agent", out var a) ? a.GetString() : null;
    var saved = Req.Store.Project.Upsert(name, agent, out var wrote);
    if (saved is null)
        return Results.Json(new { ok = false, error = "project.json does not parse; fix it before adding anyone" }, json, statusCode: 409);
    Req.Store.NoteRoster(wrote);
    Req.Store.Team?.Announce();
    return Results.Json(new { ok = true, collaborator = saved, assignees = Req.Store.Project.Assignees() }, json);
});

// The UI's own preference bag, stored in the profile so it follows the person
// rather than the browser (localStorage does not survive a different machine,
// and BugDesk is a tool you run from wherever the repo is checked out).
app.MapGet("/api/user/settings", () =>
    Results.Json(new { ok = true, settings = Req.Store.Users.Settings() }, json));

app.MapPost("/api/user/settings", async (HttpRequest req) =>
{
    if (JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()) is not JsonObject patch)
        return Results.Json(new { ok = false, error = "expected a JSON object of settings" }, json, statusCode: 400);
    Req.Store.Users.MergeSettings(patch);
    return Results.Json(new { ok = true, settings = Req.Store.Users.Settings() }, json);
});

// ---- Custom queue filters -------------------------------------------------
// The UI authors filter expressions (an AST); the bridge only stores the JSON
// array verbatim — their shape is the UI's business, so nothing here parses it.
// POST is a FULL REPLACE of the list, which is what the UI's store does anyway.
//
// Filters are PER USER: they live in the profile, not in a shared file. Two
// people on the same repo have different questions to ask of the same bugs.
// A pre-profile server/state/filters.json is folded into the profile once (see
// MigrateLegacyFilters) rather than being abandoned on disk.
app.MapGet("/api/filters", () => Results.Json(new { ok = true, filters = Req.Store.Users.Filters() }, json));

app.MapPost("/api/filters", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    if (!body.TryGetValue("filters", out var list) || list.ValueKind != JsonValueKind.Array)
        return Results.Json(new { ok = false, error = "filters array required" }, json, statusCode: 400);
    if (Req.Store.Users.ActiveSlug is null)
        return Results.Json(new { ok = false, error = "no user profile yet — set a name first" }, json, statusCode: 409);
    Req.Store.Users.SetFilters(JsonNode.Parse(list.GetRawText())!.AsArray());
    return Results.Json(new { ok = true, filters = Req.Store.Users.Filters() }, json);
});

// ---- Workspace layout -----------------------------------------------------
// @flexdesk/host's state capability calls these two by name (see
// createPywebviewHost in the FlexDesk package). They once fell through to a
// permissive catch-all that answered {ok:true} to a READ — so the WM received the
// object `{ok:true}` where a saved layout should have been and every tile
// arrangement was lost on reload. That catch-all is gone (see the end of the
// endpoint list). They are per-user, like the filters.
app.MapPost("/api/workspace_state_read", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var path = body.TryGetValue("path", out var p) ? p.GetString() ?? "" : "";
    return Results.Json(new { ok = true, result = Req.Store.Users.ReadState(path) }, json);
});

app.MapPost("/api/workspace_state_write", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var path = body.TryGetValue("path", out var p) ? p.GetString() ?? "" : "";
    var data = body.TryGetValue("data", out var d) ? d.GetString() ?? "" : "";
    var wrote = Req.Store.Users.WriteState(path, data);
    return Results.Json(new { ok = true, result = new { ok = wrote } }, json);
});

// The same pair for what is yours across every project and the tracker — your
// personal dashboards. Same shapes, but one folder whichever store asks; see
// StoreRegistry.ReadPersonal.
app.MapPost("/api/personal_state_read", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var path = body.TryGetValue("path", out var p) ? p.GetString() ?? "" : "";
    return Results.Json(new { ok = true, result = stores.ReadPersonal(Req.Store.Users.ActiveSlug, path) }, json);
});

app.MapPost("/api/personal_state_write", async (HttpRequest req) =>
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body, json) ?? new();
    var path = body.TryGetValue("path", out var p) ? p.GetString() ?? "" : "";
    var data = body.TryGetValue("data", out var d) ? d.GetString() ?? "" : "";
    var wrote = stores.WritePersonal(Req.Store.Users.ActiveSlug, path, data);
    return Results.Json(new { ok = true, result = new { ok = wrote } }, json);
});

// Your switches over which sections you see, the same in every project
// (STORY-0043; StoreRegistry.Preferences). Only `tracker` is read. A POST lays
// its object over what is saved; a null clears a key back to its default. The
// page reloads after a change, since the top bar is built from it at load.
app.MapGet("/api/personal/preferences", () =>
    Results.Json(new { ok = true, preferences = stores.Preferences(Req.Store.Users.ActiveSlug),
                       tracker = TrackerPayload(Req.Store.Users.ActiveSlug) }, json));

app.MapPost("/api/personal/preferences", async (HttpRequest req) =>
{
    JsonNode? body;
    try { body = JsonNode.Parse(await new StreamReader(req.Body).ReadToEndAsync()); }
    catch (JsonException) { body = null; }
    if (body is not JsonObject patch)
        return Results.Json(new { ok = false, error = "expected a JSON object of preferences" }, json, statusCode: 400);
    // Only the preferences BugDesk reads: the file is the person's, and a typo
    // or a stray key would sit in it forever doing nothing.
    if (patch.Select(p => p.Key).FirstOrDefault(k => k != "tracker") is { } unknown)
        return Results.Json(new { ok = false, error = $"unknown preference: {unknown}" }, json, statusCode: 400);
    if (patch["tracker"] is { } t && t.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False))
        return Results.Json(new { ok = false, error = "tracker must be true, false or null" }, json, statusCode: 400);
    var slug = Req.Store.Users.ActiveSlug;
    if (!stores.MergePreferences(slug, patch))
        return Results.Json(new { ok = false, error = "no user profile yet — set a name first" }, json, statusCode: 409);
    return Results.Json(new { ok = true, preferences = stores.Preferences(slug), tracker = TrackerPayload(slug) }, json);
});

// ---- Live updates: the stream ---------------------------------------------
// One long-lived response per open browser.
//
// The stream ends when the browser goes away OR when the app is stopping.
// Without the second, Kestrel waits for every open stream to finish on its own
// — which only happens when the browser closes — and the host gives up only
// after its whole ShutdownTimeout: Ctrl+C sat on "Application is shutting
// down..." for 30 seconds per stalled wait.
app.MapGet("/api/events", async (HttpContext http, IHostApplicationLifetime life, CancellationToken aborted) =>
{
    using var linked = CancellationTokenSource.CreateLinkedTokenSource(aborted, life.ApplicationStopping);
    var ct = linked.Token;
    http.Response.Headers.ContentType = "text/event-stream";
    http.Response.Headers.CacheControl = "no-cache, no-transform";
    // Tells nginx and friends not to buffer; without it the stream is invisible
    // behind a reverse proxy until something flushes a whole buffer's worth.
    http.Response.Headers["X-Accel-Buffering"] = "no";

    var channel = Req.Store.Watcher.Subscribe();
    var write = async (string frame) =>
    {
        await http.Response.WriteAsync(frame, ct);
        await http.Response.Body.FlushAsync(ct);
    };

    try
    {
        await write(": connected\n\n");
        while (!ct.IsCancellationRequested)
        {
            // Race the next event against the heartbeat: an idle stream that
            // never writes is dropped by proxies and by some browsers, and the
            // client cannot tell that from "nothing has changed".
            var next = channel.Reader.WaitToReadAsync(ct).AsTask();
            var tick = Task.Delay(StoreWatcher.Heartbeat, ct);
            var done = await Task.WhenAny(next, tick);
            if (done == tick) { await write(": ping\n\n"); continue; }
            if (!await next) break;
            while (channel.Reader.TryRead(out var frame)) await write(frame);
        }
    }
    catch (OperationCanceledException) { /* the browser went away */ }
    catch (IOException) { /* the browser went away mid-write */ }
    finally { Req.Store.Watcher.Unsubscribe(channel); }
});

// No catch-all. There used to be one here that answered every unhandled /api call
// with {ok:true, result:{ok:true}}, kept so the simulator's shell could boot
// against calls BugDesk never implemented (app_version, project_current, …). That
// shell is gone, and what the catch-all actually did by then was hide faults: an
// unimplemented call looked successful, so a caller that should have taken its
// fallback reported success instead — CSV export announced files it never wrote.
// An unknown route is now a plain 404, which is what it is.

built?.Invoke(app);
app.Run();

// ---- launch plumbing -------------------------------------------------------

/// A non-empty environment variable, or null. Saves repeating the emptiness
/// check at every call site where "" and "unset" must mean the same thing.
static string? Env(string name)
{
    var v = Environment.GetEnvironmentVariable(name);
    return string.IsNullOrWhiteSpace(v) ? null : v.Trim();
}

/// <summary>
/// The first existing <paramref name="marker"/> found by walking UP from each
/// of <paramref name="starts"/>. Returns its full path, or null.
/// <para>
/// The marker is a RELATIVE path with a file at the end of it
/// (<c>ui/index.html</c>, not <c>ui</c>) so a stray directory of the same name
/// somewhere up the tree cannot be mistaken for the real one.
/// </para>
/// </summary>
static string? FindNear(string marker, params string?[] starts)
{
    foreach (var start in starts)
    {
        if (string.IsNullOrWhiteSpace(start)) continue;
        var dir = new DirectoryInfo(Path.GetFullPath(start));
        for (var hops = 0; dir is not null && hops < 8; hops++, dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, marker);
            if (File.Exists(candidate) || Directory.Exists(candidate)) return candidate;
        }
    }
    return null;
}

static string EnsureDir(string path)
{
    var full = Path.GetFullPath(path);
    Directory.CreateDirectory(full);
    return full;
}

/// <summary>
/// The value of one <see cref="ValueFlags"/> flag, or null when it is absent.
/// Last occurrence wins, matching how a shell reader expects a repeated flag to
/// behave, and both spellings are accepted because both get typed.
/// </summary>
static string? ArgValue(string[] argv, string flag)
{
    string? found = null;
    for (var i = 0; i < argv.Length; i++)
    {
        if (argv[i].StartsWith(flag + "=", StringComparison.OrdinalIgnoreCase))
            found = argv[i][(flag.Length + 1)..];
        else if (string.Equals(argv[i], flag, StringComparison.OrdinalIgnoreCase) && i + 1 < argv.Length)
            found = argv[i + 1];
    }
    return string.IsNullOrWhiteSpace(found) ? null : found.Trim();
}

/// <summary>
/// BugDesk's own flags, removed before the generic host parses the rest.
/// <para>
/// A loop rather than a Where, because a value flag written in its SPACE form
/// is two tokens and both have to go. Leaving the value behind hands the host a
/// bare path it reads as a positional argument, and leaving a bare `--tracker`
/// behind makes the command-line configuration provider throw before a line of
/// this file runs — it wants `--key=value` or `--key value` and nothing else.
/// </para>
/// </summary>
static string[] HostArgs(string[] argv)
{
    // BugDesk's own flags that take a value: `--flag=value` or `--flag value`.
    string[] valueFlags = { "--project", "--bugs-dir", "--backlog-dir" };
    var kept = new List<string>();
    for (var i = 0; i < argv.Length; i++)
    {
        var a = argv[i];
        if (a is "--tracker" or "--bugs") continue;
        if (a.StartsWith("--mode=", StringComparison.OrdinalIgnoreCase)) continue;
        var value = valueFlags.FirstOrDefault(f =>
            a.StartsWith(f + "=", StringComparison.OrdinalIgnoreCase)
            || string.Equals(a, f, StringComparison.OrdinalIgnoreCase));
        if (value is not null)
        {
            // The space form eats the token after it as well.
            if (string.Equals(a, value, StringComparison.OrdinalIgnoreCase) && i + 1 < argv.Length) i++;
            continue;
        }
        kept.Add(a);
    }
    return kept.ToArray();
}

/// The first free loopback port at or after <paramref name="start"/>, or 0 if
/// the whole window is taken.
///
/// <para>
/// Bind-and-release, not a scan of what is listening: only an actual bind
/// proves the port is usable by THIS process. There is a race between releasing
/// it and Kestrel taking it, and it is the right trade for a local single-user
/// tool — the alternative is handing Kestrel a socket, which means reimplementing
/// its listener configuration to save a window measured in milliseconds.
/// </para>
static int FirstFreePort(int start, int window = 200)
{
    for (var port = start; port < start + window && port < 65536; port++)
    {
        try
        {
            var probe = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, port);
            probe.Start();
            probe.Stop();
            return port;
        }
        catch (System.Net.Sockets.SocketException) { /* in use — try the next */ }
    }
    return 0;
}

// ---- tracker storage -------------------------------------------------------

/// <summary>
/// Where a TRACKER's records live: <c>&lt;root&gt;/&lt;project&gt;</c>.
///
/// <para>
/// NOT in a repo, and that is the whole point. A tracker is a manager's record
/// of work handed to other people; it is not about the code in any checkout,
/// most of the people in it have never seen that checkout, and committing it
/// would put private notes about colleagues into a shared history. So it lives
/// under the user's own BugDesk directory — <c>%APPDATA%\BugDesk</c> on Windows,
/// <c>~/.bugdesk</c> everywhere else — with one folder per project, so one
/// person can keep several trackers apart.
/// </para>
///
/// <code>
/// ~/.bugdesk/
///   acme-migration/
///     tickets/      PROJ-/EPIC-/STORY-/TASK-NNNN.md
///     attachments/
///     config/       who you are, the roster, your layout
/// </code>
///
/// <para>
/// The record directory is <c>tickets/</c>, not <c>backlog/</c>: the top bar
/// says Tickets in this mode, and a backlog is work you plan for yourself
/// rather than a list of things other people owe you. There is no
/// <c>bugs/</c> — a tracker has no bug store, and the UI drops the chip that
/// would lead to one.
/// </para>
///
/// <para>
/// The project name comes from <c>--project</c>, then
/// <c>BUGDESK_TRACKER_PROJECT</c>, then the directory BugDesk was STARTED in
/// (run.sh exports it before it cd's into server/), then "default". Starting a
/// tracker from a directory and getting that directory's tracker is the
/// behaviour worth having; naming it explicitly is for when it is not.
/// </para>
/// </summary>
static string ResolveTrackerBase(string[] argv) =>
    EnsureDir(Path.Combine(TrackerRoot(), ResolveTrackerProject(argv)));

/// <summary>The folder trackers live under: BUGDESK_TRACKER_HOME, else
/// %APPDATA%\BugDesk on Windows, else ~/.bugdesk.</summary>
static string TrackerRoot()
{
    var root = Env("BUGDESK_TRACKER_HOME");
    if (root is null)
    {
        if (OperatingSystem.IsWindows())
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            root = string.IsNullOrEmpty(appData) ? null : Path.Combine(appData, "BugDesk");
        }
        root ??= Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".bugdesk");
    }
    return Path.GetFullPath(root);
}

static string ResolveTrackerProject(string[] argv)
{
    string? name = null;
    for (var i = 0; i < argv.Length; i++)
    {
        if (argv[i].StartsWith("--project=", StringComparison.OrdinalIgnoreCase))
            name = argv[i]["--project=".Length..];
        else if (argv[i] is "--project" && i + 1 < argv.Length)
            name = argv[i + 1];
    }
    name ??= Env("BUGDESK_TRACKER_PROJECT")
          ?? Path.GetFileName((Env("BUGDESK_INVOKED_FROM") ?? Directory.GetCurrentDirectory())
                              .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
    // Slugged with the same rule profiles use, so a project called "ACME / Q4"
    // cannot escape the tracker root or collide with "acme-q4".
    return UserStore.SlugOf(name ?? "default");
}

// ---- mode -----------------------------------------------------------------
// `--tracker` on the command line, or BUGDESK_MODE=tracker. The flag wins: it
// is the more local statement of intent, and run.sh forwards it verbatim.
// Anything unrecognised is "bugs" rather than an error — a typo should start
// the app you already had, not refuse to start at all.
static string ResolveMode(string[] argv)
{
    foreach (var a in argv)
    {
        if (a is "--tracker") return "tracker";
        if (a is "--bugs") return "bugs";
        if (a.StartsWith("--mode=", StringComparison.OrdinalIgnoreCase))
            return a[7..].Trim().ToLowerInvariant() == "tracker" ? "tracker" : "bugs";
    }
    var env = (Environment.GetEnvironmentVariable("BUGDESK_MODE") ?? "").Trim().ToLowerInvariant();
    return env == "tracker" ? "tracker" : "bugs";
}

// ---- store resolution -----------------------------------------------------
// `--bugs-dir` beats BUGDESK_BUGS beats the default, and the same shape for the
// backlog. The flag wins for the same reason `--tracker` beats BUGDESK_MODE: it
// is the more local statement of intent, typed for this one run, while the
// variable may have been exported into the shell hours ago and forgotten.
static string ResolveBugsDir(string contentRoot, string[] argv)
{
    var flag = ArgValue(argv, "--bugs-dir");
    if (flag is not null) return Path.GetFullPath(flag);
    var env = Environment.GetEnvironmentVariable("BUGDESK_BUGS");
    if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
    // Self-contained default: a top-level bugs/ directory alongside server/ and
    // ui/. Created on first run (see attachDir above, whose CreateDirectory
    // call also creates this whole parent chain). Point --bugs-dir or
    // BUGDESK_BUGS elsewhere — e.g. a bugs/ folder tracked inside your own
    // project's repo — to use a different store.
    return Path.GetFullPath(Path.Combine(contentRoot, "..", "bugs"));
}

// The backlog store sits BESIDE the bug store rather than under a path of its
// own: pointing --bugs-dir at a project brings that project's backlog with it,
// which is almost always what you want. --backlog-dir / BUGDESK_BACKLOG
// overrides for the rest. Not created here: a store's folders are made when the
// store is first opened (StoreRegistry).
static string ResolveBacklogPath(string bugsDir, string[] argv)
{
    var flag = ArgValue(argv, "--backlog-dir");
    var env = Environment.GetEnvironmentVariable("BUGDESK_BACKLOG");
    return flag is not null ? Path.GetFullPath(flag)
        : !string.IsNullOrEmpty(env) ? Path.GetFullPath(env)
        : Path.GetFullPath(Path.Combine(bugsDir, "..", "backlog"));
}

/// <summary>The projects.toml a first run writes: the store BugDesk was started
/// on as the first project, and the rest of the format as comments to copy.</summary>
static string SeedProjectsToml(string name, string bugsDir, string backlogDir, string? trackerPath)
{
    static string Lit(string s) => s.Contains('\'') ? $"\"{s.Replace("\\", "\\\\").Replace("\"", "\\\"")}\"" : $"'{s}'";
    var key = name.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-') ? name : Lit(name);
    return $$"""
        # BugDesk projects — which stores this BugDesk serves, and where the global
        # tracker lives. Edit freely: BugDesk re-reads this file whenever it changes.
        # Paths are absolute or relative to this file; single quotes keep Windows
        # backslashes exactly as typed.
        #
        # [user]              who you are — one name in every project and the tracker
        # name = "you"
        #
        # [tracker]           the one global tracker (TicketDesk). Without it, no Tracker chip.
        # path = '{{Path.Combine(TrackerRoot(), "tracker")}}'
        # enabled = false     keep the path, but hide the Tracker section
        #
        # [projects.NAME]     a project: its bug store and/or its backlog — either may
        # bugs    = 'C:\path\to\repo\bugs'      be left out, and that page is then
        # backlog = 'C:\path\to\repo\backlog'   not offered for the project.

        [projects.{{key}}]
        bugs = {{Lit(bugsDir)}}
        backlog = {{Lit(backlogDir)}}
        {{(trackerPath is null ? "" : $"\n[tracker]\npath = {Lit(trackerPath)}\n")}}
        """.Replace("\r\n", "\n");
}

static bool SamePath(string a, string b) =>
    string.Equals(Path.GetFullPath(a).TrimEnd('\\', '/'), Path.GetFullPath(b).TrimEnd('\\', '/'),
        OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

/// <summary>The content type of an image BugDesk serves as an attachment, or null
/// for anything else — attachments are images, never arbitrary blobs.</summary>
static string? ImageContentType(string name) => Path.GetExtension(name).ToLowerInvariant() switch
{
    ".png" => "image/png",
    ".jpg" or ".jpeg" => "image/jpeg",
    ".gif" => "image/gif",
    ".webp" => "image/webp",
    ".svg" => "image/svg+xml",
    ".avif" => "image/avif",
    _ => null,
};

/// <summary>Whether a server address (<c>http://127.0.0.1:8781</c>,
/// <c>http://localhost:5000</c>, <c>http://[::]:80</c>, <c>http://*:80</c>) is
/// reachable from this machine only. A wildcard host is not.</summary>
static bool IsLoopbackAddress(string address)
{
    var normalised = address.Replace("://*", "://0.0.0.0").Replace("://+", "://0.0.0.0");
    if (!Uri.TryCreate(normalised, UriKind.Absolute, out var uri)) return false;
    if (string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase)) return true;
    return System.Net.IPAddress.TryParse(uri.Host.Trim('[', ']'), out var ip) && System.Net.IPAddress.IsLoopback(ip);
}

/// <summary>An API refusal, in the shape every endpoint answers with.</summary>
static Task Fail(HttpContext http, int status, string error)
{
    http.Response.StatusCode = status;
    return http.Response.WriteAsJsonAsync(new { ok = false, error });
}

// Legacy, pre-profile UI state (the shared filters.json). Nothing is written
// here any more; it is read once so an upgrade does not lose saved filters.
static string ResolveStateDir(string contentRoot)
{
    var env = Environment.GetEnvironmentVariable("BUGDESK_STATE");
    if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
    return Path.GetFullPath(Path.Combine(contentRoot, "state"));
}

// ---- search helpers ---------------------------------------------------------

/// <summary>
/// Does this record match EVERY term, and if so, where best?
///
/// <para>
/// Every term must appear somewhere (AND), because two words are how a person
/// narrows a search — "sso revoke" should not return everything about SSO. But
/// they need not appear in the SAME field: one may be in the title and the
/// other in a comment, and requiring both in one place would rule out most of
/// what a person is actually looking for.
/// </para>
///
/// <para>
/// The RANK is where the FIRST term landed, best field wins: a reference beats
/// a title beats a body beats a comment. That is roughly how specific each is —
/// typing "BUG-0042" means the bug, typing a phrase from a comment means
/// "somewhere in here somebody said this".
/// </para>
/// </summary>
static SearchHit? Match(SearchDoc doc, string[] terms)
{
    var comments = string.Join('\n', doc.Comments.Select(c => $"{c.Author} {c.Body}"));
    var fields = new (int Rank, string Where, string Text)[]
    {
        (0, "reference", doc.Ref),
        (1, "title", doc.Title),
        (2, "description", doc.Description),
        (3, "comment", comments),
        (4, "field", $"{doc.Extra} {doc.Status} {doc.Assignee}"),
    };

    var best = int.MaxValue;
    var where = "field";
    string? snippetSource = null;

    foreach (var term in terms)
    {
        var found = false;
        foreach (var f in fields)
        {
            if (f.Text.Contains(term, StringComparison.OrdinalIgnoreCase))
            {
                found = true;
                if (f.Rank < best) { best = f.Rank; where = f.Where; snippetSource = f.Text; }
                break;
            }
        }
        if (!found) return null;      // AND: one missing term is no match
    }

    return new SearchHit(doc, best, where, Snippet(snippetSource ?? doc.Title, terms[0]));
}

/// <summary>
/// A line of context around the match, so a result says WHY it matched.
/// <para>
/// A list of titles cannot: three bugs about "the importer" look identical, and
/// the one you want is the one whose comment mentions the timeout. The window is
/// widened to whitespace at both ends so it never cuts a word in half.
/// </para>
/// </summary>
static string Snippet(string text, string term, int window = 120)
{
    var flat = text.Replace('\n', ' ').Replace('\r', ' ').Trim();
    while (flat.Contains("  ")) flat = flat.Replace("  ", " ");
    if (flat.Length <= window) return flat;

    var at = flat.IndexOf(term, StringComparison.OrdinalIgnoreCase);
    if (at < 0) return flat[..window].TrimEnd() + "…";

    var start = Math.Max(0, at - window / 3);
    var end = Math.Min(flat.Length, start + window);
    if (start > 0) { var sp = flat.IndexOf(' ', start); if (sp > 0 && sp < at) start = sp + 1; }
    if (end < flat.Length) { var sp = flat.LastIndexOf(' ', end - 1); if (sp > at + term.Length) end = sp; }
    return (start > 0 ? "…" : "") + flat[start..end].Trim() + (end < flat.Length ? "…" : "");
}

// ---- helpers --------------------------------------------------------------

// Allow-list of image types, mapped to the extension we store them under. The
// declared content type wins; the original filename is only a fallback for
// drops that arrive without one. Anything else is rejected rather than saved
// under a guessed extension — this is what keeps /attachments an image dir.
static string? ExtensionForImage(string contentType, string? name)
{
    var ext = (contentType ?? "").Trim().ToLowerInvariant() switch
    {
        "image/png" => ".png",
        "image/jpeg" or "image/jpg" => ".jpg",
        "image/gif" => ".gif",
        "image/webp" => ".webp",
        "image/svg+xml" => ".svg",
        "image/avif" => ".avif",
        _ => null,
    };
    if (ext is not null) return ext;
    var fromName = Path.GetExtension(name ?? "").ToLowerInvariant();
    return fromName is ".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".svg" or ".avif"
        ? (fromName == ".jpeg" ? ".jpg" : fromName)
        : null;
}

/// The request half of a comment edit: `{ date, author, body }` in, the edited
/// text out — or null and why.
static async Task<(string? Text, string Error)> EditCommentIn(string path, int index, HttpRequest req)
{
    var body = await JsonSerializer.DeserializeAsync<Dictionary<string, JsonElement>>(req.Body) ?? new();
    string Get(string k) => body.TryGetValue(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    var text = Md.EditComment(await Store.ReadRecordText(path), index, Get("date"), Get("author"), Get("body"), out var error);
    return (text, error);
}

// A bug's file: the one it already has, under any prefix or padding the store has
// used, or the name the project's numbering gives a new one.
// The file of bug `id`, under any prefix the bug store has used; a NEW one is
// named for its `type` (a custom bug type may have a prefix of its own).
static string BugPath(string dir, int id, string type = "") =>
    Numbering.Current.Find(dir, "bugs", id) ?? Path.Combine(dir, Numbering.Current.FileName("bugs", type, id));

/// "an epic", "a story". These messages are read by people on every rejected
/// edit, and "a epic" reads as a bug in the tool.
static string Article(string word) =>
    word.Length > 0 && "aeiou".Contains(char.ToLowerInvariant(word[0])) ? "an" : "a";

/// Records come from the per-folder cache (RecordCache.cs): shared between
/// requests, so read-only — an edit goes to the file and the next load sees it.
/// A bug as a response sends it: with its calculated fields worked out.
static Bug? SentBug(Bug? bug) => bug is null ? null : BugCalc.For(Req.Store.Project).With(bug);

static IReadOnlyList<Bug> LoadAll(string dir) =>
    Directory.Exists(dir) ? Records.Bugs(dir).All() : Array.Empty<Bug>();

static Bug? LoadOne(string dir, int id) =>
    Directory.Exists(dir) ? Records.Bugs(dir).One(Path.GetFileName(BugPath(dir, id))) : null;

static IReadOnlyList<BacklogItem> LoadBacklog(string dir) =>
    Directory.Exists(dir) ? Records.Backlog(dir).All() : Array.Empty<BacklogItem>();

/// The rows a request sends: `[{ period, amount }]`, or why they are not rows.
static (List<EffortRow> Rows, string? Error) EffortRowsOf(JsonNode? node)
{
    var rows = new List<EffortRow>();
    if (node is null) return (rows, null);
    if (node is not JsonArray arr) return (rows, "rows must be a list of { period, amount }");
    foreach (var r in arr)
    {
        var period = r?["period"] is JsonValue pv && pv.TryGetValue<string>(out var ps) ? ps.Trim() : "";
        double amount;
        if (r?["amount"] is JsonValue av && av.TryGetValue<double>(out var ad)) amount = ad;
        else if (r?["amount"] is JsonValue sv && sv.TryGetValue<string>(out var ss)
                 && double.TryParse(ss, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var sd)) amount = sd;
        else if (r?["amount"] is JsonValue ev && ev.TryGetValue<string>(out var es) && es.Trim().Length == 0) continue;   // an empty cell
        else return (rows, $"the effort for {period} is not a number");
        if (amount == 0) continue;   // a cell set to 0 is no row
        rows.Add(new EffortRow(period, amount));
    }
    return (rows.OrderBy(r => r.Period, StringComparer.Ordinal).ToList(), null);
}

/// Ids from `id` up to the root, exclusive of `id` itself.
static List<int> Ancestors(IReadOnlyList<BacklogItem> all, int id)
{
    var byId = BacklogIndex.For(all).ById;
    var chain = new List<int>();
    var seen = new HashSet<int> { id };
    var cur = byId.GetValueOrDefault(id)?.Parent ?? 0;
    while (cur > 0 && seen.Add(cur))
    {
        chain.Add(cur);
        cur = byId.GetValueOrDefault(cur)?.Parent ?? 0;
    }
    return chain;
}

/// Every id BELOW `id`, at any depth. The set a cascade deletes, and the set a
/// bare delete refuses to strand.
static List<int> Descendants(IReadOnlyList<BacklogItem> all, int id)
{
    var byParent = BacklogIndex.For(all).ByParent;
    var out_ = new List<int>();
    var seen = new HashSet<int> { id };
    var queue = new Queue<int>();
    queue.Enqueue(id);
    while (queue.Count > 0)
    {
        var parent = queue.Dequeue();
        foreach (var child in byParent[parent])
        {
            if (!seen.Add(child.Id)) continue;   // a cycle survived some hand edit
            out_.Add(child.Id);
            queue.Enqueue(child.Id);
        }
    }
    return out_;
}

/// <summary>
/// The item's own target date, or the nearest dated ancestor's.
/// <para>
/// INHERITED rather than copied down, exactly as the phase is, and for the same
/// reason: a date stamped onto every descendant at creation drifts the moment
/// the parent moves, and the copy wins in precisely the report you care about.
/// A task under a story due on the 14th is due on the 14th until somebody says
/// otherwise — and when they do, its own `due` overrides and nothing has to be
/// un-copied.
/// </para>
/// </summary>
static string EffectiveDue(IReadOnlyList<BacklogItem> all, BacklogItem item)
{
    if (item.Due.Length > 0) return item.Due;
    foreach (var id in Ancestors(all, item.Id))
    {
        var anc = BacklogIndex.For(all).ById.GetValueOrDefault(id);
        if (anc is { Due.Length: > 0 }) return anc.Due;
    }
    return "";
}

/// The item's own phase, or the nearest ancestor's. Epics carry the label;
/// stories and tasks inherit it, so "what is left in phase X" is answerable
/// without stamping the same string onto every descendant.
static string EffectivePhase(IReadOnlyList<BacklogItem> all, BacklogItem item)
{
    if (item.Phase.Length > 0) return item.Phase;
    foreach (var id in Ancestors(all, item.Id))
    {
        var anc = BacklogIndex.For(all).ById.GetValueOrDefault(id);
        if (anc is { Phase.Length: > 0 }) return anc.Phase;
    }
    return "";
}

/// Summaries in TREE ORDER — each epic followed by its stories, each story by
/// its tasks — so the UI can render the hierarchy by indenting a flat list
/// instead of rebuilding the order client-side. Orphans (a parent that was
/// deleted) sort to the end rather than disappearing.
static List<object> BacklogSummaries(string dir)
{
    var all = LoadBacklog(dir);
    var childCount = all.Where(i => i.Parent > 0).GroupBy(i => i.Parent).ToDictionary(g => g.Key, g => g.Count());
    var byParent = all.GroupBy(i => i.Parent).ToDictionary(g => g.Key, g => g.OrderBy(i => i.TypeOrder).ThenBy(i => i.Id).ToList());
    var known = all.Select(i => i.Id).ToHashSet();

    var ordered = new List<BacklogItem>();
    var seen = new HashSet<int>();
    void Walk(int parent)
    {
        if (!byParent.TryGetValue(parent, out var kids)) return;
        foreach (var kid in kids)
        {
            if (!seen.Add(kid.Id)) continue;   // a cycle survived some hand edit
            ordered.Add(kid);
            Walk(kid.Id);
        }
    }
    Walk(0);
    // Anything whose parent id points at a record that no longer exists.
    foreach (var item in all.OrderBy(i => i.TypeOrder).ThenBy(i => i.Id))
        if (!seen.Contains(item.Id) && !known.Contains(item.Parent)) { seen.Add(item.Id); ordered.Add(item); }
    foreach (var item in all.OrderBy(i => i.Id))
        if (seen.Add(item.Id)) ordered.Add(item);

    var calc = BacklogCalc.For(all, Req.Store.Project);
    return ordered
        .Select(i => i.ToSummary(EffectivePhase(all, i), childCount.GetValueOrDefault(i.Id),
                                 EffectiveDue(all, i), calc))
        .ToList();
}

/// One item with everything the detail page needs: the record, its resolved
/// phase, and enough of its neighbours to render breadcrumbs and a child list
/// without a second round trip.
static object FullItem(IReadOnlyList<BacklogItem> all, BacklogItem item)
{
    var childCount = all.Count(i => i.Parent == item.Id);
    var calc = BacklogCalc.For(all, Req.Store.Project);
    var errors = calc.Errors(item);
    return new
    {
        id = item.Id, type = item.Type, title = item.Title, status = item.Status, stage = item.Stage,
        ladder = BacklogItem.LadderFor(item.Type),
        parent = item.Parent, phase = item.Phase, effectivePhase = EffectivePhase(all, item),
        assignee = item.Assignee, reporter = item.Reporter,
        due = item.Due, effectiveDue = EffectiveDue(all, item),
        points = item.Points, subsystem = item.Subsystem,
        labels = item.Labels, links = item.Links, resolution = item.Resolution, created = item.Created, updated = item.Updated,
        fields = calc.Fields(item), convertedTo = item.ConvertedTo, convertedFrom = item.ConvertedFrom,
        calcErrors = errors.Count > 0 ? errors : null,
        rows = item.EffortRows().Select(r => new { period = r.Period, amount = r.Amount }).ToList(),
        description = item.Description, acceptance = item.Acceptance, criteria = item.Criteria(),
        comments = item.Comments, history = item.History, children = childCount,
        ancestors = Ancestors(all, item.Id)
            .Select(id => all.First(i => i.Id == id))
            .Select(a => new { id = a.Id, type = a.Type, title = a.Title })
            .Reverse().ToList(),
        childItems = all.Where(i => i.Parent == item.Id)
            .OrderBy(i => i.TypeOrder).ThenBy(i => i.Id)
            .Select(c => new { id = c.Id, type = c.Type, title = c.Title, status = c.Status,
                               points = c.Points, assignee = c.Assignee,
                               due = c.Due, effectiveDue = EffectiveDue(all, c),
                               fields = calc.Fields(c), updated = c.Updated,
                               rows = c.EffortRows().Select(r => new { period = r.Period, amount = r.Amount }).ToList() })
            .ToList(),
    };
}
}
}

/// The record a conversion wrote (STORY-0077), and how an answer names it.
// `Path` is the new record's file, for taking it back when the original's write
// fails (WriteOriginal); it is never sent.
sealed record Converted(string Store, int Id, string Ref, string Type, string Title, string Path = "")
{
    public object Json => new { store = Store, id = Id, @ref = Ref, type = Type, title = Title };
}

// A hold on a gate (HoldConvertGate), let go when the request's handler ends;
// a null gate holds nothing.
sealed class GateHold(SemaphoreSlim? gate) : IDisposable
{
    public static readonly SemaphoreSlim Convert = new(1, 1);
    SemaphoreSlim? held = gate;
    public void Dispose() { held?.Release(); held = null; }
}

// A write that failed and could not clean up after itself: `LeftPath` is the
// file it left behind (RenameRecordFile, TrashConverted), for the error to name.
sealed class LeftoverFileException(string message, string leftPath, Exception inner) : IOException(message, inner)
{
    public string LeftPath { get; } = leftPath;
}

// The informational version is "0.2.0+<full commit sha>" (the SDK appends the
// commit); the About dialog shows the two apart, and the commit short.
static class AppVersion
{
    static readonly string Info = typeof(AppVersion).Assembly
        .GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false)
        .OfType<System.Reflection.AssemblyInformationalVersionAttribute>()
        .FirstOrDefault()?.InformationalVersion ?? "";
    public static string Version => Info.Split('+')[0];
    public static string Commit => Info.Contains('+') ? Info.Split('+')[1][..Math.Min(7, Info.Split('+')[1].Length)] : "";
}
