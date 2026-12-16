using System.Net;
using System.Net.NetworkInformation;

/// <summary>
/// Which names BugDesk answers to (the request's <c>Host</c>). BugDesk listens
/// on the user's own machine, and a web page they open can be made to talk to
/// it by DNS REBINDING: the page's own name (evil.example) is re-pointed at
/// 127.0.0.1, and from then on the browser counts its requests to BugDesk as
/// same-origin — Origin and Host both say evil.example — so no cross-site check
/// can tell them apart. Only the name gives it away. So a request is answered
/// only when its Host is a name this machine owns: localhost and *.localhost,
/// an IP address (a page cannot be served from one of this machine's
/// addresses without being on it), this machine's own name, and whatever
/// BUGDESK_ALLOWED_HOSTS adds (a name in front of it, for a server reached
/// over the network). Behind a host with its secret (BUGDESK_HOST_SECRET) the
/// host's proxy is the only one that gets in, and it picks the name, so this
/// is not checked there.
/// </summary>
static class HostNames
{
    /// <summary>Why this request's Host is not one BugDesk answers to, or null.</summary>
    public static string? Problem(string? hostHeader)
    {
        var host = NameOf(hostHeader ?? "");
        // HTTP/1.0 sends none; a browser always does.
        if (host.Length == 0) return null;
        if (IPAddress.TryParse(host, out _)) return null;
        if (host == "localhost" || host.EndsWith(".localhost", StringComparison.Ordinal)) return null;
        if (Own.Value.Contains(host)) return null;
        var extra = Extra();
        if (extra.Contains("*") || extra.Contains(host)) return null;
        return $"this BugDesk answers to localhost and this machine's own names, not to '{host}'. "
             + "To reach it by that name, add it to BUGDESK_ALLOWED_HOSTS.";
    }

    /// <summary>The name part of a Host header, lower case, without its port
    /// or an IPv6 address's brackets.</summary>
    static string NameOf(string host)
    {
        host = host.Trim().ToLowerInvariant();
        if (host.StartsWith('['))
        {
            var close = host.IndexOf(']');
            return close > 0 ? host[1..close] : host;
        }
        var colon = host.LastIndexOf(':');
        if (colon >= 0 && host.IndexOf(':') == colon) host = host[..colon];
        return host.TrimEnd('.');
    }

    static readonly Lazy<HashSet<string>> Own = new(() =>
    {
        var names = new HashSet<string>(StringComparer.Ordinal);
        void Add(string? n) { if (!string.IsNullOrWhiteSpace(n)) names.Add(n.Trim().TrimEnd('.').ToLowerInvariant()); }
        Add(Environment.MachineName);
        try { Add(Dns.GetHostName()); } catch { /* no name to add */ }
        // The name the local network knows this machine by (mDNS, Bonjour):
        // reaching BugDesk from another device usually goes through it.
        foreach (var n in names.ToList()) if (!n.Contains('.')) names.Add(n + ".local");
        try
        {
            var p = IPGlobalProperties.GetIPGlobalProperties();
            if (!string.IsNullOrWhiteSpace(p.DomainName)) Add($"{p.HostName}.{p.DomainName}");
        }
        catch { /* no domain to add */ }
        return names;
    });

    /// <summary>BUGDESK_ALLOWED_HOSTS: names, comma- or space-separated; <c>*</c>
    /// answers to any (only for a server whose network is trusted).</summary>
    static HashSet<string> Extra() =>
        (Environment.GetEnvironmentVariable("BUGDESK_ALLOWED_HOSTS") ?? "")
            .Split(new[] { ',', ' ', ';' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(h => h == "*" ? h : NameOf(h)).ToHashSet(StringComparer.Ordinal);
}
