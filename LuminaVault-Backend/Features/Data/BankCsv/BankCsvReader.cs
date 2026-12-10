using System.Text;

namespace LuminaVault.Endpoints;

internal sealed class BankCsvTable(string[] headers, IEnumerator<string[]> rows, TextReader reader) : IDisposable
{
    public string[] Headers { get; } = headers;
    public IEnumerable<string[]> Rows { get { while (rows.MoveNext()) yield return rows.Current; } }
    public void Dispose() { rows.Dispose(); reader.Dispose(); }
}

internal static class BankCsvReader
{
    public static BankCsvTable Read(Stream stream, CancellationToken ct = default)
    {
        var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
        try
        {
            ct.ThrowIfCancellationRequested();
            var sample = new StringBuilder();
            var lines = 0;
            int c;
            while (lines < 8 && sample.Length < 65536 && (c = reader.Read()) != -1)
            {
                sample.Append((char)c);
                if (c == '\n') lines++;
            }
            var delimiter = DetectDelimiter(sample.ToString());
            var combined = new PrefixReader(sample.ToString(), reader);
            var rows = Parse(combined, delimiter, ct)
                .Where(r => r.Any(value => !string.IsNullOrWhiteSpace(value))).GetEnumerator();
            var headers = rows.MoveNext() ? rows.Current.Select(h => h.Trim().Trim('\uFEFF')).ToArray() : [];
            return new BankCsvTable(headers, rows, reader);
        }
        catch { reader.Dispose(); throw; }
    }

    private static char DetectDelimiter(string text)
    {
        var candidates = new[] { ';', ',', '\t' };
        var best = ',';
        var bestScore = -1;
        foreach (var candidate in candidates)
        {
            var score = text
                .Split('\n')
                .Take(8)
                .Sum(line => CountOutsideQuotes(line, candidate));
            if (score > bestScore)
            {
                bestScore = score;
                best = candidate;
            }
        }
        return best;
    }

    private static int CountOutsideQuotes(string line, char delimiter)
    {
        var count = 0;
        var quoted = false;
        for (var i = 0; i < line.Length; i++)
        {
            if (line[i] == '"')
            {
                if (quoted && i + 1 < line.Length && line[i + 1] == '"')
                {
                    i++;
                    continue;
                }
                quoted = !quoted;
            }
            else if (!quoted && line[i] == delimiter)
            {
                count++;
            }
        }
        return count;
    }

    private static IEnumerable<string[]> Parse(TextReader reader, char delimiter, CancellationToken ct)
    {
        var row = new List<string>();
        var cell = new StringBuilder();
        var quoted = false;

        var scanned = 0;
        int next;
        while ((next = reader.Read()) != -1)
        {
            if (++scanned % 4096 == 0) ct.ThrowIfCancellationRequested();
            if (cell.Length > 1_000_000 || row.Count > 1024) throw new InvalidDataException("CSV field or row is too large.");
            var c = (char)next;
            if (c == '"')
            {
                if (quoted && reader.Peek() == '"')
                {
                    cell.Append('"');
                    reader.Read();
                }
                else
                {
                    quoted = !quoted;
                }
            }
            else if (!quoted && c == delimiter)
            {
                row.Add(cell.ToString().Trim());
                cell.Clear();
            }
            else if (!quoted && (c == '\n' || c == '\r'))
            {
                if (c == '\r' && reader.Peek() == '\n') reader.Read();
                row.Add(cell.ToString().Trim());
                cell.Clear();
                yield return row.ToArray();
                row = [];
            }
            else
            {
                cell.Append(c);
            }
        }

        if (quoted) throw new InvalidDataException("CSV contains an unterminated quoted field.");
        if (cell.Length > 0 || row.Count > 0)
        {
            row.Add(cell.ToString().Trim());
            yield return row.ToArray();
        }

    }
    private sealed class PrefixReader(string prefix, TextReader tail) : TextReader
    {
        private int _position;
        public override int Read() => _position < prefix.Length ? prefix[_position++] : tail.Read();
        public override int Peek() => _position < prefix.Length ? prefix[_position] : tail.Peek();
    }
}
