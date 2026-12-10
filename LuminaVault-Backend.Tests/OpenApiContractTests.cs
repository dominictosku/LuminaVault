using System.Text.Json;

namespace LuminaVault.Tests;

/// Verifies that the backend's OpenAPI document renders cleanly with typed schemas
/// and stays in sync with the committed `openapi/v1.json` contract used to generate
/// Angular TypeScript types.
///
/// Run with `LUMINA_WRITE_OPENAPI=1 dotnet test --filter OpenApiContractTests` after
/// changing backend DTOs or routes to refresh `openapi/v1.json`.
public class OpenApiContractTests : IClassFixture<LuminaVaultFactory>
{
    private readonly HttpClient _http;
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };

    public OpenApiContractTests(LuminaVaultFactory factory)
    {
        _http = factory.CreateClient();
    }

    [Fact]
    public async Task OpenApi_document_is_valid_and_matches_committed_contract()
    {
        var resp = await _http.GetAsync("/openapi/v1.json");
        resp.EnsureSuccessStatusCode();
        var raw = await resp.Content.ReadAsStringAsync();

        using var doc = JsonDocument.Parse(raw);
        var root = doc.RootElement;
        Assert.True(root.TryGetProperty("paths", out var paths) && paths.EnumerateObject().Any());
        Assert.True(root.TryGetProperty("components", out var components));
        Assert.True(components.TryGetProperty("schemas", out var schemas));

        foreach (var expected in new[]
        {
            "FinanceAccountDto",
            "FinanceTransactionDto",
            "TransactionPageDto",
            "FinanceSummaryDto",
            "FinanceStatisticsDto",
            "BudgetOverviewDto",
            "HoldingDto",
            "LoanDto",
            "LoanScheduleDto",
            "TaxExportDto",
            "ItemDto",
            "ItemPageDto",
            "ItemStatsSummaryDto",
            "AuthStatusResponse",
            "AuthResponse",
            "NotificationDto",
            "AssetCategoryInput",
            "FinanceCategoryInput",
        })
        {
            Assert.True(schemas.TryGetProperty(expected, out _), $"Expected OpenAPI schema '{expected}' to be emitted.");
        }

        // Normalize formatting (and strip ephemeral test server URL if emitted).
        var normalized = NormalizeOpenApi(raw);
        var contractPath = FindContractPath();

        if (Environment.GetEnvironmentVariable("LUMINA_WRITE_OPENAPI") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(contractPath)!);
            await File.WriteAllTextAsync(contractPath, normalized);
            return;
        }

        Assert.True(File.Exists(contractPath),
            $"Missing OpenAPI contract at {contractPath}. Regenerate with LUMINA_WRITE_OPENAPI=1.");
        var committed = (await File.ReadAllTextAsync(contractPath)).Replace("\r\n", "\n");
        Assert.Equal(committed, normalized);
    }

    private static string NormalizeOpenApi(string rawJson)
    {
        using var doc = JsonDocument.Parse(rawJson);
        var dict = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(rawJson)!;
        // WebApplicationFactory emits `servers: [{ url: "http://localhost" }]`; strip so the
        // committed contract is host-independent.
        dict.Remove("servers");
        return JsonSerializer.Serialize(dict, JsonOptions)
            .Replace("\r\n", "\n") + "\n";
    }

    private static string FindContractPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (Directory.Exists(Path.Combine(dir.FullName, "LuminaVault-Backend")))
                return Path.Combine(dir.FullName, "openapi", "v1.json");
            dir = dir.Parent;
        }
        throw new InvalidOperationException("Could not locate repository root for openapi/v1.json.");
    }
}
