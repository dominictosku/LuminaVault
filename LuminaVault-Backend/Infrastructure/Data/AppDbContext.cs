using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options, ReferenceDataCache? referenceCache = null) : base(options) { ReferenceCache = referenceCache; }
    public ReferenceDataCache? ReferenceCache { get; }

    public DbSet<UserSession> UserSessions => Set<UserSession>();
    public DbSet<RefreshCredential> RefreshCredentials => Set<RefreshCredential>();
    public DbSet<User> Users => Set<User>();
    public DbSet<House> Houses => Set<House>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<Furniture> Furniture => Set<Furniture>();
    public DbSet<Container> Containers => Set<Container>();
    public DbSet<Item> Items => Set<Item>();
    public DbSet<ItemPhoto> ItemPhotos => Set<ItemPhoto>();
    public DbSet<DocumentAttachment> DocumentAttachments => Set<DocumentAttachment>();
    public DbSet<AssetCategory> AssetCategories => Set<AssetCategory>();
    public DbSet<FinanceCategory> FinanceCategories => Set<FinanceCategory>();
    public DbSet<FinanceCategoryRule> FinanceCategoryRules => Set<FinanceCategoryRule>();
    public DbSet<ExchangeRate> ExchangeRates => Set<ExchangeRate>();
    public DbSet<FinanceAccount> FinanceAccounts => Set<FinanceAccount>();
    public DbSet<FinanceTransaction> FinanceTransactions => Set<FinanceTransaction>();
    public DbSet<MonthlyAccountSummary> MonthlyAccountSummaries => Set<MonthlyAccountSummary>();
    public DbSet<FinanceBudget> FinanceBudgets => Set<FinanceBudget>();
    public DbSet<SavingsGoal> SavingsGoals => Set<SavingsGoal>();
    public DbSet<AccountBalanceSnapshot> AccountBalanceSnapshots => Set<AccountBalanceSnapshot>();
    public DbSet<Subscription> Subscriptions => Set<Subscription>();
    public DbSet<Holding> Holdings => Set<Holding>();
    public DbSet<NetWorthSnapshot> NetWorthSnapshots => Set<NetWorthSnapshot>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<TransactionSplit> TransactionSplits => Set<TransactionSplit>();
    public DbSet<Loan> Loans => Set<Loan>();

    private void UpdateVersions()
    {
        foreach (var entry in ChangeTracker.Entries<IVersionedEntity>().Where(e => e.State == EntityState.Modified))
            entry.Entity.Version = Guid.NewGuid().ToString("N");
    }
    public override int SaveChanges(bool acceptAllChangesOnSuccess) { UpdateVersions(); return base.SaveChanges(acceptAllChangesOnSuccess); }
    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    { UpdateVersions(); return base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken); }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<User>().ToTable(t => t.HasCheckConstraint("CK_Users_SingleUser", "Id = 1"));
        modelBuilder.Entity<User>().Property(u => u.Id).ValueGeneratedNever();
        modelBuilder.Entity<UserSession>().HasOne(s => s.User).WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<UserSession>().HasIndex(s => s.ExpiresAt);
        modelBuilder.Entity<RefreshCredential>().HasKey(c => c.Hash);
        modelBuilder.Entity<RefreshCredential>().HasOne(c => c.Session).WithMany().HasForeignKey(c => c.SessionId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<RefreshCredential>().Property(c => c.Consumed).IsConcurrencyToken();
        modelBuilder.Entity<User>().HasIndex(u => u.Username).IsUnique();
        modelBuilder.Entity<User>().Property(u => u.SecurityStamp).HasMaxLength(64);

        modelBuilder.Entity<Room>()
            .HasOne(r => r.House)
            .WithMany(h => h.Rooms)
            .HasForeignKey(r => r.HouseId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Furniture>()
            .HasOne(f => f.Room)
            .WithMany(r => r.Furniture)
            .HasForeignKey(f => f.RoomId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Container>()
            .HasOne(c => c.Furniture)
            .WithMany(f => f.Containers)
            .HasForeignKey(c => c.FurnitureId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Item>()
            .HasOne(i => i.Room)
            .WithMany()
            .HasForeignKey(i => i.RoomId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<Item>()
            .HasOne(i => i.Furniture)
            .WithMany(f => f.Items)
            .HasForeignKey(i => i.FurnitureId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<Item>()
            .HasOne(i => i.Container)
            .WithMany(c => c.Items)
            .HasForeignKey(i => i.ContainerId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<ItemPhoto>()
            .HasOne(p => p.Item)
            .WithMany(i => i.Photos)
            .HasForeignKey(p => p.ItemId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<DocumentAttachment>()
            .HasOne(a => a.Item)
            .WithMany(i => i.Attachments)
            .HasForeignKey(a => a.ItemId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<DocumentAttachment>()
            .HasOne(a => a.Subscription)
            .WithMany(s => s.Attachments)
            .HasForeignKey(a => a.SubscriptionId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Item>().HasIndex(i => new { i.UpdatedAt, i.Id }).IsDescending(true, true);
        modelBuilder.Entity<Item>().HasIndex(i => i.HasLithiumBattery);
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => new { t.OccurredOn, t.Id }).IsDescending(true, true);
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => new { t.AccountId, t.OccurredOn });
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => new { t.Status, t.OccurredOn });
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => t.RecurrenceKey).IsUnique();
        modelBuilder.Entity<Item>().Property(i => i.Value).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<AssetCategory>().HasIndex(c => c.Name).IsUnique();
        modelBuilder.Entity<FinanceCategory>().HasIndex(c => c.Name).IsUnique();
        modelBuilder.Entity<FinanceCategoryRule>().HasIndex(r => r.Pattern);
        modelBuilder.Entity<FinanceCategoryRule>().HasIndex(r => r.Priority);
        modelBuilder.Entity<ExchangeRate>().HasIndex(r => new { r.Currency, r.EffectiveDate }).IsUnique();
        modelBuilder.Entity<ExchangeRate>().Property(r => r.RateToBase).HasColumnType("decimal(18,8)");

        modelBuilder.Entity<FinanceAccount>().Property(a => a.StartingBalance).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceAccount>().Property(a => a.Balance).HasColumnType("decimal(18,2)");

        modelBuilder.Entity<FinanceTransaction>()
            .HasOne(t => t.Account)
            .WithMany(a => a.Transactions)
            .HasForeignKey(t => t.AccountId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<FinanceTransaction>()
            .HasOne(t => t.TransferAccount)
            .WithMany()
            .HasForeignKey(t => t.TransferAccountId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<FinanceTransaction>().Property(t => t.Amount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceTransaction>().Property(t => t.Quantity).HasColumnType("decimal(28,8)");
        modelBuilder.Entity<FinanceTransaction>().Property(t => t.PricePerUnit).HasColumnType("decimal(18,8)");
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => t.OccurredOn);
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => t.Category);
        modelBuilder.Entity<FinanceTransaction>().HasIndex(t => t.Symbol);

        modelBuilder.Entity<TransactionSplit>()
            .HasOne(s => s.Transaction)
            .WithMany(t => t.Splits)
            .HasForeignKey(s => s.TransactionId)
            .OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<TransactionSplit>().Property(s => s.Amount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<TransactionSplit>().HasIndex(s => s.TransactionId);
        modelBuilder.Entity<TransactionSplit>().HasIndex(s => s.Category);

        modelBuilder.Entity<Holding>()
            .HasOne(h => h.Account)
            .WithMany(a => a.Holdings)
            .HasForeignKey(h => h.AccountId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<Holding>().Property(h => h.Quantity).HasColumnType("decimal(28,8)");
        modelBuilder.Entity<Holding>().Property(h => h.AverageCost).HasColumnType("decimal(18,8)");
        modelBuilder.Entity<Holding>().Property(h => h.LastPrice).HasColumnType("decimal(18,8)");
        modelBuilder.Entity<Holding>().HasIndex(h => new { h.AccountId, h.Symbol }).IsUnique();

        modelBuilder.Entity<MonthlyAccountSummary>()
            .HasOne(s => s.Account)
            .WithMany()
            .HasForeignKey(s => s.AccountId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<MonthlyAccountSummary>().Property(s => s.Income).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<MonthlyAccountSummary>().Property(s => s.Expenses).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<MonthlyAccountSummary>().Property(s => s.OpeningBalance).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<MonthlyAccountSummary>().Property(s => s.ClosingBalance).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<MonthlyAccountSummary>().HasIndex(s => new { s.AccountId, s.Month }).IsUnique();

        modelBuilder.Entity<FinanceBudget>().Property(x => x.LimitAmount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<FinanceBudget>().HasIndex(x => new { x.Month, x.Category }).IsUnique();

        modelBuilder.Entity<SavingsGoal>()
            .HasOne(g => g.Account)
            .WithMany()
            .HasForeignKey(g => g.AccountId)
            .OnDelete(DeleteBehavior.SetNull);
        modelBuilder.Entity<SavingsGoal>().Property(g => g.TargetAmount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<SavingsGoal>().Property(g => g.CurrentAmount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<SavingsGoal>().HasIndex(g => g.Status);

        modelBuilder.Entity<AccountBalanceSnapshot>()
            .HasOne(s => s.Account)
            .WithMany(a => a.BalanceSnapshots)
            .HasForeignKey(s => s.AccountId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<AccountBalanceSnapshot>().Property(s => s.ActualBalance).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<AccountBalanceSnapshot>().Property(s => s.ExpectedBalance).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<AccountBalanceSnapshot>().Property(s => s.Difference).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<AccountBalanceSnapshot>().HasIndex(s => new { s.AccountId, s.SnapshotDate }).IsUnique();

        modelBuilder.Entity<Subscription>()
            .HasOne(s => s.Account)
            .WithMany(a => a.Subscriptions)
            .HasForeignKey(s => s.AccountId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<Subscription>().Property(s => s.Amount).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<Subscription>().Property(s => s.BillingIntervalUnit).HasConversion<int>();
        modelBuilder.Entity<Subscription>().HasIndex(s => s.NextDueOn);

        modelBuilder.Entity<NetWorthSnapshot>().Property(s => s.AccountNetWorth).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<NetWorthSnapshot>().Property(s => s.HoldingsMarketValue).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<NetWorthSnapshot>().Property(s => s.HoldingsCostBasis).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<NetWorthSnapshot>().Property(s => s.InventoryValue).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<NetWorthSnapshot>().Property(s => s.NetWorth).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<NetWorthSnapshot>().HasIndex(s => s.SnapshotDate).IsUnique();

        modelBuilder.Entity<Notification>().HasIndex(n => n.Source).IsUnique();
        modelBuilder.Entity<Notification>().HasIndex(n => new { n.Status, n.CreatedAt }).IsDescending(false, true);
        modelBuilder.Entity<Notification>().HasIndex(n => n.CreatedAt);

        modelBuilder.Entity<Loan>()
            .HasOne(l => l.Account)
            .WithMany()
            .HasForeignKey(l => l.AccountId)
            .OnDelete(DeleteBehavior.SetNull);
        modelBuilder.Entity<Loan>().Property(l => l.Principal).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<Loan>().Property(l => l.AnnualInterestRate).HasColumnType("decimal(8,4)");
        modelBuilder.Entity<Loan>().Property(l => l.ExtraMonthlyPayment).HasColumnType("decimal(18,2)");
        modelBuilder.Entity<Loan>().HasIndex(l => l.Status);
    }
}
