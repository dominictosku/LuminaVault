using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

/// Shared helpers used across the finance endpoint files.
///
/// `RecalculateBalances` is the load-bearing one: it walks every account's snapshots,
/// summaries, and unsummarized transactions to recompute the cached `Balance` column.
/// It's called from write endpoints (transaction insert/update/delete, summary changes,
/// reconcile, snapshot ops) — never from reads.
internal static class FinanceHelpers
{
    public static async Task LoadTransactionRefs(AppDbContext db, FinanceTransaction transaction)
    {
        await db.Entry(transaction).Reference(t => t.Account).LoadAsync();
        await db.Entry(transaction).Reference(t => t.TransferAccount).LoadAsync();
    }

    /// Wraps SaveChanges + RecalculateBalances in a single DB transaction. Use after any
    /// write that affects an account's running balance — summary changes, snapshot ops,
    /// reconciliation, subscription generate-transaction. Keeps the cached Balance column
    /// in sync with the snapshots/summaries/transactions that feed it without leaving
    /// half-applied state if RecalculateBalances throws.
    public static async Task SaveAndRecalculateBalances(AppDbContext db)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.SaveChangesAsync();
        await RecalculateBalances(db);
        await tx.CommitAsync();
    }

    /// Same as SaveAndRecalculateBalances but also recomputes holdings for the touched
    /// account(s). Use for FinanceTransaction writes where Buy/Sell trades may have
    /// changed holdings. Pass `previousAccountId` on updates where the transaction's
    /// account changed so the old account's holdings are recomputed too.
    public static async Task SaveAndRecalculateForTransaction(
        AppDbContext db,
        int accountId,
        int? previousAccountId = null)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.SaveChangesAsync();
        if (previousAccountId.HasValue && previousAccountId.Value != accountId)
            await RecalculateHoldings(db, previousAccountId.Value);
        await RecalculateHoldings(db, accountId);
        await RecalculateBalances(db);
        await tx.CommitAsync();
    }

    public static async Task RecalculateBalances(AppDbContext db)
    {
        var accounts = await db.FinanceAccounts.ToListAsync();
        if (accounts.Count == 0) return;

        var snapshots = await db.AccountBalanceSnapshots
            .AsNoTracking()
            .Where(s => s.IsReconciled)
            .ToListAsync();
        var latestSnapshots = snapshots
            .GroupBy(s => s.AccountId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(s => s.SnapshotDate).First());

        var balances = accounts.ToDictionary(
            a => a.Id,
            a => latestSnapshots.TryGetValue(a.Id, out var snapshot)
                ? snapshot.ActualBalance
                : a.StartingBalance);
        var summaries = await db.MonthlyAccountSummaries
            .AsNoTracking()
            .ToListAsync();
        // Only suppress transactions for monthly summaries that are actually applied
        // (i.e. after the account's latest reconciled snapshot). Otherwise a mid-month
        // reconciled snapshot skips both the earlier-dated summary and post-snapshot rows.
        var activeSummaries = summaries
            .Where(s => balances.ContainsKey(s.AccountId) && IsAfterLatestSnapshot(s.AccountId, s.Month, latestSnapshots))
            .ToList();
        var summaryKeys = activeSummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var tx = await db.FinanceTransactions
            .AsNoTracking()
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .Select(t => new
            {
                t.AccountId,
                t.TransferAccountId,
                t.Kind,
                t.OccurredOn,
                t.Amount
            })
            .ToListAsync();
        foreach (var t in tx)
        {
            if (balances.ContainsKey(t.AccountId) &&
                IsAfterLatestSnapshot(t.AccountId, t.OccurredOn, latestSnapshots) &&
                !HasSummaryFor(t.AccountId, t.OccurredOn, summaryKeys))
            {
                balances[t.AccountId] += SignedAmountForPrimaryAccount(t.Kind, t.Amount);
            }

            if (t.Kind == FinanceTransactionKind.Transfer &&
                t.TransferAccountId.HasValue &&
                balances.ContainsKey(t.TransferAccountId.Value) &&
                IsAfterLatestSnapshot(t.TransferAccountId.Value, t.OccurredOn, latestSnapshots) &&
                !HasSummaryFor(t.TransferAccountId.Value, t.OccurredOn, summaryKeys))
            {
                balances[t.TransferAccountId.Value] += t.Amount;
            }
        }
        foreach (var s in activeSummaries)
        {
            balances[s.AccountId] += s.Income - s.Expenses;
        }

        foreach (var account in accounts)
            account.Balance = balances[account.Id];

        await db.SaveChangesAsync();
    }

    public static decimal SignedAmountForPrimaryAccount(FinanceTransaction transaction) =>
        SignedAmountForPrimaryAccount(transaction.Kind, transaction.Amount);

    public static decimal SignedAmountForPrimaryAccount(FinanceTransactionKind kind, decimal amount) =>
        kind switch
        {
            FinanceTransactionKind.Income => amount,
            FinanceTransactionKind.Dividend => amount,
            FinanceTransactionKind.Sell => amount,
            FinanceTransactionKind.Expense => -amount,
            FinanceTransactionKind.Buy => -amount,
            FinanceTransactionKind.Fee => -amount,
            FinanceTransactionKind.Transfer => -amount,
            _ => 0m
        };

    public static bool IsTradeKind(FinanceTransactionKind kind) => kind is
        FinanceTransactionKind.Buy or
        FinanceTransactionKind.Sell or
        FinanceTransactionKind.Dividend or
        FinanceTransactionKind.Fee;

    public static string? NormalizeSymbol(string? symbol) =>
        string.IsNullOrWhiteSpace(symbol) ? null : symbol.Trim().ToUpperInvariant();

    public static async Task RecalculateHoldings(AppDbContext db, int accountId)
    {
        var trades = await db.FinanceTransactions
            .AsNoTracking()
            .Where(t => t.AccountId == accountId)
            .Where(t => t.Kind == FinanceTransactionKind.Buy || t.Kind == FinanceTransactionKind.Sell)
            .Where(t => t.Status != FinanceTransactionStatus.Pending)
            .Where(t => t.Symbol != null && t.Symbol != "")
            .OrderBy(t => t.OccurredOn)
            .ThenBy(t => t.Id)
            .ToListAsync();

        var existing = await db.Holdings.Where(h => h.AccountId == accountId).ToListAsync();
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
                db.Holdings.Add(new Holding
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
                db.Holdings.Remove(holding);
        }

        await db.SaveChangesAsync();
    }

    public static bool IsAfterLatestSnapshot(
        int accountId,
        DateTime date,
        Dictionary<int, AccountBalanceSnapshot> latestSnapshots) =>
        !latestSnapshots.TryGetValue(accountId, out var snapshot) || date.Date > snapshot.SnapshotDate.Date;

    /// Batches expected closing balance calculation across all provided summaries in 4
    /// queries total instead of 4 * N queries.
    public static async Task<Dictionary<int, decimal>> ExpectedClosingBalances(
        AppDbContext db,
        IEnumerable<MonthlyAccountSummary> summaries,
        CancellationToken ct = default)
    {
        var list = summaries.ToList();
        var result = new Dictionary<int, decimal>(list.Count);
        if (list.Count == 0) return result;

        var accountIds = list.Select(s => s.AccountId).Distinct().ToList();
        var maxDate = list.Max(s => MonthEnd(s.Month));

        var accounts = await db.FinanceAccounts.AsNoTracking()
            .Where(a => accountIds.Contains(a.Id))
            .ToDictionaryAsync(a => a.Id, ct);
        var snapshots = await db.AccountBalanceSnapshots.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.IsReconciled && s.SnapshotDate < maxDate)
            .ToListAsync(ct);
        var allSummaries = await db.MonthlyAccountSummaries.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.Month <= maxDate)
            .ToListAsync(ct);
        var allTx = await db.FinanceTransactions.AsNoTracking()
            .Where(t => (accountIds.Contains(t.AccountId) || (t.TransferAccountId.HasValue && accountIds.Contains(t.TransferAccountId.Value)))
                        && t.OccurredOn <= maxDate
                        && t.Status != FinanceTransactionStatus.Pending)
            .Select(t => new BalanceTxRow(t.AccountId, t.TransferAccountId, t.Kind, t.OccurredOn, t.Amount))
            .ToListAsync(ct);

        var snapshotsByAccount = snapshots.GroupBy(s => s.AccountId).ToDictionary(g => g.Key, g => g.ToList());
        var summariesByAccount = allSummaries.GroupBy(s => s.AccountId).ToDictionary(g => g.Key, g => g.ToList());
        var txByAccount = GroupTransactionsByAccount(allTx, accountIds);

        foreach (var summary in list)
        {
            if (!accounts.TryGetValue(summary.AccountId, out var account))
            {
                result[summary.Id] = 0m;
                continue;
            }
            var targetDate = MonthEnd(summary.Month);
            result[summary.Id] = ComputeBalanceAt(
                account,
                targetDate,
                snapshotsByAccount.GetValueOrDefault(account.Id) ?? [],
                summariesByAccount.GetValueOrDefault(account.Id) ?? [],
                txByAccount.GetValueOrDefault(account.Id) ?? []);
        }
        return result;
    }

    /// Batches expected balances at a single target date for a set of accounts (e.g. tax export).
    public static async Task<Dictionary<int, decimal>> ExpectedBalancesAt(
        AppDbContext db,
        IReadOnlyList<FinanceAccount> accounts,
        DateTime date,
        CancellationToken ct = default)
    {
        var result = new Dictionary<int, decimal>(accounts.Count);
        if (accounts.Count == 0) return result;

        var targetDate = date.Date;
        var accountIds = accounts.Select(a => a.Id).ToList();
        var snapshots = await db.AccountBalanceSnapshots.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.IsReconciled && s.SnapshotDate < targetDate)
            .ToListAsync(ct);
        var allSummaries = await db.MonthlyAccountSummaries.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.Month <= targetDate)
            .ToListAsync(ct);
        var allTx = await db.FinanceTransactions.AsNoTracking()
            .Where(t => (accountIds.Contains(t.AccountId) || (t.TransferAccountId.HasValue && accountIds.Contains(t.TransferAccountId.Value)))
                        && t.OccurredOn <= targetDate
                        && t.Status != FinanceTransactionStatus.Pending)
            .Select(t => new BalanceTxRow(t.AccountId, t.TransferAccountId, t.Kind, t.OccurredOn, t.Amount))
            .ToListAsync(ct);

        var snapshotsByAccount = snapshots.GroupBy(s => s.AccountId).ToDictionary(g => g.Key, g => g.ToList());
        var summariesByAccount = allSummaries.GroupBy(s => s.AccountId).ToDictionary(g => g.Key, g => g.ToList());
        var txByAccount = GroupTransactionsByAccount(allTx, accountIds);

        foreach (var account in accounts)
        {
            result[account.Id] = ComputeBalanceAt(
                account,
                targetDate,
                snapshotsByAccount.GetValueOrDefault(account.Id) ?? [],
                summariesByAccount.GetValueOrDefault(account.Id) ?? [],
                txByAccount.GetValueOrDefault(account.Id) ?? []);
        }
        return result;
    }

    public static async Task<decimal> ExpectedBalanceAt(AppDbContext db, int accountId, DateTime date, CancellationToken ct = default)
    {
        var account = await db.FinanceAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.Id == accountId, ct);
        if (account is null) return 0m;
        var map = await ExpectedBalancesAt(db, [account], date, ct);
        return map.GetValueOrDefault(accountId, 0m);
    }

    private readonly record struct BalanceTxRow(
        int AccountId,
        int? TransferAccountId,
        FinanceTransactionKind Kind,
        DateTime OccurredOn,
        decimal Amount);

    private static Dictionary<int, List<BalanceTxRow>> GroupTransactionsByAccount(
        List<BalanceTxRow> transactions,
        IReadOnlyCollection<int> accountIds)
    {
        var allowed = accountIds.ToHashSet();
        var map = new Dictionary<int, List<BalanceTxRow>>();
        foreach (var t in transactions)
        {
            if (allowed.Contains(t.AccountId))
            {
                if (!map.TryGetValue(t.AccountId, out var list))
                    map[t.AccountId] = list = new List<BalanceTxRow>();
                list.Add(t);
            }
            if (t.Kind == FinanceTransactionKind.Transfer &&
                t.TransferAccountId is { } targetId &&
                targetId != t.AccountId &&
                allowed.Contains(targetId))
            {
                if (!map.TryGetValue(targetId, out var list))
                    map[targetId] = list = new List<BalanceTxRow>();
                list.Add(t);
            }
        }
        return map;
    }

    private static decimal ComputeBalanceAt(
        FinanceAccount account,
        DateTime targetDate,
        List<AccountBalanceSnapshot> accountSnapshots,
        List<MonthlyAccountSummary> accountSummaries,
        List<BalanceTxRow> accountTx)
    {
        var previousSnapshot = accountSnapshots
            .Where(s => s.SnapshotDate.Date < targetDate.Date)
            .OrderByDescending(s => s.SnapshotDate)
            .FirstOrDefault();
        var balance = previousSnapshot?.ActualBalance ?? account.StartingBalance;
        var fromDate = previousSnapshot?.SnapshotDate.Date;

        var activeSummaries = accountSummaries
            .Where(s => s.Month.Date <= targetDate.Date && (!fromDate.HasValue || s.Month.Date > fromDate.Value))
            .ToList();
        var summaryKeys = activeSummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();

        foreach (var t in accountTx)
        {
            if (t.OccurredOn.Date > targetDate.Date) continue;
            if (fromDate.HasValue && t.OccurredOn.Date <= fromDate.Value) continue;
            if (HasSummaryFor(account.Id, t.OccurredOn, summaryKeys)) continue;

            if (t.AccountId == account.Id)
                balance += SignedAmountForPrimaryAccount(t.Kind, t.Amount);
            if (t.Kind == FinanceTransactionKind.Transfer && t.TransferAccountId == account.Id)
                balance += t.Amount;
        }
        foreach (var s in activeSummaries)
            balance += s.Income - s.Expenses;
        return balance;
    }

    public static async Task<Dictionary<string, decimal>> CategorySpending(
        AppDbContext db,
        DateTime month,
        CancellationToken ct = default)
    {
        var start = MonthStart(month);
        var end = start.AddMonths(1);
        var rateHistory = await CurrencyConversion.LoadRateHistory(db, ct);
        var summaries = await db.MonthlyAccountSummaries
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Month == start)
            .ToListAsync(ct);
        var summaryKeys = summaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var tx = await db.FinanceTransactions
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
    /// Falls back to the transaction's own Category when there are no splits. Used for budget
    /// and statistics aggregation so splits redirect cash to the right category buckets.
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

    /// Average month length in days — 365.25/12. Used only for Day/Week intervals
    /// where there's no calendar-aligned "month" to ride; Month/Year intervals
    /// compute their monthly cost directly without this approximation.
    public const decimal DaysPerMonth = 30.4375m;

    /// Average weeks per month — 52/12.
    public const decimal WeeksPerMonth = 52m / 12m;

    /// Computes the per-month cost of a recurring charge given the billing period.
    /// Calendar-aligned units (Month, Year) are exact (no 30-day approximation);
    /// Day/Week use the standard 30.4375-day / 4.333-week month average.
    public static decimal ToMonthlyAmount(decimal amount, BillingIntervalUnit unit, int count)
    {
        var n = Math.Max(1, count);
        return unit switch
        {
            BillingIntervalUnit.Day => Math.Round(amount * DaysPerMonth / n, 2),
            BillingIntervalUnit.Week => Math.Round(amount * WeeksPerMonth / n, 2),
            BillingIntervalUnit.Month => Math.Round(amount / n, 2),
            BillingIntervalUnit.Year => Math.Round(amount / (12m * n), 2),
            _ => amount,
        };
    }

    public static decimal ToMonthlyAmount(Subscription subscription) =>
        ToMonthlyAmount(subscription.Amount, subscription.BillingIntervalUnit, subscription.BillingIntervalCount);

    /// Calendar-aware due-date advance. Month/Year ride the calendar so a 15th-of-month
    /// subscription always lands on the 15th (and Feb 29 lands on Feb 28 in non-leap years);
    /// Day/Week fall back to plain day arithmetic.
    public static DateTime AdvanceDueDate(DateTime currentDueDate, BillingIntervalUnit unit, int count)
    {
        var n = Math.Max(1, count);
        return unit switch
        {
            BillingIntervalUnit.Day => currentDueDate.Date.AddDays(n),
            BillingIntervalUnit.Week => currentDueDate.Date.AddDays(n * 7),
            BillingIntervalUnit.Month => currentDueDate.Date.AddMonths(n),
            BillingIntervalUnit.Year => currentDueDate.Date.AddYears(n),
            _ => currentDueDate.Date.AddDays(n),
        };
    }

    public static DateTime AdvanceDueDate(Subscription subscription) =>
        AdvanceDueDate(subscription.NextDueOn, subscription.BillingIntervalUnit, subscription.BillingIntervalCount);

    /// Day-equivalent of one billing period — used by code that still wants a "step by N days"
    /// approximation (ODS export round-trip, legacy clients). Authoritative billing math uses
    /// Unit + Count directly.
    public static int BillingPeriodInDays(BillingIntervalUnit unit, int count)
    {
        var n = Math.Max(1, count);
        return unit switch
        {
            BillingIntervalUnit.Day => n,
            BillingIntervalUnit.Week => n * 7,
            BillingIntervalUnit.Month => (int)Math.Round(n * (decimal)DaysPerMonth, MidpointRounding.AwayFromZero),
            BillingIntervalUnit.Year => n * 365,
            _ => n,
        };
    }

    public static string SubscriptionTransactionTag(int subscriptionId, DateTime dueDate) =>
        $"subscription:{subscriptionId}:{dueDate:yyyy-MM-dd}";

    public static string? Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static DateTime MonthStart(DateTime value) => new(value.Year, value.Month, 1);

    public static DateTime MonthEnd(DateTime value) => MonthStart(value).AddMonths(1).AddDays(-1);

    public static string SummaryKey(int accountId, DateTime month) =>
        $"{accountId}:{MonthStart(month):yyyy-MM-dd}";

    public static bool HasSummaryFor(int accountId, DateTime date, HashSet<string> summaryKeys) =>
        summaryKeys.Contains(SummaryKey(accountId, date));
}
