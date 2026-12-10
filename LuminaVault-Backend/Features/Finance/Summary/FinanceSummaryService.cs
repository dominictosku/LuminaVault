using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceAggregations;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

public record FinanceSummaryMonthPointDto(string Month, decimal Income, decimal Expenses, decimal Net);
public record FinanceCategoryAmountDto(string Category, decimal Amount);
public record FinanceAccountMixDto(string Type, decimal Balance);
public record UpcomingSubscriptionDto(
    int Id, string Name, string Category, DateTime NextDueOn,
    decimal Amount, string Currency, decimal MonthlyAmount);

public record FinanceSummaryDto(
    decimal NetWorth,
    string BaseCurrency,
    string[] FxMissingCurrencies,
    decimal AccountNetWorth,
    decimal InventoryValue,
    decimal HoldingsMarketValue,
    decimal HoldingsCostBasis,
    decimal HoldingsUnrealizedPnL,
    decimal MonthlyIncome,
    decimal MonthlyExpenses,
    decimal MonthlyCashFlow,
    decimal SavingsRate,
    decimal RecurringMonthly,
    int ActiveSubscriptionCount,
    int AccountCount,
    int WalletCount,
    decimal InvestmentValue,
    FinanceTransactionDto[] RecentTransactions,
    UpcomingSubscriptionDto[] UpcomingSubscriptions,
    FinanceSummaryMonthPointDto[] MonthlySeries,
    FinanceCategoryAmountDto[] CategoryBreakdown,
    FinanceAccountMixDto[] AccountMix);

public record FinanceStatisticsTotalsDto(
    decimal NetWorth,
    decimal AccountNetWorth,
    decimal HoldingsMarketValue,
    decimal AssetValue,
    decimal MonthlySubscriptionCost,
    decimal AnnualSubscriptionCost,
    decimal TransactionIncome,
    decimal TransactionExpenses,
    decimal TransactionNet,
    int AssetCount,
    int ActiveSubscriptionCount,
    int TransactionCount,
    int SummarizedMonthCount);

public record CategoryBreakdownStatDto(string Category, decimal Amount, int Count, decimal Average);
public record SubscriptionCategoryStatDto(string Category, decimal MonthlyAmount, decimal AnnualAmount, int Count);
public record StatisticsMonthPointDto(
    string Month, decimal Income, decimal Expenses, decimal Net,
    int SummaryCount, int TransactionCount);
public record StatisticsAccountBalanceDto(
    string Account, string Type, decimal Balance, decimal BaseBalance, string Currency, string Color);
public record TopExpenseDto(
    int Id, string Payee, string Category, decimal Amount, DateTime OccurredOn, string? AccountName);
public record SubscriptionRunwayDto(
    int Id, string Name, string Category, decimal Amount, string Currency,
    decimal MonthlyAmount, decimal MonthlyAmountBase, decimal AnnualAmount, DateTime NextDueOn);

public record FinanceStatisticsDto(
    DateTime GeneratedAt,
    DateTime RangeStart,
    DateTime RangeEnd,
    string BaseCurrency,
    string[] FxMissingCurrencies,
    FinanceStatisticsTotalsDto Totals,
    CategoryBreakdownStatDto[] AssetCategoryBreakdown,
    SubscriptionCategoryStatDto[] SubscriptionCategoryBreakdown,
    CategoryBreakdownStatDto[] TransactionExpenseBreakdown,
    CategoryBreakdownStatDto[] TransactionIncomeBreakdown,
    StatisticsMonthPointDto[] MonthlySeries,
    StatisticsAccountBalanceDto[] AccountBalances,
    TopExpenseDto[] TopExpenses,
    SubscriptionRunwayDto[] SubscriptionRunway);

/// Read-only aggregate query service backing `/api/finance/summary` and `/api/finance/statistics`.
public sealed class FinanceSummaryService
{
    private readonly AppDbContext _db;

    public FinanceSummaryService(AppDbContext db) => _db = db;

    public async Task<FinanceSummaryDto> GetSummaryAsync(CancellationToken ct = default)
    {
        var now = DateTime.UtcNow.Date;
        var monthStart = new DateTime(now.Year, now.Month, 1);
        var nextMonth = monthStart.AddMonths(1);
        var seriesStart = monthStart.AddMonths(-5);
        var rateHistory = await CurrencyConversion.LoadRateHistory(_db, ct);
        var rates = CurrencyConversion.LatestRatesFrom(rateHistory);

        var activeAccounts = await _db.FinanceAccounts.AsNoTracking().Where(a => !a.IsArchived).ToListAsync(ct);

        var windowedTransactions = await _db.FinanceTransactions
            .AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.Splits)
            .Where(t => t.OccurredOn >= seriesStart && t.OccurredOn < nextMonth)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .ToListAsync(ct);
        var windowedSummaries = await _db.MonthlyAccountSummaries
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Month >= seriesStart && s.Month < nextMonth)
            .ToListAsync(ct);

        var currentMonthSummaries = windowedSummaries.Where(s => s.Month == monthStart).ToList();
        var currentMonthSummaryKeys = currentMonthSummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var currentMonthTransactions = windowedTransactions
            .Where(t => t.OccurredOn >= monthStart && t.OccurredOn < nextMonth)
            .Where(t => !HasSummaryFor(t.AccountId, t.OccurredOn, currentMonthSummaryKeys))
            .ToList();

        var allRecentTransactions = await _db.FinanceTransactions
            .AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.TransferAccount)
            .OrderByDescending(t => t.OccurredOn)
            .ThenByDescending(t => t.Id)
            .Take(7)
            .ToListAsync(ct);
        var activeSubscriptions = await _db.Subscriptions
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Status == SubscriptionStatus.Active)
            .ToListAsync(ct);
        var inventoryValue = await _db.Items
            .AsNoTracking()
            .Select(i => new { i.Value, i.Quantity })
            .ToListAsync(ct);
        var holdings = await _db.Holdings.AsNoTracking().Include(h => h.Account).ToListAsync(ct);

        var income = SumKindWithSummaries(currentMonthTransactions, FinanceTransactionKind.Income,
            currentMonthSummaries, s => s.Income, rateHistory);
        var expenses = SumKindWithSummaries(currentMonthTransactions, FinanceTransactionKind.Expense,
            currentMonthSummaries, s => s.Expenses, rateHistory);
        var cashFlow = income - expenses;
        var recurringMonthly = activeSubscriptions.Sum(s =>
            CurrencyConversion.ToBase(SubscriptionSchedule.ToMonthlyAmount(s), s.Currency, rates));
        var assetValue = inventoryValue.Sum(i => (i.Value ?? 0m) * i.Quantity);
        var nw = NetWorthCalculator.Compute(activeAccounts, holdings, assetValue, rates);
        var accountNetWorth = nw.AccountNetWorth;
        var holdingsMarketValue = nw.HoldingsMarketValue;
        var holdingsCostBasis = nw.HoldingsCostBasis;

        var series = MonthlyIncomeExpenseSeries(monthStart, 6, windowedTransactions, windowedSummaries, rateHistory)
            .Select(p => new FinanceSummaryMonthPointDto(
                p.Month.ToString("MMM yyyy", System.Globalization.CultureInfo.InvariantCulture),
                p.Income,
                p.Expenses,
                p.Income - p.Expenses))
            .ToArray();

        var categories = CategoryBreakdown(currentMonthTransactions, FinanceTransactionKind.Expense,
                currentMonthSummaries, s => s.Expenses, rateHistory)
            .Take(8)
            .Select(c => new FinanceCategoryAmountDto(c.Category, c.Amount))
            .ToArray();

        var accountMix = activeAccounts
            .GroupBy(a => a.Type)
            .Select(g => new FinanceAccountMixDto(
                g.Key.ToString(),
                g.Sum(a => CurrencyConversion.ToBase(a.Balance, a.Currency, rates))))
            .OrderByDescending(x => x.Balance)
            .ToArray();

        var upcoming = activeSubscriptions
            .Where(s => s.NextDueOn >= now && s.NextDueOn <= now.AddDays(30))
            .OrderBy(s => s.NextDueOn)
            .Take(8)
            .Select(s => new UpcomingSubscriptionDto(
                s.Id,
                s.Name,
                s.Category,
                s.NextDueOn,
                s.Amount,
                s.Currency,
                SubscriptionSchedule.ToMonthlyAmount(s)))
            .ToArray();

        return new FinanceSummaryDto(
            NetWorth: accountNetWorth + assetValue + holdingsMarketValue,
            BaseCurrency: CurrencyConversion.BaseCurrency,
            FxMissingCurrencies: CurrencyConversion.MissingCurrencies(
                activeAccounts.Select(a => a.Currency)
                    .Concat(activeSubscriptions.Select(s => s.Currency))
                    .Concat(holdings.Select(h => h.Account?.Currency)),
                rates),
            AccountNetWorth: accountNetWorth,
            InventoryValue: assetValue,
            HoldingsMarketValue: holdingsMarketValue,
            HoldingsCostBasis: holdingsCostBasis,
            HoldingsUnrealizedPnL: holdingsMarketValue - holdingsCostBasis,
            MonthlyIncome: income,
            MonthlyExpenses: expenses,
            MonthlyCashFlow: cashFlow,
            SavingsRate: income <= 0 ? 0 : Math.Round(cashFlow / income * 100, 1),
            RecurringMonthly: recurringMonthly,
            ActiveSubscriptionCount: activeSubscriptions.Count,
            AccountCount: activeAccounts.Count,
            WalletCount: activeAccounts.Count(a =>
                a.Type is FinanceAccountType.Cash or FinanceAccountType.Crypto),
            InvestmentValue: activeAccounts
                .Where(a => a.Type is FinanceAccountType.Investment or FinanceAccountType.Crypto)
                .Sum(a => CurrencyConversion.ToBase(a.Balance, a.Currency, rates)) + holdingsMarketValue,
            RecentTransactions: allRecentTransactions.Select(MapTransaction).ToArray(),
            UpcomingSubscriptions: upcoming,
            MonthlySeries: series,
            CategoryBreakdown: categories,
            AccountMix: accountMix);
    }

    public async Task<FinanceStatisticsDto> GetStatisticsAsync(CancellationToken ct = default)
    {
        var today = DateTime.UtcNow.Date;
        var currentMonth = MonthStart(today);
        var fromMonth = currentMonth.AddMonths(-11);
        var nextMonth = currentMonth.AddMonths(1);
        var rateHistory = await CurrencyConversion.LoadRateHistory(_db, ct);
        var rates = CurrencyConversion.LatestRatesFrom(rateHistory);

        var accounts = await _db.FinanceAccounts
            .AsNoTracking()
            .Where(a => !a.IsArchived)
            .OrderByDescending(a => a.Balance)
            .ToListAsync(ct);
        var transactions = await _db.FinanceTransactions
            .AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.TransferAccount)
            .Include(t => t.Splits)
            .Where(t => t.OccurredOn >= fromMonth && t.OccurredOn < nextMonth)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .ToListAsync(ct);
        var monthlySummaries = await _db.MonthlyAccountSummaries
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Month >= fromMonth && s.Month < nextMonth)
            .ToListAsync(ct);
        var summaryKeys = monthlySummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var unsummarizedTransactions = transactions
            .Where(t => !HasSummaryFor(t.AccountId, t.OccurredOn, summaryKeys))
            .ToList();
        var activeSubscriptions = await _db.Subscriptions
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Status == SubscriptionStatus.Active)
            .ToListAsync(ct);
        var assets = await _db.Items
            .AsNoTracking()
            .Select(i => new { i.Category, i.Value, i.Quantity })
            .ToListAsync(ct);
        var holdings = await _db.Holdings.AsNoTracking().Include(h => h.Account).ToListAsync(ct);

        var assetCategoryBreakdown = assets
            .GroupBy(i => string.IsNullOrWhiteSpace(i.Category) ? "Uncategorized" : i.Category!)
            .Select(g =>
            {
                var total = g.Sum(i => (i.Value ?? 0m) * i.Quantity);
                var quantity = g.Sum(i => i.Quantity);
                return new CategoryBreakdownStatDto(
                    g.Key,
                    total,
                    quantity,
                    quantity <= 0 ? 0 : Math.Round(total / quantity, 2));
            })
            .OrderByDescending(x => x.Amount)
            .ToArray();

        var subscriptionCategoryBreakdown = activeSubscriptions
            .GroupBy(s => string.IsNullOrWhiteSpace(s.Category) ? "Uncategorized" : s.Category)
            .Select(g =>
            {
                var monthly = g.Sum(s => CurrencyConversion.ToBase(SubscriptionSchedule.ToMonthlyAmount(s), s.Currency, rates));
                return new SubscriptionCategoryStatDto(
                    g.Key,
                    monthly,
                    Math.Round(monthly * 12, 2),
                    g.Count());
            })
            .OrderByDescending(x => x.MonthlyAmount)
            .ToArray();

        var transactionExpenseBreakdown = CategoryStats(unsummarizedTransactions, FinanceTransactionKind.Expense,
            monthlySummaries, s => s.Expenses, rateHistory);
        var transactionIncomeBreakdown = CategoryStats(unsummarizedTransactions, FinanceTransactionKind.Income,
            monthlySummaries, s => s.Income, rateHistory);

        var monthlySeries = MonthlyIncomeExpenseSeries(currentMonth, 12, transactions, monthlySummaries, rateHistory)
            .Select(p =>
            {
                var monthSummaries = monthlySummaries.Where(s => s.Month == p.Month).ToList();
                var monthSummaryKeys = monthSummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
                var monthTransactions = transactions
                    .Where(t => t.OccurredOn >= p.Month && t.OccurredOn < p.Month.AddMonths(1))
                    .Where(t => !HasSummaryFor(t.AccountId, t.OccurredOn, monthSummaryKeys))
                    .ToList();
                return new StatisticsMonthPointDto(
                    p.Month.ToString("MMM yyyy", System.Globalization.CultureInfo.InvariantCulture),
                    p.Income,
                    p.Expenses,
                    p.Income - p.Expenses,
                    monthSummaries.Count,
                    monthTransactions.Count);
            })
            .ToArray();

        var totalAssetValue = assetCategoryBreakdown.Sum(x => x.Amount);
        var totalMonthlySubscriptions = subscriptionCategoryBreakdown.Sum(x => x.MonthlyAmount);
        var totalTransactionExpenses = transactionExpenseBreakdown.Sum(x => x.Amount);
        var totalTransactionIncome = transactionIncomeBreakdown.Sum(x => x.Amount);
        var nw = NetWorthCalculator.Compute(accounts, holdings, totalAssetValue, rates);
        var accountNetWorth = nw.AccountNetWorth;
        var holdingsMarketValue = nw.HoldingsMarketValue;

        return new FinanceStatisticsDto(
            GeneratedAt: DateTime.UtcNow,
            RangeStart: fromMonth,
            RangeEnd: currentMonth,
            BaseCurrency: CurrencyConversion.BaseCurrency,
            FxMissingCurrencies: CurrencyConversion.MissingCurrencies(
                accounts.Select(a => a.Currency)
                    .Concat(activeSubscriptions.Select(s => s.Currency))
                    .Concat(holdings.Select(h => h.Account?.Currency))
                    .Concat(transactions.Select(t => t.Account?.Currency))
                    .Concat(monthlySummaries.Select(s => s.Account?.Currency)),
                rates),
            Totals: new FinanceStatisticsTotalsDto(
                NetWorth: accountNetWorth + totalAssetValue + holdingsMarketValue,
                AccountNetWorth: accountNetWorth,
                HoldingsMarketValue: holdingsMarketValue,
                AssetValue: totalAssetValue,
                MonthlySubscriptionCost: totalMonthlySubscriptions,
                AnnualSubscriptionCost: Math.Round(totalMonthlySubscriptions * 12, 2),
                TransactionIncome: totalTransactionIncome,
                TransactionExpenses: totalTransactionExpenses,
                TransactionNet: totalTransactionIncome - totalTransactionExpenses,
                AssetCount: assets.Sum(i => i.Quantity),
                ActiveSubscriptionCount: activeSubscriptions.Count,
                TransactionCount: unsummarizedTransactions.Count,
                SummarizedMonthCount: monthlySummaries.Count),
            AssetCategoryBreakdown: assetCategoryBreakdown,
            SubscriptionCategoryBreakdown: subscriptionCategoryBreakdown,
            TransactionExpenseBreakdown: transactionExpenseBreakdown
                .Select(c => new CategoryBreakdownStatDto(c.Category, c.Amount, c.Count, c.Average))
                .ToArray(),
            TransactionIncomeBreakdown: transactionIncomeBreakdown
                .Select(c => new CategoryBreakdownStatDto(c.Category, c.Amount, c.Count, c.Average))
                .ToArray(),
            MonthlySeries: monthlySeries,
            AccountBalances: accounts.Select(a => new StatisticsAccountBalanceDto(
                a.Name,
                a.Type.ToString(),
                a.Balance,
                CurrencyConversion.ToBase(a.Balance, a.Currency, rates),
                a.Currency,
                a.Color)).ToArray(),
            TopExpenses: unsummarizedTransactions
                .Where(t => t.Kind == FinanceTransactionKind.Expense)
                .OrderByDescending(t => t.Amount)
                .Take(10)
                .Select(t => new TopExpenseDto(
                    t.Id, t.Payee, t.Category, t.Amount, t.OccurredOn, t.Account?.Name))
                .ToArray(),
            SubscriptionRunway: activeSubscriptions
                .OrderByDescending(s => CurrencyConversion.ToBase(SubscriptionSchedule.ToMonthlyAmount(s), s.Currency, rates))
                .Take(10)
                .Select(s =>
                {
                    var monthly = SubscriptionSchedule.ToMonthlyAmount(s);
                    return new SubscriptionRunwayDto(
                        s.Id,
                        s.Name,
                        s.Category,
                        s.Amount,
                        s.Currency,
                        monthly,
                        CurrencyConversion.ToBase(monthly, s.Currency, rates),
                        Math.Round(monthly * 12, 2),
                        s.NextDueOn);
                })
                .ToArray());
    }
}
