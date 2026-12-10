using LuminaVault.Domain;
using Microsoft.AspNetCore.Mvc;

namespace LuminaVault.Endpoints;

/// Thin HTTP adapter for `/api/finance/transactions`.
/// Query, validation, recalculation, and bulk-mutation logic lives in `TransactionService`.
internal static class TransactionEndpoints
{
    public static void Map(IEndpointRouteBuilder app)
    {
        var transactions = app.MapGroup("/api/finance/transactions").RequireAuthorization().WithTags("Finance");

        transactions.MapGet("/", async (
            TransactionService service, string? q, int? accountId, string? category,
            FinanceTransactionKind? kind, DateTime? from, DateTime? to,
            string? cursor, int? pageSize, CancellationToken ct) =>
            TypedResults.Ok(await service.ListAsync(
                new TransactionQuery(q, accountId, category, kind, from, to, cursor, pageSize), ct)));

        transactions.MapPost("/", async (
            [FromBody] FinanceTransactionInput input,
            TransactionService service,
            CancellationToken ct) =>
        {
            var (created, error) = await service.CreateAsync(input, ct);
            return error ?? Results.Created($"/api/finance/transactions/{created!.Id}", created);
        }).Produces<FinanceTransactionDto>(StatusCodes.Status201Created);

        transactions.MapPut("/{id:int}", async (
            int id,
            [FromBody] FinanceTransactionInput input,
            TransactionService service,
            CancellationToken ct) =>
        {
            var (updated, error, notFound) = await service.UpdateAsync(id, input, ct);
            if (notFound) return Problem.NotFound();
            return error ?? Results.Ok(updated);
        }).Produces<FinanceTransactionDto>();

        transactions.MapDelete("/{id:int}", async (int id, TransactionService service, CancellationToken ct) =>
            await service.DeleteAsync(id, ct) ? Results.NoContent() : Problem.NotFound());

        transactions.MapPost("/bulk", async (
            [FromBody] BulkTransactionInput input,
            TransactionService service,
            CancellationToken ct) =>
        {
            var (result, error) = await service.BulkAsync(input, ct);
            return error ?? Results.Ok(result);
        }).Produces<BulkTransactionResultDto>();
    }
}
