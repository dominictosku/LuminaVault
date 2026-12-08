using LuminaVault.Data;
using LuminaVault.Hosting;

namespace LuminaVault.Endpoints;

internal sealed class BackupBackgroundService(
    IServiceScopeFactory scopeFactory,
    BackupOptions options,
    ILogger<BackupBackgroundService> logger) : PeriodicBackgroundWorker(scopeFactory, logger)
{
    protected override string JobName => "Scheduled backups";
    protected override bool IsEnabled => options.Enabled;
    protected override TimeSpan Interval => TimeSpan.FromHours(Math.Max(1, options.IntervalHours));

    protected override async Task RunOnceAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var backup = services.GetRequiredService<BackupService>();
        var path = await backup.WriteScheduledBackup(db, options, ct);
        logger.LogInformation("Scheduled backup written to {Path}", path);
    }
}
