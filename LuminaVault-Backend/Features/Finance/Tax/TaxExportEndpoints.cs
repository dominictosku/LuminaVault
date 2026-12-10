using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.OdsWriter;

namespace LuminaVault.Endpoints;

/// Swiss tax-export bundle. Produces year-end snapshots structured the way the
/// Wertschriftenverzeichnis and wealth declaration want them: per-security holdings
/// on Dec 31, cash account balances on Dec 31, and income/expense aggregates for
/// the tax year.
///
/// Prices are the holding's current `LastPrice` (we don't keep historical price
/// history) — each row carries a `PriceIsStale` flag the spreadsheet renders as a
/// warning column so the user knows which rows to override before filing.
public record TaxHoldingRow(
    string Account,
    string Symbol,
    string? Name,
    decimal Quantity,
    decimal AverageCost,
    decimal CostBasis,
    decimal? PriceAtYearEnd,
    DateTime? PriceAsOf,
    bool PriceIsStale,
    decimal? EstimatedValue,
    string Currency);

public record TaxAccountBalanceRow(
    string Account,
    string Currency,
    string Type,
    decimal BalanceAtYearEnd);

public record TaxCategoryTotalRow(
    string Category,
    decimal Amount);

public record TaxExportDto(
    int Year,
    DateTime AsOf,
    TaxHoldingRow[] Holdings,
    decimal TotalSecuritiesValue,
    TaxAccountBalanceRow[] AccountBalances,
    decimal TotalCashBalance,
    TaxCategoryTotalRow[] Income,
    decimal TotalIncome,
    TaxCategoryTotalRow[] Expenses,
    decimal TotalExpenses,
    string[] Warnings);

internal static class TaxExportEndpoints
{
    private const int MinTaxYear = 1900;
    private const int MaxTaxYear = 2100;

    public static void Map(IEndpointRouteBuilder app)
    {
        var tax = app.MapGroup("/api/finance/tax-export").RequireAuthorization().WithTags("Finance");

        tax.MapGet("/", async (AppDbContext db, AccountBalanceLedger ledger, int? year, CancellationToken ct) =>
        {
            var resolved = year ?? DateTime.UtcNow.Year - 1;
            var yearError = ValidateYear(resolved);
            if (yearError is not null) return yearError;

            var bundle = await BuildBundle(db, ledger, resolved, ct);
            return Results.Ok(bundle);
        }).Produces<TaxExportDto>();

        tax.MapGet("/ods", async (AppDbContext db, AccountBalanceLedger ledger, int? year, CancellationToken ct) =>
        {
            var resolved = year ?? DateTime.UtcNow.Year - 1;
            var yearError = ValidateYear(resolved);
            if (yearError is not null) return yearError;

            var bundle = await BuildBundle(db, ledger, resolved, ct);
            var bytes = BuildOds(bundle);
            return Results.File(bytes, "application/vnd.oasis.opendocument.spreadsheet",
                $"LuminaVault-tax-{resolved}.ods");
        });
    }

    private static IResult? ValidateYear(int year) =>
        year is < MinTaxYear or > MaxTaxYear
            ? Problem.BadRequest($"Tax year must be between {MinTaxYear} and {MaxTaxYear}.")
            : null;

    public static async Task<TaxExportDto> BuildBundle(
        AppDbContext db,
        AccountBalanceLedger ledger,
        int year,
        CancellationToken ct = default)
    {
        var yearEnd = new DateTime(year, 12, 31);
        var yearStart = new DateTime(year, 1, 1);
        var nextYear = yearStart.AddYears(1);
        var warnings = new List<string>();

        // Tax export is read-only; opt out of change tracking on every load.
        var rateHistory = await CurrencyConversion.LoadRateHistory(db, ct);
        var accounts = await db.FinanceAccounts.AsNoTracking().OrderBy(a => a.Name).ToListAsync(ct);

        var holdings = await BuildYearEndHoldings(db, accounts, yearEnd, warnings, ct);
        var balances = await BuildAccountBalances(ledger, accounts, yearEnd, ct);
        var (income, totalIncome) = await BuildCategoryTotals(db, FinanceTransactionKind.Income, yearStart, nextYear, rateHistory, ct);
        var (expenses, totalExpenses) = await BuildCategoryTotals(db, FinanceTransactionKind.Expense, yearStart, nextYear, rateHistory, ct);

        var totalSecuritiesValue = Math.Round(holdings.Sum(h =>
            h.EstimatedValue.HasValue
                ? CurrencyConversion.ToBase(h.EstimatedValue.Value, h.Currency, yearEnd, rateHistory)
                : 0m), 2);
        var totalCashBalance = Math.Round(balances.Sum(b =>
            CurrencyConversion.ToBase(b.BalanceAtYearEnd, b.Currency, yearEnd, rateHistory)), 2);

        return new TaxExportDto(
            year, yearEnd,
            holdings, totalSecuritiesValue,
            balances, totalCashBalance,
            income, totalIncome,
            expenses, totalExpenses,
            warnings.ToArray());
    }

    /// Replays Buy/Sell transactions for each (account, symbol) up to Dec 31 of the
    /// requested year — same average-cost rolling math as RecalculateHoldings, but
    /// frozen at a date. Symbols sold to zero and never reopened are dropped.
    static async Task<TaxHoldingRow[]> BuildYearEndHoldings(
        AppDbContext db,
        List<FinanceAccount> accounts,
        DateTime yearEnd,
        List<string> warnings,
        CancellationToken ct)
    {
        var accountsById = accounts.ToDictionary(a => a.Id);
        var trades = await db.FinanceTransactions.AsNoTracking()
            .Where(t => t.OccurredOn <= yearEnd)
            .Where(t => t.Kind == FinanceTransactionKind.Buy || t.Kind == FinanceTransactionKind.Sell)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .Where(t => t.Symbol != null && t.Symbol != "")
            .OrderBy(t => t.OccurredOn).ThenBy(t => t.Id)
            .ToListAsync(ct);
        var holdings = await db.Holdings.AsNoTracking().Include(h => h.Account).ToListAsync(ct);
        var holdingByKey = new Dictionary<string, Holding>(StringComparer.OrdinalIgnoreCase);
        foreach (var h in holdings)
            holdingByKey.TryAdd(Key(h.AccountId, h.Symbol), h);

        var rows = new List<TaxHoldingRow>();
        foreach (var group in trades.GroupBy(t => new { t.AccountId, Symbol = t.Symbol!.Trim().ToUpperInvariant() }))
        {
            var state = HoldingsLedger.Replay(group.OrderBy(t => t.OccurredOn).ThenBy(t => t.Id));
            if (state.Quantity <= 0) continue;

            var account = accountsById.GetValueOrDefault(group.Key.AccountId);
            var holding = holdingByKey.GetValueOrDefault(Key(group.Key.AccountId, group.Key.Symbol));
            var lastPrice = holding?.LastPrice;
            var priceDate = holding?.LastPriceAt;
            var stale = !priceDate.HasValue || priceDate.Value.Date < yearEnd.Date;
            if (stale && lastPrice.HasValue)
                warnings.Add($"{group.Key.Symbol}: using last known price from {priceDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) ?? "an unknown date"} — verify against the Dec 31 quote before filing.");
            if (!lastPrice.HasValue)
                warnings.Add($"{group.Key.Symbol}: no last price recorded — value cell left blank.");

            rows.Add(new TaxHoldingRow(
                Account: account?.Name ?? "(unknown)",
                Symbol: group.Key.Symbol,
                Name: holding?.Name,
                Quantity: state.Quantity,
                AverageCost: state.AverageCost,
                CostBasis: Math.Round(state.Quantity * state.AverageCost, 2),
                PriceAtYearEnd: lastPrice,
                PriceAsOf: priceDate,
                PriceIsStale: stale,
                EstimatedValue: lastPrice.HasValue ? Math.Round(state.Quantity * lastPrice.Value, 2) : null,
                Currency: account?.Currency ?? "CHF"));
        }
        return rows
            .OrderBy(r => r.Account)
            .ThenBy(r => r.Symbol)
            .ToArray();
    }

    static async Task<TaxAccountBalanceRow[]> BuildAccountBalances(
        AccountBalanceLedger ledger,
        List<FinanceAccount> accounts,
        DateTime yearEnd,
        CancellationToken ct)
    {
        var active = accounts.Where(a => !a.IsArchived).ToList();
        var balances = await ledger.ExpectedBalancesAtAsync(active, yearEnd, ct);
        var rows = active.Select(account => new TaxAccountBalanceRow(
                account.Name, account.Currency, account.Type.ToString(),
                Math.Round(balances.GetValueOrDefault(account.Id, 0m), 2)))
            .OrderBy(r => r.Type)
            .ThenBy(r => r.Account)
            .ToArray();
        return rows;
    }

    static async Task<(TaxCategoryTotalRow[] Rows, decimal Total)> BuildCategoryTotals(
        AppDbContext db,
        FinanceTransactionKind kind,
        DateTime from,
        DateTime toExclusive,
        IReadOnlyDictionary<string, List<ExchangeRatePoint>> rateHistory,
        CancellationToken ct)
    {
        var summaries = await db.MonthlyAccountSummaries.AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Month >= from && s.Month < toExclusive)
            .ToListAsync(ct);
        var summaryKeys = summaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();

        var tx = await db.FinanceTransactions.AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.Splits)
            .Where(t => t.Kind == kind)
            .Where(t => t.OccurredOn >= from && t.OccurredOn < toExclusive)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .ToListAsync(ct);

        var buckets = new Dictionary<string, decimal>(StringComparer.Ordinal);
        foreach (var t in tx.Where(t => !HasSummaryFor(t.AccountId, t.OccurredOn, summaryKeys)))
        {
            foreach (var (category, amount) in CategorySpendingService.ExpandCategoryAmounts(t))
            {
                var converted = CurrencyConversion.ToBase(amount, t.Account?.Currency, t.OccurredOn, rateHistory);
                buckets[category] = buckets.GetValueOrDefault(category) + converted;
            }
        }

        var summaryTotal = summaries.Sum(s =>
        {
            var raw = kind == FinanceTransactionKind.Income ? s.Income : s.Expenses;
            return CurrencyConversion.ToBase(raw, s.Account?.Currency, s.Month, rateHistory);
        });
        if (summaryTotal > 0)
            buckets["Bank summaries"] = buckets.GetValueOrDefault("Bank summaries") + summaryTotal;

        var grouped = buckets
            .Select(kv => new TaxCategoryTotalRow(kv.Key, Math.Round(kv.Value, 2)))
            .OrderByDescending(r => r.Amount)
            .ToArray();
        return (grouped, grouped.Sum(r => r.Amount));
    }

    static byte[] BuildOds(TaxExportDto bundle)
    {
        var holdings = Sheet($"Year-end holdings {bundle.Year}",
            new[] { Row("Account", "Symbol", "Name", "Quantity", "Average cost",
                "Cost basis", "Price at year-end", "Price as of",
                "Price is stale", "Estimated value", "Currency") }
                .Concat(bundle.Holdings.Select(h => Row(
                    h.Account, h.Symbol, h.Name, h.Quantity, h.AverageCost, h.CostBasis,
                    h.PriceAtYearEnd,
                    h.PriceAsOf.HasValue ? DateOnly.FromDateTime(h.PriceAsOf.Value) : null,
                    h.PriceIsStale, h.EstimatedValue, h.Currency))));

        var balances = Sheet($"Account balances {bundle.Year}",
            new[] { Row("Account", "Type", "Currency", "Balance at year-end") }
                .Concat(bundle.AccountBalances.Select(b => Row(
                    b.Account, b.Type, b.Currency, b.BalanceAtYearEnd))));

        var income = Sheet($"Income {bundle.Year}",
            new[] { Row("Category", "Amount") }
                .Concat(bundle.Income.Select(i => Row(i.Category, i.Amount))));

        var expenses = Sheet($"Expenses {bundle.Year}",
            new[] { Row("Category", "Amount") }
                .Concat(bundle.Expenses.Select(e => Row(e.Category, e.Amount))));

        var summary = Sheet($"Summary {bundle.Year}",
            new object?[][]
            {
                Row("As of", DateOnly.FromDateTime(bundle.AsOf)),
                Row("Total securities value", bundle.TotalSecuritiesValue),
                Row("Total cash balance", bundle.TotalCashBalance),
                Row("Total income", bundle.TotalIncome),
                Row("Total expenses", bundle.TotalExpenses),
                Row("Net income (income − expenses)", bundle.TotalIncome - bundle.TotalExpenses),
                Row(),
                Row("Warnings"),
            }.Concat(bundle.Warnings.Select(w => Row(w))));

        return OdsWriter.Build(new[] { summary, holdings, balances, income, expenses });
    }

    static string Key(int accountId, string symbol) => $"{accountId}:{symbol.ToUpperInvariant()}";
}
