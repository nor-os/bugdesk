using System.Globalization;
using System.Text;

/// <summary>
/// The formula language of calculated fields (STORY-0081). A subset of the one
/// ../Tables uses (docs/18-expressions.md there), so a person who has written a
/// formula in one writes it in the other:
///
/// <code>
/// [Points] * 2                                  a field of the record, by name or label
/// [Assignee].[Day rate]                         one value through a link: Parent or Assignee
/// SUM([Children].[Effort])                      a roll-up over the records below
/// SUM([Allocations].[Cost], [Commitment] = "confirmed")   …of one type, filtered
/// SUM(DAYS([Rows].[Amount]) * [Assignee].[Day rate])     over the record's effort rows
/// IF([Effort] > 10, "big", "small")
/// </code>
///
/// <para>
/// A roll-up's first argument is an EXPRESSION evaluated once per element of
/// the one collection it names (<c>[Children]</c>, <c>[Rows]</c>, or a type of
/// the store by name, label or plural). Inside it an unqualified field is the
/// element's when the element has it, else the record's own; a lookup through
/// <c>[Assignee]</c> on an effort row reads the value valid on the first day of
/// that row's period, which is how a rate that changed in March leaves
/// January's cost alone (STORY-0084). Unlike Tables, roll-ups NEST: a child's
/// own calculated field is computed first, so tasks roll into their story and
/// the epic takes the story's total.
/// </para>
///
/// <para>
/// Values are a number (double), text, yes/no, or blank (null). Blank counts as
/// 0 in arithmetic, as a spreadsheet's empty cell does, so an epic with no
/// allocations has an effort of 0 rather than none; a roll-up skips blanks.
/// Dates are ISO text, which compares and sorts as dates do.
/// </para>
///
/// <para>
/// Never throws past <see cref="FormulaError"/>: a formula that cannot be read
/// is refused on save with the position of the problem, and one that fails on a
/// record (text where a number belongs) shows blank and the reason, never a
/// wrong number.
/// </para>
/// </summary>
static class Formula
{
    public abstract record Node(int Pos, int Len);
    public sealed record Num(double V, int Pos, int Len) : Node(Pos, Len);
    public sealed record Text(string V, int Pos, int Len) : Node(Pos, Len);
    public sealed record Bool(bool V, int Pos, int Len) : Node(Pos, Len);
    /// <summary><c>[Head]</c>, or <c>[Head].[Tail]</c>.</summary>
    public sealed record Ref(string Head, string? Tail, int Pos, int Len) : Node(Pos, Len);
    public sealed record Call(string Name, List<Node> Args, int Pos, int Len) : Node(Pos, Len);
    public sealed record Unary(string Op, Node X, int Pos, int Len) : Node(Pos, Len);
    public sealed record Binary(string Op, Node L, Node R, int Pos, int Len) : Node(Pos, Len);

    /// <summary>A formula that cannot be read or evaluated: the message, and
    /// where in the text (0-based, with a length) the problem is.</summary>
    public sealed class FormulaError(string message, int pos = 0, int len = 0) : Exception(message)
    {
        public int Pos { get; } = pos;
        public int Len { get; } = len;
    }

    public static readonly string[] Aggregates = { "SUM", "COUNT", "AVG", "MIN", "MAX" };

    /// <summary>Every function, with how many arguments it takes (min, max).</summary>
    public static readonly Dictionary<string, (int Min, int Max)> Functions = new(StringComparer.OrdinalIgnoreCase)
    {
        ["SUM"] = (1, 2), ["COUNT"] = (1, 2), ["AVG"] = (1, 2), ["MIN"] = (1, 2), ["MAX"] = (1, 2),
        ["IF"] = (2, 3), ["COALESCE"] = (1, 16), ["ROUND"] = (1, 2), ["ABS"] = (1, 1),
        ["ISBLANK"] = (1, 1), ["NOT"] = (1, 1), ["DAYS"] = (1, 1), ["TODAY"] = (0, 0),
    };

    /* ── reading ───────────────────────────────────────────────────── */

    /// <summary>Parse a formula, or throw <see cref="FormulaError"/>.</summary>
    public static Node Parse(string text) => new Parser(text ?? "").ParseAll();

    sealed class Parser(string src)
    {
        int _i;

        public Node ParseAll()
        {
            Skip();
            if (_i >= src.Length) throw new FormulaError("The formula is empty.", 0, 0);
            var n = Or();
            Skip();
            if (_i < src.Length) throw new FormulaError($"Unexpected '{src[_i]}'.", _i, 1);
            return n;
        }

        void Skip() { while (_i < src.Length && char.IsWhiteSpace(src[_i])) _i++; }

        bool Word(string w)
        {
            Skip();
            if (_i + w.Length > src.Length || string.Compare(src, _i, w, 0, w.Length, StringComparison.OrdinalIgnoreCase) != 0) return false;
            var end = _i + w.Length;
            if (end < src.Length && (char.IsLetterOrDigit(src[end]) || src[end] == '_')) return false;
            _i = end;
            return true;
        }

        bool Sym(string s)
        {
            Skip();
            if (_i + s.Length > src.Length || string.CompareOrdinal(src, _i, s, 0, s.Length) != 0) return false;
            _i += s.Length;
            return true;
        }

        Node Or()
        {
            var l = And();
            while (Word("OR")) { var r = And(); l = new Binary("OR", l, r, l.Pos, _i - l.Pos); }
            return l;
        }

        Node And()
        {
            var l = Cmp();
            while (Word("AND")) { var r = Cmp(); l = new Binary("AND", l, r, l.Pos, _i - l.Pos); }
            return l;
        }

        Node Cmp()
        {
            var l = Add();
            foreach (var op in new[] { "<=", ">=", "<>", "!=", "=", "<", ">" })
            {
                if (!Sym(op)) continue;
                var r = Add();
                return new Binary(op == "!=" ? "<>" : op, l, r, l.Pos, _i - l.Pos);
            }
            return l;
        }

        Node Add()
        {
            var l = Mul();
            while (true)
            {
                string? op = Sym("+") ? "+" : Sym("-") ? "-" : Sym("&") ? "&" : null;
                if (op is null) return l;
                var r = Mul();
                l = new Binary(op, l, r, l.Pos, _i - l.Pos);
            }
        }

        Node Mul()
        {
            var l = Unary();
            while (true)
            {
                string? op = Sym("*") ? "*" : Sym("/") ? "/" : null;
                if (op is null) return l;
                var r = Unary();
                l = new Binary(op, l, r, l.Pos, _i - l.Pos);
            }
        }

        Node Unary()
        {
            Skip();
            var at = _i;
            if (Sym("-")) { var x = Unary(); return new Unary("-", x, at, _i - at); }
            if (Word("NOT")) { var x = Unary(); return new Unary("NOT", x, at, _i - at); }
            return Primary();
        }

        Node Primary()
        {
            Skip();
            var at = _i;
            if (_i >= src.Length) throw new FormulaError("The formula ends where a value was expected.", src.Length, 0);
            var c = src[_i];
            if (c == '(')
            {
                _i++;
                var inner = Or();
                if (!Sym(")")) throw new FormulaError("A '(' is not closed.", at, 1);
                return inner;
            }
            if (c == '"')
            {
                var sb = new StringBuilder();
                _i++;
                while (true)
                {
                    if (_i >= src.Length) throw new FormulaError("A text in quotes is not closed.", at, src.Length - at);
                    if (src[_i] == '"')
                    {
                        if (_i + 1 < src.Length && src[_i + 1] == '"') { sb.Append('"'); _i += 2; continue; }
                        _i++;
                        break;
                    }
                    sb.Append(src[_i++]);
                }
                return new Text(sb.ToString(), at, _i - at);
            }
            if (char.IsDigit(c) || (c == '.' && _i + 1 < src.Length && char.IsDigit(src[_i + 1])))
            {
                while (_i < src.Length && (char.IsDigit(src[_i]) || src[_i] == '.')) _i++;
                var s = src[at.._i];
                if (!double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v))
                    throw new FormulaError($"'{s}' is not a number.", at, _i - at);
                return new Num(v, at, _i - at);
            }
            if (c == '[')
            {
                var head = Bracket();
                string? tail = null;
                var save = _i;
                Skip();
                if (_i < src.Length && src[_i] == '.')
                {
                    _i++;
                    Skip();
                    if (_i >= src.Length || src[_i] != '[')
                        throw new FormulaError("After '.' comes the [field] to read.", _i, 1);
                    tail = Bracket();
                }
                else _i = save;
                return new Ref(head, tail, at, _i - at);
            }
            if (char.IsLetter(c))
            {
                while (_i < src.Length && (char.IsLetterOrDigit(src[_i]) || src[_i] == '_')) _i++;
                var name = src[at.._i];
                if (name.Equals("TRUE", StringComparison.OrdinalIgnoreCase)) return new Bool(true, at, _i - at);
                if (name.Equals("FALSE", StringComparison.OrdinalIgnoreCase)) return new Bool(false, at, _i - at);
                if (!Functions.TryGetValue(name, out var arity))
                    throw new FormulaError($"'{name}' is not a function. Functions: {string.Join(", ", Functions.Keys)}. A field is written in brackets: [{name}].", at, _i - at);
                if (!Sym("(")) throw new FormulaError($"{name.ToUpperInvariant()} needs its arguments in brackets: {name.ToUpperInvariant()}(…).", at, _i - at);
                var args = new List<Node>();
                if (!Sym(")"))
                {
                    do args.Add(Or()); while (Sym(",") || Sym(";"));
                    if (!Sym(")")) throw new FormulaError($"{name.ToUpperInvariant()}( is not closed, or its arguments are not separated by commas.", at, _i - at);
                }
                var upper = name.ToUpperInvariant();
                if (args.Count < arity.Min || args.Count > arity.Max)
                    throw new FormulaError(arity.Min == arity.Max
                        ? $"{upper} takes {arity.Min} argument{(arity.Min == 1 ? "" : "s")} (got {args.Count})."
                        : $"{upper} takes {arity.Min} to {arity.Max} arguments (got {args.Count}).", at, _i - at);
                return new Call(upper, args, at, _i - at);
            }
            throw new FormulaError($"Unexpected '{c}'.", _i, 1);
        }

        string Bracket()
        {
            var at = _i;
            _i++;   // [
            var end = src.IndexOf(']', _i);
            if (end < 0) throw new FormulaError("A '[' is not closed.", at, src.Length - at);
            var name = src[_i..end].Trim();
            _i = end + 1;
            if (name.Length == 0) throw new FormulaError("[] names no field.", at, _i - at);
            return name;
        }
    }

    /// <summary>Why <paramref name="text"/> is not a formula, with where; or null.</summary>
    public static FormulaError? Problem(string text)
    {
        try { CheckShape(Parse(text), false); return null; }
        catch (FormulaError e) { return e; }
    }

    /// <summary>What reading alone can say about the shape: a collection is only
    /// read inside a roll-up, and a roll-up reads exactly one.</summary>
    static void CheckShape(Node n, bool inAggregate)
    {
        switch (n)
        {
            case Call c when Aggregates.Contains(c.Name):
                if (inAggregate) { /* a roll-up of a roll-up's element is fine: nested */ }
                CheckShape(c.Args[0], true);
                if (c.Args.Count > 1) CheckShape(c.Args[1], true);
                break;
            case Call c:
                foreach (var a in c.Args) CheckShape(a, inAggregate);
                break;
            case Unary u: CheckShape(u.X, inAggregate); break;
            case Binary b: CheckShape(b.L, inAggregate); CheckShape(b.R, inAggregate); break;
        }
    }

    /// <summary>Every <c>[X]</c> the formula reads plainly (no dot), outside a
    /// roll-up: what a type's cycle check follows from field to field.</summary>
    public static IEnumerable<string> PlainRefs(Node n, bool inAggregate = false)
    {
        switch (n)
        {
            case Ref r when r.Tail is null && !inAggregate: yield return r.Head; break;
            case Call c:
                var agg = Aggregates.Contains(c.Name);
                foreach (var a in c.Args) foreach (var x in PlainRefs(a, inAggregate || agg)) yield return x;
                break;
            case Unary u: foreach (var x in PlainRefs(u.X, inAggregate)) yield return x; break;
            case Binary b:
                foreach (var x in PlainRefs(b.L, inAggregate)) yield return x;
                foreach (var x in PlainRefs(b.R, inAggregate)) yield return x;
                break;
        }
    }

    /// <summary>How names are compared: case, spaces, '-' and '_' do not count,
    /// so <c>[Day rate]</c>, <c>[day_rate]</c> and <c>[DayRate]</c> are one field.</summary>
    public static string Norm(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s) if (char.IsLetterOrDigit(ch)) sb.Append(char.ToLowerInvariant(ch));
        return sb.ToString();
    }

    /* ── evaluating ────────────────────────────────────────────────── */

    /// <summary>
    /// Something a formula can read from: a record, a team member, an effort row.
    /// <see cref="Missing"/> is "this scope has no such field", which is not the
    /// same as a field that is blank — a roll-up element falls back to the
    /// record only for the first.
    /// </summary>
    public interface IScope
    {
        /// <summary>The field's value, or <see cref="Missing"/>.</summary>
        object? Field(string norm);
        /// <summary>The elements of a collection, or null when there is none by that name.</summary>
        IReadOnlyList<IScope>? Collection(string norm);
        /// <summary>The scope a link leads to (Parent, Assignee), read as of
        /// <paramref name="date"/>; null when there is no such link; a scope
        /// whose every field is blank when the link is empty.</summary>
        IScope? Link(string norm, string date);
        /// <summary>The date a lookup from here reads as of, or null for "today".</summary>
        string? Date { get; }
    }

    public static readonly object Missing = new();

    /// <summary>A scope with no fields — an empty link.</summary>
    public sealed class Blank : IScope
    {
        public static readonly Blank It = new();
        public object? Field(string norm) => null;
        public IReadOnlyList<IScope>? Collection(string norm) => Array.Empty<IScope>();
        public IScope? Link(string norm, string date) => It;
        public string? Date => null;
    }

    /// <summary>What evaluation needs beyond the scope.</summary>
    public sealed record Env(string Today, double HoursPerDay, string Unit);

    public static object? Eval(Node n, IScope scope, Env env) => new Evaluator(env).Eval(n, scope, null);

    sealed class Evaluator(Env env)
    {
        // `elem` is the roll-up element being evaluated, with the name of the
        // collection it came from; null outside a roll-up.
        public object? Eval(Node n, IScope scope, (IScope Elem, string Coll)? elem)
        {
            switch (n)
            {
                case Num x: return x.V;
                case Text x: return x.V;
                case Bool x: return x.V;
                case Ref r: return Read(r, scope, elem);
                case Unary u:
                {
                    var v = Eval(u.X, scope, elem);
                    return u.Op == "NOT" ? !Truthy(v) : -Number(v, u.X);
                }
                case Binary b: return Bin(b, scope, elem);
                case Call c: return CallFn(c, scope, elem);
            }
            throw new FormulaError("Cannot evaluate this.", n.Pos, n.Len);
        }

        object? Read(Ref r, IScope scope, (IScope Elem, string Coll)? elem)
        {
            var head = Norm(r.Head);
            if (r.Tail is null)
            {
                if (elem is { } e)
                {
                    var own = e.Elem.Field(head);
                    if (!ReferenceEquals(own, Missing)) return own;
                }
                var v = scope.Field(head);
                if (ReferenceEquals(v, Missing))
                {
                    if (scope.Collection(head) is not null)
                        throw new FormulaError($"[{r.Head}] is a list of records; read it in a roll-up, e.g. SUM([{r.Head}].[Field]) or COUNT([{r.Head}]).", r.Pos, r.Len);
                    throw new FormulaError($"There is no field [{r.Head}].", r.Pos, r.Len);
                }
                return v;
            }
            var tail = Norm(r.Tail);
            // [Coll].[Field] inside the roll-up over Coll: the element's field.
            if (elem is { } el && el.Coll == head)
            {
                var v = el.Elem.Field(tail);
                return ReferenceEquals(v, Missing) ? null : v;
            }
            // A link: the element's own when it has one (a child's assignee),
            // else the record's; as of the element's date (an effort row's period).
            var date = elem?.Elem.Date ?? scope.Date ?? env.Today;
            var link = elem?.Elem.Link(head, date) ?? scope.Link(head, date);
            if (link is null)
            {
                if (scope.Collection(head) is not null)
                    throw new FormulaError($"[{r.Head}] is a list of records; read [{r.Head}].[{r.Tail}] in a roll-up, e.g. SUM([{r.Head}].[{r.Tail}]).", r.Pos, r.Len);
                throw new FormulaError($"There is no link [{r.Head}]; a field is read through [Parent] or [Assignee].", r.Pos, r.Len);
            }
            var lv = link.Field(tail);
            if (ReferenceEquals(lv, Missing))
                throw new FormulaError($"[{r.Head}] has no field [{r.Tail}].", r.Pos, r.Len);
            return lv;
        }

        object? Bin(Binary b, IScope scope, (IScope Elem, string Coll)? elem)
        {
            if (b.Op == "AND") return Truthy(Eval(b.L, scope, elem)) && Truthy(Eval(b.R, scope, elem));
            if (b.Op == "OR") return Truthy(Eval(b.L, scope, elem)) || Truthy(Eval(b.R, scope, elem));
            var l = Eval(b.L, scope, elem);
            var r = Eval(b.R, scope, elem);
            switch (b.Op)
            {
                case "&": return Show(l) + Show(r);
                case "+": return Number(l, b.L) + Number(r, b.R);
                case "-": return Number(l, b.L) - Number(r, b.R);
                case "*": return Number(l, b.L) * Number(r, b.R);
                case "/":
                {
                    var d = Number(r, b.R);
                    return d == 0 ? null : Number(l, b.L) / d;
                }
            }
            var cmp = Compare(l, r);
            return b.Op switch
            {
                "=" => cmp == 0, "<>" => cmp != 0, "<" => cmp < 0, ">" => cmp > 0, "<=" => cmp <= 0, ">=" => cmp >= 0,
                _ => throw new FormulaError($"Unknown operator {b.Op}.", b.Pos, b.Len),
            };
        }

        object? CallFn(Call c, IScope scope, (IScope Elem, string Coll)? elem)
        {
            if (Aggregates.Contains(c.Name)) return Aggregate(c, scope);
            object? A(int i) => Eval(c.Args[i], scope, elem);
            switch (c.Name)
            {
                case "IF": return Truthy(A(0)) ? A(1) : c.Args.Count > 2 ? A(2) : null;
                case "COALESCE":
                    for (var i = 0; i < c.Args.Count; i++) { var v = A(i); if (!IsBlank(v)) return v; }
                    return null;
                case "ROUND":
                {
                    var v = A(0);
                    if (IsBlank(v)) return null;
                    var digits = c.Args.Count > 1 ? (int)Number(A(1), c.Args[1]) : 0;
                    return Math.Round(Number(v, c.Args[0]), Math.Clamp(digits, 0, 10), MidpointRounding.AwayFromZero);
                }
                case "ABS": { var v = A(0); return IsBlank(v) ? null : Math.Abs(Number(v, c.Args[0])); }
                case "ISBLANK": return IsBlank(A(0));
                case "NOT": return !Truthy(A(0));
                case "DAYS":
                {
                    var v = A(0);
                    if (IsBlank(v)) return null;
                    var x = Number(v, c.Args[0]);
                    return env.Unit == "hour" ? x / (env.HoursPerDay > 0 ? env.HoursPerDay : 8) : x;
                }
                case "TODAY": return env.Today;
            }
            throw new FormulaError($"Unknown function {c.Name}.", c.Pos, c.Len);
        }

        object? Aggregate(Call c, IScope scope)
        {
            var colls = Collections(c.Args[0], scope).Distinct().ToList();
            if (c.Args.Count > 1) colls.AddRange(Collections(c.Args[1], scope).Where(x => !colls.Contains(x)));
            if (colls.Count == 0)
                throw new FormulaError($"{c.Name} reads a list: name one, as in {c.Name}([Children].[Field]).", c.Pos, c.Len);
            if (colls.Count > 1)
                throw new FormulaError($"{c.Name} reads one list at a time, and this names {string.Join(" and ", colls.Select(x => $"[{x}]"))}.", c.Pos, c.Len);
            var coll = colls[0];
            var elems = scope.Collection(coll) ?? Array.Empty<IScope>();
            var bareCount = c.Name == "COUNT" && c.Args[0] is Ref { Tail: null } br && Norm(br.Head) == coll;
            var values = new List<object?>();
            foreach (var e in elems)
            {
                if (c.Args.Count > 1 && !Truthy(Eval(c.Args[1], scope, (e, coll)))) continue;
                values.Add(bareCount ? 1d : Eval(c.Args[0], scope, (e, coll)));
            }
            var present = values.Where(v => !IsBlank(v)).ToList();
            switch (c.Name)
            {
                case "COUNT": return (double)(bareCount ? values.Count : present.Count);
                case "SUM": return present.Sum(v => Number(v, c));
                case "AVG": return present.Count == 0 ? null : present.Average(v => Number(v, c));
                case "MIN": return present.Count == 0 ? null : present.Aggregate((a, b) => Compare(a, b) <= 0 ? a : b);
                case "MAX": return present.Count == 0 ? null : present.Aggregate((a, b) => Compare(a, b) >= 0 ? a : b);
            }
            return null;
        }

        /// <summary>The collections a roll-up argument names: every <c>[X].[…]</c>
        /// or bare <c>[X]</c> whose head is a collection of the scope, outside a
        /// nested roll-up (which reads its own).</summary>
        IEnumerable<string> Collections(Node n, IScope scope)
        {
            switch (n)
            {
                case Ref r:
                {
                    var h = Norm(r.Head);
                    if (scope.Collection(h) is not null && (r.Tail is not null || scope.Field(h) == Missing)) yield return h;
                    break;
                }
                case Call c when Aggregates.Contains(c.Name): break;
                case Call c: foreach (var a in c.Args) foreach (var x in Collections(a, scope)) yield return x; break;
                case Unary u: foreach (var x in Collections(u.X, scope)) yield return x; break;
                case Binary b:
                    foreach (var x in Collections(b.L, scope)) yield return x;
                    foreach (var x in Collections(b.R, scope)) yield return x;
                    break;
            }
        }
    }

    /* ── values ────────────────────────────────────────────────────── */

    public static bool IsBlank(object? v) => v is null || v is string s && s.Length == 0;

    static bool Truthy(object? v) => v switch
    {
        null => false,
        bool b => b,
        double d => d != 0,
        string s => s.Length > 0 && !s.Equals("false", StringComparison.OrdinalIgnoreCase) && s != "0",
        _ => true,
    };

    static double Number(object? v, Node at)
    {
        switch (v)
        {
            case null: return 0;
            case double d: return d;
            case bool b: return b ? 1 : 0;
            case string s:
                if (s.Length == 0) return 0;
                if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var x)) return x;
                throw new FormulaError($"'{s}' is text, where a number belongs.", at.Pos, at.Len);
        }
        throw new FormulaError("A number was expected.", at.Pos, at.Len);
    }

    static int Compare(object? a, object? b)
    {
        if (IsBlank(a) && IsBlank(b)) return 0;
        if (IsBlank(a)) return -1;
        if (IsBlank(b)) return 1;
        var na = AsNumber(a);
        var nb = AsNumber(b);
        if (na is { } x && nb is { } y) return x.CompareTo(y);
        return string.Compare(Show(a), Show(b), StringComparison.OrdinalIgnoreCase);
    }

    static double? AsNumber(object? v) => v switch
    {
        double d => d,
        bool b => b ? 1 : 0,
        string s when double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var x) => x,
        _ => null,
    };

    /// <summary>A value as the record shows it, and as the API sends it: a
    /// number to at most four decimals with no trailing zeros, yes/no as
    /// true/false, blank as ''.</summary>
    public static string Show(object? v) => v switch
    {
        null => "",
        double d when double.IsNaN(d) || double.IsInfinity(d) => "",
        double d => Math.Round(d, 4, MidpointRounding.AwayFromZero).ToString("0.####", CultureInfo.InvariantCulture),
        bool b => b ? "true" : "false",
        _ => v.ToString() ?? "",
    };

    /// <summary>A stored value as a formula reads it: a number when it is one.</summary>
    public static object? FromStored(string? raw)
    {
        var s = (raw ?? "").Trim();
        if (s.Length == 0) return null;
        return double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : s;
    }
}
