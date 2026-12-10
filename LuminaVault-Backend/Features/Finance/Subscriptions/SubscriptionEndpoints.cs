using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Storage;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

internal static class SubscriptionEndpoints
{
    public static void Map(IEndpointRouteBuilder app)
    {
        var subscriptions = app.MapGroup("/api/finance/subscriptions").RequireAuthorization().WithTags("Finance");

        subscriptions.MapGet("/", async (AppDbContext db, bool includeInactive = false, CancellationToken ct = default) =>
        {
            var query = db.Subscriptions.AsNoTracking().Include(s => s.Account).Include(s => s.Attachments).AsQueryable();
            if (!includeInactive) query = query.Where(s => s.Status != SubscriptionStatus.Cancelled);
            var result = await query
                .OrderBy(s => s.Status == SubscriptionStatus.Active ? 0 : 1)
                .ThenBy(s => s.NextDueOn)
                .ToListAsync(ct);
            return TypedResults.Ok(result.Select(MapSubscription).ToArray());
        });

        subscriptions.MapPost("/", async ([FromBody] SubscriptionInput input, AppDbContext db) =>
        {
            var validation = await ValidateSubscription(input, db);
            if (validation is not null) return validation;
            var subscription = new Subscription();
            ApplySubscription(subscription, input);
            db.Subscriptions.Add(subscription);
            await db.SaveChangesAsync();
            await db.Entry(subscription).Reference(s => s.Account).LoadAsync();
            return Results.Created($"/api/finance/subscriptions/{subscription.Id}", MapSubscription(subscription));
        }).Produces<SubscriptionDto>(StatusCodes.Status201Created);

        subscriptions.MapPut("/{id:int}", async (int id, [FromBody] SubscriptionInput input, AppDbContext db) =>
        {
            var subscription = await db.Subscriptions.Include(s => s.Account).Include(s => s.Attachments).FirstOrDefaultAsync(s => s.Id == id);
            if (subscription is null) return Problem.NotFound();
            if (input.Version is not null && input.Version != subscription.Version)
                return Problem.Error(412, "This subscription changed. Reload it before saving.");
            var validation = await ValidateSubscription(input, db);
            if (validation is not null) return validation;
            ApplySubscription(subscription, input);
            subscription.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            await db.Entry(subscription).Reference(s => s.Account).LoadAsync();
            return Results.Ok(MapSubscription(subscription));
        }).Produces<SubscriptionDto>();

        subscriptions.MapDelete("/{id:int}", async (int id, AppDbContext db, UploadStorage uploads) =>
        {
            var subscription = await db.Subscriptions.Include(s => s.Attachments).FirstOrDefaultAsync(s => s.Id == id);
            if (subscription is null) return Problem.NotFound();
            var attachmentFiles = subscription.Attachments.Select(a => a.FileName).ToList();
            db.Subscriptions.Remove(subscription);
            await db.SaveChangesAsync();
            foreach (var fileName in attachmentFiles)
                uploads.DeleteIfExists(fileName);
            return Results.NoContent();
        });

        subscriptions.MapPost("/generate-due", async (
            SubscriptionAutomationService automation,
            AppDbContext db,
            int? lookAheadDays,
            CancellationToken ct) =>
        {
            var result = await automation.GenerateDueAsync(db, lookAheadDays, ct);
            return TypedResults.Ok(result);
        });

        subscriptions.MapPost("/{id:int}/generate-transaction", async (
            int id,
            [FromBody] SubscriptionGenerateTransactionInput input,
            AppDbContext db,
            AccountBalanceLedger ledger,
            CancellationToken ct) =>
        {
            var subscription = await db.Subscriptions
                .Include(s => s.Account)
                .Include(s => s.Attachments)
                .FirstOrDefaultAsync(s => s.Id == id, ct);
            if (subscription is null) return Problem.NotFound();
            if (subscription.AccountId is null)
                return Problem.BadRequest("Choose an account before generating transactions.");
            if (subscription.Status == SubscriptionStatus.Cancelled)
                return Problem.BadRequest("Cancelled subscriptions cannot generate transactions.");
            if (input.Status == FinanceTransactionStatus.Reconciled)
                return Problem.BadRequest("Generate as pending forecast or cleared transaction.");

            var tag = SubscriptionSchedule.TransactionTag(subscription.Id, subscription.NextDueOn);
            var existing = await db.FinanceTransactions
                .Include(t => t.Account)
                .Include(t => t.TransferAccount)
                .FirstOrDefaultAsync(t => t.RecurrenceKey == tag, ct);

            FinanceTransaction transaction;
            if (existing is not null)
            {
                if (input.Status == FinanceTransactionStatus.Cleared &&
                    existing.Status == FinanceTransactionStatus.Pending)
                {
                    existing.Status = FinanceTransactionStatus.Cleared;
                    existing.UpdatedAt = DateTime.UtcNow;
                    transaction = existing;
                }
                else
                {
                    return Problem.Conflict("A transaction for this subscription due date already exists.");
                }
            }
            else
            {
                transaction = new FinanceTransaction
                {
                    AccountId = subscription.AccountId.Value,
                    Kind = FinanceTransactionKind.Expense,
                    Status = input.Status,
                    OccurredOn = subscription.NextDueOn.Date,
                    Payee = subscription.Provider ?? subscription.Name,
                    Category = subscription.Category,
                    Amount = subscription.Amount,
                    Description = $"Generated from subscription: {subscription.Name}",
                    Notes = subscription.Notes,
                    TagsCsv = tag,
                    RecurrenceKey = tag,
                };
                db.FinanceTransactions.Add(transaction);
            }

            if (input.AdvanceNextDueOn || input.Status == FinanceTransactionStatus.Cleared)
            {
                subscription.NextDueOn = SubscriptionSchedule.AdvanceDueDate(subscription);
                subscription.UpdatedAt = DateTime.UtcNow;
            }

            // generate-transaction writes a FinanceTransaction (new or status-updated),
            // bumps Subscription.NextDueOn, and then recomputes balances. Wrap so a
            // crash can't leave a transaction inserted but the subscription's
            // NextDueOn not advanced (or vice versa).
            try { await ledger.SaveAndRecalculateBalancesAsync(ct); }
            catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.Sqlite.SqliteException sqlite &&
                sqlite.SqliteErrorCode == 19 && sqlite.Message.Contains("RecurrenceKey", StringComparison.Ordinal))
            {
                return Problem.Conflict("A transaction for this subscription due date already exists.");
            }

            await LoadTransactionRefs(db, transaction);
            await db.Entry(subscription).Reference(s => s.Account).LoadAsync(ct);
            return Results.Ok(new SubscriptionGenerateTransactionResult(
                MapTransaction(transaction),
                MapSubscription(subscription)));
        }).Produces<SubscriptionGenerateTransactionResult>();
    }

    static void ApplySubscription(Subscription subscription, SubscriptionInput input)
    {
        subscription.Name = input.Name.Trim();
        subscription.Category = string.IsNullOrWhiteSpace(input.Category) ? "Subscriptions" : input.Category.Trim();
        subscription.Provider = Clean(input.Provider);
        subscription.AccountId = input.AccountId;
        subscription.Amount = Math.Abs(input.Amount);
        subscription.Currency = Clean(input.Currency)?.ToUpperInvariant() ?? "CHF";
        // Prefer the semantic Unit+Count when the client sends them. Old clients still
        // send only BillingIntervalDays — treat that as N days. Either way, we keep
        // BillingIntervalDays in sync so legacy code paths still get a sensible value.
        var (unit, count) = ResolveInterval(input);
        subscription.BillingIntervalUnit = unit;
        subscription.BillingIntervalCount = Math.Max(1, count);
        subscription.BillingIntervalDays = SubscriptionSchedule.BillingPeriodInDays(unit, subscription.BillingIntervalCount);
        subscription.StartedOn = input.StartedOn.Date;
        subscription.NextDueOn = input.NextDueOn.Date;
        subscription.AutoRenew = input.AutoRenew;
        subscription.Status = input.Status;
        subscription.Notes = Clean(input.Notes);
    }

    static (BillingIntervalUnit Unit, int Count) ResolveInterval(SubscriptionInput input)
    {
        if (input.BillingIntervalUnit.HasValue)
            return (input.BillingIntervalUnit.Value, input.BillingIntervalCount ?? 1);
        var days = input.BillingIntervalDays ?? 30;
        return (BillingIntervalUnit.Day, Math.Max(1, days));
    }

    static async Task<IResult?> ValidateSubscription(SubscriptionInput input, AppDbContext db)
    {
        var basic = Validate.FirstFailure(
            Validate.Required(input.Name, "Subscription name"),
            Validate.Positive(input.Amount, "Amount"));
        if (basic is not null) return basic;
        if (input.AccountId is { } accountId)
            return await Validate.FinanceAccountExists(db, accountId);
        return null;
    }
}
