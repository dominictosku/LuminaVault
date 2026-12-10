using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.FinanceHelpers;
using static LuminaVault.Endpoints.FinanceMappers;

namespace LuminaVault.Endpoints;

public record TransactionPageDto(FinanceTransactionDto[] Items, string? NextCursor);

public record BulkTransactionInput(
    int[] Ids,
    string Operation,
    string? Category,
    FinanceTransactionStatus? Status);

public record BulkTransactionResultDto(int Matched, int Updated);

public sealed record TransactionQuery(
    string? Search,
    int? AccountId,
    string? Category,
    FinanceTransactionKind? Kind,
    DateTime? From,
    DateTime? To,
    string? Cursor,
    int? PageSize);

/// Scoped vertical-slice service for finance transactions (cursor-paged reads,
/// validation, rule auto-categorization, balance/holdings recalculation, and bulk mutations).
public sealed class TransactionService
{
    private readonly AppDbContext _db;
    private readonly AccountBalanceLedger _ledger;
    private readonly HoldingsProjectionService _holdings;

    public TransactionService(
        AppDbContext db,
        AccountBalanceLedger ledger,
        HoldingsProjectionService holdings)
    {
        _db = db;
        _ledger = ledger;
        _holdings = holdings;
    }

    public async Task<TransactionPageDto> ListAsync(TransactionQuery filter, CancellationToken ct = default)
    {
        var query = _db.FinanceTransactions
            .AsNoTracking()
            .Include(t => t.Account)
            .Include(t => t.TransferAccount)
            .Include(t => t.Splits)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(filter.Search))
        {
            var matches = SearchIndex.Transactions(_db, filter.Search);
            query = query.Where(t => matches.Contains(t.Id));
        }
        if (filter.AccountId.HasValue)
            query = query.Where(t => t.AccountId == filter.AccountId || t.TransferAccountId == filter.AccountId);
        if (!string.IsNullOrWhiteSpace(filter.Category))
            query = query.Where(t => t.Category == filter.Category || t.Splits.Any(s => s.Category == filter.Category));
        if (filter.Kind.HasValue)
            query = query.Where(t => t.Kind == filter.Kind);
        if (filter.From.HasValue)
            query = query.Where(t => t.OccurredOn >= filter.From.Value.Date);
        if (filter.To.HasValue)
            query = query.Where(t => t.OccurredOn <= filter.To.Value.Date);

        if (TransactionCursor.TryDecode(filter.Cursor, out var cursorDate, out var cursorId))
        {
            query = query.Where(t =>
                t.OccurredOn < cursorDate ||
                (t.OccurredOn == cursorDate && t.Id < cursorId));
        }

        var size = Math.Clamp(filter.PageSize ?? 250, 1, 1000);
        var page = await query
            .OrderByDescending(t => t.OccurredOn)
            .ThenByDescending(t => t.Id)
            .Take(size + 1)
            .ToListAsync(ct);

        string? nextCursor = null;
        if (page.Count > size)
        {
            page.RemoveAt(page.Count - 1);
            var last = page[^1];
            nextCursor = TransactionCursor.Encode(last.OccurredOn, last.Id);
        }

        return new TransactionPageDto(page.Select(MapTransaction).ToArray(), nextCursor);
    }

    public async Task<(FinanceTransactionDto? Created, IResult? Error)> CreateAsync(
        FinanceTransactionInput input,
        CancellationToken ct = default)
    {
        var validation = await ValidateTransactionAsync(input, ct);
        if (validation is not null) return (null, validation);

        input = input with
        {
            Category = await FinanceCategoryRules.ResolveCategory(
                _db, input.Category, input.Payee, input.Description, input.Notes, ct) ?? input.Category
        };

        var transaction = new FinanceTransaction();
        ApplyTransaction(transaction, input);
        _db.FinanceTransactions.Add(transaction);
        await _ledger.SaveAndRecalculateForTransactionAsync(transaction.AccountId, ct: ct);

        await LoadTransactionRefs(_db, transaction);
        return (MapTransaction(transaction), null);
    }

    public async Task<(FinanceTransactionDto? Updated, IResult? Error, bool NotFound)> UpdateAsync(
        int id,
        FinanceTransactionInput input,
        CancellationToken ct = default)
    {
        var transaction = await _db.FinanceTransactions
            .Include(t => t.Account)
            .Include(t => t.TransferAccount)
            .Include(t => t.Splits)
            .FirstOrDefaultAsync(t => t.Id == id, ct);
        if (transaction is null) return (null, null, true);
        if (input.Version is not null && input.Version != transaction.Version)
            return (null, Problem.Error(412, "This transaction changed. Reload it before saving."), false);

        var validation = await ValidateTransactionAsync(input, ct);
        if (validation is not null) return (null, validation, false);

        input = input with
        {
            Category = await FinanceCategoryRules.ResolveCategory(
                _db, input.Category, input.Payee, input.Description, input.Notes, ct) ?? input.Category
        };

        var previousAccountId = transaction.AccountId;
        ApplyTransaction(transaction, input);
        transaction.UpdatedAt = DateTime.UtcNow;
        await _ledger.SaveAndRecalculateForTransactionAsync(transaction.AccountId, previousAccountId, ct);

        await LoadTransactionRefs(_db, transaction);
        return (MapTransaction(transaction), null, false);
    }

    public async Task<bool> DeleteAsync(int id, CancellationToken ct = default)
    {
        var transaction = await _db.FinanceTransactions.FindAsync([id], ct);
        if (transaction is null) return false;
        var accountId = transaction.AccountId;
        _db.FinanceTransactions.Remove(transaction);
        await _ledger.SaveAndRecalculateForTransactionAsync(accountId, ct: ct);
        return true;
    }

    public async Task<(BulkTransactionResultDto? Result, IResult? Error)> BulkAsync(
        BulkTransactionInput input,
        CancellationToken ct = default)
    {
        if (input.Ids is null || input.Ids.Length == 0)
            return (null, Problem.BadRequest("No transactions selected."));
        if (input.Ids.Length > 500)
            return (null, Problem.BadRequest("Bulk operations are capped at 500 rows per request."));

        var rows = await _db.FinanceTransactions
            .Include(t => t.Splits)
            .Where(t => input.Ids.Contains(t.Id))
            .ToListAsync(ct);
        if (rows.Count == 0) return (new BulkTransactionResultDto(0, 0), null);

        var touchedAccounts = new HashSet<int>(rows.SelectMany(r => r.TransferAccountId.HasValue ? new[] { r.AccountId, r.TransferAccountId.Value } : new[] { r.AccountId }));
        var statusChangedToOrFromPending = false;
        switch (input.Operation)
        {
            case "delete":
                _db.FinanceTransactions.RemoveRange(rows);
                break;

            case "set-category":
                {
                    var category = string.IsNullOrWhiteSpace(input.Category) ? null : input.Category.Trim();
                    if (category is null) return (null, Problem.BadRequest("Category is required."));
                    foreach (var t in rows)
                    {
                        t.Category = category;
                        if (t.Splits.Count > 0)
                            t.Splits.Clear();
                        t.UpdatedAt = DateTime.UtcNow;
                    }
                    break;
                }

            case "set-status":
                {
                    if (input.Status is null) return (null, Problem.BadRequest("Status is required."));
                    foreach (var t in rows)
                    {
                        if ((t.Status == FinanceTransactionStatus.Pending) != (input.Status.Value == FinanceTransactionStatus.Pending))
                            statusChangedToOrFromPending = true;
                        t.Status = input.Status.Value;
                        t.UpdatedAt = DateTime.UtcNow;
                    }
                    break;
                }

            default:
                return (null, Problem.BadRequest($"Unknown operation '{input.Operation}'. Expected delete, set-category, or set-status."));
        }

        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        await _db.SaveChangesAsync(ct);
        if (input.Operation == "delete" || statusChangedToOrFromPending)
        {
            foreach (var accountId in touchedAccounts)
                await _holdings.RecalculateHoldingsAsync(accountId, ct);
            await _ledger.RecalculateBalancesAsync(touchedAccounts, ct);
        }
        await tx.CommitAsync(ct);

        return (new BulkTransactionResultDto(rows.Count, rows.Count), null);
    }

    public static bool SupportsSplits(FinanceTransactionKind kind) =>
        kind is FinanceTransactionKind.Income or FinanceTransactionKind.Expense;

    public static void ApplyTransaction(FinanceTransaction transaction, FinanceTransactionInput input)
    {
        transaction.AccountId = input.AccountId;
        transaction.TransferAccountId = input.Kind == FinanceTransactionKind.Transfer
            ? input.TransferAccountId
            : null;
        transaction.Kind = input.Kind;
        transaction.Status = input.Status;
        transaction.OccurredOn = input.OccurredOn.Date;
        transaction.Payee = input.Payee.Trim();
        transaction.Category = string.IsNullOrWhiteSpace(input.Category) ? "General" : input.Category.Trim();
        transaction.Amount = Math.Abs(input.Amount);
        transaction.Description = Clean(input.Description);
        transaction.Notes = Clean(input.Notes);
        transaction.TagsCsv = string.Join(",", (input.Tags ?? Array.Empty<string>())
            .Select(t => t.Trim()).Where(t => t.Length > 0));

        if (IsTradeKind(input.Kind))
        {
            transaction.Symbol = NormalizeSymbol(input.Symbol);
            transaction.Quantity = input.Quantity.HasValue ? Math.Abs(input.Quantity.Value) : null;
            transaction.PricePerUnit = input.PricePerUnit.HasValue ? Math.Abs(input.PricePerUnit.Value) : null;
        }
        else
        {
            transaction.Symbol = null;
            transaction.Quantity = null;
            transaction.PricePerUnit = null;
        }

        transaction.Splits.Clear();
        if (SupportsSplits(input.Kind) && input.Splits is { Length: > 0 })
        {
            var ordered = input.Splits
                .Select((s, i) => new TransactionSplit
                {
                    Category = string.IsNullOrWhiteSpace(s.Category) ? "General" : s.Category.Trim(),
                    Amount = Math.Abs(s.Amount),
                    Notes = Clean(s.Notes),
                    SortOrder = i,
                });
            foreach (var split in ordered)
                transaction.Splits.Add(split);
        }
    }

    private async Task<IResult?> ValidateTransactionAsync(FinanceTransactionInput input, CancellationToken ct)
    {
        var basic = Validate.FirstFailure(
            await Validate.FinanceAccountExists(_db, input.AccountId),
            Validate.Required(input.Payee, "Payee"),
            Validate.Positive(input.Amount, "Amount"));
        if (basic is not null) return basic;

        if (input.Kind == FinanceTransactionKind.Transfer)
        {
            if (input.TransferAccountId is null || input.TransferAccountId == input.AccountId)
                return Problem.BadRequest("Choose a different destination account.");
            if (!await _db.FinanceAccounts.AnyAsync(a => a.Id == input.TransferAccountId.Value, ct))
                return Problem.BadRequest("Choose a valid destination account.");
        }

        if (input.Kind == FinanceTransactionKind.Buy || input.Kind == FinanceTransactionKind.Sell)
        {
            return Validate.FirstFailure(
                Validate.Required(input.Symbol, "Symbol"),
                input.Quantity is not { } q || q <= 0
                    ? Problem.BadRequest("Quantity must be greater than zero.") : null,
                input.PricePerUnit is not { } p || p <= 0
                    ? Problem.BadRequest("Price per unit must be greater than zero.") : null);
        }

        if (input.Splits is { Length: > 0 })
        {
            if (!SupportsSplits(input.Kind))
                return Problem.BadRequest("Splits are only supported on Income and Expense transactions.");
            foreach (var split in input.Splits)
            {
                if (string.IsNullOrWhiteSpace(split.Category))
                    return Problem.BadRequest("Every split needs a category.");
                if (split.Amount <= 0)
                    return Problem.BadRequest("Split amounts must be greater than zero.");
            }
            var splitTotal = input.Splits.Sum(s => Math.Abs(s.Amount));
            if (Math.Abs(splitTotal - Math.Abs(input.Amount)) > 0.01m)
                return Problem.BadRequest($"Splits must sum to {Math.Abs(input.Amount):F2}; got {splitTotal:F2}.");
        }
        return null;
    }
}

/// Opaque base64 cursor pinning keyset pagination to (OccurredOn, Id).
internal static class TransactionCursor
{
    public static string Encode(DateTime occurredOn, int id) =>
        Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(
            $"{occurredOn:yyyy-MM-dd}|{id}"));

    public static bool TryDecode(string? cursor, out DateTime occurredOn, out int id)
    {
        occurredOn = default;
        id = 0;
        if (string.IsNullOrWhiteSpace(cursor)) return false;
        try
        {
            var decoded = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(cursor));
            var parts = decoded.Split('|', 2);
            if (parts.Length != 2) return false;
            if (!DateTime.TryParseExact(parts[0], "yyyy-MM-dd",
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out occurredOn)) return false;
            return int.TryParse(parts[1], out id);
        }
        catch
        {
            return false;
        }
    }
}
