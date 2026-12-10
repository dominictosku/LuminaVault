using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;

namespace LuminaVault.Endpoints;

/// Computes monthly expense totals per category (expanding TransactionSplits and
/// honoring MonthlyAccountSummaries) in base currency.
public sealed class CategorySpendingService
{
    private readonly AppDbContext _db;

    public CategorySpendingService(AppDbContext db) => _db = db;

    public async Task<Dictionary<string, decimal>> GetCategorySpendingAsync(
        DateTime month,
        CancellationToken ct = default)
    {
        var start = MonthStart(month);
        var end = start.AddMonths(1);
        var rateHistory = await CurrencyConversion.LoadRateHistory(_db, ct);
        var summaries = await _db.MonthlyAccountSummaries
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Month == start)
            .ToListAsync(ct);
        var summaryKeys = summaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var tx = await _db.FinanceTransactions
            .AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.Splits)
            .Where(t => t.Kind == FinanceTransactionKind.Expense && t.OccurredOn >= start && t.OccurredOn < end)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .ToListAsync(ct);
        var result = tx
            .Where(t => !HasSummaryFor(t.AccountId, t.OccurredOn, summaryKeys))
            .SelectMany(t => ExpandCategoryAmounts(t).Select(x => (
                x.Category,
                Amount: CurrencyConversion.ToBase(x.Amount, t.Account?.Currency, t.OccurredOn, rateHistory))))
            .GroupBy(x => x.Category)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.Amount));
        var summaryAmount = summaries.Sum(s =>
            CurrencyConversion.ToBase(s.Expenses, s.Account?.Currency, s.Month, rateHistory));
        if (summaryAmount > 0) result["Bank summaries"] = result.GetValueOrDefault("Bank summaries") + summaryAmount;
        return result;
    }

    /// Yields one (Category, Amount) row per transaction, expanding any TransactionSplits.
    /// Falls back to the transaction's own Category when there are no splits.
    public static IEnumerable<(string Category, decimal Amount)> ExpandCategoryAmounts(FinanceTransaction t)
    {
        if (t.Splits is { Count: > 0 })
        {
            foreach (var split in t.Splits)
            {
                var cat = string.IsNullOrWhiteSpace(split.Category) ? "Uncategorized" : split.Category;
                yield return (cat, split.Amount);
            }
            yield break;
        }
        var fallback = string.IsNullOrWhiteSpace(t.Category) ? "Uncategorized" : t.Category;
        yield return (fallback, t.Amount);
    }
}
