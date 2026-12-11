using System.Data;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using LuminaVault.Data;
using LuminaVault.Storage;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record BackupFileManifest(string Path, long Size, string Sha256);
public record BackupManifest(int Version, DateTime CreatedAt, BackupFileManifest[] Files);
public record BackupVerification(string RestoreId, DateTime CreatedAt, int Files, long Bytes, bool IncludesEncryptionKeys);

internal sealed class BackupService(StoragePaths storage) : IDisposable
{
    public void Dispose() => _restoreLock.Dispose();
    private readonly SemaphoreSlim _restoreLock = new(1);
    private string WorkDirectory
    {
        get
        {
            var dir = Directory.CreateDirectory(Path.Combine(storage.DataDirectory, ".backup-work"));
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(dir.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            return dir.FullName;
        }
    }
    private string TempPath(string suffix) => Path.Combine(WorkDirectory, Guid.NewGuid().ToString("N") + suffix);

    public async Task<FileStream> OpenBackupZipStreamAsync(AppDbContext db, CancellationToken ct, string? passphrase = null)
    {
        var path = TempPath(passphrase is null ? ".zip" : ".lvbackup");
        try
        {
            await WriteBackupZipToPathAsync(db, path, ct, passphrase);
            return new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
        }
        catch { TryDelete(path); throw; }
    }

    public async Task WriteBackupZipToPathAsync(AppDbContext db, string targetPath, CancellationToken ct, string? passphrase = null)
    {
        var snapshot = TempPath(".db");
        var zipPath = TempPath(".zip");
        var partial = targetPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await CreateDatabaseSnapshot(db, snapshot, ct);
            await using (var output = File.Create(zipPath))
            using (var zip = new ZipArchive(output, ZipArchiveMode.Create))
            {
                var entries = new List<BackupFileManifest> { await AddFile(zip, snapshot, "luminavault.db", ct) };
                if (Directory.Exists(storage.UploadsDirectory))
                    foreach (var file in Directory.EnumerateFiles(storage.UploadsDirectory))
                        entries.Add(await AddFile(zip, file, "uploads/" + Path.GetFileName(file), ct));
                // Keys must never accompany protected TOTP secrets in a plaintext archive.
                var keys = Path.Combine(storage.DataDirectory, "keys");
                if (passphrase is not null && Directory.Exists(keys))
                    foreach (var file in Directory.EnumerateFiles(keys, "*.xml"))
                        entries.Add(await AddFile(zip, file, "keys/" + Path.GetFileName(file), ct));
                await using var manifestStream = zip.CreateEntry("manifest.json").Open();
                await JsonSerializer.SerializeAsync(manifestStream, new BackupManifest(1, DateTime.UtcNow, entries.ToArray()), cancellationToken: ct);
            }
            await using (var source = File.OpenRead(zipPath))
            await using (var output = new FileStream(partial, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, FileOptions.Asynchronous))
            {
                if (passphrase is null) await source.CopyToAsync(output, ct);
                else await BackupEncryption.TransformAsync(source, output, passphrase, true, ct);
                await output.FlushAsync(ct);
                output.Flush(true);
            }
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(partial, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            File.Move(partial, targetPath, overwrite: true);
        }
        finally { TryDelete(snapshot); TryDelete(zipPath); TryDelete(partial); }
    }

    public async Task<string> WriteScheduledBackup(AppDbContext db, BackupOptions options, CancellationToken ct)
    {
        var dir = Path.IsPathRooted(options.Directory) ? options.Directory : Path.Combine(storage.DataDirectory, options.Directory);
        Directory.CreateDirectory(dir);
        var passphrase = string.IsNullOrWhiteSpace(options.Passphrase) ? null : options.Passphrase;
        var path = Path.Combine(dir, $"luminavault-backup-{DateTime.UtcNow:yyyyMMdd-HHmmss-fffffff}" + (passphrase is null ? ".zip" : ".lvbackup"));
        await WriteBackupZipToPathAsync(db, path, ct, passphrase);
        PruneOldBackups(dir, options.RetainedFiles);
        return path;
    }

    public async Task<BackupVerification> VerifyAsync(Stream input, string? passphrase, CancellationToken ct, bool allowUnregistered = false)
    {
        var archivePath = TempPath(".zip");
        var id = Guid.NewGuid().ToString("N");
        var stage = Path.Combine(WorkDirectory, "restore-" + id);
        Directory.CreateDirectory(stage);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(stage, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        try
        {
            await using (var output = File.Create(archivePath))
            {
                if (string.IsNullOrEmpty(passphrase)) await input.CopyToAsync(output, ct);
                else await BackupEncryption.TransformAsync(input, output, passphrase, false, ct);
            }
            using var zip = ZipFile.OpenRead(archivePath);
            var manifestEntry = zip.GetEntry("manifest.json");
            if (manifestEntry is null || manifestEntry.Length > 8 * 1024 * 1024) throw new InvalidDataException("This backup has no supported checksum manifest.");
            await using var manifestStream = manifestEntry.Open();
            var manifest = await JsonSerializer.DeserializeAsync<BackupManifest>(manifestStream, cancellationToken: ct);
            if (manifest is null || manifest.Version != 1 || manifest.Files is null || manifest.Files.Any(f => f is null || f.Path is null || f.Sha256 is null) || manifest.Files.Length > 100_000 ||
                zip.Entries.Count != manifest.Files.Length + 1 || manifest.Files.Select(f => f.Path).Distinct(StringComparer.OrdinalIgnoreCase).Count() != manifest.Files.Length)
                throw new InvalidDataException("Invalid backup manifest.");
            long total = 0;
            foreach (var file in manifest.Files)
            {
                if (!SafeEntry(file.Path) || file.Size < 0 || file.Size > 2L * 1024 * 1024 * 1024)
                    throw new InvalidDataException("Unsafe backup entry.");
                total = checked(total + file.Size);
                if (total > 10L * 1024 * 1024 * 1024) throw new InvalidDataException("Backup exceeds the 10 GB restore limit.");
                var entry = zip.GetEntry(file.Path);
                if (entry is null || entry.Length != file.Size) throw new InvalidDataException("Backup manifest does not match its files.");
                var target = Path.Combine(stage, file.Path);
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                await using var source = entry.Open();
                await using (var output = File.Create(target)) await source.CopyToAsync(output, ct);
                await using var saved = File.OpenRead(target);
                var hash = Convert.ToHexString(await SHA256.HashDataAsync(saved, ct));
                if (!string.Equals(hash, file.Sha256, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException($"Checksum failed for {file.Path}.");
            }
            if (!File.Exists(Path.Combine(stage, "luminavault.db"))) throw new InvalidDataException("Backup database is missing.");
            await ValidateDatabase(Path.Combine(stage, "luminavault.db"), allowUnregistered, ct);
            Directory.CreateDirectory(Path.Combine(stage, "uploads"));
            var result = new BackupVerification(id, manifest.CreatedAt, manifest.Files.Length, total, manifest.Files.Any(f => f.Path.StartsWith("keys/", StringComparison.Ordinal)));
            await File.WriteAllTextAsync(Path.Combine(stage, "verified.json"), JsonSerializer.Serialize(result), ct);
            // Discard abandoned previews after 24 hours; never prune a pending restore.
            foreach (var old in Directory.EnumerateDirectories(WorkDirectory, "restore-*"))
                if (Directory.GetLastWriteTimeUtc(old) < DateTime.UtcNow.AddDays(-1)) Directory.Delete(old, true);
            return result;
        }
        catch (Exception ex) when (ex is JsonException or SqliteException or EndOfStreamException)
        {
            Directory.Delete(stage, true);
            throw new InvalidDataException("Backup manifest or database is invalid.", ex);
        }
        catch { Directory.Delete(stage, true); throw; }
        finally { TryDelete(archivePath); }
    }

    public async Task StageRestoreAsync(string id, CancellationToken ct)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new InvalidDataException("Invalid restore ID.");
        await _restoreLock.WaitAsync(ct);
        try
        {
            var stage = Path.Combine(WorkDirectory, "restore-" + id);
            if (!File.Exists(Path.Combine(stage, "verified.json"))) throw new InvalidDataException("Verify the backup before restoring it.");
            var pending = Path.Combine(storage.DataDirectory, ".restore-pending");
            if (Directory.Exists(pending)) throw new InvalidDataException("A restore is already pending. Restart the server to finish it.");
            Directory.Move(stage, pending);
        }
        finally { _restoreLock.Release(); }
    }

    // Runs before services/connection pools start. The pending directory is also the
    // recovery journal: repeating a partially completed install is safe after a crash.
    public static bool ApplyPendingRestore(StoragePaths paths)
    {
        var pending = Path.Combine(paths.DataDirectory, ".restore-pending");
        if (!Directory.Exists(pending)) return false;
        var previous = Path.Combine(pending, "previous");
        Directory.CreateDirectory(previous);
        if (File.Exists(paths.DatabasePath) && !File.Exists(Path.Combine(previous, "luminavault.db")))
        {
            File.Copy(paths.DatabasePath, Path.Combine(previous, "luminavault.db"));
            foreach (var suffix in new[] { "-wal", "-shm" })
                if (File.Exists(paths.DatabasePath + suffix)) File.Copy(paths.DatabasePath + suffix, Path.Combine(previous, "luminavault.db" + suffix), true);
        }
        foreach (var name in new[] { "uploads", "keys" })
        {
            var replacement = Path.Combine(pending, name);
            if (!Directory.Exists(replacement)) continue;
            var current = Path.Combine(paths.DataDirectory, name);
            var old = Path.Combine(previous, name);
            if (Directory.Exists(current) && !Directory.Exists(old)) Directory.Move(current, old);
            if (!Directory.Exists(current)) Directory.Move(replacement, current);
        }
        File.WriteAllText(paths.RestoreSessionResetPath, "Reset sessions after restoring the database.");
        File.Copy(Path.Combine(pending, "luminavault.db"), paths.DatabasePath, true);
        TryDelete(paths.DatabasePath + "-wal");
        TryDelete(paths.DatabasePath + "-shm");
        Directory.Move(pending, Path.Combine(paths.DataDirectory, "restore-completed-" + DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fffffff", System.Globalization.CultureInfo.InvariantCulture)));
        return true;
    }

    private static bool SafeEntry(string path) => path == "luminavault.db" ||
        ((path.StartsWith("uploads/", StringComparison.Ordinal) || path.StartsWith("keys/", StringComparison.Ordinal)) &&
         path.Split('/').Length == 2 && !path.Contains('\\') && path.Split('/')[1] is not ("" or "." or "..") && !path.Contains(':'));

    private static async Task ValidateDatabase(string path, bool allowUnregistered, CancellationToken ct)
    {
        await using var db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        await db.OpenAsync(ct);
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "PRAGMA integrity_check;";
        if (!string.Equals(await cmd.ExecuteScalarAsync(ct) as string, "ok", StringComparison.Ordinal)) throw new InvalidDataException("SQLite integrity check failed.");
        cmd.CommandText = "PRAGMA foreign_key_check;";
        if (await cmd.ExecuteScalarAsync(ct) is not null) throw new InvalidDataException("SQLite foreign key check failed.");
        cmd.CommandText = "SELECT COUNT(*) FROM Users;";
        var users = Convert.ToInt32(await cmd.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture);
        if (users > 1 || users < (allowUnregistered ? 0 : 1)) throw new InvalidDataException("Backup must contain the single vault user.");
    }

    private static async Task CreateDatabaseSnapshot(AppDbContext db, string targetPath, CancellationToken ct)
    {
        var source = (SqliteConnection)db.Database.GetDbConnection();
        var close = source.State != ConnectionState.Open;
        if (close) await db.Database.OpenConnectionAsync(ct);
        try
        {
            await using var target = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = targetPath, Pooling = false }.ToString());
            await target.OpenAsync(ct);
            source.BackupDatabase(target);
        }
        finally { if (close) await db.Database.CloseConnectionAsync(); }
    }

    private static async Task<BackupFileManifest> AddFile(ZipArchive zip, string path, string name, CancellationToken ct)
    {
        await using var source = File.OpenRead(path);
        await using var target = zip.CreateEntry(name, CompressionLevel.Fastest).Open();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[65536];
        long size = 0;
        int read;
        while ((read = await source.ReadAsync(buffer, ct)) > 0)
        {
            hash.AppendData(buffer, 0, read);
            await target.WriteAsync(buffer.AsMemory(0, read), ct);
            size += read;
        }
        return new BackupFileManifest(name, size, Convert.ToHexString(hash.GetHashAndReset()));
    }

    private static void TryDelete(string path) { try { File.Delete(path); } catch (IOException) { } }
    internal static void PruneOldBackups(string dir, int retainedFiles)
    {
        if (retainedFiles <= 0) return;
        foreach (var file in Directory.EnumerateFiles(dir, "luminavault-backup-*")
            .Where(f => f.EndsWith(".zip", StringComparison.Ordinal) || f.EndsWith(".lvbackup", StringComparison.Ordinal))
            .Select(f => new FileInfo(f)).OrderByDescending(f => f.LastWriteTimeUtc).ThenByDescending(f => f.Name, StringComparer.Ordinal).Skip(retainedFiles)) file.Delete();
    }
}
