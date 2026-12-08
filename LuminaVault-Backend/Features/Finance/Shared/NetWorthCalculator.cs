using LuminaVault.Domain;

namespace LuminaVault.Endpoints;

internal readonly record struct NetWorthTotals(
    decimal AccountNetWorth,
    decimal HoldingsMarketValue,
    decimal HoldingsCostBasis,
    decimal InventoryValue)
{
    public decimal NetWorth => AccountNetWorth + HoldingsMarketValue + InventoryValue;
    public decimal HoldingsUnrealizedPnL => HoldingsMarketValue - HoldingsCostBasis;
}

/// Shared net-worth calculation across /summary, /statistics, and NetWorthSnapshotService
/// so every surface agrees on how accounts, holdings, and inventory combine.
internal static class NetWorthCalculator
{
    public static NetWorthTotals Compute(
        IEnumerable<FinanceAccount> activeAccounts,
        IEnumerable<Holding> holdings,
        decimal inventoryValue,
        IReadOnlyDictionary<string, decimal> rates)
    {
        var accountNetWorth = activeAccounts.Sum(a =>
            CurrencyConversion.ToBase(a.Balance, a.Currency, rates));

        var holdingsMarketValue = 0m;
        var holdingsCostBasis = 0m;
        foreach (var h in holdings)
        {
            var currency = h.Account?.Currency;
            var marketRaw = h.LastPrice.HasValue ? h.Quantity * h.LastPrice.Value : h.Quantity * h.AverageCost;
            holdingsMarketValue += CurrencyConversion.ToBase(marketRaw, currency, rates);
            holdingsCostBasis += CurrencyConversion.ToBase(h.Quantity * h.AverageCost, currency, rates);
        }

        return new NetWorthTotals(accountNetWorth, holdingsMarketValue, holdingsCostBasis, inventoryValue);
    }
}
