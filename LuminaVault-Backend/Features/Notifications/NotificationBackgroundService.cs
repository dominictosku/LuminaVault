using LuminaVault.Data;
using LuminaVault.Hosting;

namespace LuminaVault.Endpoints;

internal sealed class NotificationBackgroundService(
    IServiceScopeFactory scopeFactory,
    NotificationOptions options,
    ILogger<NotificationBackgroundService> logger) : PeriodicBackgroundWorker(scopeFactory, logger)
{
    protected override string JobName => "Notification scanner";
    protected override bool IsEnabled => options.Enabled;
    protected override TimeSpan StartupDelay => TimeSpan.FromSeconds(30);
    protected override TimeSpan Interval => TimeSpan.FromHours(Math.Max(1, options.IntervalHours));

    protected override async Task RunOnceAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var scanner = services.GetRequiredService<NotificationScanner>();
        var touched = await scanner.ScanAllAsync(db, ct);
        if (touched > 0)
            logger.LogInformation("Notification scan upserted {Count} alert(s)", touched);
    }
}
