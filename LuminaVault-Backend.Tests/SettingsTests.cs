using System.Net;
using System.Net.Http.Json;

namespace LuminaVault.Tests;

/// Settings drive the dropdowns the user sees when categorising items and transactions —
/// breakage here means the UI silently shows nothing. Cover create + uniqueness + seeds.
public class SettingsTests : IClassFixture<LuminaVaultFactory>
{
    private readonly ApiClient _api;

    public SettingsTests(LuminaVaultFactory factory)
    {
        _api = new ApiClient(factory.CreateClient());
    }

    private record CategoryDto(int Id, string Name, string Color, int SortOrder, DateTime CreatedAt);
    private record RuleDto(
        int Id, string Pattern, string Category, bool MatchPayee,
        bool MatchDescription, bool IsActive, int Priority);
    private record ExchangeRateDto(int Id, string Currency, DateTime EffectiveDate, decimal RateToBase, DateTime UpdatedAt);
    private record AccountDto(int Id, string Name);
    private record TransactionSplitDto(int Id, string Category, decimal Amount);
    private record TransactionDto(int Id, string Payee, string Category, TransactionSplitDto[]? Splits = null);
    private record TransactionPageDto(TransactionDto[] Items);
    private record ItemDto(int Id, string Name, string? Category);
    private record BudgetDto(int Id, string Category, DateTime Month, decimal LimitAmount);
    private record SubscriptionDto(int Id, string Name, string Category);

    [Fact]
    public async Task Asset_categories_seed_with_expected_defaults()
    {
        // Seeder runs on first DB creation and inserts the canonical English categories.
        var cats = await _api.GetAsync<CategoryDto[]>("/api/settings/asset-categories");
        var names = cats!.Select(c => c.Name).ToHashSet();
        Assert.Contains("IT", names);
        Assert.Contains("Furniture", names);
        Assert.Contains("Other", names);
        Assert.DoesNotContain("Möbel", names); // German leftover from earlier seeds
    }

    [Fact]
    public async Task Create_asset_category_with_blank_name_returns_envelope()
    {
        var resp = await _api.PostAsync("/api/settings/asset-categories",
            new { name = "", color = "#7c3aed", sortOrder = 99 });
        Assert.Equal(HttpStatusCode.BadRequest, resp.StatusCode);
        var body = await resp.Content.ReadFromJsonAsync<Dictionary<string, System.Text.Json.JsonElement>>();
        Assert.Contains("required", body!["error"].GetString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Create_asset_category_duplicate_returns_conflict()
    {
        await _api.PostAsync("/api/settings/asset-categories",
            new { name = "Unique-tag", color = "#7c3aed", sortOrder = 99 });
        var dup = await _api.PostAsync("/api/settings/asset-categories",
            new { name = "Unique-tag", color = "#7c3aed", sortOrder = 99 });
        Assert.Equal(HttpStatusCode.Conflict, dup.StatusCode);
    }

    [Fact]
    public async Task Finance_categories_seed_with_expected_defaults()
    {
        var cats = await _api.GetAsync<CategoryDto[]>("/api/settings/finance-categories");
        var names = cats!.Select(c => c.Name).ToHashSet();
        Assert.Contains("Salary", names);
        Assert.Contains("Subscriptions", names);
        Assert.Contains("Investments", names);
    }

    [Fact]
    public async Task Finance_category_rule_auto_categorizes_placeholder_transactions()
    {
        var ruleResp = await _api.PostAsync("/api/settings/finance-category-rules", new
        {
            pattern = "Migros",
            category = "Groceries",
            matchPayee = true,
            matchDescription = false,
            isActive = true,
            priority = 0,
        });
        ruleResp.EnsureSuccessStatusCode();
        var rule = await ruleResp.Content.ReadFromJsonAsync<RuleDto>();
        Assert.Equal("Groceries", rule!.Category);

        var accountResp = await _api.PostAsync("/api/finance/accounts/", new
        {
            name = "Rules account",
            institution = (string?)null,
            type = "Checking",
            currency = "CHF",
            startingBalance = 100m,
            balance = 100m,
            color = "#14b8a6",
            notes = (string?)null,
            isArchived = false,
        });
        accountResp.EnsureSuccessStatusCode();
        var account = await accountResp.Content.ReadFromJsonAsync<AccountDto>();

        var txResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = account!.Id,
            transferAccountId = (int?)null,
            kind = "Expense",
            status = "Cleared",
            occurredOn = DateTime.UtcNow.Date,
            payee = "Migros Zürich",
            category = "General",
            amount = 12.30m,
            description = "",
            notes = "",
            tags = Array.Empty<string>(),
            symbol = (string?)null,
            quantity = (decimal?)null,
            pricePerUnit = (decimal?)null,
        });
        txResp.EnsureSuccessStatusCode();
        var transaction = await txResp.Content.ReadFromJsonAsync<TransactionDto>();
        Assert.Equal("Groceries", transaction!.Category);
    }

    [Fact]
    public async Task Exchange_rates_can_be_created_for_non_base_currencies()
    {
        var resp = await _api.PostAsync("/api/settings/exchange-rates", new
        {
            currency = "usd",
            effectiveDate = new DateTime(2026, 1, 1),
            rateToBase = 0.91m,
        });
        resp.EnsureSuccessStatusCode();
        var created = await resp.Content.ReadFromJsonAsync<ExchangeRateDto>();
        Assert.Equal("USD", created!.Currency);
        Assert.Equal(new DateTime(2026, 1, 1), created.EffectiveDate.Date);
        Assert.Equal(0.91m, created.RateToBase);

        var nextRate = await _api.PostAsync("/api/settings/exchange-rates", new
        {
            currency = "usd",
            effectiveDate = new DateTime(2026, 2, 1),
            rateToBase = 0.92m,
        });
        nextRate.EnsureSuccessStatusCode();

        var list = await _api.GetAsync<ExchangeRateDto[]>("/api/settings/exchange-rates");
        Assert.Contains(list!, r => r.Currency == "USD" && r.EffectiveDate.Date == new DateTime(2026, 1, 1));
        Assert.Contains(list!, r => r.Currency == "USD" && r.EffectiveDate.Date == new DateTime(2026, 2, 1));
    }

    [Fact]
    public async Task Rename_asset_category_cascades_to_existing_items()
    {
        var catResp = await _api.PostAsync("/api/settings/asset-categories",
            new { name = "OldGear", color = "#7c3aed", sortOrder = 50 });
        catResp.EnsureSuccessStatusCode();
        var cat = await catResp.Content.ReadFromJsonAsync<CategoryDto>();

        var itemResp = await _api.PostAsync("/api/items", new
        {
            name = "Camera Body",
            category = "OldGear",
            quantity = 1,
        });
        itemResp.EnsureSuccessStatusCode();
        var item = await itemResp.Content.ReadFromJsonAsync<ItemDto>();

        var renameResp = await _api.PutAsync($"/api/settings/asset-categories/{cat!.Id}",
            new { name = "Photography", color = "#7c3aed", sortOrder = 50 });
        renameResp.EnsureSuccessStatusCode();

        var updatedItem = await _api.GetAsync<ItemDto>($"/api/items/{item!.Id}");
        Assert.Equal("Photography", updatedItem!.Category);
    }

    [Fact]
    public async Task Rename_finance_category_cascades_across_referencing_records()
    {
        var catResp = await _api.PostAsync("/api/settings/finance-categories",
            new { name = "OldDining", color = "#ec4899", sortOrder = 60 });
        catResp.EnsureSuccessStatusCode();
        var cat = await catResp.Content.ReadFromJsonAsync<CategoryDto>();

        var accountResp = await _api.PostAsync("/api/finance/accounts/", new
        {
            name = "Rename-Cascade-Acct",
            institution = (string?)null,
            type = "Checking",
            currency = "CHF",
            startingBalance = 500m,
            balance = 500m,
            color = "#14b8a6",
            notes = (string?)null,
            isArchived = false,
        });
        accountResp.EnsureSuccessStatusCode();
        var account = await accountResp.Content.ReadFromJsonAsync<AccountDto>();

        var txResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = account!.Id,
            transferAccountId = (int?)null,
            kind = "Expense",
            status = "Cleared",
            occurredOn = new DateTime(2026, 3, 10),
            payee = "Cafe One",
            category = "OldDining",
            amount = 25m,
            description = "",
            notes = "",
            tags = Array.Empty<string>(),
            symbol = (string?)null,
            quantity = (decimal?)null,
            pricePerUnit = (decimal?)null,
        });
        txResp.EnsureSuccessStatusCode();

        var splitTxResp = await _api.PostAsync("/api/finance/transactions/", new
        {
            accountId = account.Id,
            transferAccountId = (int?)null,
            kind = "Expense",
            status = "Cleared",
            occurredOn = new DateTime(2026, 3, 12),
            payee = "Mixed Receipt",
            category = "General",
            amount = 40m,
            description = "",
            notes = "",
            tags = Array.Empty<string>(),
            symbol = (string?)null,
            quantity = (decimal?)null,
            pricePerUnit = (decimal?)null,
            splits = new[]
            {
                new { category = "OldDining", amount = 15m, notes = (string?)null },
                new { category = "General", amount = 25m, notes = (string?)null },
            },
        });
        splitTxResp.EnsureSuccessStatusCode();

        var budgetResp = await _api.PostAsync("/api/finance/budgets/", new
        {
            category = "OldDining",
            month = new DateTime(2026, 3, 1),
            limitAmount = 200m,
            notes = (string?)null,
        });
        budgetResp.EnsureSuccessStatusCode();

        var subResp = await _api.PostAsync("/api/finance/subscriptions/", new
        {
            name = "Coffee Club",
            category = "OldDining",
            provider = "Roaster",
            accountId = account.Id,
            amount = 30m,
            currency = "CHF",
            billingIntervalUnit = "Month",
            billingIntervalCount = 1,
            startedOn = new DateTime(2026, 1, 1),
            nextDueOn = new DateTime(2026, 4, 1),
            autoRenew = true,
            status = "Active",
            notes = (string?)null,
        });
        subResp.EnsureSuccessStatusCode();

        var ruleResp = await _api.PostAsync("/api/settings/finance-category-rules", new
        {
            pattern = "Roastery",
            category = "OldDining",
            matchPayee = true,
            matchDescription = false,
            isActive = true,
            priority = 1,
        });
        ruleResp.EnsureSuccessStatusCode();

        var renameResp = await _api.PutAsync($"/api/settings/finance-categories/{cat!.Id}",
            new { name = "Restaurants", color = "#ec4899", sortOrder = 60 });
        renameResp.EnsureSuccessStatusCode();

        var txPage = await _api.GetAsync<TransactionPageDto>($"/api/finance/transactions/?accountId={account.Id}");
        var txItems = txPage!.Items;
        Assert.Contains(txItems, t => t.Payee == "Cafe One" && t.Category == "Restaurants");
        var splitTx = Assert.Single(txItems, t => t.Payee == "Mixed Receipt");
        Assert.Contains(splitTx.Splits!, s => s.Category == "Restaurants" && s.Amount == 15m);

        var budgets = await _api.GetAsync<BudgetDto[]>("/api/finance/budgets/?month=2026-03-01");
        Assert.Contains(budgets!, b => b.Category == "Restaurants" && b.LimitAmount == 200m);
        Assert.DoesNotContain(budgets!, b => b.Category == "OldDining");

        var subs = await _api.GetAsync<SubscriptionDto[]>("/api/finance/subscriptions/?includeInactive=true");
        Assert.Contains(subs!, s => s.Name == "Coffee Club" && s.Category == "Restaurants");

        var rules = await _api.GetAsync<RuleDto[]>("/api/settings/finance-category-rules");
        Assert.Contains(rules!, r => r.Pattern == "Roastery" && r.Category == "Restaurants");
    }

    [Fact]
    public async Task Rename_finance_category_rejects_budget_month_collision_and_rolls_back()
    {
        var catResp = await _api.PostAsync("/api/settings/finance-categories",
            new { name = "CollisionSource", color = "#06b6d4", sortOrder = 70 });
        catResp.EnsureSuccessStatusCode();
        var cat = await catResp.Content.ReadFromJsonAsync<CategoryDto>();

        // Create budgets in the same month for both the category and an orphaned target name.
        (await _api.PostAsync("/api/finance/budgets/", new
        {
            category = "CollisionSource",
            month = new DateTime(2026, 5, 1),
            limitAmount = 100m,
            notes = (string?)null,
        })).EnsureSuccessStatusCode();
        (await _api.PostAsync("/api/finance/budgets/", new
        {
            category = "CollisionOrphanTarget",
            month = new DateTime(2026, 5, 1),
            limitAmount = 150m,
            notes = (string?)null,
        })).EnsureSuccessStatusCode();

        var conflict = await _api.PutAsync($"/api/settings/finance-categories/{cat!.Id}",
            new { name = "CollisionOrphanTarget", color = "#06b6d4", sortOrder = 70 });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);

        var cats = await _api.GetAsync<CategoryDto[]>("/api/settings/finance-categories");
        Assert.Contains(cats!, c => c.Id == cat.Id && c.Name == "CollisionSource");
    }
}
