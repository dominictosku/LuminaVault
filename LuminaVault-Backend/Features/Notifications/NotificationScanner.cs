using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;

namespace LuminaVault.Endpoints;

/// Pure rule evaluators. Each one queries the DB, decides whether the condition
/// holds, and routes the result through NotificationService for dedup. Adding a
/// new alert means writing one more `Scan*` method and calling it from `ScanAll`.
public class NotificationScanner
{
    private readonly NotificationService _service;
    private readonly NotificationOptions _options;
    private readonly CashFlowForecastService _forecast;
    private readonly CategorySpendingService _categorySpending;

    public NotificationScanner(
        NotificationService service,
        NotificationOptions options,
        CashFlowForecastService forecast,
        CategorySpendingService categorySpending)
    {
        _service = service;
        _options = options;
        _forecast = forecast;
        _categorySpending = categorySpending;
    }

    public async Task<int> ScanAllAsync(AppDbContext db, CancellationToken ct = default)
    {
        var candidates = new List<NotificationCandidate>();
        candidates.AddRange(await CollectSubscriptionsDueSoonAsync(db, ct));
        candidates.AddRange(await CollectBudgetOverrunsAsync(db, ct));
        candidates.AddRange(await CollectForecastNegativeAsync(db, ct));
        candidates.AddRange(await CollectLithiumBatteriesNeedingChargeAsync(db, ct));
        if (candidates.Count == 0) return 0;
        var touched = await _service.UpsertBatchAsync(db, candidates, ct);
        return touched.Count;
    }

    public async Task<int> ScanSubscriptionsDueSoonAsync(AppDbContext db, CancellationToken ct = default)
    {
        var candidates = await CollectSubscriptionsDueSoonAsync(db, ct);
        return (await _service.UpsertBatchAsync(db, candidates, ct)).Count;
    }

    public async Task<int> ScanBudgetOverrunsAsync(AppDbContext db, CancellationToken ct = default)
    {
        var candidates = await CollectBudgetOverrunsAsync(db, ct);
        return (await _service.UpsertBatchAsync(db, candidates, ct)).Count;
    }

    public async Task<int> ScanForecastNegativeAsync(AppDbContext db, CancellationToken ct = default)
    {
        var candidates = await CollectForecastNegativeAsync(db, ct);
        return (await _service.UpsertBatchAsync(db, candidates, ct)).Count;
    }

    public async Task<int> ScanLithiumBatteriesNeedingChargeAsync(AppDbContext db, CancellationToken ct = default)
    {
        var candidates = await CollectLithiumBatteriesNeedingChargeAsync(db, ct);
        return (await _service.UpsertBatchAsync(db, candidates, ct)).Count;
    }

    private async Task<List<NotificationCandidate>> CollectSubscriptionsDueSoonAsync(AppDbContext db, CancellationToken ct)
    {
        var today = DateTime.UtcNow.Date;
        var horizon = today.AddDays(Math.Max(1, _options.SubscriptionDueLookAheadDays));
        var subs = await db.Subscriptions
            .AsNoTracking()
            .Include(s => s.Account)
            .Where(s => s.Status == SubscriptionStatus.Active && s.AutoRenew)
            .Where(s => s.NextDueOn >= today && s.NextDueOn <= horizon)
            .ToListAsync(ct);

        var candidates = new List<NotificationCandidate>(subs.Count);
        foreach (var sub in subs)
        {
            var source = $"subscription:{sub.Id}:due:{sub.NextDueOn:yyyy-MM-dd}";
            var days = (sub.NextDueOn.Date - today).Days;
            var when = days == 0 ? "today" : days == 1 ? "tomorrow" : $"in {days} days";
            var account = sub.Account?.Name ?? "no account";
            candidates.Add(new NotificationCandidate(
                source,
                Type: "SubscriptionDue",
                Severity: NotificationSeverity.Info,
                Title: $"{sub.Name} due {when}",
                Message: $"{sub.Amount:F2} {sub.Currency} from {account} on {sub.NextDueOn:yyyy-MM-dd}.",
                Link: "/subscriptions"));
        }
        return candidates;
    }

    private async Task<List<NotificationCandidate>> CollectBudgetOverrunsAsync(AppDbContext db, CancellationToken ct)
    {
        var month = MonthStart(DateTime.UtcNow);
        var budgets = await db.FinanceBudgets.AsNoTracking().Where(b => b.Month == month).ToListAsync(ct);
        if (budgets.Count == 0) return [];

        // Reuse the exact same FX-aware, summary-aware, split-aware spend calculation as
        // the Budgets page so alerts always agree with what the user sees.
        var spentByCategory = await _categorySpending.GetCategorySpendingAsync(month, ct);

        var candidates = new List<NotificationCandidate>();
        foreach (var b in budgets)
        {
            var spent = spentByCategory.GetValueOrDefault(b.Category, 0m);
            if (spent <= b.LimitAmount) continue;
            var over = spent - b.LimitAmount;
            var source = $"budget:{b.Category}:{b.Month:yyyy-MM}:overrun";
            candidates.Add(new NotificationCandidate(
                source,
                Type: "BudgetOverrun",
                Severity: NotificationSeverity.Warning,
                Title: $"Budget exceeded: {b.Category}",
                Message: $"Spent {spent:F2} of {b.LimitAmount:F2} ({over:F2} over) this month.",
                Link: "/budgets"));
        }
        return candidates;
    }

    private async Task<List<NotificationCandidate>> CollectForecastNegativeAsync(AppDbContext db, CancellationToken ct)
    {
        var forecast = await _forecast.BuildAsync(db, _options.ForecastLookAheadDays, accountId: null, ct);
        if (forecast.LowestBalance >= 0) return [];

        // Dedup per low-date so re-running mid-day doesn't re-fire, but if the dip
        // moves to a different day on the next scan we surface a fresh alert.
        var source = $"forecast:negative:{forecast.LowestDate:yyyy-MM-dd}";
        return
        [
            new NotificationCandidate(
                source,
                Type: "ForecastNegative",
                Severity: NotificationSeverity.Critical,
                Title: $"Cash projected to dip below zero on {forecast.LowestDate:MMM d}",
                Message: $"Total liquid cash is forecast to reach {forecast.LowestBalance:F2} {forecast.BaseCurrency} " +
                         $"in the next {forecast.Days} days. Check the forecast page for the offending events.",
                Link: "/forecast")
        ];
    }

    private async Task<List<NotificationCandidate>> CollectLithiumBatteriesNeedingChargeAsync(AppDbContext db, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var items = await db.Items
            .AsNoTracking()
            .Where(i => i.HasLithiumBattery)
            .ToListAsync(ct);

        var candidates = new List<NotificationCandidate>();
        foreach (var item in items)
        {
            if (!item.NeedsBatteryCharge(now)) continue;

            var lastCharged = item.LastChargedAt ?? item.PurchaseDate ?? item.CreatedAt;
            var interval = Math.Max(1, item.BatteryChargeIntervalMonths ?? 3);
            var nextDue = item.GetNextBatteryChargeDue() ?? lastCharged.AddMonths(interval);
            var overdueDays = Math.Max(0, (int)(now.Date - nextDue.Date).TotalDays);
            var when = overdueDays == 0 ? "today" : overdueDays == 1 ? "yesterday" : $"{overdueDays} days ago";

            var source = NotificationService.BatteryChargeSource(item.Id, nextDue);
            candidates.Add(new NotificationCandidate(
                source,
                Type: NotificationService.BatteryChargeType,
                Severity: overdueDays > 14 ? NotificationSeverity.Critical : NotificationSeverity.Warning,
                Title: $"Battery charge needed: {item.Name}",
                Message: $"Lithium battery charge due ({when}). Last charged on {lastCharged:yyyy-MM-dd}. Recharge regularly (every {interval} months) to prevent degradation.",
                Link: $"/items/{item.Id}"));
        }
        return candidates;
    }
}
