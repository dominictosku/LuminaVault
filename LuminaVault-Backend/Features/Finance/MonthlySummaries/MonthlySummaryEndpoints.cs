using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

internal static class MonthlySummaryEndpoints
{
    public static void Map(IEndpointRouteBuilder app)
    {
        var monthlySummaries = app.MapGroup("/api/finance/monthly-summaries").RequireAuthorization().WithTags("Finance");

        monthlySummaries.MapGet("/", async (AppDbContext db, AccountBalanceLedger ledger, int? accountId, DateTime? from, DateTime? to, CancellationToken ct) =>
        {
            var query = db.MonthlyAccountSummaries.AsNoTracking().Include(s => s.Account).AsQueryable();
            if (accountId.HasValue) query = query.Where(s => s.AccountId == accountId.Value);
            if (from.HasValue) query = query.Where(s => s.Month >= MonthStart(from.Value));
            if (to.HasValue) query = query.Where(s => s.Month <= MonthStart(to.Value));

            var result = await query
                .OrderByDescending(s => s.Month)
                .ThenBy(s => s.Account!.Name)
                .Take(500)
                .ToListAsync(ct);
            var expected = await ledger.ExpectedClosingBalancesAsync(result, ct);
            return TypedResults.Ok(result.Select(s => MapMonthlySummary(s, expected.GetValueOrDefault(s.Id))).ToArray());
        });

        monthlySummaries.MapPost("/", async ([FromBody] MonthlyAccountSummaryInput input, AppDbContext db, AccountBalanceLedger ledger, CancellationToken ct) =>
        {
            var validation = await ValidateMonthlySummary(input, db);
            if (validation is not null) return validation;

            var month = MonthStart(input.Month);
            if (await db.MonthlyAccountSummaries.AnyAsync(s => s.AccountId == input.AccountId && s.Month == month, ct))
                return Problem.Conflict("This account already has a summary for that month.");

            var monthlySummary = new MonthlyAccountSummary();
            ApplyMonthlySummary(monthlySummary, input);
            db.MonthlyAccountSummaries.Add(monthlySummary);
            await ledger.SaveAndRecalculateBalancesAsync(ct);

            await db.Entry(monthlySummary).Reference(s => s.Account).LoadAsync(ct);
            var expected = await ledger.ExpectedBalanceAtAsync(monthlySummary.AccountId, MonthEnd(monthlySummary.Month), ct);
            return Results.Created($"/api/finance/monthly-summaries/{monthlySummary.Id}", MapMonthlySummary(monthlySummary, expected));
        }).Produces<MonthlyAccountSummaryDto>(StatusCodes.Status201Created);

        monthlySummaries.MapPut("/{id:int}", async (int id, [FromBody] MonthlyAccountSummaryInput input, AppDbContext db, AccountBalanceLedger ledger, CancellationToken ct) =>
        {
            var monthlySummary = await db.MonthlyAccountSummaries
                .Include(s => s.Account)
                .FirstOrDefaultAsync(s => s.Id == id, ct);
            if (monthlySummary is null) return Problem.NotFound();
            var validation = await ValidateMonthlySummary(input, db);
            if (validation is not null) return validation;

            var month = MonthStart(input.Month);
            if (await db.MonthlyAccountSummaries.AnyAsync(s =>
                s.Id != id && s.AccountId == input.AccountId && s.Month == month, ct))
            {
                return Problem.Conflict("This account already has a summary for that month.");
            }

            ApplyMonthlySummary(monthlySummary, input);
            monthlySummary.UpdatedAt = DateTime.UtcNow;
            await ledger.SaveAndRecalculateBalancesAsync(ct);

            await db.Entry(monthlySummary).Reference(s => s.Account).LoadAsync(ct);
            var expected = await ledger.ExpectedBalanceAtAsync(monthlySummary.AccountId, MonthEnd(monthlySummary.Month), ct);
            return Results.Ok(MapMonthlySummary(monthlySummary, expected));
        }).Produces<MonthlyAccountSummaryDto>();

        monthlySummaries.MapDelete("/{id:int}", async (int id, AppDbContext db, AccountBalanceLedger ledger, CancellationToken ct) =>
        {
            var monthlySummary = await db.MonthlyAccountSummaries.FindAsync([id], ct);
            if (monthlySummary is null) return Problem.NotFound();
            db.MonthlyAccountSummaries.Remove(monthlySummary);
            await ledger.SaveAndRecalculateBalancesAsync(ct);

            return Results.NoContent();
        });

        monthlySummaries.MapPost("/{id:int}/reconcile", async (int id, [FromBody] MonthlyReconciliationInput input, AppDbContext db, AccountBalanceLedger ledger, CancellationToken ct) =>
        {
            var monthlySummary = await db.MonthlyAccountSummaries
                .Include(s => s.Account)
                .FirstOrDefaultAsync(s => s.Id == id, ct);
            if (monthlySummary is null) return Problem.NotFound();
            if (input.IsReconciled && monthlySummary.ClosingBalance is null)
                return Problem.BadRequest("Add a closing balance before reconciling this month.");

            var endOfMonth = MonthEnd(monthlySummary.Month);
            var expected = await ledger.ExpectedBalanceAtAsync(monthlySummary.AccountId, endOfMonth, ct);
            monthlySummary.IsReconciled = input.IsReconciled;
            monthlySummary.ReconciledAt = input.IsReconciled ? DateTime.UtcNow : null;
            monthlySummary.ReconciliationNotes = Clean(input.Notes);
            monthlySummary.UpdatedAt = DateTime.UtcNow;

            var snapshot = await db.AccountBalanceSnapshots
                .FirstOrDefaultAsync(s => s.AccountId == monthlySummary.AccountId && s.SnapshotDate == endOfMonth, ct);
            if (input.IsReconciled && monthlySummary.ClosingBalance.HasValue)
            {
                if (snapshot is null)
                {
                    snapshot = new AccountBalanceSnapshot { AccountId = monthlySummary.AccountId, SnapshotDate = endOfMonth };
                    db.AccountBalanceSnapshots.Add(snapshot);
                }
                snapshot.ActualBalance = monthlySummary.ClosingBalance.Value;
                snapshot.ExpectedBalance = expected;
                snapshot.Difference = monthlySummary.ClosingBalance.Value - expected;
                snapshot.IsReconciled = true;
                snapshot.Notes = Clean(input.Notes) ?? $"Reconciled {monthlySummary.Month:yyyy-MM}";
                snapshot.UpdatedAt = DateTime.UtcNow;
            }
            else if (!input.IsReconciled && snapshot is not null)
            {
                snapshot.IsReconciled = false;
                snapshot.Notes = Clean(input.Notes) ?? snapshot.Notes;
                snapshot.UpdatedAt = DateTime.UtcNow;
            }

            // Reconcile is a multi-step write: it updates the summary, creates/updates a
            // balance snapshot, and then recomputes account balances. Wrap so a crash
            // between any two of these can't leave the books inconsistent.
            await ledger.SaveAndRecalculateBalancesAsync(ct);

            var refreshedExpected = await ledger.ExpectedBalanceAtAsync(monthlySummary.AccountId, endOfMonth, ct);
            return Results.Ok(MapMonthlySummary(monthlySummary, refreshedExpected));
        }).Produces<MonthlyAccountSummaryDto>();
    }

    static void ApplyMonthlySummary(MonthlyAccountSummary monthlySummary, MonthlyAccountSummaryInput input)
    {
        monthlySummary.AccountId = input.AccountId;
        monthlySummary.Month = MonthStart(input.Month);
        monthlySummary.Income = Math.Abs(input.Income);
        monthlySummary.Expenses = Math.Abs(input.Expenses);
        monthlySummary.OpeningBalance = input.OpeningBalance;
        monthlySummary.ClosingBalance = input.ClosingBalance;
        monthlySummary.Notes = Clean(input.Notes);
    }

    static async Task<IResult?> ValidateMonthlySummary(MonthlyAccountSummaryInput input, AppDbContext db) =>
        Validate.FirstFailure(
            await Validate.FinanceAccountExists(db, input.AccountId),
            Validate.NonNegative(input.Income, "Income"),
            Validate.NonNegative(input.Expenses, "Expenses"));
}
