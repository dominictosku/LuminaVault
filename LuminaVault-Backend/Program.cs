using LuminaVault.Desktop;
using LuminaVault.Data;
using LuminaVault.Auth;
using LuminaVault.Hosting;

using var desktop = await DesktopRuntime.ReadAsync(args);
var builder = WebApplication.CreateBuilder(args.Where(a => a != "--desktop-managed").ToArray());
desktop?.Configure(builder);

var storage = builder.AddLuminaVaultStorage();
builder.Host.UseLuminaVaultSerilog(storage);

builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 52_428_800); // 50 MB

var jwtStartupState = builder.Services.AddLuminaVaultAuth(builder.Configuration);
builder.Services.AddLuminaVaultPersistence(storage);
builder.Services.AddLuminaVaultWebDefaults(builder.Configuration);
builder.Services.AddLuminaVaultPriceProviders(builder.Configuration);
builder.Services.AddLuminaVaultFeatureServices(builder.Configuration);

var app = builder.Build();

app.ValidateJwtStartup(jwtStartupState);
try
{
    if (desktop is not null)
    {
        var restore = Environment.GetEnvironmentVariable("LUMINA_RECOVER_SNAPSHOT");
        if (!string.IsNullOrEmpty(restore)) await desktop.RestoreAsync(restore, CancellationToken.None);
        // Restore must be applied before any EF connection opens.
        if (!string.IsNullOrEmpty(restore))
            storage.RestoredAtStartup = LuminaVault.Endpoints.BackupService.ApplyPendingRestore(storage);
        if (Environment.GetEnvironmentVariable("LUMINA_RETRY_UPGRADE") == "1")
            File.Delete(Path.Combine(storage.DataDirectory, ".desktop-upgrade-pending"));
        using var scope = app.Services.CreateScope();
        await desktop.PrepareMigrationAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), CancellationToken.None);
    }
    app.MigrateAndSeedDatabase();
    desktop?.CompleteMigration();
}
catch (Exception ex) when (desktop is not null)
{
    app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("DesktopStartup")
        .LogError(ex, "Local vault startup failed");
    DesktopRuntime.Emit(new { state = "failed", error = ex is InvalidDataException ? ex.Message : "Vault startup or migration failed. Review the local logs, retry the upgrade, or restore a recovery snapshot with a compatible release." });
    throw;
}
desktop?.Protect(app);
app.UseLuminaVaultRequestPipeline();
app.MapLuminaVaultEndpoints();

try
{
    if (desktop is null) app.Run();
    else await desktop.RunAsync(app);
}
catch (Exception ex) when (ex is not HostAbortedException)
{
    // Without the bootstrap logger we don't have a global Log.Logger to call into,
    // but the host's ILoggerFactory is still alive at this point.
    app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Startup")
        .LogCritical(ex, "LuminaVault terminated unexpectedly");
    throw;
}

// Expose the implicit Program class so WebApplicationFactory<Program> in the test project
// can boot the same composition root.
public partial class Program;
