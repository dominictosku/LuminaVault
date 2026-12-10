using System.Buffers.Binary;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Endpoints;
using LuminaVault.Pricing;
using LuminaVault.Storage;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace LuminaVault.Tests;

public class ImprovementRegressionTests
{
    [Fact]
    public async Task Search_index_tracks_split_changes_and_removal()
    {
        using var factory = new LuminaVaultFactory();
        var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var account = new FinanceAccount { Name = "Search", Currency = "CHF" };
        db.FinanceAccounts.Add(account); await db.SaveChangesAsync();
        var transaction = new FinanceTransaction { AccountId = account.Id, Payee = "Store", Amount = 20, Category = "Mixed", OccurredOn = DateTime.UtcNow, Splits = [new TransactionSplit { Category = "UnusualCategory", Amount = 20 }] };
        db.FinanceTransactions.Add(transaction); await db.SaveChangesAsync();
        async Task<int> Count(string query) => (await api.GetAsync<SearchPage>("/api/finance/transactions?q=" + query))!.Items.Length;
        Assert.Equal(1, await Count("usualCate"));
        transaction.Splits.Single().Category = "ReplacementCategory"; await db.SaveChangesAsync();
        Assert.Equal(0, await Count("usualCate"));
        Assert.Equal(1, await Count("placement"));
        db.FinanceTransactions.Remove(transaction); await db.SaveChangesAsync();
        Assert.Equal(0, await Count("placement"));
    }

    [Fact]
    public async Task Net_worth_snapshot_is_idempotent_and_history_is_filtered()
    {
        using var factory = new LuminaVaultFactory(); var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        var first = (await (await api.Raw.PostAsync("/api/finance/net-worth/snapshot", null)).Content.ReadFromJsonAsync<NetWorthSnapshotDto>())!;
        var second = (await (await api.Raw.PostAsync("/api/finance/net-worth/snapshot", null)).Content.ReadFromJsonAsync<NetWorthSnapshotDto>())!;
        Assert.Equal(first.Id, second.Id);
        Assert.Equal(second.AccountNetWorth + second.HoldingsMarketValue + second.InventoryValue, second.NetWorth);
        Assert.Single((await api.GetAsync<NetWorthSnapshotDto[]>("/api/finance/net-worth/history"))!);
        Assert.Empty((await api.GetAsync<NetWorthSnapshotDto[]>("/api/finance/net-worth/history?from=9999-01-01"))!);
    }

    [Fact]
    public async Task Model_upload_serves_canonical_content_and_delete_removes_it()
    {
        using var factory = new LuminaVaultFactory(); var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        var item = (await (await api.Raw.PostAsJsonAsync("/api/items", new { name = "Model", quantity = 1, tags = Array.Empty<string>() })).Content.ReadFromJsonAsync<ItemDto>())!;
        var json = Encoding.UTF8.GetBytes("{\"asset\":{\"version\":\"2.0\"}} ");
        var bytes = new byte[20 + json.Length]; "glTF"u8.CopyTo(bytes);
        BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(4), 2); BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(8), bytes.Length);
        BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(12), json.Length); "JSON"u8.CopyTo(bytes.AsSpan(16)); json.CopyTo(bytes, 20);
        using var form = new MultipartFormDataContent(); form.Add(new ByteArrayContent(bytes), "file", "model.glb");
        (await api.Raw.PostAsync($"/api/items/{item.Id}/model", form)).EnsureSuccessStatusCode();
        var download = await api.Raw.GetAsync($"/api/items/{item.Id}/model");
        Assert.Equal("model/gltf-binary", download.Content.Headers.ContentType!.MediaType);
        Assert.Equal(bytes, await download.Content.ReadAsByteArrayAsync());
        (await api.Raw.DeleteAsync($"/api/items/{item.Id}/model")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await api.Raw.GetAsync($"/api/items/{item.Id}/model")).StatusCode);
    }

    [Fact]
    public void Backup_pruning_uses_mtime_and_ignores_incomplete_and_unrelated_files()
    {
        var dir = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")); Directory.CreateDirectory(dir);
        try
        {
            var oldest = Path.Combine(dir, "luminavault-backup-new-name.zip"); File.WriteAllText(oldest, "old"); File.SetLastWriteTimeUtc(oldest, DateTime.UtcNow.AddDays(-10));
            var newest = Path.Combine(dir, "luminavault-backup-old-name.lvbackup"); File.WriteAllText(newest, "new");
            var partial = Path.Combine(dir, "luminavault-backup-partial.tmp"); File.WriteAllText(partial, "partial");
            var unrelated = Path.Combine(dir, "notes.zip"); File.WriteAllText(unrelated, "other");
            BackupService.PruneOldBackups(dir, 1);
            Assert.False(File.Exists(oldest)); Assert.True(File.Exists(newest)); Assert.True(File.Exists(partial)); Assert.True(File.Exists(unrelated));
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void Pending_restore_preserves_previous_data_and_replaces_uploads()
    {
        var dir = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")); var paths = new StoragePaths(dir);
        Directory.CreateDirectory(paths.UploadsDirectory);
        try
        {
            File.WriteAllText(paths.DatabasePath, "old-db"); File.WriteAllText(Path.Combine(paths.UploadsDirectory, "old.pdf"), "old-upload");
            var pending = Path.Combine(dir, ".restore-pending"); Directory.CreateDirectory(Path.Combine(pending, "uploads"));
            File.WriteAllText(Path.Combine(pending, "luminavault.db"), "verified-db"); File.WriteAllText(Path.Combine(pending, "uploads", "new.pdf"), "new-upload");
            Assert.True(BackupService.ApplyPendingRestore(paths)); Assert.False(BackupService.ApplyPendingRestore(paths));
            Assert.Equal("verified-db", File.ReadAllText(paths.DatabasePath)); Assert.False(File.Exists(Path.Combine(paths.UploadsDirectory, "old.pdf")));
            var completed = Assert.Single(Directory.GetDirectories(dir, "restore-completed-*"));
            Assert.Equal("old-db", File.ReadAllText(Path.Combine(completed, "previous", "luminavault.db")));
            Assert.Equal("old-upload", File.ReadAllText(Path.Combine(completed, "previous", "uploads", "old.pdf")));
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public async Task Mapped_ods_import_applies_custom_column_names()
    {
        using var factory = new LuminaVaultFactory(); var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        var ods = OdsTestBuilder.Build(("Custom", new[] { new[] { "Label", "Opening" }, new[] { "Mapped account", "123.45" } }));
        using var form = new MultipartFormDataContent(); form.Add(new ByteArrayContent(ods), "file", "custom.ods");
        form.Add(new StringContent(JsonSerializer.Serialize(new { sheetName = "Custom", target = "accounts", columns = new Dictionary<string, string> { ["Name"] = "Label", ["Balance"] = "Opening" } })), "mappingJson");
        (await api.Raw.PostAsync("/api/data/import/ods/mapped", form)).EnsureSuccessStatusCode();
        var account = Assert.Single((await api.GetAsync<AccountBalance[]>("/api/finance/accounts"))!, a => a.Name == "Mapped account");
        Assert.Equal(123.45m, account.Balance);
    }

    [Fact]
    public async Task Finnhub_uses_header_and_bounds_requests_and_propagates_cancellation()
    {
        using var handler = new QuoteHandler(); using var client = new HttpClient(handler) { BaseAddress = new Uri("https://quotes.test/") };
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["PriceProviders:Finnhub:ApiKey"] = "test-key" }).Build();
        var provider = new FinnhubPriceProvider(client, config, NullLogger<FinnhubPriceProvider>.Instance);
        var lookups = Enumerable.Range(1, 12).Select(i => new PriceLookup(i, "ABC", null, "CHF", FinanceAccountType.Investment)).ToArray();
        var quotes = await provider.GetQuotesAsync(lookups);
        Assert.All(quotes, q => Assert.Equal(42m, q.Price)); Assert.InRange(handler.Maximum, 1, 4);
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => provider.GetQuotesAsync(lookups, cancelled.Token));
    }

    [Fact]
    public async Task Transfer_edits_recalculate_old_and_new_destinations_without_touching_other_accounts()
    {
        using var factory = new LuminaVaultFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var ledger = scope.ServiceProvider.GetRequiredService<AccountBalanceLedger>();
        var accounts = Enumerable.Range(1, 4).Select(i => new FinanceAccount { Name = $"Account {i}", Currency = "CHF", StartingBalance = 100, Balance = 100 }).ToArray();
        accounts[3].Balance = 999; // Sentinel: unrelated cached balance must not be rewritten.
        db.FinanceAccounts.AddRange(accounts); await db.SaveChangesAsync();
        var transfer = new FinanceTransaction { AccountId = accounts[0].Id, TransferAccountId = accounts[1].Id, Amount = 20, Kind = FinanceTransactionKind.Transfer, Status = FinanceTransactionStatus.Cleared, OccurredOn = DateTime.UtcNow, Payee = "Move", Category = "Transfer" };
        db.FinanceTransactions.Add(transfer); await ledger.SaveAndRecalculateBalancesAsync();
        Assert.Equal(80, accounts[0].Balance); Assert.Equal(120, accounts[1].Balance);
        transfer.TransferAccountId = accounts[2].Id; await ledger.SaveAndRecalculateBalancesAsync();
        Assert.Equal(100, accounts[1].Balance); Assert.Equal(120, accounts[2].Balance); Assert.Equal(999, accounts[3].Balance);
        db.FinanceTransactions.Remove(transfer); await ledger.SaveAndRecalculateBalancesAsync();
        Assert.Equal(100, accounts[0].Balance); Assert.Equal(100, accounts[2].Balance); Assert.Equal(999, accounts[3].Balance);
    }

    [Fact]
    public async Task Furniture_rejects_invalid_dimensions_and_delete_detaches_inventory()
    {
        using var factory = new LuminaVaultFactory(); var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        var house = (await (await api.Raw.PostAsJsonAsync("/api/houses", new { name = "Home" })).Content.ReadFromJsonAsync<HouseDto>())!;
        var room = (await (await api.Raw.PostAsJsonAsync($"/api/houses/{house.Id}/rooms", new { name = "Room", color = "#123456", x = 0, z = 0, width = 5, depth = 5, height = 3 })).Content.ReadFromJsonAsync<RoomDto>())!;
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Raw.PostAsJsonAsync($"/api/rooms/{room.Id}/furniture", new { name = "Desk", kind = "Desk", width = 0, depth = 1, height = 1 })).StatusCode);
        var furnitureResponse = await api.Raw.PostAsJsonAsync($"/api/rooms/{room.Id}/furniture", new { name = "Desk", kind = "Desk", width = 1, depth = 1, height = 1 });
        furnitureResponse.EnsureSuccessStatusCode();
        var furniture = (await furnitureResponse.Content.ReadFromJsonAsync<IdOnly>())!;
        var itemResponse = await api.Raw.PostAsJsonAsync("/api/items", new { name = "Desk item", quantity = 1, roomId = room.Id, furnitureId = furniture.Id, tags = Array.Empty<string>() });
        itemResponse.EnsureSuccessStatusCode(); var item = (await itemResponse.Content.ReadFromJsonAsync<ItemDto>())!;
        (await api.Raw.DeleteAsync($"/api/furniture/{furniture.Id}")).EnsureSuccessStatusCode();
        var remaining = (await api.GetAsync<ItemDto>($"/api/items/{item.Id}"))!;
        Assert.Null(remaining.FurnitureId); Assert.Equal(room.Id, remaining.RoomId);
    }

    [Fact]
    public async Task Incomplete_encrypted_backup_is_a_validation_error()
    {
        using var factory = new LuminaVaultFactory(); var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        using var form = new MultipartFormDataContent(); form.Add(new ByteArrayContent("LVBK001"u8.ToArray()), "file", "broken.lvbackup");
        form.Add(new StringContent("long-enough-password"), "passphrase");
        Assert.Equal(HttpStatusCode.BadRequest, (await api.Raw.PostAsync("/api/data/backup/verify", form)).StatusCode);
    }

    [Fact]
    public void Csv_reader_preserves_quoted_newlines_and_checks_cancellation()
    {
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes("Date,Payee,Amount\n2026-01-01,\"Line one\r\nLine two\",-12\n"));
        using var table = BankCsvReader.Read(stream);
        Assert.Equal("Line one\r\nLine two", Assert.Single(table.Rows)[1]);
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel(); stream.Position = 0;
        Assert.Throws<OperationCanceledException>(() => BankCsvReader.Read(stream, cancelled.Token));
    }

    private record IdOnly(int Id);
    private record SearchPage(JsonElement[] Items);
    private record AccountBalance(string Name, decimal Balance);

    private sealed class QuoteHandler : HttpMessageHandler
    {
        private int _active;
        public int Maximum { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal("test-key", Assert.Single(request.Headers.GetValues("X-Finnhub-Token")));
            Assert.DoesNotContain("token=", request.RequestUri!.Query);
            var count = Interlocked.Increment(ref _active); lock (this) Maximum = Math.Max(Maximum, count);
            try { await Task.Delay(15, cancellationToken); return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"c\":42}", Encoding.UTF8, "application/json") }; }
            finally { Interlocked.Decrement(ref _active); }
        }
    }
}
