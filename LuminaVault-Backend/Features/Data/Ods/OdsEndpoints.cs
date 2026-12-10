using System.Text.Json;
using LuminaVault.Data;
using LuminaVault.Storage;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static LuminaVault.Endpoints.OdsParsing;
using static LuminaVault.Endpoints.OdsTargets;

namespace LuminaVault.Endpoints;

public record OdsImportResult(
    int Accounts,
    int Transactions,
    int Holdings,
    int MonthlySummaries,
    int Subscriptions,
    int FinanceCategories,
    int AssetCategories,
    int Assets,
    int Loans,
    string[] Warnings);

public record OdsPreviewSheet(string Name, string[] Headers, string[][] SampleRows, string SuggestedTarget);
public record OdsPreviewResult(OdsPreviewSheet[] Sheets);
public record OdsMappedImportRequest(string SheetName, string Target, Dictionary<string, string> Columns);

/// Thin orchestrator. Per-entity mappers, the .ods reader/writer, and parsing primitives
/// live under Features/Data/Ods/.
public static class OdsEndpoints
{
    private static readonly JsonSerializerOptions MappedImportJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    public static IEndpointRouteBuilder MapOdsData(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/data").RequireAuthorization().WithTags("Data");

        g.MapGet("/export/ods", async (AppDbContext db, StoragePaths storage, CancellationToken ct) =>
        {
            // Enumerate each no-tracking query only when its sheet is written; the
            // export never holds the complete transaction/inventory tables in memory.
            await db.Database.OpenConnectionAsync(ct);
            var accounts = db.FinanceAccounts.AsNoTracking().OrderBy(a => a.Name).AsEnumerable();
            var transactions = db.FinanceTransactions.AsNoTracking()
                .Include(t => t.Account).Include(t => t.TransferAccount).Include(t => t.Splits)
                .OrderByDescending(t => t.OccurredOn).ThenByDescending(t => t.Id)
                .AsEnumerable();
            var holdings = db.Holdings.AsNoTracking()
                .Include(h => h.Account)
                .OrderBy(h => h.Account!.Name).ThenBy(h => h.Symbol)
                .AsEnumerable();
            var monthlySummaries = db.MonthlyAccountSummaries.AsNoTracking()
                .Include(s => s.Account)
                .OrderByDescending(s => s.Month).ThenBy(s => s.Account!.Name)
                .AsEnumerable();
            var budgets = db.FinanceBudgets.AsNoTracking()
                .OrderByDescending(b => b.Month).ThenBy(b => b.Category)
                .AsEnumerable();
            var balanceSnapshots = db.AccountBalanceSnapshots.AsNoTracking()
                .Include(s => s.Account)
                .OrderByDescending(s => s.SnapshotDate).ThenBy(s => s.Account!.Name)
                .AsEnumerable();
            var subscriptions = db.Subscriptions.AsNoTracking()
                .Include(s => s.Account)
                .OrderBy(s => s.NextDueOn)
                .AsEnumerable();
            var assetCategories = db.AssetCategories.AsNoTracking()
                .OrderBy(c => c.SortOrder).ThenBy(c => c.Name)
                .AsEnumerable();
            var financeCategories = db.FinanceCategories.AsNoTracking()
                .OrderBy(c => c.SortOrder).ThenBy(c => c.Name)
                .AsEnumerable();
            var assets = db.Items.AsNoTracking().OrderBy(i => i.Name).AsEnumerable();
            var loans = db.Loans.AsNoTracking().Include(l => l.Account).OrderBy(l => l.Name).AsEnumerable();

            var exportDir = Directory.CreateDirectory(Path.Combine(storage.DataDirectory, ".exports"));
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(exportDir.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
            var stream = new FileStream(Path.Combine(exportDir.FullName, Guid.NewGuid().ToString("N") + ".ods"),
                FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536, FileOptions.Asynchronous | FileOptions.DeleteOnClose);
            try { OdsWriter.Write(stream, new[]
            {
                OdsExport.Accounts(accounts),
                OdsExport.Transactions(transactions),
                OdsExport.Holdings(holdings),
                OdsExport.MonthlySummaries(monthlySummaries),
                OdsExport.Budgets(budgets),
                OdsExport.BalanceSnapshots(balanceSnapshots),
                OdsExport.Subscriptions(subscriptions),
                OdsExport.AssetCategories(assetCategories),
                OdsExport.FinanceCategories(financeCategories),
                OdsExport.Assets(assets),
                OdsExport.Loans(loans),
            }, ct);

            var fileName = $"LuminaVault-export-{DateTime.UtcNow:yyyy-MM-dd}.ods";
            stream.Position = 0;
            return Results.File(stream, "application/vnd.oasis.opendocument.spreadsheet", fileName);
            } catch { await stream.DisposeAsync(); throw; }
        });

        // Big sheets can take a real moment to parse + insert; bump from the 30s default.
        g.MapPost("/import/ods", async ([FromForm] IFormFile file, AppDbContext db, AccountBalanceLedger ledger, HoldingsProjectionService holdingsProjection, CancellationToken ct) =>
        {
            if (FormFileValidation.RequireExtension(file, ".ods", "Choose an ODS file.",
                    "Only .ods files are supported.") is { } fileFailure)
                return fileFailure;

            await using var stream = file.OpenReadStream();
            var tables = OdsReader.ReadTables(stream);
            var warnings = new List<string>();

            // Order matters: accounts first (others FK to them), then categories,
            // then dependent entities. Wrap all steps in a transaction so an error
            // mid-import rolls back cleanly instead of leaving partial data.
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var accountCount = await OdsImport.Accounts(tables, db, warnings);
            await db.SaveChangesAsync(ct);
            var financeCategoryCount = await OdsImport.FinanceCategories(tables, db, warnings);
            var subscriptionCount = await OdsImport.Subscriptions(tables, db, warnings);
            var assetCategoryCount = await OdsImport.AssetCategories(tables, db, warnings);
            var assetCount = await OdsImport.Assets(tables, db, warnings);
            var monthlySummaryCount = await OdsImport.MonthlySummaries(tables, db, warnings);
            var transactionCount = await OdsImport.Transactions(tables, db, warnings);
            await db.SaveChangesAsync(ct);
            await ledger.RecalculateBalancesAsync(ct);
            await RecalculateImportedHoldings(db, holdingsProjection, ct);
            var holdingCount = await OdsImport.Holdings(tables, db, warnings);
            var loanCount = await OdsImport.Loans(tables, db, warnings);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new OdsImportResult(
                accountCount, transactionCount, holdingCount, monthlySummaryCount, subscriptionCount,
                financeCategoryCount, assetCategoryCount, assetCount, loanCount, warnings.ToArray()));
        }).Produces<OdsImportResult>().DisableAntiforgery().WithRequestTimeout("upload");

        g.MapPost("/import/ods/preview", ([FromForm] IFormFile file) =>
        {
            if (FormFileValidation.RequireExtension(file, ".ods", "Choose an ODS file.",
                    "Only .ods files are supported.") is { } fileFailure)
                return fileFailure;
            using var stream = file.OpenReadStream();
            var tables = OdsReader.ReadTables(stream);
            var sheets = tables.Select(kv =>
            {
                var (headers, data) = SplitHeader(kv.Value);
                var headerRow = kv.Value.FirstOrDefault(r => r.Count(c => !string.IsNullOrWhiteSpace(c)) >= 2);
                var orderedHeaders = headerRow is null
                    ? Array.Empty<string>()
                    : headers.OrderBy(h => h.Value).Select(h => h.Value < headerRow.Count ? headerRow[h.Value] : "").ToArray();
                return new OdsPreviewSheet(
                    kv.Key,
                    orderedHeaders,
                    data.Take(5).Select(r => orderedHeaders.Select((_, i) => i < r.Count ? r[i] : "").ToArray()).ToArray(),
                    SuggestedTarget(kv.Key, orderedHeaders));
            }).ToArray();
            return Results.Ok(new OdsPreviewResult(sheets));
        }).Produces<OdsPreviewResult>().DisableAntiforgery().WithRequestTimeout("upload");

        g.MapPost("/import/ods/mapped", async ([FromForm] IFormFile file, [FromForm] string mappingJson, AppDbContext db, AccountBalanceLedger ledger, HoldingsProjectionService holdingsProjection, CancellationToken ct) =>
        {
            if (FormFileValidation.RequireExtension(file, ".ods", "Choose an ODS file.",
                    "Only .ods files are supported.") is { } fileFailure)
                return fileFailure;
            OdsMappedImportRequest? mapping;
            try
            {
                mapping = JsonSerializer.Deserialize<OdsMappedImportRequest>(mappingJson, MappedImportJsonOptions);
            }
            catch (JsonException)
            {
                return Problem.BadRequest("Invalid column mapping JSON.");
            }
            if (mapping is null || string.IsNullOrWhiteSpace(mapping.SheetName) || string.IsNullOrWhiteSpace(mapping.Target))
                return Problem.BadRequest("Choose a sheet and target.");
            if (mapping.Columns is null)
                return Problem.BadRequest("Column mapping is required.");

            using var stream = file.OpenReadStream();
            var tables = OdsReader.ReadTables(stream);
            if (!tables.TryGetValue(mapping.SheetName, out var sourceRows))
                return Problem.BadRequest("Selected sheet was not found.");

            var mappedTable = OdsImport.BuildMappedTable(sourceRows, mapping.Columns);
            var targetTables = new Dictionary<string, List<List<string>>>(StringComparer.OrdinalIgnoreCase)
            {
                [CanonicalSheetName(mapping.Target)] = mappedTable
            };
            var warnings = new List<string>();
            var counts = new ImportCounts();

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            switch (Normalize(mapping.Target))
            {
                case "accounts":
                    counts.Accounts = await OdsImport.Accounts(targetTables, db, warnings);
                    break;
                case "transactions":
                    counts.Transactions = await OdsImport.Transactions(targetTables, db, warnings);
                    break;
                case "holdings":
                    counts.Holdings = await OdsImport.Holdings(targetTables, db, warnings);
                    break;
                case "monthlysummaries":
                    counts.MonthlySummaries = await OdsImport.MonthlySummaries(targetTables, db, warnings);
                    break;
                case "subscriptions":
                    counts.Subscriptions = await OdsImport.Subscriptions(targetTables, db, warnings);
                    break;
                case "financecategories":
                    counts.FinanceCategories = await OdsImport.FinanceCategories(targetTables, db, warnings);
                    break;
                case "assetcategories":
                    counts.AssetCategories = await OdsImport.AssetCategories(targetTables, db, warnings);
                    break;
                case "assets":
                    counts.Assets = await OdsImport.Assets(targetTables, db, warnings);
                    break;
                case "loans":
                    counts.Loans = await OdsImport.Loans(targetTables, db, warnings);
                    break;
                default:
                    return Problem.BadRequest("Unsupported import target.");
            }

            await db.SaveChangesAsync(ct);
            await ledger.RecalculateBalancesAsync(ct);
            if (counts.Transactions > 0)
                await RecalculateImportedHoldings(db, holdingsProjection, ct);
            await tx.CommitAsync(ct);
            return Results.Ok(new OdsImportResult(
                counts.Accounts, counts.Transactions, counts.Holdings, counts.MonthlySummaries, counts.Subscriptions,
                counts.FinanceCategories, counts.AssetCategories, counts.Assets, counts.Loans, warnings.ToArray()));
        }).Produces<OdsImportResult>().DisableAntiforgery().WithRequestTimeout("upload");

        return app;
    }

    /// Tiny mutable struct to keep the mapped-import switch readable —
    /// each branch only writes one field, leaving the others zeroed.
    struct ImportCounts
    {
        public int Accounts, Transactions, Holdings, MonthlySummaries, Subscriptions,
            FinanceCategories, AssetCategories, Assets, Loans;
    }

    static async Task RecalculateImportedHoldings(AppDbContext db, HoldingsProjectionService holdingsProjection, CancellationToken ct)
    {
        var accountIds = await db.FinanceTransactions
            .Where(t => t.Kind == LuminaVault.Domain.FinanceTransactionKind.Buy ||
                        t.Kind == LuminaVault.Domain.FinanceTransactionKind.Sell)
            .Select(t => t.AccountId)
            .Distinct()
            .ToListAsync(ct);
        foreach (var accountId in accountIds)
            await holdingsProjection.RecalculateHoldingsAsync(accountId, ct);
    }
}
