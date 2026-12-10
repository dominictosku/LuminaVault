using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using System.Text.Json;

namespace LuminaVault.Storage;

internal static class UploadContentInspector
{
    public static async Task<string?> DetectAsync(string path, string extension, CancellationToken ct)
    {
        await using var stream = File.OpenRead(path);
        var header = new byte[16];
        var count = await stream.ReadAtLeastAsync(header, header.Length, false, ct);
        stream.Position = 0;
        bool Starts(byte[] magic) => count >= magic.Length && header.AsSpan(0, magic.Length).SequenceEqual(magic);
        switch (extension)
        {
            case ".png": return Starts([137,80,78,71,13,10,26,10]) ? "image/png" : null;
            case ".jpg": case ".jpeg": return Starts([255,216,255]) ? "image/jpeg" : null;
            case ".gif": return Starts("GIF87a"u8.ToArray()) || Starts("GIF89a"u8.ToArray()) ? "image/gif" : null;
            case ".webp": return Starts("RIFF"u8.ToArray()) && count >= 12 && header.AsSpan(8,4).SequenceEqual("WEBP"u8) ? "image/webp" : null;
            case ".pdf": return Starts("%PDF-"u8.ToArray()) ? "application/pdf" : null;
            case ".glb": return Starts("glTF"u8.ToArray()) && count >= 12 &&
                BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(4)) == 2 &&
                BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(8)) == stream.Length ? "model/gltf-binary" : null;
            case ".gltf":
                try
                {
                    using var json = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
                    return json.RootElement.TryGetProperty("asset", out var asset) && asset.ValueKind == JsonValueKind.Object &&
                        asset.TryGetProperty("version", out var version) && version.GetString() == "2.0" ? "model/gltf+json" : null;
                }
                catch (JsonException) { return null; }
            case ".doc": return Starts([208,207,17,224,161,177,26,225]) ? "application/msword" : null;
            case ".docx": case ".xlsx": case ".ods":
                try
                {
                    using var archive = new ZipArchive(stream, ZipArchiveMode.Read, true);
                    if (extension == ".docx" && archive.GetEntry("[Content_Types].xml") != null && archive.GetEntry("word/document.xml") != null)
                        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                    if (extension == ".xlsx" && archive.GetEntry("[Content_Types].xml") != null && archive.GetEntry("xl/workbook.xml") != null)
                        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                    if (extension == ".ods" && archive.GetEntry("mimetype") is { Length: < 200 } mime)
                    {
                        using var reader = new StreamReader(mime.Open());
                        if (await reader.ReadToEndAsync(ct) == "application/vnd.oasis.opendocument.spreadsheet")
                            return "application/vnd.oasis.opendocument.spreadsheet";
                    }
                }
                catch (InvalidDataException) { }
                return null;
            case ".txt": case ".csv":
                try
                {
                    using var reader = new StreamReader(stream, new UTF8Encoding(false, true), true);
                    var buffer = new char[4096];
                    int read;
                    while ((read = await reader.ReadAsync(buffer.AsMemory(), ct)) > 0)
                        if (buffer.AsSpan(0, read).Contains('\0')) return null;
                    return extension == ".csv" ? "text/csv" : "text/plain";
                }
                catch (DecoderFallbackException) { return null; }
            default: return null;
        }
    }
}
