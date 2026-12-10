using System.Globalization;
using System.IO.Compression;
using System.Net;

namespace LuminaVault.Endpoints;

/// One sheet: a name plus a lazy sequence of rows. Cells are `object?` so the
/// exporter can pass decimals, dates, bools, etc. — formatting happens in `FormatCell`.
internal record OdsSheet(string Name, IEnumerable<object?[]> Rows);

/// Streams `OdsSheet`s into an .ods archive (zip with content.xml + manifest).
/// Inverse of `OdsReader`.
internal static class OdsWriter
{
    public static OdsSheet Sheet(string name, IEnumerable<object?[]> rows) => new(name, rows);
    public static object?[] Row(params object?[] values) => values;

    public static byte[] Build(IEnumerable<OdsSheet> sheets)
    {
        using var stream = new MemoryStream();
        Write(stream, sheets);
        return stream.ToArray();
    }

    public static void Write(Stream stream, IEnumerable<OdsSheet> sheets, CancellationToken ct = default)
    {
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, true))
        {
            // The OpenDocument spec requires `mimetype` to be the first entry, stored uncompressed.
            var mime = zip.CreateEntry("mimetype", CompressionLevel.NoCompression);
            using (var writer = new StreamWriter(mime.Open()))
                writer.Write("application/vnd.oasis.opendocument.spreadsheet");

            using (var writer = new StreamWriter(zip.CreateEntry("content.xml", CompressionLevel.Fastest).Open()))
                WriteContentXml(writer, sheets, ct);
            WriteEntry(zip, "styles.xml", """<?xml version="1.0" encoding="UTF-8"?><office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>""");
            WriteEntry(zip, "meta.xml", """<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"/>""");
            WriteEntry(zip, "META-INF/manifest.xml", """<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>""");
        }
    }

    static void WriteContentXml(TextWriter sb, IEnumerable<OdsSheet> sheets, CancellationToken ct)
    {
        sb.Write("""<?xml version="1.0" encoding="UTF-8"?>""");
        sb.Write("""<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:spreadsheet>""");
        foreach (var sheet in sheets)
        {
            sb.Write($"""<table:table table:name="{Esc(sheet.Name)}">""");
            foreach (var row in sheet.Rows)
            {
                ct.ThrowIfCancellationRequested();
                sb.Write("<table:table-row>");
                foreach (var cell in row)
                    sb.Write($"""<table:table-cell office:value-type="string"><text:p>{Esc(FormatCell(cell))}</text:p></table:table-cell>""");
                sb.Write("</table:table-row>");
            }
            sb.Write("</table:table>");
        }
        sb.Write("</office:spreadsheet></office:body></office:document-content>");
    }

    static void WriteEntry(ZipArchive zip, string path, string contents)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Fastest);
        using var writer = new StreamWriter(entry.Open());
        writer.Write(contents);
    }

    static string FormatCell(object? value) => value switch
    {
        null => "",
        DateOnly date => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        DateTime date => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        decimal number => number.ToString(CultureInfo.InvariantCulture),
        double number => number.ToString(CultureInfo.InvariantCulture),
        float number => number.ToString(CultureInfo.InvariantCulture),
        bool b => b ? "TRUE" : "FALSE",
        _ => value.ToString() ?? ""
    };

    static string Esc(string? value) => WebUtility.HtmlEncode(value ?? "");
}
