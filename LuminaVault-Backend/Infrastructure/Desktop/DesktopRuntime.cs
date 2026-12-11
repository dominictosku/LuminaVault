using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LuminaVault.Data;
using LuminaVault.Endpoints;
using LuminaVault.Storage;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Desktop;

// Bootstrap secrets travel over the inherited stdin pipe, never argv, URLs or logs.
public sealed record DesktopBootstrap(string VaultId, string JwtKey, string TransportSecret, string SetupSecret, string RecoveryKey);
public sealed record DesktopCompatibility(int ApiVersion, string Version, int MinimumClientApi, int MaximumClientApi);

public sealed class DesktopRuntime : IDisposable
{
    public const int ApiVersion = 1;
    public const string TransportHeader = "X-Lumina-Local-Secret";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly FileStream _vaultLock;
    private readonly DesktopBootstrap _bootstrap;
    private readonly StoragePaths _paths;
    public string Version { get; }
    private string Journal => Path.Combine(_paths.DataDirectory, ".desktop-upgrade-pending");
    private string VersionPath => Path.Combine(_paths.DataDirectory, ".desktop-version");
    public string RecoveryDirectory => Path.Combine(_paths.DataDirectory, "recovery");

    public DesktopRuntime(DesktopBootstrap bootstrap, string directory, string version)
    {
        if (!Guid.TryParseExact(bootstrap.VaultId, "N", out _) || new[] { bootstrap.JwtKey, bootstrap.TransportSecret, bootstrap.SetupSecret, bootstrap.RecoveryKey }.Any(s => string.IsNullOrEmpty(s) || s.Length < 32))
            throw new InvalidDataException("Invalid desktop bootstrap.");
        _bootstrap = bootstrap;
        Version = version;
        _paths = new StoragePaths(Path.GetFullPath(directory));
        Directory.CreateDirectory(directory);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        _vaultLock = new FileStream(Path.Combine(directory, ".desktop.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
    }

    public static async Task<DesktopRuntime?> ReadAsync(string[] args)
    {
        if (!args.Contains("--desktop-managed", StringComparer.Ordinal)) return null;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var line = await Console.In.ReadLineAsync(timeout.Token);
        if (line is null || line.Length > 16384) throw new InvalidDataException("Desktop bootstrap is missing.");
        var bootstrap = JsonSerializer.Deserialize<DesktopBootstrap>(line, JsonOptions) ?? throw new InvalidDataException("Invalid desktop bootstrap.");
        var directory = Environment.GetEnvironmentVariable("LUMINA_DATA_DIR") ?? throw new InvalidDataException("Desktop data directory is missing.");
        var version = typeof(DesktopRuntime).Assembly.GetName().Version?.ToString(3) ?? "0.1.0";
        return new DesktopRuntime(bootstrap, directory, version);
    }

    public void Configure(WebApplicationBuilder builder)
    {
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = _bootstrap.JwtKey,
            ["Setup:RegistrationSecret"] = _bootstrap.SetupSecret,
            ["Storage:DataDir"] = _paths.DataDirectory,
            ["AllowedHosts"] = "127.0.0.1",
        });
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
    }

    public bool Allows(HttpContext context)
    {
        if (context.Connection.RemoteIpAddress is not { } address || !IPAddress.IsLoopback(address)) return false;
        var supplied = context.Request.Headers[TransportHeader].ToString();
        var expected = _bootstrap.TransportSecret;
        return supplied.Length == expected.Length && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(supplied), Encoding.UTF8.GetBytes(expected));
    }

    public void Protect(WebApplication app)
    {
        app.Use(async (ctx, next) =>
        {
            // Browser CORS preflights carry header names, not secret values. They never invoke an API handler.
            if (!HttpMethods.IsOptions(ctx.Request.Method) && !Allows(ctx))
            {
                ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            await next();
        });
    }

    public async Task PrepareMigrationAsync(AppDbContext db, CancellationToken ct)
    {
        if (File.Exists(Journal)) throw new InvalidDataException("The previous upgrade did not finish. Restore a recovery snapshot or retry explicitly.");
        if (File.Exists(_paths.DatabasePath))
        {
            var applied = (await db.Database.GetAppliedMigrationsAsync(ct)).ToArray();
            var known = db.Database.GetMigrations().ToHashSet(StringComparer.Ordinal);
            if (applied.Any(m => !known.Contains(m))) throw new InvalidDataException("This vault was written by a newer backend. Install a compatible release before opening it.");
            var previous = File.Exists(VersionPath) ? await File.ReadAllTextAsync(VersionPath, ct) : "unknown";
            if (System.Version.TryParse(previous, out var previousVersion) && System.Version.TryParse(Version, out var currentVersion) && previousVersion > currentVersion)
                throw new InvalidDataException("This vault was opened by a newer release. Restore a matching snapshot before downgrading.");
            if (previous != Version || (await db.Database.GetPendingMigrationsAsync(ct)).Any())
            {
                // Backup uses SQLite's snapshot API, not the current entity model.
                if (applied.Length > 0) await SnapshotAsync(db, ct);
                await File.WriteAllTextAsync(Journal, previous, ct);
            }
        }
    }

    public void CompleteMigration()
    {
        var temp = VersionPath + ".tmp";
        File.WriteAllText(temp, Version);
        File.Move(temp, VersionPath, true);
        File.Delete(Journal);
    }

    public async Task<string> SnapshotAsync(AppDbContext db, CancellationToken ct)
    {
        Directory.CreateDirectory(RecoveryDirectory);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(RecoveryDirectory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        var path = Path.Combine(RecoveryDirectory, $"upgrade-{Guid.NewGuid():N}.lvbackup");
        using var backup = new BackupService(_paths);
        await backup.WriteBackupZipToPathAsync(db, path, ct, _bootstrap.RecoveryKey);
        await using var input = File.OpenRead(path);
        var verified = await backup.VerifyAsync(input, _bootstrap.RecoveryKey, ct, allowUnregistered: true);
        Directory.Delete(Path.Combine(_paths.DataDirectory, ".backup-work", "restore-" + verified.RestoreId), true);
        return Path.GetFileName(path);
    }

    public async Task RestoreAsync(string name, CancellationToken ct)
    {
        if (Path.GetFileName(name) != name || !name.StartsWith("upgrade-", StringComparison.Ordinal) || !name.EndsWith(".lvbackup", StringComparison.Ordinal))
            throw new InvalidDataException("Invalid recovery snapshot.");
        using var backup = new BackupService(_paths);
        await using var input = File.OpenRead(Path.Combine(RecoveryDirectory, name));
        var verified = await backup.VerifyAsync(input, _bootstrap.RecoveryKey, ct, allowUnregistered: true);
        await backup.StageRestoreAsync(verified.RestoreId, ct);
        File.Delete(Journal);
        File.Delete(VersionPath);
    }

    public async Task RunAsync(WebApplication app)
    {
        await app.StartAsync();
        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        Emit(new { state = "ready", url = address, version = Version, apiVersion = ApiVersion, vaultId = _bootstrap.VaultId });
        var command = await Console.In.ReadLineAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        // StopAsync drains requests and stops all background writers before a recovery snapshot.
        await app.StopAsync(timeout.Token);
        if (command == "snapshot-stop")
        {
            using var scope = app.Services.CreateScope();
            var snapshot = await SnapshotAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), timeout.Token);
            Emit(new { state = "stopped", snapshot });
        }
        else Emit(new { state = "stopped" });
    }

    public static void Emit(object message) => Console.WriteLine("LUMINA_DESKTOP " + JsonSerializer.Serialize(message, JsonOptions));
    public void Dispose() => _vaultLock.Dispose();
}
