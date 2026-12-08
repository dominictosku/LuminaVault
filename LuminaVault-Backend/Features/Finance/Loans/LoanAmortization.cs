using LuminaVault.Domain;

namespace LuminaVault.Endpoints;

/// Pure, dependency-free amortisation: takes a Loan, returns its payment schedule
/// and the summary totals. Lives outside the endpoint so tests can call it directly
/// and the schedule UI shows the same numbers the persisted loan reports.
internal static class LoanAmortization
{
    public record ScheduleRow(
        int PaymentNumber,
        DateTime PaymentDate,
        decimal Payment,
        decimal Principal,
        decimal Interest,
        decimal ExtraPrincipal,
        decimal Balance);

    public record Schedule(
        decimal MonthlyPayment,
        decimal TotalPayments,
        decimal TotalInterest,
        decimal TotalPrincipal,
        int PaymentsMade,
        DateTime PayoffDate,
        decimal CurrentBalance,
        decimal NextPaymentDue,
        DateTime? NextPaymentDate,
        ScheduleRow[] Rows);

    public static Schedule Build(Loan loan, DateTime asOf)
    {
        var principal = loan.Principal;
        var termMonths = Math.Max(1, loan.TermMonths);
        var monthlyRate = loan.AnnualInterestRate <= 0
            ? 0m
            : loan.AnnualInterestRate / 100m / 12m;
        var basePayment = MonthlyPayment(principal, monthlyRate, termMonths);
        var extra = Math.Max(0m, loan.ExtraMonthlyPayment);

        var rows = new List<ScheduleRow>(termMonths);
        var balance = principal;
        var totalInterest = 0m;
        var totalPrincipal = 0m;
        var totalPayments = 0m;
        var date = loan.StartDate.Date;
        // Hard cap so a 0% / extra-payment combo can't loop forever (it won't, but be safe).
        for (var i = 1; i <= termMonths * 2 && balance > 0.005m; i++)
        {
            date = i == 1 ? FirstPaymentDate(loan.StartDate) : date.AddMonths(1);
            var interest = Math.Round(balance * monthlyRate, 2, MidpointRounding.AwayFromZero);
            var principalPortion = Math.Round(basePayment - interest, 2, MidpointRounding.AwayFromZero);
            var extraPortion = extra;
            // Final payment: credit regular principal first, then any extra principal up to the remaining balance.
            if (principalPortion < 0m) principalPortion = 0m;
            if (principalPortion >= balance)
            {
                principalPortion = balance;
                extraPortion = 0m;
            }
            else if (principalPortion + extraPortion > balance)
            {
                extraPortion = balance - principalPortion;
            }
            var payment = principalPortion + interest + extraPortion;
            balance = Math.Round(balance - principalPortion - extraPortion, 2, MidpointRounding.AwayFromZero);
            if (balance < 0.005m) balance = 0m;
            rows.Add(new ScheduleRow(i, date, payment, principalPortion, interest, extraPortion, balance));
            totalInterest += interest;
            totalPrincipal += principalPortion + extraPortion;
            totalPayments += payment;
        }

        var paymentsMade = rows.Count(r => r.PaymentDate.Date <= asOf.Date);
        var currentBalance = paymentsMade > 0 ? rows[paymentsMade - 1].Balance : principal;
        var nextRow = rows.Skip(paymentsMade).FirstOrDefault();
        var payoffDate = rows.Count > 0 ? rows[^1].PaymentDate : loan.StartDate;

        return new Schedule(
            MonthlyPayment: basePayment + extra,
            TotalPayments: totalPayments,
            TotalInterest: totalInterest,
            TotalPrincipal: totalPrincipal,
            PaymentsMade: paymentsMade,
            PayoffDate: payoffDate,
            CurrentBalance: currentBalance,
            NextPaymentDue: nextRow?.Payment ?? 0m,
            NextPaymentDate: nextRow?.PaymentDate,
            Rows: rows.ToArray());
    }

    /// Standard amortisation formula: P · r / (1 - (1+r)^(-n)).
    /// Using the negative-exponent form avoids decimal overflow for large terms/rates
    /// since (1+r)^(-n) always stays in (0, 1). At 0% interest this collapses to P/n.
    public static decimal MonthlyPayment(decimal principal, decimal monthlyRate, int termMonths)
    {
        if (termMonths <= 0) return principal;
        if (monthlyRate <= 0m) return Math.Round(principal / termMonths, 2, MidpointRounding.AwayFromZero);
        var r = (double)monthlyRate;
        var discount = Math.Pow(1.0 + r, -termMonths);
        var denominator = 1.0 - discount;
        if (denominator <= 0.0 || double.IsNaN(denominator) || double.IsInfinity(denominator))
            return Math.Round(principal * monthlyRate, 2, MidpointRounding.AwayFromZero);
        var payment = (decimal)((double)principal * r / denominator);
        return Math.Round(payment, 2, MidpointRounding.AwayFromZero);
    }

    /// First payment is conventionally one period after origination. Stay on the same
    /// day-of-month; if the next month is shorter, .AddMonths clamps to the last day.
    static DateTime FirstPaymentDate(DateTime startDate) => startDate.Date.AddMonths(1);
}
