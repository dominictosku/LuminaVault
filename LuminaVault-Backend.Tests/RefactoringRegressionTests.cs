using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace LuminaVault.Tests;

/// Regression tests covering data-integrity fixes, validation hardening, streaming media,
/// security-stamp revocation, and pagination edge cases.
public class RefactoringRegressionTests : IClassFixture<LuminaVaultFactory>
{
    private readonly ApiClient _api;
    private readonly LuminaVaultFactory _factory;

    public RefactoringRegressionTests(LuminaVaultFactory factory)
    {
        _factory = factory;
        _api = new ApiClient(factory.CreateClient());
    }

    private record AccountDto(int Id, string Name, decimal Balance);
    private record TransactionDto(int Id, int AccountId, string Status, string Category, decimal Amount);
    private record ItemDto(int Id, string Name, int? FurnitureId, string? FurnitureName, int? RoomId, string? RoomName, bool NeedsBatteryCharge);
    private record ItemPageDto(ItemDto[] Items, string? NextCursor);

    private async Task<AccountDto> CreateAccountAsync(string name, decimal balance, string type = "Checking", string currency = "CHF")
    {
        await _api.EnsureAuthedAsync();
        var resp = await _api.PostAsync("/api/finance/accounts/", new
        {
            name, institution = (string?)null, type, currency,
            startingBalance = balance, balance,
            color = "#14b8a6", notes = (string?)null, isArchived = false,
        });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<AccountDto>())!;
    }

    [Fact]
    public async Task Bulk_set_status_between_pending_and_cleared_recalculates_account_balance()
    {
        var account = await CreateAccountAsync("BulkStatus-Acc", 1000m);

        var txResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = account.Id,
            transferAccountId = (int?)null,
            kind = "Expense",
            status = "Pending",
            occurredOn = "2026-06-01",
            payee = "Pending Shop",
            category = "Food",
            amount = 250m,
            tags = Array.Empty<string>(),
        });
        txResp.EnsureSuccessStatusCode();
        var tx = (await txResp.Content.ReadFromJsonAsync<TransactionDto>())!;

        // Pending transaction does not affect balance yet.
        var before = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(1000m, before.Balance);

        // Bulk mark as Cleared -> balance must drop by 250.
        var bulkClear = await _api.PostAsync("/api/finance/transactions/bulk", new
        {
            ids = new[] { tx.Id },
            operation = "set-status",
            status = "Cleared",
        });
        bulkClear.EnsureSuccessStatusCode();

        var afterClear = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(750m, afterClear.Balance);

        // Bulk revert to Pending -> balance must return to 1000.
        var bulkPending = await _api.PostAsync("/api/finance/transactions/bulk", new
        {
            ids = new[] { tx.Id },
            operation = "set-status",
            status = "Pending",
        });
        bulkPending.EnsureSuccessStatusCode();

        var afterPending = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(1000m, afterPending.Balance);
    }

    [Fact]
    public async Task Export_ods_is_read_only_and_preserves_reconciled_snapshot_and_pending_balances()
    {
        var account = await CreateAccountAsync("OdsReadOnly-Acc", 500m);

        // Add a reconciled snapshot anchoring balance to 2000, plus a pending expense of 300.
        var snapResp = await _api.PostAsync("/api/finance/balance-snapshots/", new
        {
            accountId = account.Id,
            snapshotDate = "2026-05-01",
            actualBalance = 2000m,
            isReconciled = true,
            notes = "Statement",
        });
        snapResp.EnsureSuccessStatusCode();

        var pendingResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = account.Id,
            kind = "Expense",
            status = "Pending",
            occurredOn = "2026-05-10",
            payee = "Pending Bill",
            category = "Bills",
            amount = 300m,
            tags = Array.Empty<string>(),
        });
        pendingResp.EnsureSuccessStatusCode();

        var beforeExport = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(2000m, beforeExport.Balance);

        var exportResp = await _api.Raw.GetAsync("/api/data/export/ods");
        exportResp.EnsureSuccessStatusCode();

        var afterExport = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(2000m, afterExport.Balance);
    }

    [Fact]
    public async Task Ods_mapped_import_rejects_malformed_json_with_400()
    {
        await _api.EnsureAuthedAsync();
        var ods = OdsTestBuilder.Build(("Accounts", new[] { new[] { "Name", "Balance" }, new[] { "A", "10" } }));
        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(ods);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/vnd.oasis.opendocument.spreadsheet");
        form.Add(fileContent, "file", "test.ods");
        form.Add(new StringContent("{not valid json"), "mappingJson");

        var resp = await _api.Raw.PostAsync("/api/data/import/ods/mapped", form);
        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
    }

    [Fact]
    public async Task Bank_csv_parses_us_thousands_commas_and_negative_credit_reversals()
    {
        var account = await CreateAccountAsync("CsvMoney-Acc", 0m);
        var csv = "Date,Payee,Debit,Credit\n" +
                  "2026-05-01,Bonus,,\"1,200\"\n" +
                  "2026-05-02,Reversal,,-50.25\n";

        var mapping = JsonSerializer.Serialize(new
        {
            accountId = account.Id,
            defaultCategory = "General",
            status = "Cleared",
            skipDuplicates = true,
            columns = new Dictionary<string, string>
            {
                ["Date"] = "Date",
                ["Payee"] = "Payee",
                ["Debit"] = "Debit",
                ["Credit"] = "Credit",
            }
        });

        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(Encoding.UTF8.GetBytes(csv));
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
        form.Add(fileContent, "file", "statement.csv");
        form.Add(new StringContent(mapping), "mappingJson");

        var resp = await _api.Raw.PostAsync("/api/data/import/bank-csv", form);
        resp.EnsureSuccessStatusCode();

        // 1200 income - 50.25 reversal expense = 1149.75
        var updated = (await _api.GetAsync<AccountDto[]>("/api/finance/accounts/"))!.Single(a => a.Id == account.Id);
        Assert.Equal(1149.75m, updated.Balance);
    }

    [Fact]
    public async Task Items_battery_pagination_does_not_truncate_when_mixed_with_charged_items()
    {
        await _api.EnsureAuthedAsync();
        var overdue = DateTime.UtcNow.AddMonths(-6);
        var fresh = DateTime.UtcNow;

        async Task CreateBatteryItem(string name, DateTime lastCharged)
        {
            var r = await _api.PostAsync("/api/items/", new
            {
                name, quantity = 1, tags = Array.Empty<string>(),
                hasLithiumBattery = true,
                batteryChargeIntervalMonths = 3,
                lastChargedAt = lastCharged,
            });
            r.EnsureSuccessStatusCode();
        }

        await CreateBatteryItem("BatPag-Overdue-1", overdue);
        await CreateBatteryItem("BatPag-Fresh-1", fresh);
        await CreateBatteryItem("BatPag-Fresh-2", fresh);
        await CreateBatteryItem("BatPag-Overdue-2", overdue);

        var collected = new List<ItemDto>();
        string? cursor = null;
        for (var guard = 0; guard < 20; guard++)
        {
            var url = "/api/items/?q=BatPag-&needsBatteryCharge=true&pageSize=1"
                      + (cursor is null ? "" : $"&cursor={Uri.EscapeDataString(cursor)}");
            var page = await _api.GetAsync<ItemPageDto>(url);
            collected.AddRange(page!.Items);
            if (page.NextCursor is null) break;
            cursor = page.NextCursor;
        }

        Assert.Equal(2, collected.Count);
        Assert.Contains(collected, i => i.Name == "BatPag-Overdue-1");
        Assert.Contains(collected, i => i.Name == "BatPag-Overdue-2");
    }

    [Fact]
    public async Task Put_item_reloads_updated_furniture_and_inherited_room_names()
    {
        await _api.EnsureAuthedAsync();
        var houseResp = await _api.PostAsync("/api/houses/", new { name = "MoveHouse" });
        houseResp.EnsureSuccessStatusCode();
        var houseId = (await houseResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var roomResp = await _api.PostAsync($"/api/houses/{houseId}/rooms", new
        {
            name = "Office", color = "#6366f1", x = 0, z = 0, width = 4, depth = 4, height = 2.6
        });
        roomResp.EnsureSuccessStatusCode();
        var roomId = (await roomResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var furnResp = await _api.PostAsync($"/api/rooms/{roomId}/furniture", new
        {
            name = "Standing Desk", kind = "Desk", x = 0, y = 0, z = 0, width = 1.6, depth = 0.8, height = 0.75, rotationY = 0
        });
        furnResp.EnsureSuccessStatusCode();
        var furnId = (await furnResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var createItem = await _api.PostAsync("/api/items/", new { name = "Laptop", quantity = 1, tags = Array.Empty<string>() });
        createItem.EnsureSuccessStatusCode();
        var created = (await createItem.Content.ReadFromJsonAsync<ItemDto>())!;

        var putResp = await _api.PutAsync($"/api/items/{created.Id}", new
        {
            name = "Laptop", quantity = 1, tags = Array.Empty<string>(),
            furnitureId = furnId,
        });
        putResp.EnsureSuccessStatusCode();
        var updated = (await putResp.Content.ReadFromJsonAsync<ItemDto>())!;

        Assert.Equal(furnId, updated.FurnitureId);
        Assert.Equal("Standing Desk", updated.FurnitureName);
        Assert.Equal(roomId, updated.RoomId);
        Assert.Equal("Office", updated.RoomName);
    }

    [Fact]
    public async Task Statistics_net_worth_includes_holdings_market_value()
    {
        var inv = await CreateAccountAsync("Stats-Inv", 1000m, type: "Investment");
        var buyResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = inv.Id,
            kind = "Buy",
            status = "Cleared",
            occurredOn = "2026-05-01",
            payee = "Broker",
            category = "Investments",
            amount = 500m,
            symbol = "STATETF",
            quantity = 5m,
            pricePerUnit = 100m,
            tags = Array.Empty<string>(),
        });
        buyResp.EnsureSuccessStatusCode();

        var stats = await _api.GetAsync<JsonElement>("/api/finance/statistics");
        var totals = stats.GetProperty("totals");
        var netWorth = totals.GetProperty("netWorth").GetDecimal();
        var accountNetWorth = totals.GetProperty("accountNetWorth").GetDecimal();
        var holdingsMarketValue = totals.GetProperty("holdingsMarketValue").GetDecimal();
        var assetValue = totals.GetProperty("assetValue").GetDecimal();

        Assert.True(holdingsMarketValue >= 500m);
        Assert.Equal(accountNetWorth + holdingsMarketValue + assetValue, netWorth);
    }

    [Fact]
    public async Task Loans_and_inventory_and_accounts_reject_invalid_inputs_with_400()
    {
        await _api.EnsureAuthedAsync();

        var hugeLoan = await _api.PostAsync("/api/finance/loans/", new
        {
            name = "Overflow Loan",
            principal = 10000m,
            annualInterestRate = 10m,
            termMonths = 5000,
            startDate = "2026-01-01",
            extraMonthlyPayment = 0m,
            status = "Active",
        });
        Assert.Equal(HttpStatusCode.BadRequest, hugeLoan.StatusCode);

        var blankItem = await _api.PostAsync("/api/items/", new { name = "   ", quantity = 1 });
        Assert.Equal(HttpStatusCode.BadRequest, blankItem.StatusCode);

        var badFkItem = await _api.PostAsync("/api/items/", new { name = "BadFK", quantity = 1, roomId = 999999 });
        Assert.Equal(HttpStatusCode.BadRequest, badFkItem.StatusCode);

        var acc = await CreateAccountAsync("ValidAcc", 100m);
        var blankAccUpdate = await _api.PutAsync($"/api/finance/accounts/{acc.Id}", new
        {
            name = " ", type = "Checking", currency = "CHF", startingBalance = 100m, balance = 100m, color = "#14b8a6",
        });
        Assert.Equal(HttpStatusCode.BadRequest, blankAccUpdate.StatusCode);
    }

    [Fact]
    public async Task Photo_and_attachment_streaming_upload_download_delete_lifecycle()
    {
        await _api.EnsureAuthedAsync();
        var itemResp = await _api.PostAsync("/api/items/", new { name = "MediaItem", quantity = 1, tags = Array.Empty<string>() });
        itemResp.EnsureSuccessStatusCode();
        var item = (await itemResp.Content.ReadFromJsonAsync<ItemDto>())!;

        using var photoForm = new MultipartFormDataContent();
        var pngBytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
        var photoContent = new ByteArrayContent(pngBytes);
        photoContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        photoForm.Add(photoContent, "file", "test.png");

        var uploadPhoto = await _api.Raw.PostAsync($"/api/items/{item.Id}/photos", photoForm);
        uploadPhoto.EnsureSuccessStatusCode();
        var photoId = (await uploadPhoto.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var downloadPhoto = await _api.Raw.GetAsync($"/api/photos/{photoId}");
        downloadPhoto.EnsureSuccessStatusCode();
        Assert.Equal(pngBytes, await downloadPhoto.Content.ReadAsByteArrayAsync());

        var deletePhoto = await _api.Raw.DeleteAsync($"/api/photos/{photoId}");
        Assert.Equal(HttpStatusCode.NoContent, deletePhoto.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _api.Raw.GetAsync($"/api/photos/{photoId}")).StatusCode);

        using var docForm = new MultipartFormDataContent();
        var txtBytes = Encoding.UTF8.GetBytes("Warranty receipt");
        var docContent = new ByteArrayContent(txtBytes);
        docContent.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
        docForm.Add(docContent, "file", "receipt.txt");

        var uploadDoc = await _api.Raw.PostAsync($"/api/items/{item.Id}/attachments", docForm);
        uploadDoc.EnsureSuccessStatusCode();
        var docId = (await uploadDoc.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var downloadDoc = await _api.Raw.GetAsync($"/api/attachments/{docId}");
        downloadDoc.EnsureSuccessStatusCode();
        Assert.Equal(txtBytes, await downloadDoc.Content.ReadAsByteArrayAsync());

        var deleteDoc = await _api.Raw.DeleteAsync($"/api/attachments/{docId}");
        Assert.Equal(HttpStatusCode.NoContent, deleteDoc.StatusCode);
    }

    [Fact]
    public async Task Revoke_sessions_invalidates_prior_jwt_and_issues_fresh_token()
    {
        using var isolated = new LuminaVaultFactory();
        var client = new ApiClient(isolated.CreateClient());
        await client.EnsureAuthedAsync("revoker", "password123");
        var oldToken = client.Raw.DefaultRequestHeaders.Authorization!.Parameter!;

        // Warm SecurityStampCache with old token
        var okBefore = await client.Raw.GetAsync("/api/health");
        okBefore.EnsureSuccessStatusCode();

        // Revoke sessions -> returns new token and invalidates old token immediately
        var revokeResp = await client.PostAsync("/api/auth/revoke-sessions", new { });
        revokeResp.EnsureSuccessStatusCode();
        var newToken = (await revokeResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
        Assert.NotEqual(oldToken, newToken);

        // Old token must now be rejected with 401
        var staleClient = isolated.CreateClient();
        staleClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", oldToken);
        var staleResp = await staleClient.GetAsync("/api/health");
        Assert.Equal(HttpStatusCode.Unauthorized, staleResp.StatusCode);

        // New token must succeed
        var freshClient = isolated.CreateClient();
        freshClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", newToken);
        var freshResp = await freshClient.GetAsync("/api/health");
        freshResp.EnsureSuccessStatusCode();
    }
}
