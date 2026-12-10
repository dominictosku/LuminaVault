using LuminaVault.Data;
using LuminaVault.Hosting;

namespace LuminaVault.Endpoints;

internal sealed class NetWorthBackgroundService(
    IServiceScopeFactory scopeFactory,
    NetWorthOptions options,
    ILogger<NetWorthBackgroundService> logger) : PeriodicBackgroundWorker(scopeFactory, logger)
{
    protected override string JobName => "Net worth snapshots";
    protected override bool IsEnabled => options.Enabled;
    protected override TimeSpan StartupDelay => TimeSpan.FromSeconds(30);
    protected override TimeSpan Interval => TimeSpan.FromHours(Math.Max(1, options.IntervalHours));

    protected override async Task RunOnceAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var service = services.GetRequiredService<NetWorthSnapshotService>();
        var snapshot = await service.CaptureAsync(db, ct);
        logger.LogInformation("Captured net worth snapshot for {Date}: {Amount} {Currency}",
            snapshot.SnapshotDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), snapshot.NetWorth, snapshot.Currency);

        if (options.RetentionDays > 0)
        {
            var pruned = await service.PruneAsync(db, options.RetentionDays, ct);
            if (pruned > 0)
                logger.LogInformation("Pruned {Count} net worth snapshots older than {Days} days", pruned, options.RetentionDays);
        }
    }
}
