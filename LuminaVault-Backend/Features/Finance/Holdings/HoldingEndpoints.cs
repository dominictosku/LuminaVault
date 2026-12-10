using LuminaVault.Data;
using LuminaVault.Pricing;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

internal static class HoldingEndpoints
{
    public static void Map(IEndpointRouteBuilder app)
    {
        var holdings = app.MapGroup("/api/finance/holdings").RequireAuthorization().WithTags("Finance");

        holdings.MapGet("/", async (AppDbContext db, int? accountId, CancellationToken ct) =>
        {
            var query = db.Holdings.AsNoTracking().Include(h => h.Account).AsQueryable();
            if (accountId.HasValue) query = query.Where(h => h.AccountId == accountId.Value);
            var result = await query
                .OrderBy(h => h.Account!.Name)
                .ThenBy(h => h.Symbol)
                .ToListAsync(ct);
            var performance = await ComputePerformance(db, accountId, ct);
            return TypedResults.Ok(result.Select(h => MapHolding(
                h,
                performance.GetValueOrDefault(PerformanceKey(h.AccountId, h.Symbol)))).ToArray());
        });

        holdings.MapGet("/analytics", async (AppDbContext db, int? accountId, CancellationToken ct) =>
        {
            var query = db.Holdings.AsNoTracking().Include(h => h.Account).AsQueryable();
            if (accountId.HasValue) query = query.Where(h => h.AccountId == accountId.Value);
            var holdingsResult = await query
                .OrderBy(h => h.Account!.Name)
                .ThenBy(h => h.Symbol)
                .ToListAsync(ct);
            var rates = await CurrencyConversion.LoadRates(db, ct);
            var performance = await ComputePerformance(db, accountId, ct);

            var rows = holdingsResult.Select(h =>
            {
                var dto = MapHolding(h, performance.GetValueOrDefault(PerformanceKey(h.AccountId, h.Symbol)));
                var marketValue = dto.MarketValue ?? dto.CostBasis;
                var marketValueBase = CurrencyConversion.ToBase(marketValue, dto.Currency, rates);
                var costBasisBase = CurrencyConversion.ToBase(dto.CostBasis, dto.Currency, rates);
                var realizedBase = CurrencyConversion.ToBase(dto.RealizedPnL, dto.Currency, rates);
                var dividendsBase = CurrencyConversion.ToBase(dto.Dividends, dto.Currency, rates);
                var feesBase = CurrencyConversion.ToBase(dto.Fees, dto.Currency, rates);
                var totalReturnBase = CurrencyConversion.ToBase(dto.TotalReturn, dto.Currency, rates);
                return new
                {
                    dto.Id,
                    dto.Symbol,
                    dto.Name,
                    AccountName = dto.AccountName ?? "Unknown account",
                    MarketValue = Math.Round(marketValueBase, 2),
                    CostBasis = Math.Round(costBasisBase, 2),
                    UnrealizedPnL = Math.Round(marketValueBase - costBasisBase, 2),
                    RealizedPnL = Math.Round(realizedBase, 2),
                    Dividends = Math.Round(dividendsBase, 2),
                    Fees = Math.Round(feesBase, 2),
                    TotalReturn = Math.Round(totalReturnBase, 2),
                };
            }).ToList();

            var totalMarketValue = rows.Sum(r => r.MarketValue);
            var totalCostBasis = rows.Sum(r => r.CostBasis);
            var totalReturn = rows.Sum(r => r.TotalReturn);
            var allocationByAccount = rows
                .GroupBy(r => r.AccountName)
                .Select(g => Allocation(
                    g.Key,
                    g.Sum(r => r.MarketValue),
                    g.Sum(r => r.CostBasis),
                    g.Sum(r => r.TotalReturn),
                    totalMarketValue))
                .OrderByDescending(r => r.MarketValue)
                .ToArray();
            var allocationBySymbol = rows
                .GroupBy(r => r.Symbol)
                .Select(g => Allocation(
                    g.Key,
                    g.Sum(r => r.MarketValue),
                    g.Sum(r => r.CostBasis),
                    g.Sum(r => r.TotalReturn),
                    totalMarketValue))
                .OrderByDescending(r => r.MarketValue)
                .Take(10)
                .ToArray();
            var performers = rows
                .Select(r => new HoldingPerformerDto(
                    r.Id,
                    r.Symbol,
                    r.Name,
                    r.AccountName,
                    r.MarketValue,
                    r.CostBasis,
                    r.UnrealizedPnL,
                    r.TotalReturn,
                    r.CostBasis <= 0 ? null : Math.Round(r.TotalReturn / r.CostBasis * 100m, 2)))
                .ToList();

            return TypedResults.Ok(new HoldingAnalyticsDto(
                DateTime.UtcNow,
                CurrencyConversion.BaseCurrency,
                new HoldingAnalyticsTotals(
                    Math.Round(totalMarketValue, 2),
                    Math.Round(totalCostBasis, 2),
                    Math.Round(rows.Sum(r => r.UnrealizedPnL), 2),
                    Math.Round(rows.Sum(r => r.RealizedPnL), 2),
                    Math.Round(rows.Sum(r => r.Dividends), 2),
                    Math.Round(rows.Sum(r => r.Fees), 2),
                    Math.Round(totalReturn, 2),
                    totalCostBasis <= 0 ? null : Math.Round(totalReturn / totalCostBasis * 100m, 2),
                    rows.Count),
                allocationByAccount,
                allocationBySymbol,
                performers.OrderByDescending(r => r.TotalReturn).Take(5).ToArray(),
                performers.OrderBy(r => r.TotalReturn).Take(5).ToArray()));
        });

        holdings.MapPut("/{id:int}", async (int id, [FromBody] HoldingPriceInput input, AppDbContext db) =>
        {
            if (input.LastPrice is < 0m)
                return LuminaVault.Validation.Problem.BadRequest("Last price cannot be negative.");
            var holding = await db.Holdings.Include(h => h.Account).FirstOrDefaultAsync(h => h.Id == id);
            if (holding is null) return Problem.NotFound();
            holding.LastPrice = input.LastPrice;
            holding.LastPriceAt = input.LastPrice.HasValue ? DateTime.UtcNow : null;
            holding.Name = Clean(input.Name);
            holding.ProviderId = Clean(input.ProviderId);
            holding.Notes = Clean(input.Notes);
            holding.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            var performance = await ComputePerformance(db, holding.AccountId);
            return Results.Ok(MapHolding(holding, performance.GetValueOrDefault(PerformanceKey(holding.AccountId, holding.Symbol))));
        }).Produces<HoldingDto>();

        holdings.MapPost("/refresh-prices", async (
            PriceProviderService priceService,
            AppDbContext db,
            int? accountId,
            CancellationToken ct) =>
        {
            var result = await priceService.RefreshAsync(db, accountId, ct);
            return TypedResults.Ok(result);
        })
        .RequireRateLimiting("price-refresh");

        // The /price-providers route lives outside the /holdings group but is conceptually
        // a holdings-feature concern (which providers are configured, which assets they cover).
        app.MapGet("/api/finance/price-providers", (PriceProviderService priceService) =>
            TypedResults.Ok(priceService.GetStatuses()))
            .RequireAuthorization()
            .WithTags("Finance");

        holdings.MapDelete("/{id:int}", async (int id, AppDbContext db) =>
        {
            var holding = await db.Holdings.FindAsync(id);
            if (holding is null) return Problem.NotFound();
            db.Holdings.Remove(holding);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        holdings.MapPost("/recompute", async (AppDbContext db, HoldingsProjectionService holdingsProjection, CancellationToken ct) =>
        {
            var accountIds = await db.FinanceAccounts.Select(a => a.Id).ToListAsync(ct);
            foreach (var accountId in accountIds)
                await holdingsProjection.RecalculateHoldingsAsync(accountId, ct);
            return Results.NoContent();
        });
    }

    private static async Task<Dictionary<string, HoldingPerformance>> ComputePerformance(
        AppDbContext db,
        int? accountId,
        CancellationToken ct = default)
    {
        var query = db.FinanceTransactions
            .AsNoTracking()
            .Where(t => t.Status != LuminaVault.Domain.FinanceTransactionStatus.Pending)
            .Where(t => t.Symbol != null && t.Symbol != "")
            .Where(t => t.Kind == LuminaVault.Domain.FinanceTransactionKind.Buy ||
                        t.Kind == LuminaVault.Domain.FinanceTransactionKind.Sell ||
                        t.Kind == LuminaVault.Domain.FinanceTransactionKind.Dividend ||
                        t.Kind == LuminaVault.Domain.FinanceTransactionKind.Fee);
        if (accountId.HasValue) query = query.Where(t => t.AccountId == accountId.Value);

        var transactions = await query
            .OrderBy(t => t.OccurredOn)
            .ThenBy(t => t.Id)
            .ToListAsync(ct);
        var result = new Dictionary<string, HoldingPerformance>(StringComparer.OrdinalIgnoreCase);
        foreach (var group in transactions.GroupBy(t => PerformanceKey(t.AccountId, t.Symbol!)))
        {
            result[group.Key] = HoldingsLedger.Replay(group).ToPerformance();
        }

        return result;
    }

    private static string PerformanceKey(int accountId, string symbol) =>
        $"{accountId}:{symbol.Trim().ToUpperInvariant()}";

    private static HoldingAllocationDto Allocation(
        string name,
        decimal marketValue,
        decimal costBasis,
        decimal totalReturn,
        decimal totalMarketValue) =>
        new(
            name,
            Math.Round(marketValue, 2),
            Math.Round(costBasis, 2),
            Math.Round(totalReturn, 2),
            totalMarketValue <= 0 ? 0 : Math.Round(marketValue / totalMarketValue * 100m, 2));
}
