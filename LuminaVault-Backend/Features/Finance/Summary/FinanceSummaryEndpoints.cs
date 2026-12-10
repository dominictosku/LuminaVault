namespace LuminaVault.Endpoints;

/// Thin HTTP adapter for `/api/finance/summary` and `/api/finance/statistics`.
/// Query and aggregation logic lives in `FinanceSummaryService`.
internal static class FinanceSummaryEndpoints
{
    public static void Map(IEndpointRouteBuilder app)
    {
        var summary = app.MapGroup("/api/finance").RequireAuthorization().WithTags("Finance");

        summary.MapGet("/summary", async (FinanceSummaryService service, CancellationToken ct) =>
            TypedResults.Ok(await service.GetSummaryAsync(ct)));

        summary.MapGet("/statistics", async (FinanceSummaryService service, CancellationToken ct) =>
            TypedResults.Ok(await service.GetStatisticsAsync(ct)));
    }
}
