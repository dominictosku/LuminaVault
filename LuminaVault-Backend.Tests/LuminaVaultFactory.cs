using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;

namespace LuminaVault.Tests;

/// One factory per test class — gives each test its own isolated data directory
/// (SQLite DB, uploads, logs, backups) under the system temp dir, with the same
/// SQLite PRAGMAs (foreign_keys=ON, WAL) as production. Disposed = directory deleted.
public class LuminaVaultFactory : WebApplicationFactory<Program>
{
    private readonly string _environment;
    private readonly Dictionary<string, string?> _configuration;

    public readonly string DataDirectory = Path.Combine(
        Path.GetTempPath(),
        $"luminavault-test-{Guid.NewGuid():N}");

    public string DbPath => Path.Combine(DataDirectory, "luminavault.db");

    // Shared-fixture test classes log in once per test, which would otherwise trip the
    // production login throttle. Raise it for the default factory; RateLimitTests opts back
    // into a low limit to exercise the throttle directly.
    public LuminaVaultFactory() : this("Development", new Dictionary<string, string?>
    {
        ["RateLimiting:LoginPermitLimit"] = "10000",
    })
    { }

    internal LuminaVaultFactory(
        string environment = "Development",
        Dictionary<string, string?>? configuration = null)
    {
        _environment = environment;
        _configuration = configuration ?? new Dictionary<string, string?>();
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(_environment);
        // Point StorageBootstrap at this factory's temp directory so DB, uploads, logs,
        // and backups are isolated and production AddLuminaVaultPersistence (with
        // SqlitePragmaInterceptor) is used unchanged.
        builder.UseSetting("Storage:DataDir", DataDirectory);
        // UseSetting writes host configuration, which is visible to `builder.Configuration`
        // reads at service-registration time in Program.cs. ConfigureAppConfiguration is
        // layered in too late for options consumed during DI setup (e.g. rate-limit policies).
        foreach (var (key, value) in _configuration)
            builder.UseSetting(key, value);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (!disposing) return;
        SqliteConnection.ClearAllPools();
        try
        {
            if (Directory.Exists(DataDirectory))
                Directory.Delete(DataDirectory, recursive: true);
        }
        catch
        {
            // best-effort cleanup
        }
    }
}
