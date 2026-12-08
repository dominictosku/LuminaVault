using LuminaVault.Domain;

namespace LuminaVault.Endpoints;

internal readonly record struct HoldingLedgerState(
    decimal Quantity,
    decimal AverageCost,
    decimal RealizedPnL,
    decimal Dividends,
    decimal Fees)
{
    public HoldingPerformance ToPerformance() =>
        new(Math.Round(RealizedPnL, 2), Math.Round(Dividends, 2), Math.Round(Fees, 2));
}

/// Pure, single-source-of-truth trade replay engine for average-cost holdings,
/// realized P&L, dividends, and fees. Used by RecalculateHoldings, HoldingEndpoints
/// analytics/performance, and TaxExportEndpoints year-end snapshots.
internal static class HoldingsLedger
{
    public static HoldingLedgerState Replay(IEnumerable<FinanceTransaction> orderedTrades)
    {
        decimal qty = 0m;
        decimal avgCost = 0m;
        decimal realizedPnL = 0m;
        decimal dividends = 0m;
        decimal fees = 0m;

        foreach (var t in orderedTrades)
        {
            var quantity = t.Quantity ?? 0m;
            var price = t.PricePerUnit ?? (quantity > 0 ? t.Amount / quantity : 0m);

            switch (t.Kind)
            {
                case FinanceTransactionKind.Buy when quantity > 0:
                {
                    var newQty = qty + quantity;
                    avgCost = newQty > 0 ? (qty * avgCost + quantity * price) / newQty : 0m;
                    qty = newQty;
                    break;
                }
                case FinanceTransactionKind.Sell when quantity > 0:
                {
                    var sold = qty > 0 ? Math.Min(quantity, qty) : quantity;
                    realizedPnL += sold * (price - avgCost);
                    qty -= quantity;
                    if (qty <= 0)
                    {
                        qty = 0m;
                        avgCost = 0m;
                    }
                    break;
                }
                case FinanceTransactionKind.Dividend:
                    dividends += t.Amount;
                    break;
                case FinanceTransactionKind.Fee:
                    fees += t.Amount;
                    break;
            }
        }

        return new HoldingLedgerState(qty, avgCost, realizedPnL, dividends, fees);
    }
}
