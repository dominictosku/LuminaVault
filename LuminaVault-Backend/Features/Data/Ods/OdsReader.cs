using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;

namespace LuminaVault.Endpoints;

/// Reads an .ods file (which is a zip containing content.xml) into a
/// `Dictionary<sheetName, rows>` shape. Each row is just `List<string>` —
/// cells are coerced to their text representation up-front so callers
/// don't have to know about XML.
internal static class OdsReader
{
    private const long MaxUncompressedContentBytes = 50L * 1024 * 1024; // 50 MB guard against zip bombs

    static readonly XNamespace TableNs = "urn:oasis:names:tc:opendocument:xmlns:table:1.0";
    static readonly XNamespace TextNs = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
    static readonly XNamespace OfficeNs = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";

    public static Dictionary<string, List<List<string>>> ReadTables(Stream stream)
    {
        using var zip = new ZipArchive(stream, ZipArchiveMode.Read, true);
        var entry = zip.GetEntry("content.xml") ?? throw new InvalidDataException("ODS content.xml not found.");
        if (entry.Length > MaxUncompressedContentBytes)
            throw new InvalidDataException("ODS content.xml exceeds the maximum allowed uncompressed size.");

        using var entryStream = entry.Open();
        using var bounded = new BoundedReadStream(entryStream, MaxUncompressedContentBytes);
        var xmlSettings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersInDocument = MaxUncompressedContentBytes,
        };
        using var xmlReader = XmlReader.Create(bounded, xmlSettings);
        var doc = XDocument.Load(xmlReader);
        var result = new Dictionary<string, List<List<string>>>(StringComparer.OrdinalIgnoreCase);
        foreach (var table in doc.Descendants(TableNs + "table"))
        {
            var name = table.Attribute(TableNs + "name")?.Value ?? "";
            result[name] = table.Elements(TableNs + "table-row")
                .Select(ReadRow)
                .Where(r => r.Any(c => c.Length > 0))
                .ToList();
        }
        return result;
    }

    private sealed class BoundedReadStream(Stream inner, long maxBytes) : Stream
    {
        private long _totalRead;

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position
        {
            get => _totalRead;
            set => throw new NotSupportedException();
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            var read = inner.Read(buffer, offset, count);
            _totalRead += read;
            if (_totalRead > maxBytes)
                throw new InvalidDataException("ODS content.xml exceeds the maximum allowed uncompressed size.");
            return read;
        }

        public override void Flush() => inner.Flush();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    static List<string> ReadRow(XElement row)
    {
        var values = new List<string>();
        foreach (var cell in row.Elements(TableNs + "table-cell"))
        {
            // Clamp `number-columns-repeated` to 100 to prevent malformed sheets from
            // ballooning memory; legitimate spreadsheets never repeat a value 100x.
            var repeat = Math.Min(100, int.TryParse(cell.Attribute(TableNs + "number-columns-repeated")?.Value, out var r) ? r : 1);
            var value = string.Join(" ", cell.Descendants(TextNs + "p").Select(p => p.Value)).Trim();
            if (string.IsNullOrWhiteSpace(value))
                value = cell.Attribute(OfficeNs + "value")?.Value ?? cell.Attribute(OfficeNs + "date-value")?.Value ?? "";
            for (var i = 0; i < repeat; i++) values.Add(value);
        }
        return values;
    }
}
