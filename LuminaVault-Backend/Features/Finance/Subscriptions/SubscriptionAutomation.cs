using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Hosting;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

internal sealed class SubscriptionAutomationOptions
{
    public bool Enabled { get; set; }
    public int LookAheadDays { get; set; } = 7;
    public int IntervalHours { get; set; } = 24;
}

internal sealed class SubscriptionAutomationService(SubscriptionAutomationOptions options)
{
    public async Task<SubscriptionGenerateDueResult> GenerateDueAsync(
        AppDbContext db,
        int? lookAheadDays = null,
        CancellationToken ct = default)
    {
        var today = DateTime.UtcNow.Date;
        var throughDate = today.AddDays(Math.Max(0, lookAheadDays ?? options.LookAheadDays));
        var subscriptions = await db.Subscriptions
            .Include(s => s.Account)
            .Include(s => s.Attachments)
            .Where(s => s.Status == SubscriptionStatus.Active)
            .Where(s => s.AutoRenew)
            .Where(s => s.NextDueOn <= throughDate)
            .OrderBy(s => s.NextDueOn)
            .ToListAsync(ct);

        // Prefetch existing subscription tags once instead of running an unindexed
        // LIKE '%...%' query per due cycle inside the loop.
        var existingTagCsvs = subscriptions.Count == 0
            ? new List<string>()
            : await db.FinanceTransactions
                .AsNoTracking()
                .Where(t => t.TagsCsv.Contains("subscription:"))
                .Select(t => t.TagsCsv)
                .ToListAsync(ct);
        var existingTags = existingTagCsvs
            .SelectMany(csv => csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var created = new List<FinanceTransaction>();
        var touchedSubscriptions = new HashSet<Subscription>();
        var skipped = 0;

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        foreach (var subscription in subscriptions)
        {
            if (subscription.AccountId is null)
            {
                skipped++;
                continue;
            }

            var cycles = 0;
            while (subscription.NextDueOn.Date <= throughDate && cycles < 60)
            {
                cycles++;
                var dueDate = subscription.NextDueOn.Date;
                var tag = SubscriptionSchedule.TransactionTag(subscription.Id, dueDate);
                if (!existingTags.Add(tag))
                {
                    skipped++;
                }
                else
                {
                    var transaction = new FinanceTransaction
                    {
                        AccountId = subscription.AccountId.Value,
                        Account = subscription.Account,
                        Kind = FinanceTransactionKind.Expense,
                        Status = FinanceTransactionStatus.Pending,
                        OccurredOn = dueDate,
                        Payee = subscription.Provider ?? subscription.Name,
                        Category = subscription.Category,
                        Amount = subscription.Amount,
                        Description = $"Forecast from subscription: {subscription.Name}",
                        Notes = subscription.Notes,
                        TagsCsv = tag,
                    };
                    db.FinanceTransactions.Add(transaction);
                    created.Add(transaction);
                }

                subscription.NextDueOn = SubscriptionSchedule.AdvanceDueDate(subscription);
                subscription.UpdatedAt = DateTime.UtcNow;
                touchedSubscriptions.Add(subscription);
            }
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return new SubscriptionGenerateDueResult(
            DateTime.UtcNow,
            throughDate,
            created.Count,
            skipped,
            created.Select(MapTransaction).ToArray(),
            touchedSubscriptions.Select(MapSubscription).ToArray());
    }
}

internal sealed class SubscriptionAutomationBackgroundService(
    IServiceScopeFactory scopeFactory,
    SubscriptionAutomationOptions options,
    ILogger<SubscriptionAutomationBackgroundService> logger) : PeriodicBackgroundWorker(scopeFactory, logger)
{
    protected override string JobName => "Scheduled subscription automation";
    protected override bool IsEnabled => options.Enabled;
    protected override TimeSpan Interval => TimeSpan.FromHours(Math.Max(1, options.IntervalHours));

    protected override async Task RunOnceAsync(IServiceProvider services, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDbContext>();
        var automation = services.GetRequiredService<SubscriptionAutomationService>();
        var result = await automation.GenerateDueAsync(db, options.LookAheadDays, ct);
        if (result.Created > 0)
        {
            logger.LogInformation(
                "Generated {Count} subscription forecast transactions through {ThroughDate:yyyy-MM-dd}",
                result.Created,
                result.ThroughDate);
        }
    }
}
