using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;

namespace LuminaVault.Endpoints;

/// Owns the running-balance ledger for finance accounts: walks reconciled snapshots,
/// monthly summaries, and unsummarized cleared transactions to recompute cached
/// `FinanceAccount.Balance` values and point-in-time expected balances.
public sealed class AccountBalanceLedger
{
    private readonly AppDbContext _db;
    private readonly HoldingsProjectionService _holdings;

    public AccountBalanceLedger(AppDbContext db, HoldingsProjectionService holdings)
    {
        _db = db;
        _holdings = holdings;
    }

    public readonly record struct BalanceTxRow(
        int AccountId,
        int? TransferAccountId,
        FinanceTransactionKind Kind,
        DateTime OccurredOn,
        decimal Amount);

    /// Wraps SaveChanges + RecalculateBalances in a single DB transaction.
    public async Task SaveAndRecalculateBalancesAsync(CancellationToken ct = default)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        var affected = TouchedAccounts();
        await _db.SaveChangesAsync(ct);
        await RecalculateBalancesAsync(affected, ct);
        await tx.CommitAsync(ct);
    }

    /// Saves pending changes, replays holdings for the touched account(s), and
    /// recalculates running balances inside one atomic DB transaction.
    public async Task SaveAndRecalculateForTransactionAsync(
        int accountId,
        int? previousAccountId = null,
        CancellationToken ct = default)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        var affected = TouchedAccounts();
        affected.Add(accountId);
        if (previousAccountId.HasValue) affected.Add(previousAccountId.Value);
        await _db.SaveChangesAsync(ct);
        if (previousAccountId.HasValue && previousAccountId.Value != accountId)
            await _holdings.RecalculateHoldingsAsync(previousAccountId.Value, ct);
        await _holdings.RecalculateHoldingsAsync(accountId, ct);
        await RecalculateBalancesAsync(affected, ct);
        await tx.CommitAsync(ct);
    }

    private HashSet<int> TouchedAccounts()
    {
        _db.ChangeTracker.DetectChanges();
        var ids = new HashSet<int>();
        foreach (var entry in _db.ChangeTracker.Entries().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
        {
            if (entry.Entity is FinanceAccount account) ids.Add(account.Id);
            foreach (var property in entry.Properties.Where(p => p.Metadata.Name is "AccountId" or "TransferAccountId"))
            {
                if (property.CurrentValue is int current) ids.Add(current);
                if (property.OriginalValue is int original) ids.Add(original);
            }
        }
        return ids;
    }

    public Task RecalculateBalancesAsync(CancellationToken ct = default) => RecalculateBalancesAsync(null, ct);

    public async Task RecalculateBalancesAsync(IReadOnlyCollection<int>? accountIds, CancellationToken ct = default)
    {
        var accounts = await _db.FinanceAccounts.Where(a => accountIds == null || accountIds.Contains(a.Id)).ToListAsync(ct);
        if (accounts.Count == 0) return;

        var snapshots = await _db.AccountBalanceSnapshots
            .AsNoTracking()
            .Where(s => s.IsReconciled && (accountIds == null || accountIds.Contains(s.AccountId)))
            .ToListAsync(ct);
        var latestSnapshots = snapshots
            .GroupBy(s => s.AccountId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(s => s.SnapshotDate).First());

        var balances = accounts.ToDictionary(
            a => a.Id,
            a => latestSnapshots.TryGetValue(a.Id, out var snapshot)
                ? snapshot.ActualBalance
                : a.StartingBalance);
        var summaries = await _db.MonthlyAccountSummaries
            .AsNoTracking().Where(s => accountIds == null || accountIds.Contains(s.AccountId))
            .ToListAsync(ct);
        var activeSummaries = summaries
            .Where(s => balances.ContainsKey(s.AccountId) && IsAfterLatestSnapshot(s.AccountId, s.Month, latestSnapshots))
            .ToList();
        var summaryKeys = activeSummaries.Select(s => SummaryKey(s.AccountId, s.Month)).ToHashSet();
        var tx = await _db.FinanceTransactions
            .AsNoTracking()
            .Where(t => t.Status != FinanceTransactionStatus.Pending &&
                (accountIds == null || accountIds.Contains(t.AccountId) || (t.TransferAccountId.HasValue && accountIds.Contains(t.TransferAccountId.Value))))
            .Where(t => !_db.AccountBalanceSnapshots.Any(s => s.AccountId == t.AccountId && s.IsReconciled && s.SnapshotDate.Date >= t.OccurredOn.Date)
                || (t.TransferAccountId.HasValue && !_db.AccountBalanceSnapshots.Any(s => s.AccountId == t.TransferAccountId && s.IsReconciled && s.SnapshotDate.Date >= t.OccurredOn.Date)))
            .Select(t => new BalanceTxRow(t.AccountId, t.TransferAccountId, t.Kind, t.OccurredOn, t.Amount))
            .ToListAsync(ct);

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
            balances[s.AccountId] += s.Income - s.Expenses;

        foreach (var account in accounts)
            account.Balance = balances[account.Id];

        await _db.SaveChangesAsync(ct);
    }

    /// Batches expected closing balance calculation across all provided summaries in 4 queries total.
    public async Task<Dictionary<int, decimal>> ExpectedClosingBalancesAsync(
        IEnumerable<MonthlyAccountSummary> summaries,
        CancellationToken ct = default)
    {
        var list = summaries.ToList();
        var result = new Dictionary<int, decimal>(list.Count);
        if (list.Count == 0) return result;

        var accountIds = list.Select(s => s.AccountId).Distinct().ToList();
        var maxDate = list.Max(s => MonthEnd(s.Month));

        var accounts = await _db.FinanceAccounts.AsNoTracking()
            .Where(a => accountIds.Contains(a.Id))
            .ToDictionaryAsync(a => a.Id, ct);
        var snapshots = await _db.AccountBalanceSnapshots.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.IsReconciled && s.SnapshotDate < maxDate)
            .ToListAsync(ct);
        var allSummaries = await _db.MonthlyAccountSummaries.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.Month <= maxDate)
            .ToListAsync(ct);
        var allTx = await _db.FinanceTransactions.AsNoTracking()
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
    public async Task<Dictionary<int, decimal>> ExpectedBalancesAtAsync(
        IReadOnlyList<FinanceAccount> accounts,
        DateTime date,
        CancellationToken ct = default)
    {
        var result = new Dictionary<int, decimal>(accounts.Count);
        if (accounts.Count == 0) return result;

        var targetDate = date.Date;
        var accountIds = accounts.Select(a => a.Id).ToList();
        var snapshots = await _db.AccountBalanceSnapshots.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.IsReconciled && s.SnapshotDate < targetDate)
            .ToListAsync(ct);
        var allSummaries = await _db.MonthlyAccountSummaries.AsNoTracking()
            .Where(s => accountIds.Contains(s.AccountId) && s.Month <= targetDate)
            .ToListAsync(ct);
        var allTx = await _db.FinanceTransactions.AsNoTracking()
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

    public async Task<decimal> ExpectedBalanceAtAsync(int accountId, DateTime date, CancellationToken ct = default)
    {
        var account = await _db.FinanceAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.Id == accountId, ct);
        if (account is null) return 0m;
        var map = await ExpectedBalancesAtAsync([account], date, ct);
        return map.GetValueOrDefault(accountId, 0m);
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

    public static bool IsAfterLatestSnapshot(
        int accountId,
        DateTime date,
        Dictionary<int, AccountBalanceSnapshot> latestSnapshots) =>
        !latestSnapshots.TryGetValue(accountId, out var snapshot) || date.Date > snapshot.SnapshotDate.Date;

    public static decimal ComputeBalanceAt(
        FinanceAccount account,
        DateTime targetDate,
        IReadOnlyList<AccountBalanceSnapshot> accountSnapshots,
        IReadOnlyList<MonthlyAccountSummary> accountSummaries,
        IReadOnlyList<BalanceTxRow> accountTx)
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
}
