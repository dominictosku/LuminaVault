using LuminaVault.Hosting;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Data;

internal sealed class SqliteMaintenanceService(IServiceScopeFactory scopes, ILogger<SqliteMaintenanceService> logger)
    : PeriodicBackgroundWorker(scopes, logger)
{
    protected override string JobName => "SQLite maintenance";
    protected override bool IsEnabled => true;
    protected override TimeSpan Interval => TimeSpan.FromHours(6);
    protected override async Task RunOnceAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        await db.Database.ExecuteSqlRawAsync("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);", ct);
        await db.UserSessions.Where(s => s.ExpiresAt < DateTime.UtcNow).ExecuteDeleteAsync(ct);
    }
}
