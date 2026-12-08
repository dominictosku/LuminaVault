using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

/// Computes the current net worth from live state and upserts a snapshot row for today.
/// Idempotent on (SnapshotDate) — calling twice in one day overwrites the row in place,
/// so background ticks and a manual "snapshot now" share the same upsert path.
public class NetWorthSnapshotService
{
    public async Task<NetWorthSnapshot> CaptureAsync(AppDbContext db, CancellationToken ct = default)
    {
        var rates = await CurrencyConversion.LoadRates(db, ct);

        var activeAccounts = await db.FinanceAccounts.AsNoTracking().Where(a => !a.IsArchived).ToListAsync(ct);
        var holdings = await db.Holdings.AsNoTracking().Include(h => h.Account).ToListAsync(ct);
        var inventoryValue = await db.Items.AsNoTracking()
            .Select(i => new { i.Value, i.Quantity })
            .ToListAsync(ct);
        var assetValue = inventoryValue.Sum(i => (i.Value ?? 0m) * i.Quantity);
        var totals = NetWorthCalculator.Compute(activeAccounts, holdings, assetValue, rates);

        var today = DateTime.UtcNow.Date;
        var snapshot = await db.NetWorthSnapshots
            .FirstOrDefaultAsync(s => s.SnapshotDate == today, ct);
        if (snapshot is null)
        {
            snapshot = new NetWorthSnapshot { SnapshotDate = today };
            db.NetWorthSnapshots.Add(snapshot);
        }

        snapshot.AccountNetWorth = Math.Round(totals.AccountNetWorth, 2);
        snapshot.HoldingsMarketValue = Math.Round(totals.HoldingsMarketValue, 2);
        snapshot.HoldingsCostBasis = Math.Round(totals.HoldingsCostBasis, 2);
        snapshot.InventoryValue = Math.Round(totals.InventoryValue, 2);
        snapshot.NetWorth = snapshot.AccountNetWorth + snapshot.HoldingsMarketValue + snapshot.InventoryValue;
        snapshot.Currency = CurrencyConversion.BaseCurrency;

        try
        {
            await db.SaveChangesAsync(ct);
            return snapshot;
        }
        catch (DbUpdateException)
        {
            // Concurrent manual /snapshot racing the background job on today's unique SnapshotDate.
            db.ChangeTracker.Clear();
            var raced = await db.NetWorthSnapshots.FirstOrDefaultAsync(s => s.SnapshotDate == today, ct);
            if (raced is null) throw;
            raced.AccountNetWorth = snapshot.AccountNetWorth;
            raced.HoldingsMarketValue = snapshot.HoldingsMarketValue;
            raced.HoldingsCostBasis = snapshot.HoldingsCostBasis;
            raced.InventoryValue = snapshot.InventoryValue;
            raced.NetWorth = snapshot.NetWorth;
            raced.Currency = snapshot.Currency;
            await db.SaveChangesAsync(ct);
            return raced;
        }
    }

    public async Task<int> PruneAsync(AppDbContext db, int retentionDays, CancellationToken ct = default)
    {
        if (retentionDays <= 0) return 0;
        var cutoff = DateTime.UtcNow.Date.AddDays(-retentionDays);
        return await db.NetWorthSnapshots
            .Where(s => s.SnapshotDate < cutoff)
            .ExecuteDeleteAsync(ct);
    }
}
