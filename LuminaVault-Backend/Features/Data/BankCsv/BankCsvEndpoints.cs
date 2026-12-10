using System.Text.Json;
using System.Text.Json.Serialization;
using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;

namespace LuminaVault.Endpoints;

public record BankCsvPreviewResult(
    string[] Headers,
    string[][] SampleRows,
    Dictionary<string, string> SuggestedColumns);

public record BankCsvImportRequest(
    int AccountId,
    Dictionary<string, string> Columns,
    string? DefaultCategory,
    FinanceTransactionStatus Status);

public record BankCsvImportResult(
    int Transactions,
    int Duplicates,
    int Skipped,
    string[] Warnings);

internal static class BankCsvEndpoints
{
    private static readonly JsonSerializerOptions MappingJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() },
    };

    public static IEndpointRouteBuilder MapBankCsvData(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/data/import/bank-csv").RequireAuthorization().WithTags("Data");

        g.MapPost("/preview", ([FromForm] IFormFile file, CancellationToken ct) =>
        {
            if (FormFileValidation.RequireExtension(file, ".csv", "Choose a CSV file.",
                    "Only .csv files are supported.") is { } fileFailure)
                return fileFailure;

            using var stream = file.OpenReadStream();
            var preview = BankCsvImportService.Preview(stream, ct);
            return preview is null
                ? Problem.BadRequest("The CSV file does not contain a header row.")
                : TypedResults.Ok(preview);
        }).Produces<BankCsvPreviewResult>().DisableAntiforgery().WithRequestTimeout("upload");

        g.MapPost("/", async (
            [FromForm] IFormFile file,
            [FromForm] string mappingJson,
            AppDbContext db,
            BankCsvImportService importService,
            CancellationToken ct) =>
        {
            if (FormFileValidation.RequireExtension(file, ".csv", "Choose a CSV file.",
                    "Only .csv files are supported.") is { } fileFailure)
                return fileFailure;

            BankCsvImportRequest? request;
            try
            {
                request = JsonSerializer.Deserialize<BankCsvImportRequest>(mappingJson, MappingJsonOptions);
            }
            catch (JsonException)
            {
                return Problem.BadRequest("Import mapping is invalid.");
            }
            if (request is null)
                return Problem.BadRequest("Import mapping is missing.");
            if (request.Columns is null)
                return Problem.BadRequest("Import mapping columns are missing.");
            if (await Validate.FinanceAccountExists(db, request.AccountId) is { } accountFailure)
                return accountFailure;
            if (!BankCsvImportService.HasMapped(request.Columns, "Date"))
                return Problem.BadRequest("Map a Date column.");
            if (!BankCsvImportService.HasMapped(request.Columns, "Payee"))
                return Problem.BadRequest("Map a Payee column.");
            if (!BankCsvImportService.HasMapped(request.Columns, "Amount") &&
                (!BankCsvImportService.HasMapped(request.Columns, "Debit") || !BankCsvImportService.HasMapped(request.Columns, "Credit")))
                return Problem.BadRequest("Map either Amount, or both Debit and Credit columns.");

            using var stream = file.OpenReadStream();
            var result = await importService.ImportAsync(stream, request, ct);
            return TypedResults.Ok(result);
        }).Produces<BankCsvImportResult>().DisableAntiforgery().WithRequestTimeout("upload");

        return app;
    }
}
