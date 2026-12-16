using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

/// <summary>
/// A project's AUTOMATIONS (STORY-0078): a script to start or an API to call,
/// defined under <c>automations</c> in the committed <c>.bugdesk/project.json</c>
/// and run by a flow's "Run an automation" step (and, with STORY-0079, by record
/// events). docs/automations.md is the person-facing account of all of this.
///
/// <code>
/// "automations": [
///   { "id": "notify", "label": "Tell the build box", "kind": "script",
///     "command": "node", "args": ["scripts/notify.js", "${record.ref}", "${param.why}"], "timeout": 30 },
///   { "id": "chat", "label": "Post to chat", "kind": "http", "method": "POST",
///     "url": "${env.BUGDESK_SECRET_CHAT_HOOK}", "headers": { "Content-Type": "application/json" },
///     "body": "{\"text\": \"${record.ref} is ${record.status}\"}" }
/// ]
/// </code>
///
/// <para>
/// WHY A SCRIPT MUST BE ALLOWED ON EACH MACHINE. project.json arrives through
/// git, so a script in it is a program somebody else chose. Whether THIS
/// machine may start it is kept in projects.toml, which is not shared: the
/// automation's id and a SHA-256 of what it runs (<see cref="Hash"/>) — its
/// command line, the project's folder, and the contents of the project's own
/// files it names (a script in the repo, which a pull can change as easily as
/// project.json). Change any of them and the hash no longer matches, so it must
/// be allowed again. An API call that inserts a secret
/// (<c>${env.BUGDESK_SECRET_…}</c>) is allowed the same way, bound to its
/// address, headers and body: the file decides where the call goes, so without
/// that a commit could send this machine's secrets anywhere. So is an API
/// call to this machine or its local network (<see cref="ReachesLocalAsync"/>):
/// without that, a commit could read what only this machine can reach — a
/// router, a Docker port, a cloud box's metadata — and send it on. Any other
/// API call runs without asking: it reaches what anybody on the internet
/// could, and sends what the project has.
/// </para>
///
/// <para>
/// NO SHELL. A script is started directly, each argument passed as its own
/// argument (<see cref="ProcessStartInfo.ArgumentList"/>), so a record title that
/// looks like a command stays a title. Windows starts a .cmd or .bat file
/// through cmd.exe even when asked not to use a shell, and cmd reads quotes,
/// &amp; and % in the arguments its own way — so such a command is refused
/// (<see cref="CommandProblem"/>), and so is a value inserted where a program
/// reads code or what to run: cmd, a launcher (env, wsl, ssh …), PowerShell
/// before -File, an interpreter before its script file.
/// </para>
/// </summary>
static class Automations
{
    public const int OutputCap = 64 * 1024;
    public const int DefaultTimeout = 30;
    public const int MaxTimeout = 300;
    /// <summary>How many runs the log keeps per store.</summary>
    public const int LogLimit = 200;
    /// <summary>How many runs go at once on this machine; the rest wait their turn.</summary>
    public const int MaxConcurrentRuns = 4;
    /// <summary>How many background runs may wait for their turn; past that a
    /// run is not started (a mass action over thousands of records, a loop).</summary>
    public const int MaxQueuedRuns = 100;
    /// <summary>How long a run somebody waits for may wait for its turn.</summary>
    public const int WaitedQueueSeconds = 60;
    /// <summary>Sent with every API call BugDesk makes. The automation endpoints
    /// refuse a request that carries it, so an API automation can never be
    /// pointed back at BugDesk to allow a script or start one.</summary>
    public const string MarkerHeader = "X-BugDesk-Automation";

    public static readonly Regex IdPattern = new("^[a-z0-9][a-z0-9-]{0,63}$");
    public static readonly Regex ParamName = new("^[A-Za-z][A-Za-z0-9_-]{0,63}$");
    static readonly Regex HeaderName = new("^[A-Za-z0-9!#$%&'*+.^_`|~-]+$");
    static readonly Regex SecretName = new("^BUGDESK_SECRET_[A-Z0-9_]+$");
    static readonly string[] Methods = { "GET", "POST", "PUT", "PATCH", "DELETE" };

    /// <summary>
    /// <c>BUGDESK_AUTOMATIONS=off</c> (or false, no, 0) turns every automation
    /// off on this machine. Read on every run, so nothing caches a stale answer.
    /// </summary>
    public static bool Off =>
        (Environment.GetEnvironmentVariable("BUGDESK_AUTOMATIONS") ?? "").Trim().ToLowerInvariant() is "off" or "false" or "no" or "0";

    public sealed record Def(
        string Id, string Label, string Kind,
        string Command, IReadOnlyList<string> Args,
        string Method, string Url, IReadOnlyList<KeyValuePair<string, string>> Headers, string? Body,
        int Timeout);

    static string Str(JsonNode? n) => n is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";

    /// <summary>The automations as the file holds them, for running and listing.
    /// One that does not read is left out; a save refuses it (<see cref="Check"/>).</summary>
    public static List<Def> List(JsonNode? node)
    {
        var list = new List<Def>();
        if (node is not JsonArray arr) return list;
        foreach (var a in arr)
            if (a is JsonObject o && Read(o) is { } d) list.Add(d);
        return list;
    }

    static Def? Read(JsonObject o)
    {
        var id = Str(o["id"]).Trim();
        // Exactly as a save writes it (Check): a kind with spaces round it is
        // not read at all, so the page, which shows project.json as written,
        // cannot show a script where the server would make an API call.
        var kind = Str(o["kind"]);
        if (!IdPattern.IsMatch(id) || kind is not ("script" or "http")) return null;
        var label = Str(o["label"]).Trim();
        var args = (o["args"] as JsonArray)?.Select(x => Str(x)).ToList() ?? new List<string>();
        var headers = (o["headers"] as JsonObject)?.Select(kv => new KeyValuePair<string, string>(kv.Key, Str(kv.Value))).ToList()
                      ?? new List<KeyValuePair<string, string>>();
        var method = Str(o["method"]).Trim().ToUpperInvariant();
        var timeout = o["timeout"] is JsonValue tv && tv.TryGetValue<int>(out var t) ? t : DefaultTimeout;
        var body = o["body"] is JsonValue bv && bv.TryGetValue<string>(out var b) ? b : null;
        return new Def(id, label.Length > 0 ? label : id, kind, Str(o["command"]).Trim(), args,
            method.Length > 0 ? method : "POST", Str(o["url"]).Trim(), headers, body,
            Math.Clamp(timeout, 1, MaxTimeout));
    }

    // ---- checking what is saved --------------------------------------------

    /// <summary>
    /// Check the automations a save brings, and return them cleaned (trimmed,
    /// defaults filled). Every problem is listed; any refuses the whole save,
    /// as the workflow's are. Keys this version does not know — a note — are
    /// kept as they are. (Triggers are a list of their own: Triggers.cs.)
    /// </summary>
    public static (JsonArray Clean, List<string> Problems) Check(JsonArray list)
    {
        var problems = new List<string>();
        var clean = new JsonArray();
        var ids = new HashSet<string>();
        for (var i = 0; i < list.Count; i++)
        {
            if (list[i] is not JsonObject o) { problems.Add($"automation {i + 1} is not an object."); continue; }
            var copy = (JsonObject)o.DeepClone();
            var id = Str(o["id"]).Trim();
            var label = Str(o["label"]).Trim();
            var kind = Str(o["kind"]).Trim();
            var name = label.Length > 0 ? $"'{label}'" : id.Length > 0 ? $"'{id}'" : $"automation {i + 1}";
            if (!IdPattern.IsMatch(id))
                problems.Add($"{name}: the id '{id}' must start with a letter or digit and use only a-z, 0-9 and -.");
            else if (!ids.Add(id)) problems.Add($"two automations have the id '{id}'.");
            if (label.Length == 0) problems.Add($"{name} needs a name.");
            copy["id"] = id;
            copy["label"] = label;
            copy["kind"] = kind;
            if (o["timeout"] is JsonNode tn)
            {
                if (tn is not JsonValue tv || !tv.TryGetValue<int>(out var t) || t < 1 || t > MaxTimeout)
                    problems.Add($"{name}: the timeout is a number of seconds from 1 to {MaxTimeout}.");
            }
            switch (kind)
            {
                case "script":
                {
                    var command = Str(o["command"]).Trim();
                    if (command.Length == 0) problems.Add($"{name}: say which program to start.");
                    // The command is fixed: a template there would let a record
                    // choose the program, and the allowance would mean nothing.
                    if (command.Contains("${")) problems.Add($"{name}: the program cannot be a template. Put values in the arguments.");
                    copy["command"] = command;
                    if (o["args"] is JsonNode an && an is not JsonArray)
                        problems.Add($"{name}: the arguments are a list.");
                    var args = o["args"] as JsonArray ?? new JsonArray();
                    var texts = new List<string>();
                    for (var k = 0; k < args.Count; k++)
                    {
                        if (args[k] is not JsonValue av || !av.TryGetValue<string>(out var arg))
                        { problems.Add($"{name}: argument {k + 1} is not text."); continue; }
                        texts.Add(arg);
                        if (TemplateProblem(arg, ScriptScopes) is { } why) problems.Add($"{name}: argument {k + 1}: {why}");
                    }
                    if (command.Length > 0 && CommandProblem(command, texts) is { } shell) problems.Add($"{name}: {shell}");
                    copy["args"] = args.DeepClone();
                    break;
                }
                case "http":
                {
                    var method = Str(o["method"]).Trim().ToUpperInvariant();
                    if (method.Length == 0) method = "POST";
                    if (!Methods.Contains(method)) problems.Add($"{name}: the method is one of {string.Join(", ", Methods)}.");
                    copy["method"] = method;
                    var url = Str(o["url"]).Trim();
                    copy["url"] = url;
                    if (url.Length == 0) problems.Add($"{name}: give the address to call.");
                    else if (TemplateProblem(url, HttpScopes) is { } why) problems.Add($"{name}: the address: {why}");
                    else if (UrlProblem(url) is { } bad) problems.Add($"{name}: {bad}");
                    if (o["headers"] is JsonNode hn)
                    {
                        if (hn is not JsonObject headers) problems.Add($"{name}: the headers are names and values.");
                        else
                            foreach (var (h, v) in headers)
                            {
                                if (HeaderProblem(h) is { } hp) problems.Add($"{name}: {hp}");
                                if (v is not JsonValue hv || !hv.TryGetValue<string>(out var text))
                                    problems.Add($"{name}: the header {h} is not text.");
                                else if (TemplateProblem(text, HttpScopes) is { } why) problems.Add($"{name}: the header {h}: {why}");
                            }
                    }
                    if (o["body"] is JsonNode bn)
                    {
                        if (bn is not JsonValue bv || !bv.TryGetValue<string>(out var body)) problems.Add($"{name}: the body is text.");
                        else if (TemplateProblem(body, HttpScopes) is { } why) problems.Add($"{name}: the body: {why}");
                    }
                    break;
                }
                default:
                    problems.Add($"{name}: the kind is script or http, not '{kind}'.");
                    break;
            }
            clean.Add(copy);
        }
        return (clean, problems);
    }

    // ${event.name}, ${event.from}, ${event.to}: what a trigger fired on
    // (STORY-0079, Triggers.cs); "flow" or "test" and nothing else otherwise.
    static readonly string[] ScriptScopes = { "record", "param", "event" };
    static readonly string[] HttpScopes = { "record", "param", "event", "env" };
    /// <summary>What a flow step's params may insert: the record, and earlier answers.</summary>
    public static readonly string[] StepScopes = { "record", "input" };

    /// <summary>
    /// Why a template is not well-formed, or null. The grammar is the flow
    /// editor's (workflow.js <c>renderTemplate</c>): <c>${scope.name}</c>, where
    /// the name may have dots. <c>${env.NAME}</c> only names a
    /// <c>BUGDESK_SECRET_*</c> variable, so a project file cannot send any other
    /// secret the server's environment holds.
    /// </summary>
    public static string? TemplateProblem(string text, IReadOnlyCollection<string> scopes)
    {
        var i = 0;
        while ((i = text.IndexOf("${", i, StringComparison.Ordinal)) >= 0)
        {
            var end = text.IndexOf('}', i + 2);
            if (end < 0) return $"'{Clip(text[i..])}' is not closed with }}.";
            var inner = text[(i + 2)..end].Trim();
            var dot = inner.IndexOf('.');
            var scope = dot > 0 ? inner[..dot] : inner;
            var path = dot > 0 ? inner[(dot + 1)..] : "";
            if (!scopes.Contains(scope))
                return $"${{{inner}}} is not something to insert here; use {string.Join(" or ", scopes.Select(s => $"${{{s}.…}}"))}.";
            if (path.Length == 0 || !path.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-' or '.'))
                return $"${{{inner}}} needs a name after '{scope}.'.";
            if (scope == "env" && !SecretName.IsMatch(path))
                return $"${{{inner}}}: only variables named BUGDESK_SECRET_… can be inserted.";
            if (scope == "event" && !Triggers.EventNames.Contains(path))
                return $"${{{inner}}}: an event has {string.Join(", ", Triggers.EventNames.Select(n => $"${{event.{n}}}"))}.";
            i = end + 1;
        }
        return null;
    }

    static string Clip(string s) => s.Length > 30 ? s[..30] + "…" : s;

    /// <summary>
    /// An address must be http or https, and where it goes must be fixed: no
    /// value is inserted into its start (the scheme, host and port), or a
    /// record's title could name the host a secret is sent to, or a machine on
    /// the local network. Values go in the path, the query or the fragment,
    /// where they are escaped. The one exception is a whole secret address
    /// (<c>${env.BUGDESK_SECRET_HOOK}</c>), which this machine chose; what
    /// follows it must start a path, a query or a fragment. Checked on save and
    /// again before each call (a hand edit is not saved through here).
    /// </summary>
    public static string? UrlProblem(string url)
    {
        if (LeadingSecret(url) is { } lead)
            return url.Length > lead && url[lead] is not ('/' or '?' or '#')
                ? "after a secret address, the rest must start with /, ? or #, so that nothing can change where the call goes."
                : null;
        const string intoHost = "a value cannot be inserted into the start of the address (the host or the port): it would choose where the call goes. "
                              + "Insert values in the path or the query, or use a whole secret address (${env.BUGDESK_SECRET_…}).";
        // Where the call goes is judged the way .NET will read the address, not
        // by looking for slashes: .NET reads "http:/\x/" as the host x, so a
        // pattern that stops at the first / misses a value there. The address
        // is read with two different stand-ins for every value, and with its
        // values left out; the scheme, host, port and user must be the same in
        // all three, so no value can move them.
        var first = url.IndexOf("${", StringComparison.Ordinal);
        if (first < 0)
            return Uri.TryCreate(url, UriKind.Absolute, out var plain) && plain.Scheme is "http" or "https"
                ? null : "the address must start with http:// or https://.";
        var fixedPart = TryUri(url[..first]);
        if (fixedPart is not null && fixedPart.Scheme is not ("http" or "https")) return "the address must start with http:// or https://.";
        var a = TryUri(WithStandIns(url, "x1"));
        var b = TryUri(WithStandIns(url, "y2"));
        if (fixedPart is null || a is null || b is null || !SamePlace(fixedPart, a) || !SamePlace(a, b)) return intoHost;
        return null;
    }

    /// <summary>The length of a whole secret address the url starts with
    /// (<c>${env.BUGDESK_SECRET_HOOK}</c>), or null.</summary>
    static int? LeadingSecret(string url)
    {
        var m = Regex.Match(url, @"^\$\{\s*env\.[^}]*\}");
        return m.Success ? m.Length : null;
    }

    static Uri? TryUri(string text) => Uri.TryCreate(text, UriKind.Absolute, out var u) ? u : null;

    static string WithStandIns(string text, string standIn) => Regex.Replace(text, @"\$\{[^}]*\}", standIn);

    /// <summary>Whether two addresses go to the same place: scheme, host, port and user.</summary>
    static bool SamePlace(Uri a, Uri b) =>
        a.Scheme == b.Scheme && string.Equals(a.IdnHost, b.IdnHost, StringComparison.OrdinalIgnoreCase)
        && a.Port == b.Port && a.UserInfo == b.UserInfo;

    static string? HeaderProblem(string name)
    {
        if (!HeaderName.IsMatch(name)) return $"'{name}' is not a header name.";
        if (name.StartsWith("X-BugDesk-", StringComparison.OrdinalIgnoreCase)) return $"the header {name} is BugDesk's own.";
        if (name.ToLowerInvariant() is "host" or "content-length" or "transfer-encoding" or "connection")
            return $"the header {name} is set by BugDesk.";
        return null;
    }

    /// <summary>The options that make a program run the NEXT argument as code:
    /// a shell's <c>-c</c>, node's <c>-e</c> and <c>-p</c>, php's <c>-r</c>,
    /// PowerShell's <c>-Command</c>, cmd's <c>/c</c>. Only the last line of
    /// defence, for a program <see cref="CommandProblem"/> does not know.</summary>
    static readonly string[] CodeOptions =
        { "-c", "/c", "/k", "-e", "-p", "-r", "--eval", "--print", "-command", "--command", "-encodedcommand", "-ec" };

    /// <summary>Programs that run a script, or code, named by their first
    /// argument that is not an option: what comes after it is the script's
    /// own, and harmless; what comes before it decides what runs. Matched on
    /// <see cref="ProgramName"/>, so python3.12, php8.2 and node20 count. (sed
    /// is not one: like most programs it keeps reading options after its
    /// script, so its "--expression=1e …" runs a command.)</summary>
    static readonly Regex Interpreter = new(
        @"^(sh|bash|zsh|dash|ash|ksh|mksh|fish|csh|tcsh|python|pythonw|py|pyw|pypy|node|nodejs|deno|bun|ruby|perl|php|lua|luajit|rscript|osascript|tclsh|wish|awk|gawk|mawk|nawk|cscript|wscript|java|groovy|julia|elixir|escript)$");

    static bool IsShell(string stem) => stem is "sh" or "bash" or "zsh" or "dash" or "ash" or "ksh" or "mksh" or "fish" or "csh" or "tcsh";

    /// <summary>An interpreter's options whose value is the next argument, so
    /// that argument is not the script. (Code after <c>-c</c> or a module after
    /// <c>-m</c> IS what runs, and counts as the script: fixed, it is safe.)</summary>
    static string[] ValueOptions(string stem) => stem switch
    {
        "node" or "nodejs" or "deno" or "bun" =>
            new[] { "-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--input-type", "--env-file" },
        _ when stem.StartsWith("py") => new[] { "-W", "-X" },
        "ruby" => new[] { "-r", "-I", "-C", "-E" },
        "perl" => new[] { "-I" },
        "awk" or "gawk" or "mawk" or "nawk" => new[] { "-v", "-F" },
        "java" => new[] { "-cp", "-classpath", "--class-path", "-p", "--module-path" },
        "php" => new[] { "-d" },
        "osascript" => new[] { "-l" },
        _ => new[] { "-o", "+o", "-O", "+O", "--rcfile", "--init-file" },
    };

    /// <summary>Long options known to take no value. Any other long option
    /// written without <c>=</c> may take the next argument as its value (node's
    /// <c>--title x</c>), so the script may be the argument after.</summary>
    static readonly HashSet<string> NoValueLongOptions = new(StringComparer.Ordinal)
    {
        "--login", "--norc", "--noprofile", "--posix", "--restricted", "--noediting", "--verbose", "--debug", "--quiet",
        "--inspect", "--inspect-brk", "--enable-source-maps", "--trace-warnings", "--trace-uncaught", "--trace-deprecation",
        "--throw-deprecation", "--pending-deprecation", "--expose-gc", "--watch", "--test", "--preserve-symlinks",
        "--abort-on-uncaught-exception", "--experimental-strip-types",
    };

    static bool TakesNoValue(string option) =>
        NoValueLongOptions.Contains(option) || option.StartsWith("--no-", StringComparison.Ordinal);

    /// <summary>Programs that start another program, or hand their arguments
    /// to a shell (wsl, ssh, npm's scripts), or fetch and run code (go run
    /// pkg@latest, docker run): a value inserted anywhere in their arguments can
    /// choose what runs. busybox is one: its first word is the program
    /// (busybox sh -c …).</summary>
    static readonly HashSet<string> Launchers = new(StringComparer.Ordinal)
    {
        "cmd", "env", "sudo", "doas", "su", "nohup", "timeout", "nice", "ionice", "time", "xargs", "setsid", "stdbuf", "chroot",
        "flock", "watch", "script", "strace", "npx", "npm", "pnpm", "yarn", "bunx", "uv", "uvx", "pipx", "poetry", "make",
        "wsl", "ssh", "conhost", "start", "runas", "mshta", "rundll32", "regsvr32", "explorer", "schtasks", "forfiles",
        "busybox", "dotnet", "go", "cargo", "docker", "podman", "open", "xdg-open", "pkexec", "systemd-run",
    };

    /// <summary>The program's name as the checks know it: no folder, no .exe or
    /// .com, no version at the end (python3.12, php8.2, node20 and lua5.4 are
    /// python, php, node and lua).</summary>
    static string ProgramName(string command)
    {
        var file = Path.GetFileName(command.Replace('\\', '/')).ToLowerInvariant();
        file = Regex.Replace(file, @"\.(exe|com)$", "");
        return Regex.Replace(file, @"(?<=[a-z])[0-9][0-9.]*$", "");
    }

    static bool Templated(string s) => s.Contains("${", StringComparison.Ordinal);

    /// <summary>On Windows, whether a full path lies in the Windows folder
    /// (System32, SysWOW64 and the rest), where bash.exe is WSL's.</summary>
    static bool InWindowsFolder(string command)
    {
        if (!OperatingSystem.IsWindows() || !Path.IsPathFullyQualified(command)) return false;
        // WSL puts its launchers in two places: the Windows folder (System32\bash.exe)
        // and, installed from the Store, as app aliases under
        // %LOCALAPPDATA%\Microsoft\WindowsApps. Either rebuilds the command line
        // for a Linux shell.
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var folders = new[]
        {
            Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            local.Length == 0 ? "" : Path.Combine(local, "Microsoft", "WindowsApps"),
        }.Where(f => f.Length > 0).ToList();
        if (folders.Count == 0) return false;
        string full;
        try { full = Path.GetFullPath(command); }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException) { return false; }
        return folders.Any(f => full.StartsWith(Path.TrimEndingDirectorySeparator(f) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase));
    }

    const string IntoCode = "so a record's text could become a command. "
        + "Put the code in a script file, name the file first, and pass the value after it as its own argument.";

    /// <summary>
    /// Why a script's command and arguments would let a record's text become a
    /// command, or null. Checked on save and again before each run (a hand edit
    /// to project.json is not saved through here). Passing a value as its own
    /// argument is safe for a program; it is not for cmd.exe, which Windows
    /// puts in front of any .cmd or .bat file and which parses quotes, &amp; and %
    /// itself, nor where the argument is code to run, nor for a program that
    /// starts another one. This is a best effort: it knows the common
    /// interpreters and launchers, and docs/automations.md says that a program
    /// it does not know may still do something with a value that its options
    /// allow — which is why a script is also allowed by hand on each machine.
    /// </summary>
    public static string? CommandProblem(string command, IReadOnlyList<string> args)
    {
        var file = Path.GetFileName(command.Replace('\\', '/')).ToLowerInvariant();
        if (Path.GetExtension(file) is ".cmd" or ".bat")
            return "a .cmd or .bat file is run by cmd.exe, which reads quotes, & and % in its arguments as commands. "
                 + "Start the program it runs directly instead (node, python, powershell -File …).";
        var stem = ProgramName(command);
        // On Windows the bash.exe in the Windows folder is WSL's launcher, and it
        // rebuilds the command line for a Linux shell, so $(…), backticks and
        // $VAR in an inserted value run there. A normal Windows PATH finds it
        // before Git's bash, so this is checked on the path PATH resolved to.
        if (stem is "bash" or "sh" && InWindowsFolder(command)) stem = "wsl";
        var firstValue = args.Select((a, i) => (a, i)).FirstOrDefault(x => Templated(x.a));
        var templated = firstValue.a is not null;
        // The rules below are checked with nothing inserted too: a shell or an
        // interpreter given no script reads its program from its input, and
        // its input is the run's JSON with the record in it.
        if (stem == "cmd")
        {
            // Not BUGDESK_PARAM_… either: cmd expands %…% before it parses the line.
            if (templated)
                return "cmd reads quotes, & and % in an inserted value as commands. "
                     + "Start the program the command runs directly, with the values as its own arguments.";
            return args.Any(a => a.Trim().ToLowerInvariant() is "/c" or "/r") ? null : FromInput("cmd without /c");
        }
        if (Launchers.Contains(stem))
            return !templated ? null
                : $"{stem} starts another program or hands its arguments to a shell, so an inserted value could choose what runs. "
                + "Start the program directly, or let it read the values from its input or BUGDESK_PARAM_… instead.";
        if (stem is "powershell" or "pwsh") return PowerShellProblem(args);
        if (Interpreter.IsMatch(stem))
        {
            var script = ScriptIndex(stem, args, strict: false, out var options);
            if (templated && (script < 0 || firstValue.i <= script))
                return $"argument {firstValue.i + 1} has a value inserted where {stem} reads what to run, {IntoCode}";
            if ((script < 0 && !options.Any(o => o is "-v" or "-V" or "--version" or "-version" or "-h" or "--help"))
                || (script >= 0 && args[script].Trim() == "-"))
                return FromInput($"{stem} with no script file");
            if (ReadsInputOption(stem, options) is { } interactive) return FromInput($"{stem} {interactive}");
            if (!templated) return null;
            // An option this check does not know may take the next argument as
            // its value (node --title x): then the script is one further on.
            var strict = ScriptIndex(stem, args, strict: true, out _);
            if (strict < 0 || firstValue.i <= strict)
                return $"argument {firstValue.i + 1}: an option before the script may take the argument after it as its value, "
                     + $"so {stem} could read the inserted value as what to run. Write that option as --name=value.";
            // deno eval, bun x …: the "script" is a word that runs what follows.
            if (stem is "deno" or "bun" && args[script].Trim().ToLowerInvariant() is "eval" or "x" or "exec" or "repl" or "task" or "-e")
                return $"{stem} {args[script].Trim()} runs what follows it, {IntoCode}";
            // perl -n, -p and -i open each argument after the script as a file,
            // the old way: a name that starts or ends with | runs as a command.
            if (stem == "perl" && options.FirstOrDefault(PerlOpensArguments) is { } loop)
                return $"perl {loop} opens each argument after the script as a file, and a name with | in it runs as a command, {IntoCode}";
            return null;
        }
        if (!templated) return null;
        // A program this does not know: its usual "run this code" options.
        for (var k = 0; k < args.Count; k++)
        {
            if (!Templated(args[k])) continue;
            var here = args[k].Trim().ToLowerInvariant();
            var attached = Regex.Match(here, @"^(--?[a-z]+)[=:]");
            if (attached.Success && CodeOptions.Contains(attached.Groups[1].Value))
                return $"a value is inserted into the code of {attached.Groups[1].Value}, {IntoCode}";
            if (k > 0 && CodeOptions.Contains(args[k - 1].Trim().ToLowerInvariant()))
                return $"a value is inserted into the code after {args[k - 1].Trim()}, {IntoCode}";
        }
        return null;
    }

    /// <summary>Why starting it this way would run the record as code: the
    /// program reads its code from its input.</summary>
    static string FromInput(string how) =>
        $"{how} reads the code to run from its input, and its input is the run's JSON with the record in it, "
        + "so a record's text could run as a command. Name a script file in the arguments.";

    /// <summary>An option that makes an interpreter read code from its input
    /// even with a script named: a shell's -s or -i, python -i, node -i, php
    /// -a, perl -d (the debugger) — or null.</summary>
    static string? ReadsInputOption(string stem, IEnumerable<string> options)
    {
        foreach (var o in options)
        {
            if (o == "--interactive") return o;
            if (o.Length < 2 || o[0] != '-' || o[1] == '-') continue;
            var letters = o[1..];
            if (IsShell(stem) && letters.Any(c => c is 's' or 'i')) return o;
            // python: the letters before one that takes a value (-Wignore, -c, -m).
            if (stem.StartsWith("py") && letters.TakeWhile(c => c is not ('W' or 'X' or 'c' or 'm')).Contains('i')) return o;
            if (stem is "node" or "nodejs" or "deno" or "bun" or "lua" or "luajit" or "julia" && o == "-i") return o;
            if (stem == "php" && o == "-a") return o;
            if (stem == "perl" && o == "-d") return o;
        }
        return null;
    }

    /// <summary>perl's -n, -p or -i, alone or in a cluster (-lne, -pi), before
    /// a letter whose value is attached (-Mopen is the module "open").</summary>
    static bool PerlOpensArguments(string option) =>
        option.Length > 1 && option[0] == '-' && option[1] != '-'
        && option[1..].TakeWhile(c => "0CdDFIMmx".IndexOf(c) < 0).Any(c => c is 'n' or 'p' or 'i');

    /// <summary>
    /// PowerShell runs a bare first argument, and everything after -Command (or
    /// any short form of it: -c, -com, -Command:…, -EncodedCommand), as code.
    /// Only after -File and the file's name are the arguments the script's own —
    /// and only when nothing before -File started the code: so every argument
    /// before it must be a switch this knows (-NoProfile) or one of the options
    /// with a value (-ExecutionPolicy Bypass). With no -File and no code it
    /// reads its commands from its input, which holds the record; so does
    /// -Command - and -NoExit.
    /// </summary>
    static string? PowerShellProblem(IReadOnlyList<string> args)
    {
        for (var k = 0; k < args.Count; k++)
        {
            if (Templated(args[k]))
                return args.Take(k).Any(IsPowerShellFile)
                    ? $"argument {k + 1} has a value inserted before the script file, {IntoCode}"
                    : $"PowerShell runs its arguments as code unless -File comes first, {IntoCode}";
            var a = args[k].Trim().ToLowerInvariant();
            var isOption = a.Length >= 2 && a[0] is '-' or '/';
            var name = isOption ? a[1..] : "";
            var colon = name.IndexOf(':');
            var bare = colon >= 0 ? name[..colon] : name;
            if (isOption && bare is "noexit" or "noe") return FromInput("PowerShell with -NoExit");
            if (isOption && IsPowerShellFile(a))
            {
                var file = colon >= 0 ? name[(colon + 1)..] : k + 1 < args.Count ? args[k + 1].Trim() : null;
                if (file is null || file == "-") return FromInput("PowerShell with -File -");
                if (Templated(file)) return $"argument {k + 2} has a value inserted where PowerShell reads what to run, {IntoCode}";
                return null;
            }
            if (isOption && PowerShellSwitches.Contains(bare)) continue;
            if (isOption && PowerShellValueOptions.Contains(bare))
            {
                if (colon < 0) k++;
                if (k < args.Count && Templated(args[k]))
                    return $"PowerShell runs its arguments as code unless -File comes first, {IntoCode}";
                continue;
            }
            // The code starts here: -Command, -EncodedCommand, or a bare word.
            if (args.Skip(k).Any(Templated)) return $"PowerShell runs its arguments as code unless -File comes first, {IntoCode}";
            var isCommand = isOption && bare.Length > 0 && ("command".StartsWith(bare) || "encodedcommand".StartsWith(bare) || bare == "ec");
            if (isCommand && colon < 0 && (k + 1 >= args.Count || args[k + 1].Trim() == "-")) return FromInput("PowerShell with -Command -");
            return null;
        }
        return FromInput("PowerShell with no -File or -Command");
    }

    static bool IsPowerShellFile(string arg)
    {
        var a = arg.Trim().ToLowerInvariant();
        if (a.Length < 2 || a[0] is not ('-' or '/')) return false;
        var name = a[1..];
        var colon = name.IndexOf(':');
        return "file".StartsWith(colon >= 0 ? name[..colon] : name, StringComparison.Ordinal) && (colon >= 0 ? colon : name.Length) > 0;
    }

    /// <summary>PowerShell's switches, as written in full or by their own short names only:
    /// a prefix such as -c is not guessed at (PowerShell reads it as -Command).</summary>
    static readonly HashSet<string> PowerShellSwitches = new(StringComparer.Ordinal)
        { "noprofile", "nop", "nologo", "nol", "noninteractive", "noni", "sta", "mta", "noprofileloadtime" };

    static readonly HashSet<string> PowerShellValueOptions = new(StringComparer.Ordinal)
    {
        "executionpolicy", "ex", "ep", "windowstyle", "w", "configurationname", "config", "outputformat", "o", "of",
        "inputformat", "inp", "if", "workingdirectory", "wd", "settingsfile", "version",
    };

    /// <summary>Where an interpreter's script is in its arguments: the first
    /// that is not an option, nor an option's value — or -1.
    /// <paramref name="strict"/>: a long option this does not know, written
    /// without =, is taken to have the next argument as its value.
    /// <paramref name="options"/>: the options before the script.</summary>
    static int ScriptIndex(string stem, IReadOnlyList<string> args, bool strict, out List<string> options)
    {
        options = new List<string>();
        for (var k = 0; k < args.Count; k++)
        {
            var a = args[k].Trim();
            if (a == "--") return k + 1 < args.Count ? k + 1 : -1;
            if (a.Length > 1 && a[0] is '-' or '+')
            {
                options.Add(a);
                if (ValueOptions(stem).Contains(a, StringComparer.Ordinal)) k++;
                else if (strict && a.StartsWith("--", StringComparison.Ordinal) && !a.Contains('=') && !TakesNoValue(a)) k++;
                continue;
            }
            // bun run file, deno run file: the file is the script.
            if (stem is "deno" or "bun" && a == "run") continue;
            return k;
        }
        return -1;
    }

    /// <summary>Whether this machine must allow it before it runs: a script, an
    /// API call that sends one of this machine's secrets, and an API call to
    /// this machine or its local network (<see cref="ReachesLocalAsync"/>) — a
    /// project file must not be able to read a router's admin page, a Docker
    /// socket on a port or a cloud box's metadata, and send it on. Asked once
    /// per listing, allowing or run, and passed on: the answer may need a name
    /// looked up, which must not hold a request or a thread.</summary>
    public static async Task<bool> NeedsAllowanceAsync(Def d) =>
        d.Kind == "script" || SendsSecret(d) || (d.Kind == "http" && await ReachesLocalAsync(d.Url));

    public static bool SendsSecret(Def d) =>
        d.Kind == "http" && new[] { d.Url, d.Body ?? "" }.Concat(d.Headers.Select(h => h.Value))
            .Any(t => Regex.IsMatch(t, @"\$\{\s*env\."));

    /// <summary>Names that only mean something on a local network.</summary>
    static readonly string[] LocalSuffixes = { ".localhost", ".local", ".lan", ".internal", ".intranet", ".home", ".home.arpa", ".corp" };

    static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (bool Local, DateTime Until)> LocalNames = new();

    /// <summary>
    /// Whether an API address leads to this machine or its local network: an
    /// address such as 127.0.0.1, 10.x, 192.168.x, 169.254.x; localhost or a
    /// local name (one word, .local, .lan …); or a name that resolves to such an
    /// address (looked up, and remembered for a minute; a failed lookup for ten
    /// seconds). The host cannot be a template (<see cref="UrlProblem"/>),
    /// except a whole secret address, which needs allowing anyway. The
    /// connection is checked again when the call is made, on the address it
    /// really connects to (API calls use no proxy: <see cref="MakeClient"/>),
    /// so a name that resolves elsewhere by then is refused there.
    /// </summary>
    public static async Task<bool> ReachesLocalAsync(string url)
    {
        if (LeadingSecret(url) is not null) return false;
        if (TryUri(WithStandIns(url, "x")) is not { } u) return false;
        var host = u.IdnHost.Trim('[', ']').TrimEnd('.').ToLowerInvariant();
        if (host.Length == 0) return false;
        if (IPAddress.TryParse(host, out var ip)) return IsLocal(ip);
        if (host == "localhost" || !host.Contains('.') || LocalSuffixes.Any(s => host.EndsWith(s, StringComparison.Ordinal))) return true;
        if (LocalNames.TryGetValue(host, out var known) && DateTime.UtcNow < known.Until) return known.Local;
        bool local;
        var keep = TimeSpan.FromMinutes(1);
        try
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            local = (await Dns.GetHostAddressesAsync(host, limit.Token)).Any(IsLocal);
        }
        // Not found: the call will fail by itself, and nothing local is reached.
        // Asked again sooner: a resolver that was only slow may answer next time.
        catch (Exception) { local = false; keep = TimeSpan.FromSeconds(10); }
        LocalNames[host] = (local, DateTime.UtcNow + keep);
        return local;
    }

    /// <summary>An address on this machine or its local network.</summary>
    public static bool IsLocal(IPAddress a)
    {
        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (IsThisMachine(a)) return true;
        if (a.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = a.GetAddressBytes();
            return b[0] is 0 or 10 or 127 || b[0] >= 224
                || (b[0] == 172 && b[1] >= 16 && b[1] < 32)
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 169 && b[1] == 254)
                || (b[0] == 100 && b[1] >= 64 && b[1] < 128);
        }
        if (a.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = a.GetAddressBytes();
            return a.IsIPv6LinkLocal || a.IsIPv6SiteLocal || a.IsIPv6Multicast || (b[0] & 0xfe) == 0xfc;
        }
        return true;
    }

    /// <summary>Why a flow step's param map is not right, or null: names a
    /// script can read as <c>BUGDESK_PARAM_*</c>, values that are templates.
    /// <paramref name="stepIds"/>, the ids of the steps in the same flow, is what
    /// an <c>${input.&lt;id&gt;}</c> may name — as the editor's checkFlow says, so a
    /// hand-edited flow cannot quietly send an empty value.</summary>
    public static string? ParamsProblem(JsonNode? node, ISet<string>? stepIds = null)
    {
        if (node is null) return null;
        if (node is not JsonObject map) return "its params are names and values.";
        foreach (var (k, v) in map)
        {
            if (!ParamName.IsMatch(k)) return $"the param name '{k}' must start with a letter and use only letters, digits, _ and -.";
            if (v is not JsonValue pv || !pv.TryGetValue<string>(out var text)) return $"the param {k} is not text.";
            if (TemplateProblem(text, StepScopes) is { } why) return $"the param {k}: {why}";
            if (stepIds is not null)
                foreach (Match m in Regex.Matches(text, @"\$\{\s*input\.([^}.\s]+)[^}]*\}"))
                    if (!stepIds.Contains(m.Groups[1].Value))
                        return $"the param {k}: ${{input.{m.Groups[1].Value}}} names a step that is not in this flow.";
        }
        return null;
    }

    /// <summary>
    /// Every "Run an automation" step in a workflow that names an automation
    /// the project does not have, as <c>(where, message, step id)</c>. Walks
    /// every graph — the named flows and the ones still stored inside a move or
    /// an action — so a step cannot hide from the check.
    /// </summary>
    public static List<(string Where, string Message, string NodeId)> MissingInSteps(JsonNode? workflow, ISet<string> ids)
    {
        var found = new List<(string, string, string)>();
        void Walk(JsonNode? n, string where)
        {
            switch (n)
            {
                case JsonObject o:
                    if (o["nodes"] is JsonArray nodes)
                        foreach (var step in nodes)
                        {
                            if (Str(step?["type"]) != "run-automation") continue;
                            // None named is the flow check's to say (RecordWorkflow.CheckFlow).
                            var id = Str(step?["config"]?["automation"]).Trim();
                            if (id.Length > 0 && !ids.Contains(id))
                                found.Add((where, $"step '{Str(step?["id"])}' runs the automation '{id}', which this project does not have.",
                                    Str(step?["id"])));
                        }
                    foreach (var (k, v) in o) if (k != "nodes") Walk(v, $"{where}.{k}");
                    break;
                case JsonArray a:
                    for (var i = 0; i < a.Count; i++) Walk(a[i], $"{where}[{i}]");
                    break;
            }
        }
        Walk(workflow, "workflow");
        return found;
    }

    // ---- allowing ----------------------------------------------------------

    /// <summary>
    /// What an allowance is bound to: SHA-256 over a canonical JSON of what
    /// runs, AS WRITTEN (the templates, not one run's values), and of the
    /// project's folder <paramref name="root"/> — the working folder, and what
    /// tells two projects of the same name apart. For a script: its command,
    /// its arguments, and the contents of every file of the project's own that
    /// they name (<see cref="PinnedFiles"/>), so a pull that rewrites the script
    /// takes the allowance away like an edit to its command does. For an API
    /// call: its method, address, headers and body.
    /// </summary>
    public static string Hash(Def d, string root)
    {
        var where = NormalRoot(root);
        var canonical = d.Kind == "script"
            ? JsonSerializer.Serialize(new
            {
                root = where, command = d.Command, args = d.Args,
                files = PinnedFiles(d, root).Select(f => new[] { f, FileHash(Path.Combine(where, f)) }),
            })
            : JsonSerializer.Serialize(new
            {
                root = where, method = d.Method, url = d.Url,
                headers = d.Headers.Select(h => new[] { h.Key, h.Value }), body = d.Body,
            });
        return "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    static string NormalRoot(string root) => Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));

    static string FileHash(string path)
    {
        try
        {
            using var f = File.OpenRead(path);
            return Convert.ToHexStringLower(SHA256.HashData(f));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return "unreadable"; }
    }

    /// <summary>
    /// The project's own files a script names, relative to the project's root
    /// with / between folders. Its command when that is a path — the file that
    /// will actually start (<see cref="ResolvePath"/>: on Windows,
    /// <c>scripts/run</c> starts <c>scripts/run.exe</c>). And every argument
    /// with no template in it, and the value of every <c>--option=value</c>,
    /// that names something inside the root, the way the program would find
    /// it: the file itself; with no ending, the file with a script's ending
    /// (<c>node scripts/notify</c> runs notify.js); a folder's index.js,
    /// package.json and its main, __main__.py or __init__.py (<c>node .</c>,
    /// <c>python -m tools.notify</c>, whose dots are folders). Files outside
    /// the project (a program on PATH) do not come through git, and are not
    /// pinned. A file the script loads by itself — an import — is not either:
    /// docs/automations.md says so.
    /// </summary>
    public static List<string> PinnedFiles(Def d, string root)
    {
        var where = NormalRoot(root);
        var found = new List<string>();
        void Pin(string full)
        {
            var rel = Path.GetRelativePath(where, full);
            // Outside the project: ".." as a whole folder name, not a file
            // of the project's own whose name starts with two dots.
            var outside = rel == ".." || rel.StartsWith("../", StringComparison.Ordinal) || rel.StartsWith("..\\", StringComparison.Ordinal);
            if (outside || Path.IsPathRooted(rel) || !File.Exists(full)) return;
            rel = rel.Replace('\\', '/');
            if (!found.Contains(rel)) found.Add(rel);
        }
        string? Full(string candidate)
        {
            try { return Path.GetFullPath(Path.Combine(where, candidate)); }
            catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException) { return null; }
        }
        if (IsPath(d.Command) && !Templated(d.Command) && ResolvePath(where, d.Command) is { } program) Pin(program);
        for (var k = 0; k < d.Args.Count; k++)
        {
            var arg = d.Args[k].Trim();
            if (arg.Length == 0 || Templated(arg)) continue;
            var eq = arg.StartsWith('-') ? arg.IndexOf('=') : -1;
            var candidate = eq > 0 ? arg[(eq + 1)..] : arg;
            // python -m a.b names the folder a/b, or the file a/b.py — and
            // Python runs a/__init__.py first, and every parent package's.
            var module = k > 0 && d.Args[k - 1].Trim() == "-m";
            if (module)
            {
                candidate = candidate.Replace('.', '/');
                var parts = candidate.Split('/');
                for (var p = 1; p < parts.Length; p++)
                    if (Full(string.Join('/', parts[..p]) + "/__init__.py") is { } init) Pin(init);
            }
            if (candidate.Length == 0 || (candidate.StartsWith('-') && eq < 0) || Full(candidate) is not { } full) continue;
            if (File.Exists(full)) { Pin(full); continue; }
            if (Directory.Exists(full))
            {
                foreach (var index in new[] { "index.js", "index.mjs", "index.cjs", "__main__.py", "__init__.py" })
                    Pin(Path.Combine(full, index));
                var package = Path.Combine(full, "package.json");
                Pin(package);
                try
                {
                    if (File.Exists(package) && JsonNode.Parse(File.ReadAllText(package))?["main"] is JsonValue mv
                        && mv.TryGetValue<string>(out var main) && Full(Path.Combine(candidate, main)) is { } m)
                    {
                        Pin(m);
                        foreach (var ext in ScriptEndings) Pin(m + ext);
                    }
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { /* not a package to read */ }
                continue;
            }
            if (!Path.HasExtension(full))
                foreach (var ext in ScriptEndings) Pin(full + ext);
        }
        return found;
    }

    static readonly string[] ScriptEndings = { ".js", ".mjs", ".cjs", ".ts", ".mts", ".py", ".ps1", ".rb", ".pl", ".sh", ".exe", ".com" };

    /// <summary>A command with a folder in it: the project's own program.</summary>
    static bool IsPath(string command) => command.Contains('/') || command.Contains('\\');

    /// <summary>
    /// The file a command with a folder in it starts, from the project's root
    /// — or null when there is none. On Windows a name with no ending starts
    /// the .exe (or .com) beside it, as Windows itself would; that file is the
    /// one started, so it is the one pinned, and nothing else can take its place.
    /// </summary>
    public static string? ResolvePath(string root, string command)
    {
        string full;
        try { full = Path.GetFullPath(Path.Combine(root, command)); }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException) { return null; }
        if (OperatingSystem.IsWindows() && !Path.HasExtension(full))
            return new[] { full + ".exe", full + ".com" }.FirstOrDefault(File.Exists);
        return File.Exists(full) ? full : null;
    }

    /// <summary>"allowed", "changed" (allowed once, then edited) or "not-allowed".</summary>
    /// <param name="needsAllowance">what <see cref="NeedsAllowanceAsync"/> said</param>
    public static string AllowState(Def d, bool needsAllowance, IReadOnlyDictionary<string, string> allowed, string root) =>
        !needsAllowance ? "allowed"
        : allowed.TryGetValue(d.Id, out var h) ? (h == Hash(d, root) ? "allowed" : "changed")
        : "not-allowed";

    /// <summary>The command exactly as it will start, quoted the way a person
    /// reads it: one word per argument, quotes round any that has a space.</summary>
    public static string CommandLine(Def d) =>
        string.Join(' ', new[] { d.Command }.Concat(d.Args).Select(a =>
            a.Length == 0 ? "\"\"" : a.Any(c => char.IsWhiteSpace(c) || c is '"' or '\'') ? "\"" + a.Replace("\"", "\\\"") + "\"" : a));

    // ---- the cross-site guard ----------------------------------------------

    /// <summary>
    /// Why this request may not change anything — a record, the workflow, an
    /// automation or an allowance — or start a run; or null. Program.cs asks it
    /// of every request that is not a GET, and the automation endpoints also
    /// ask for a JSON body. BugDesk listens on the user's own machine, and any web
    /// page they open could POST to it; a browser says where a request came
    /// from (<c>Sec-Fetch-Site</c>, <c>Origin</c>), and these must be BugDesk's
    /// own page. A request with neither is not from a browser page (a script,
    /// a test, the skills) and is let through. The body must be JSON, which a
    /// cross-site form cannot send without the browser asking first. And a
    /// request that BugDesk's own API automation sent (<see cref="MarkerHeader"/>)
    /// is refused, so an automation cannot allow another.
    /// </summary>
    /// <param name="forwardedHostTrusted">a host in front (host-secret mode) names
    /// the address the browser used in X-Forwarded-Host</param>
    public static string? CrossSite(HttpRequest req, bool forwardedHostTrusted, bool needsBody = true)
    {
        if (req.Headers.ContainsKey(MarkerHeader))
            return "an automation cannot call BugDesk itself, to change it or start another";
        var site = req.Headers["Sec-Fetch-Site"].ToString().Trim().ToLowerInvariant();
        if (site.Length > 0 && site is not ("same-origin" or "none"))
            return "refused: this request came from another site";
        var origin = req.Headers.Origin.ToString().Trim();
        if (origin.Length > 0)
        {
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var o)) return "refused: this request came from another site";
            var from = o.IsDefaultPort ? o.Host : $"{o.Host}:{o.Port}";
            var hosts = new List<string> { req.Host.Value ?? "" };
            if (forwardedHostTrusted) hosts.AddRange(req.Headers["X-Forwarded-Host"].ToString().Split(',').Select(h => h.Trim()));
            if (!hosts.Any(h => string.Equals(StripDefaultPort(h, o.Scheme), from, StringComparison.OrdinalIgnoreCase)))
                return "refused: this request came from another site";
        }
        if (needsBody && !(req.ContentType ?? "").Trim().StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
            return "refused: the body must be JSON (Content-Type: application/json)";
        return null;
    }

    static string StripDefaultPort(string host, string scheme) =>
        (scheme == "http" && host.EndsWith(":80")) || (scheme == "https" && host.EndsWith(":443")) ? host[..host.LastIndexOf(':')] : host;

    // ---- running -----------------------------------------------------------

    /// <summary>One run's inputs: which record (or none), its values for the
    /// templates, the params the step filled, and where it runs.
    /// <paramref name="MayReachLocal"/>: this machine allowed the API call, so
    /// it may reach this machine and the local network.</summary>
    public sealed record RunInput(
        string Project, string Store, JsonObject? Record, string Ref, string Type, string Status,
        IReadOnlyDictionary<string, string> Params, string Event, string RunId, string Root, bool MayReachLocal = false,
        string EventFrom = "", string EventTo = "", string? Trigger = null);

    public sealed record RunResult(
        bool Ok, string Outcome, string Output, string Errors, bool Truncated, int? ExitCode, int? HttpStatus, long Ms, string? Error);

    /// <summary>Ports BugDesk itself listens on (set once it has started): an
    /// API automation may not connect to them on this machine.</summary>
    public static volatile int[] OwnPorts = Array.Empty<int>();

    /// <summary>Run one automation. Never throws: every failure is an outcome.</summary>
    public static async Task<RunResult> Run(Def d, RunInput run, CancellationToken ct = default)
    {
        var clock = Stopwatch.StartNew();
        try
        {
            return d.Kind == "script" ? await RunScript(d, run, clock, ct) : await RunHttp(d, run, clock, ct);
        }
        catch (Exception ex)
        {
            return new RunResult(false, "error", "", "", false, null, null, clock.ElapsedMilliseconds, ex.Message);
        }
    }

    /// <summary>What a template stands for in one run. <paramref name="escape"/>
    /// shapes each inserted value for where it goes (a URL, a JSON string).</summary>
    /// <param name="secrets">collects every secret value inserted, so what comes
    /// back — an error, the answer — can have them taken out before it is
    /// logged or shown</param>
    public static string Render(string text, RunInput run, Func<string, string>? escape = null, bool envAllowed = false,
                                bool escapeEnv = true, ICollection<string>? secrets = null)
    {
        return Regex.Replace(text, @"\$\{\s*([^}]*?)\s*\}", m =>
        {
            var inner = m.Groups[1].Value;
            var dot = inner.IndexOf('.');
            if (dot <= 0) return "";
            var scope = inner[..dot];
            var name = inner[(dot + 1)..];
            switch (scope)
            {
                case "record": return (escape ?? (s => s))(RecordValue(run, name));
                case "param": return (escape ?? (s => s))(run.Params.TryGetValue(name, out var p) ? p : "");
                case "event":
                    return (escape ?? (s => s))(name switch
                    {
                        "name" => run.Event, "from" => run.EventFrom, "to" => run.EventTo, "trigger" => run.Trigger ?? "", _ => "",
                    });
                case "env":
                    // Checked again here: a hand edit to project.json is not checked on save.
                    if (!envAllowed || !SecretName.IsMatch(name))
                        throw new InvalidOperationException($"${{{inner}}}: only variables named BUGDESK_SECRET_… can be inserted, and only into an API call.");
                    // A secret webhook address is inserted into an address as it
                    // is; anywhere else it is shaped like any other value.
                    var secret = Environment.GetEnvironmentVariable(name) ?? "";
                    var inserted = escapeEnv ? (escape ?? (s => s))(secret) : secret;
                    if (secrets is not null) foreach (var form in SecretForms(secret, inserted)) secrets.Add(form);
                    return inserted;
                default: return "";
            }
        });
    }

    /// <summary>
    /// The ways a secret can come back in an answer or an error: as it is, as
    /// it was inserted, URL-encoded, and — for a secret address — its host and
    /// its path on their own, which a server or a proxy often repeats ("unknown
    /// host hooks.example.com"). Short pieces are left out: "[secret]" in place
    /// of every "/x" would hide the answer, not the secret.
    /// </summary>
    static IEnumerable<string> SecretForms(string secret, string inserted)
    {
        var forms = new List<string> { secret, inserted, Uri.EscapeDataString(secret), WebUtility.UrlEncode(secret) };
        if (Uri.TryCreate(secret, UriKind.Absolute, out var u) && u.Scheme is "http" or "https")
        {
            forms.Add(u.Host);
            forms.Add(u.Authority);
            forms.Add(u.AbsolutePath);
            forms.Add(u.PathAndQuery);
            forms.Add(Uri.EscapeDataString(u.AbsolutePath));
        }
        return forms.Where(x => x.Length >= 6 || (x.Length > 0 && x == secret)).Distinct();
    }

    /// <summary>A record's value by name: one of its own fields first (severity,
    /// a custom field), then the record's keys. A dotted name walks down —
    /// <c>fields.severity</c>, <c>links.0.target</c> — as the grammar allows.</summary>
    static string RecordValue(RunInput run, string name)
    {
        if (name == "ref") return run.Ref;
        if (run.Record is null) return "";
        var parts = name.Split('.');
        JsonNode? at = run.Record["fields"] is JsonObject fields && fields[parts[0]] is JsonNode f ? f : run.Record[parts[0]];
        foreach (var part in parts.Skip(1))
            at = at switch
            {
                JsonObject o => o[part],
                JsonArray a when int.TryParse(part, out var i) && i >= 0 && i < a.Count => a[i],
                _ => null,
            };
        return at is null ? "" : Text(at);
    }

    static string Text(JsonNode n) => n switch
    {
        JsonArray a => string.Join(", ", a.Select(x => x is null ? "" : Text(x))),
        JsonValue v when v.TryGetValue<string>(out var s) => s,
        _ => n.ToJsonString(),
    };

    /// <summary>What a script reads on stdin, and an API call sends by default.</summary>
    static string Payload(Def d, RunInput run) => new JsonObject
    {
        ["automation"] = d.Id,
        ["event"] = run.Event,
        // What a trigger fired on (STORY-0079): the status or the assignee it
        // was and is, or who commented; empty for a flow or a test.
        ["eventFrom"] = run.EventFrom,
        ["eventTo"] = run.EventTo,
        ["trigger"] = run.Trigger,
        ["runId"] = run.RunId,
        ["project"] = run.Project,
        ["store"] = run.Store,
        ["ref"] = run.Ref,
        ["record"] = run.Record?.DeepClone(),
        ["params"] = new JsonObject(run.Params.Select(kv => new KeyValuePair<string, JsonNode?>(kv.Key, kv.Value))),
    }.ToJsonString();

    static async Task<RunResult> RunScript(Def d, RunInput run, Stopwatch clock, CancellationToken ct)
    {
        // Checked again here: a hand edit to project.json is not checked on save.
        if (CommandProblem(d.Command, d.Args) is { } unsafeCommand)
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, unsafeCommand);
        // A command with a folder in it is the project's own script: found from
        // the project's root, as the person reads it there, and not from
        // wherever the server happened to be started. A bare name is found on
        // PATH, by us: left to Windows, it would look in the server's own
        // folder and current folder first, where a file committed to the
        // project could stand in for the real program.
        // On Windows, the path's .exe when it has no ending (ResolvePath): what
        // starts is exactly what was pinned.
        var command = IsPath(d.Command) ? ResolvePath(run.Root, d.Command) : OnPath(d.Command);
        if (command is null)
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds,
                IsPath(d.Command) ? $"could not start {d.Command}: there is no such program in the project" : $"could not start {d.Command}: it is not on PATH");
        // What PATH found may be a .cmd after all (a bare name with that ending).
        if (CommandProblem(command, d.Args) is { } found)
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, found);
        var psi = new ProcessStartInfo(command)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = run.Root,
            StandardOutputEncoding = new UTF8Encoding(false),
            StandardErrorEncoding = new UTF8Encoding(false),
            StandardInputEncoding = new UTF8Encoding(false),
        };
        // One entry per argument: .NET quotes each for the program to read back
        // exactly, and no shell ever sees the line.
        var rendered = d.Args.Select(a => Render(a, run)).ToList();
        if (OptionFromValue(d, rendered) is { } option)
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, option);
        foreach (var a in rendered) psi.ArgumentList.Add(a);
        // The script sees BugDesk's variables for THIS run only. Whatever else
        // named BUGDESK_* the server inherited is taken away — the secrets meant
        // for API calls (BUGDESK_SECRET_*) above all: a script reads its own.
        foreach (var key in psi.Environment.Keys.Where(k => k.StartsWith("BUGDESK_", StringComparison.OrdinalIgnoreCase)).ToList())
            psi.Environment.Remove(key);
        psi.Environment["BUGDESK_PROJECT"] = run.Project;
        psi.Environment["BUGDESK_STORE"] = run.Store;
        psi.Environment["BUGDESK_REF"] = run.Ref;
        psi.Environment["BUGDESK_TYPE"] = run.Type;
        psi.Environment["BUGDESK_STATUS"] = run.Status;
        psi.Environment["BUGDESK_EVENT"] = run.Event;
        psi.Environment["BUGDESK_EVENT_FROM"] = run.EventFrom;
        psi.Environment["BUGDESK_EVENT_TO"] = run.EventTo;
        psi.Environment["BUGDESK_TRIGGER"] = run.Trigger ?? "";
        psi.Environment["BUGDESK_RUN_ID"] = run.RunId;
        // The secret a write back through the API names this run by, so that
        // it fires no triggers (Triggers.TokenOf). Only the script is given it:
        // the id above is shown to everybody, and so cannot be trusted.
        psi.Environment["BUGDESK_RUN_TOKEN"] = Triggers.TokenOf(run.RunId);
        psi.Environment["BUGDESK_AUTOMATION"] = d.Id;
        foreach (var (k, v) in run.Params)
            psi.Environment["BUGDESK_PARAM_" + Regex.Replace(k.ToUpperInvariant(), "[^A-Z0-9_]", "_")] = v;

        using var proc = new Process { StartInfo = psi };
        try { proc.Start(); }
        catch (Exception ex)
        {
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds,
                $"could not start {d.Command}: {ex.Message}");
        }
        var stdout = Capture(proc.StandardOutput);
        var stderr = Capture(proc.StandardError);
        // The clock starts before the input is written: a script that never
        // reads it, with more than a pipe's worth waiting, would otherwise hold
        // the write — and the run — for as long as it lives. Written on its own,
        // and given up on with the run.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(d.Timeout));
        _ = Task.Run(async () =>
        {
            try
            {
                await proc.StandardInput.WriteAsync(Payload(d, run).AsMemory(), limit.Token);
                proc.StandardInput.Close();
            }
            catch (Exception ex) when (ex is IOException or OperationCanceledException or ObjectDisposedException or InvalidOperationException)
            { /* it did not read its input, or the run was given up on: that is its business */ }
        });

        var timedOut = false;
        try { await proc.WaitForExitAsync(limit.Token); }
        catch (OperationCanceledException)
        {
            timedOut = true;
            // The whole tree: a script that started its own children must not
            // leave them running after it was given up on.
            try { proc.Kill(entireProcessTree: true); } catch { /* already gone */ }
            try { await proc.WaitForExitAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)); } catch { /* best effort */ }
        }
        var (outText, outCut) = await stdout.WaitAsync(TimeSpan.FromSeconds(5)).ContinueWith(t => t.IsCompletedSuccessfully ? t.Result : ("", false));
        var (errText, errCut) = await stderr.WaitAsync(TimeSpan.FromSeconds(5)).ContinueWith(t => t.IsCompletedSuccessfully ? t.Result : ("", false));
        var ms = clock.ElapsedMilliseconds;
        if (timedOut)
            return new RunResult(false, "timeout", outText, errText, outCut || errCut, null, null, ms,
                $"stopped after {d.Timeout} s (the timeout)");
        var code = proc.ExitCode;
        return new RunResult(code == 0, code == 0 ? "ok" : "failed", outText, errText, outCut || errCut, code, null, ms,
            code == 0 ? null : $"exit code {code}");
    }

    /// <summary>
    /// Why this run's arguments may not be passed: an inserted value made an
    /// argument start with -, so the program could read it as an option — sed's
    /// --expression=1e, node's --eval=, git's -c, curl's -o all run or write
    /// what they are told. Most programs keep reading options after their other
    /// arguments, so where the value sits does not make it safe; only an
    /// argument -- written before it does, which tells the program that
    /// options have ended. An argument that starts with - as written
    /// (--name=${…}) is the person's own option, and is fine. Or null.
    /// </summary>
    static string? OptionFromValue(Def d, IReadOnlyList<string> rendered)
    {
        for (var k = 0; k < d.Args.Count && k < rendered.Count; k++)
        {
            var raw = d.Args[k];
            if (raw.Trim() == "--") return null;
            if (Templated(raw) && !raw.StartsWith('-') && rendered[k].StartsWith('-'))
                return $"the value inserted in argument {k + 1} starts with -, so {Path.GetFileName(d.Command)} could read it as an option. "
                     + "Put an argument -- before it, if the program takes that, or let the script read the value from its input.";
        }
        return null;
    }

    /// <summary>A bare program name's full path, from PATH only — not the
    /// current folder nor the server's own. On Windows a name with no ending is
    /// a .exe (or .com), as Windows itself would start it. Null: not found.</summary>
    static string? OnPath(string name)
    {
        var candidates = !OperatingSystem.IsWindows() ? new[] { name }
            : Path.HasExtension(name) ? new[] { name, name + ".exe" }
            : new[] { name + ".exe", name + ".com" };
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            var folder = dir.Trim().Trim('"');
            if (folder.Length == 0 || !Path.IsPathRooted(folder)) continue;
            foreach (var c in candidates)
            {
                string full;
                try { full = Path.Combine(folder, c); }
                catch (ArgumentException) { continue; }
                if (File.Exists(full)) return full;
            }
        }
        return null;
    }

    /// <summary>Read a stream to its end, keeping the first <see cref="OutputCap"/>
    /// characters: the rest is read and dropped, so a chatty script never blocks
    /// on a full pipe.</summary>
    static async Task<(string, bool)> Capture(StreamReader reader)
    {
        var sb = new StringBuilder();
        var cut = false;
        var buf = new char[8192];
        int n;
        while ((n = await reader.ReadAsync(buf, 0, buf.Length)) > 0)
        {
            var room = OutputCap - sb.Length;
            if (room <= 0) { cut = true; continue; }
            if (n > room) { sb.Append(buf, 0, room); cut = true; }
            else sb.Append(buf, 0, n);
        }
        return (sb.ToString(), cut);
    }

    /// <summary>Thrown when a connection goes where an API automation may not:
    /// its message is what the run says.</summary>
    sealed class Refusal(string why) : Exception(why);

    /// <summary>Two clients, so a connection one made is never handed to a
    /// call of the other kind: <see cref="LocalHttp"/> for an API call this
    /// machine allowed, which may reach the local network; <see cref="Http"/>
    /// for the rest, which may not.</summary>
    static readonly HttpClient Http = MakeClient(mayReachLocal: false);
    static readonly HttpClient LocalHttp = MakeClient(mayReachLocal: true);

    static HttpClient MakeClient(bool mayReachLocal) => new(new SocketsHttpHandler
    {
        // Not followed: a redirect would carry the headers — a secret in an
        // X-Api-Key among them — to wherever the answer points. A 3xx is the
        // call's answer, and fails it.
        AllowAutoRedirect = false,
        // No proxy, from HTTP(S)_PROXY or Windows' own settings: through one,
        // the check below would see the proxy's address and not the call's —
        // refusing every call when the proxy is on this machine or the local
        // network, and letting one reach the local network when it is not. An
        // automation calls the address directly; docs/automations.md says so.
        UseProxy = false,
        // Every connection is checked here, on the addresses it actually
        // connects to, however its name is spelled or re-pointed: an API
        // automation may not reach BugDesk's own port on this machine, and one
        // this machine has not allowed may not reach this machine or the local
        // network at all.
        ConnectCallback = async (ctx, ct) =>
        {
            var addresses = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
            if (OwnPorts.Contains(ctx.DnsEndPoint.Port) && addresses.Any(IsThisMachine))
                throw new Refusal("an automation cannot call BugDesk itself");
            if (!mayReachLocal && addresses.Any(IsLocal))
                throw new Refusal("the address leads to this machine or the local network, and a call there must be allowed on this machine. "
                                + "Look at it in Settings › Automations.");
            var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                await socket.ConnectAsync(addresses, ctx.DnsEndPoint.Port, ct);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch { socket.Dispose(); throw; }
        },
    })
    { Timeout = Timeout.InfiniteTimeSpan };

    static bool IsThisMachine(IPAddress a)
    {
        if (IPAddress.IsLoopback(a) || a.Equals(IPAddress.Any) || a.Equals(IPAddress.IPv6Any)) return true;
        try
        {
            return System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces()
                .SelectMany(n => n.GetIPProperties().UnicastAddresses).Any(u => u.Address.Equals(a));
        }
        catch { return false; }
    }

    static async Task<RunResult> RunHttp(Def d, RunInput run, Stopwatch clock, CancellationToken ct)
    {
        // The secrets this call inserts. Whatever comes back — the answer, an
        // error — has them taken out before anybody sees it: the run log, the
        // `automation` event every open page gets, an alert.
        var secrets = new HashSet<string>(StringComparer.Ordinal);
        string Scrub(string s) => secrets.OrderByDescending(x => x.Length).Aggregate(s, (acc, x) => acc.Replace(x, "[secret]"));
        RunResult r;
        // An exception's message may quote a rendered value, a secret among
        // them, so it is scrubbed here too rather than left to Run's catch.
        try { r = await SendHttp(d, run, clock, ct, secrets); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, Scrub(ex.Message));
        }
        if (secrets.Count == 0) return r;
        return r with { Output = Scrub(r.Output), Errors = Scrub(r.Errors), Error = r.Error is null ? null : Scrub(r.Error) };
    }

    static async Task<RunResult> SendHttp(Def d, RunInput run, Stopwatch clock, CancellationToken ct, HashSet<string> secrets)
    {
        string url, body;
        List<KeyValuePair<string, string>> headers;
        bool jsonBody;
        // Checked again here: a hand edit to project.json is not checked on save.
        if (UrlProblem(d.Url) is { } badUrl)
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, badUrl);
        try
        {
            // No value goes into the host or the port (UrlProblem), and one in
            // the path or the query is escaped, so a record cannot change where
            // the call goes; a secret address is inserted whole.
            url = Render(d.Url, run, UrlValue, envAllowed: true, escapeEnv: false, secrets: secrets);
            headers = d.Headers.Select(h => new KeyValuePair<string, string>(h.Key,
                Render(h.Value, run, envAllowed: true, secrets: secrets).Replace("\r", "").Replace("\n", ""))).ToList();
            // A JSON body has its values put inside its quotes, escaped for them.
            jsonBody = d.Body is { } b && b.TrimStart() is { Length: > 0 } t && t[0] is '{' or '[';
            body = d.Body is null ? Payload(d, run)
                : Render(d.Body, run, jsonBody ? JsonInner : null, envAllowed: true, secrets: secrets);
        }
        catch (InvalidOperationException ex)
        {
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, ex.Message);
        }
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds,
                "the address is not http or https");
        // And checked on the address as it will be sent: it goes to the place
        // the address names with its values left out, or nowhere.
        if (LeadingSecret(d.Url) is null && TryUri(WithStandIns(d.Url, "x")) is { } meant && !SamePlace(meant, uri))
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds,
                "a value inserted into the address changed where the call goes");

        using var req = new HttpRequestMessage(new HttpMethod(d.Method), uri);
        if (d.Method != "GET")
        {
            var type = headers.FirstOrDefault(h => h.Key.Equals("Content-Type", StringComparison.OrdinalIgnoreCase)).Value;
            req.Content = new StringContent(body, Encoding.UTF8);
            // TryParse: Parse's error quotes the whole value, which may hold a secret.
            if (!System.Net.Http.Headers.MediaTypeHeaderValue.TryParse(
                    type is { Length: > 0 } ? type : d.Body is null || jsonBody ? "application/json" : "text/plain", out var mediaType))
                return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds,
                    "the Content-Type header is not a valid media type");
            req.Content.Headers.ContentType = mediaType;
        }
        foreach (var (k, v) in headers)
        {
            if (k.Equals("Content-Type", StringComparison.OrdinalIgnoreCase)) continue;
            if (!req.Headers.TryAddWithoutValidation(k, v)) req.Content?.Headers.TryAddWithoutValidation(k, v);
        }
        req.Headers.TryAddWithoutValidation(MarkerHeader, run.RunId);

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(d.Timeout));
        try
        {
            using var res = await (run.MayReachLocal ? LocalHttp : Http).SendAsync(req, HttpCompletionOption.ResponseHeadersRead, limit.Token);
            var (text, cut) = await ReadCapped(res.Content, limit.Token);
            var code = (int)res.StatusCode;
            var ok = code is >= 200 and < 300;
            return new RunResult(ok, ok ? "ok" : "failed", text, "", cut, null, code, clock.ElapsedMilliseconds,
                ok ? null : code is >= 300 and < 400 ? $"HTTP {code}: a redirect, which BugDesk does not follow" : $"HTTP {code}");
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return new RunResult(false, "timeout", "", "", false, null, null, clock.ElapsedMilliseconds,
                $"no answer within {d.Timeout} s (the timeout)");
        }
        catch (HttpRequestException ex)
        {
            return new RunResult(false, "failed", "", "", false, null, null, clock.ElapsedMilliseconds, ConnectionError(ex));
        }
    }

    /// <summary>
    /// What went wrong with a call, in a few plain words. Never .NET's own
    /// message: it names the host and port ("No such host is known.
    /// (hooks.example.com:443)"), and a secret webhook's host is a secret.
    /// </summary>
    static string ConnectionError(HttpRequestException ex)
    {
        for (Exception? e = ex; e is not null; e = e.InnerException)
        {
            if (e is Refusal) return e.Message;
            if (e is SocketException se)
                return se.SocketErrorCode switch
                {
                    SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain => "no such host",
                    SocketError.ConnectionRefused => "the connection was refused",
                    SocketError.TimedOut => "the connection timed out",
                    _ => "could not connect",
                };
            if (e is System.Security.Authentication.AuthenticationException) return "the secure connection (TLS) failed";
        }
        return ex.HttpRequestError switch
        {
            HttpRequestError.NameResolutionError => "no such host",
            HttpRequestError.ConnectionError => "could not connect",
            HttpRequestError.SecureConnectionError => "the secure connection (TLS) failed",
            HttpRequestError.ResponseEnded or HttpRequestError.InvalidResponse => "the answer broke off or could not be read",
            _ => "the call failed",
        };
    }

    static string JsonInner(string s) { var q = JsonSerializer.Serialize(s); return q[1..^1]; }

    /// <summary>A value as it goes into an address: escaped, so it cannot add
    /// a /, a ? or a #. A value of . or .. is refused: .NET reads it as "this
    /// folder" or "the folder above" (escaped as %2E too), so a record could
    /// move the call to another path on the same host.</summary>
    static string UrlValue(string s) => s is "." or ".."
        ? throw new InvalidOperationException($"the value '{s}' cannot go into the address: it would change the path the call goes to.")
        : Uri.EscapeDataString(s);

    static async Task<(string, bool)> ReadCapped(HttpContent content, CancellationToken ct)
    {
        await using var stream = await content.ReadAsStreamAsync(ct);
        var buf = new byte[OutputCap + 1];
        var total = 0;
        int n;
        while (total < buf.Length && (n = await stream.ReadAsync(buf.AsMemory(total), ct)) > 0) total += n;
        var cut = total > OutputCap;
        return (Encoding.UTF8.GetString(buf, 0, Math.Min(total, OutputCap)), cut);
    }
}

/// <summary>
/// The runs of one store's automations, newest last, the last
/// <see cref="Automations.LogLimit"/> kept — in the server's state folder, which
/// is this machine's and not in git: what ran here is nobody else's business.
/// </summary>
sealed class AutomationLog
{
    readonly string _path;
    readonly object _gate = new();
    /// <summary>How much of each run's output the log keeps: the start of it.</summary>
    const int Head = 2000;

    public AutomationLog(string stateDir, string storeKey)
    {
        var safe = Regex.Replace(storeKey, "[^A-Za-z0-9_-]", "_");
        // Two names that make the same safe name stay apart.
        var tag = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(storeKey)))[..8];
        _path = Path.Combine(stateDir, "automations", $"runs-{safe}-{tag}.json");
    }

    public JsonArray All()
    {
        lock (_gate) return Read();
    }

    JsonArray Read()
    {
        try { return File.Exists(_path) ? JsonNode.Parse(File.ReadAllText(_path)) as JsonArray ?? new JsonArray() : new JsonArray(); }
        catch (Exception) { return new JsonArray(); }
    }

    /// <param name="by">who started it, behind a host with several people</param>
    /// <param name="keepOutput">false: what it said is not kept (an API call
    /// that sends a secret), and the entry says so</param>
    public JsonObject Add(Automations.Def? d, string automationId, Automations.RunInput run, Automations.RunResult r, bool waited,
                          string? by = null, bool keepOutput = true)
    {
        if (!keepOutput) r = r with { Output = "", Errors = "" };
        var entry = new JsonObject
        {
            ["id"] = run.RunId,
            ["at"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ"),
            ["automation"] = automationId,
            ["label"] = d?.Label ?? automationId,
            ["kind"] = d?.Kind ?? "",
            ["store"] = run.Store,
            ["ref"] = run.Ref,
            ["event"] = run.Event,
            ["trigger"] = run.Trigger,
            ["eventFrom"] = run.EventFrom,
            ["eventTo"] = run.EventTo,
            ["waited"] = waited,
            ["ok"] = r.Ok,
            ["outcome"] = r.Outcome,
            ["exitCode"] = r.ExitCode,
            ["httpStatus"] = r.HttpStatus,
            ["ms"] = r.Ms,
            ["error"] = r.Error,
            ["output"] = r.Output.Length > Head ? r.Output[..Head] : r.Output,
            ["errors"] = r.Errors.Length > Head ? r.Errors[..Head] : r.Errors,
            ["truncated"] = r.Truncated || r.Output.Length > Head || r.Errors.Length > Head,
        };
        if (!keepOutput) entry["outputHidden"] = true;
        if (!string.IsNullOrEmpty(by)) entry["by"] = by;
        lock (_gate)
        {
            var all = Read();
            all.Add(entry.DeepClone());
            while (all.Count > Automations.LogLimit) all.RemoveAt(0);
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
                // Written beside it and moved over it: a crash half way leaves
                // the old log whole, not a broken file that the next run would
                // read as empty and so wipe the history.
                var tmp = _path + ".tmp";
                File.WriteAllText(tmp, all.ToJsonString());
                File.Move(tmp, _path, overwrite: true);
            }
            catch (IOException) { /* a log that cannot be written must not fail the run */ }
            catch (UnauthorizedAccessException) { }
        }
        return entry;
    }
}
