using LuminaVault.Domain;

namespace LuminaVault.Endpoints;

/// Pure calendar-aware billing math for recurring subscriptions.
public static class SubscriptionSchedule
{
    /// Average month length in days — 365.25/12. Used only for Day/Week intervals.
    public const decimal DaysPerMonth = 30.4375m;

    /// Average weeks per month — 52/12.
    public const decimal WeeksPerMonth = 52m / 12m;

    /// Computes the per-month cost of a recurring charge given the billing period.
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

    /// Calendar-aware due-date advance.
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

    /// Day-equivalent of one billing period (used by ODS round-trip / legacy clients).
    public static int BillingPeriodInDays(BillingIntervalUnit unit, int count)
    {
        var n = Math.Max(1, count);
        return unit switch
        {
            BillingIntervalUnit.Day => n,
            BillingIntervalUnit.Week => n * 7,
            BillingIntervalUnit.Month => (int)Math.Round(n * DaysPerMonth, MidpointRounding.AwayFromZero),
            BillingIntervalUnit.Year => n * 365,
            _ => n,
        };
    }

    public static string TransactionTag(int subscriptionId, DateTime dueDate) =>
        $"subscription:{subscriptionId}:{dueDate:yyyy-MM-dd}";
}
