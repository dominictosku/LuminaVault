using LuminaVault.Domain;
using LuminaVault.Endpoints;

namespace LuminaVault.Tests;

/// Fast pure-domain unit tests for the services extracted out of FinanceHelpers
/// and BankCsvEndpoints — no WebApplicationFactory or SQLite required.
public class FinanceDomainServiceTests
{
    [Fact]
    public void AccountBalanceLedger_ComputeBalanceAt_honors_snapshots_summaries_and_transfers()
    {
        var account = new FinanceAccount { Id = 1, StartingBalance = 1000m };
        var snapshots = new[]
        {
            new AccountBalanceSnapshot
            {
                AccountId = 1,
                SnapshotDate = new DateTime(2026, 1, 15),
                ActualBalance = 2000m,
                IsReconciled = true,
            },
        };
        var summaries = new[]
        {
            // Superseded by Jan 15 snapshot? No, Jan 1 <= Jan 15, so excluded.
            new MonthlyAccountSummary { AccountId = 1, Month = new DateTime(2026, 1, 1), Income = 500m, Expenses = 100m },
            // February summary covers Feb transactions (+300 net).
            new MonthlyAccountSummary { AccountId = 1, Month = new DateTime(2026, 2, 1), Income = 800m, Expenses = 500m },
        };
        var tx = new[]
        {
            // Before snapshot → ignored
            new AccountBalanceLedger.BalanceTxRow(1, null, FinanceTransactionKind.Expense, new DateTime(2026, 1, 10), 999m),
            // After snapshot in Jan (no active summary for Jan) → -150
            new AccountBalanceLedger.BalanceTxRow(1, null, FinanceTransactionKind.Expense, new DateTime(2026, 1, 20), 150m),
            // In Feb (suppressed by Feb summary) → ignored
            new AccountBalanceLedger.BalanceTxRow(1, null, FinanceTransactionKind.Expense, new DateTime(2026, 2, 14), 777m),
            // Incoming transfer in March → +400
            new AccountBalanceLedger.BalanceTxRow(2, 1, FinanceTransactionKind.Transfer, new DateTime(2026, 3, 5), 400m),
            // After targetDate → ignored
            new AccountBalanceLedger.BalanceTxRow(1, null, FinanceTransactionKind.Income, new DateTime(2026, 4, 1), 5000m),
        };

        var balance = AccountBalanceLedger.ComputeBalanceAt(
            account,
            new DateTime(2026, 3, 31),
            snapshots,
            summaries,
            tx);

        // 2000 (snapshot) - 150 (Jan tx) + 300 (Feb summary) + 400 (Mar incoming transfer) = 2550
        Assert.Equal(2550m, balance);
    }

    [Theory]
    [InlineData(120, BillingIntervalUnit.Year, 1, 10.00)]
    [InlineData(30, BillingIntervalUnit.Month, 3, 10.00)]
    [InlineData(10, BillingIntervalUnit.Week, 1, 43.33)]
    public void SubscriptionSchedule_ToMonthlyAmount_handles_calendar_and_day_week_units(
        decimal amount, BillingIntervalUnit unit, int count, decimal expected)
    {
        Assert.Equal(expected, SubscriptionSchedule.ToMonthlyAmount(amount, unit, count));
    }

    [Fact]
    public void SubscriptionSchedule_AdvanceDueDate_rides_calendar_months_and_leap_years()
    {
        Assert.Equal(new DateTime(2025, 2, 28),
            SubscriptionSchedule.AdvanceDueDate(new DateTime(2024, 2, 29), BillingIntervalUnit.Year, 1));
        Assert.Equal(new DateTime(2026, 4, 15),
            SubscriptionSchedule.AdvanceDueDate(new DateTime(2026, 1, 15), BillingIntervalUnit.Month, 3));
    }

    [Theory]
    [InlineData("CHF 1'250.50", true, 1250.50)]
    [InlineData("(45.20)", true, -45.20)]
    [InlineData("1.234,56 EUR", true, 1234.56)]
    [InlineData("1,200", true, 1200)]
    [InlineData("12,50", true, 12.50)]
    [InlineData("0,125", true, 0.125)]
    [InlineData("not-a-number", false, 0)]
    public void BankCsvImportService_TryParseMoney_parses_swiss_eu_and_us_formats(
        string raw, bool expectedOk, decimal expectedAmount)
    {
        var ok = BankCsvImportService.TryParseMoney(raw, out var actual);
        Assert.Equal(expectedOk, ok);
        if (expectedOk) Assert.Equal(expectedAmount, actual);
    }

    [Fact]
    public void BankCsvImportService_SuggestColumns_matches_german_and_english_bank_headers()
    {
        var suggested = BankCsvImportService.SuggestColumns(
            ["Buchungsdatum", "Gegenpartei", "Belastung", "Gutschrift", "Verwendungszweck"]);

        Assert.Equal("Buchungsdatum", suggested["Date"]);
        Assert.Equal("Gegenpartei", suggested["Payee"]);
        Assert.Equal("Belastung", suggested["Debit"]);
        Assert.Equal("Gutschrift", suggested["Credit"]);
        Assert.Equal("Verwendungszweck", suggested["Description"]);
    }
}
