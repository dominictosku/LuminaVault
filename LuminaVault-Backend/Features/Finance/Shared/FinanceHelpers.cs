using LuminaVault.Data;
using LuminaVault.Domain;

namespace LuminaVault.Endpoints;

/// Lightweight stateless utility helpers shared across finance slices.
/// Domain services live in `AccountBalanceLedger`, `HoldingsProjectionService`,
/// `CategorySpendingService`, and `SubscriptionSchedule`.
internal static class FinanceHelpers
{
    public static async Task LoadTransactionRefs(AppDbContext db, FinanceTransaction transaction)
    {
        await db.Entry(transaction).Reference(t => t.Account).LoadAsync();
        await db.Entry(transaction).Reference(t => t.TransferAccount).LoadAsync();
    }

    public static bool IsTradeKind(FinanceTransactionKind kind) => kind is
        FinanceTransactionKind.Buy or
        FinanceTransactionKind.Sell or
        FinanceTransactionKind.Dividend or
        FinanceTransactionKind.Fee;

    public static string? NormalizeSymbol(string? symbol) =>
        string.IsNullOrWhiteSpace(symbol) ? null : symbol.Trim().ToUpperInvariant();

    public static string? Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static DateTime MonthStart(DateTime value) => new(value.Year, value.Month, 1);

    public static DateTime MonthEnd(DateTime value) => MonthStart(value).AddMonths(1).AddDays(-1);

    public static string SummaryKey(int accountId, DateTime month) =>
        $"{accountId}:{MonthStart(month):yyyy-MM-dd}";

    public static bool HasSummaryFor(int accountId, DateTime date, HashSet<string> summaryKeys) =>
        summaryKeys.Contains(SummaryKey(accountId, date));
}
