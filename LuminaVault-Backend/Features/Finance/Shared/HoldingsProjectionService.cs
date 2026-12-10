using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

/// Replays Buy/Sell trades for an account via `HoldingsLedger` and syncs the
/// persisted `Holding` projection rows in SQLite.
public sealed class HoldingsProjectionService
{
    private readonly AppDbContext _db;

    public HoldingsProjectionService(AppDbContext db) => _db = db;

    public async Task RecalculateHoldingsAsync(int accountId, CancellationToken ct = default)
    {
        var trades = await _db.FinanceTransactions
            .AsNoTracking()
            .Where(t => t.AccountId == accountId)
            .Where(t => t.Kind == FinanceTransactionKind.Buy || t.Kind == FinanceTransactionKind.Sell)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .Where(t => t.Symbol != null && t.Symbol != "")
            .OrderBy(t => t.OccurredOn)
            .ThenBy(t => t.Id)
            .ToListAsync(ct);

        var existing = await _db.Holdings.Where(h => h.AccountId == accountId).ToListAsync(ct);
        var existingBySymbol = existing.ToDictionary(h => h.Symbol, StringComparer.OrdinalIgnoreCase);

        var seenSymbols = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var group in trades.GroupBy(t => t.Symbol!.Trim().ToUpperInvariant(), StringComparer.OrdinalIgnoreCase))
        {
            var symbol = group.Key;
            seenSymbols.Add(symbol);
            var state = HoldingsLedger.Replay(group);

            if (existingBySymbol.TryGetValue(symbol, out var holding))
            {
                holding.Quantity = state.Quantity;
                holding.AverageCost = state.AverageCost;
                holding.UpdatedAt = DateTime.UtcNow;
            }
            else
            {
                _db.Holdings.Add(new Holding
                {
                    AccountId = accountId,
                    Symbol = symbol,
                    Quantity = state.Quantity,
                    AverageCost = state.AverageCost,
                });
            }
        }

        foreach (var holding in existing)
        {
            if (!seenSymbols.Contains(holding.Symbol))
                _db.Holdings.Remove(holding);
        }

        await _db.SaveChangesAsync(ct);
    }
}
