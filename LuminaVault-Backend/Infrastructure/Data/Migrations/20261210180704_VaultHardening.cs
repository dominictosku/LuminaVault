using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LuminaVault.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class VaultHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Notifications_Status",
                table: "Notifications");

            migrationBuilder.DropIndex(
                name: "IX_FinanceTransactions_AccountId",
                table: "FinanceTransactions");

            migrationBuilder.DropIndex(
                name: "IX_FinanceBudgets_Category_Month",
                table: "FinanceBudgets");

            migrationBuilder.AlterColumn<int>(
                name: "Id",
                table: "Users",
                type: "INTEGER",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "INTEGER")
                .OldAnnotation("Sqlite:Autoincrement", true);

            migrationBuilder.AddColumn<long>(
                name: "LastTotpTimeStep",
                table: "Users",
                type: "INTEGER",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "MfaChallengeExpiresAt",
                table: "Users",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "MfaChallengeHash",
                table: "Users",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Version",
                table: "Subscriptions",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "Version",
                table: "Items",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "RecurrenceKey",
                table: "FinanceTransactions",
                type: "TEXT",
                maxLength: 120,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Version",
                table: "FinanceTransactions",
                type: "TEXT",
                nullable: false,
                defaultValue: "");

            migrationBuilder.CreateTable(
                name: "UserSessions",
                columns: table => new
                {
                    Id = table.Column<string>(type: "TEXT", nullable: false),
                    UserId = table.Column<int>(type: "INTEGER", nullable: false),
                    Device = table.Column<string>(type: "TEXT", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                    LastUsedAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                    ExpiresAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                    RevokedAt = table.Column<DateTime>(type: "TEXT", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserSessions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_UserSessions_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "RefreshCredentials",
                columns: table => new
                {
                    Hash = table.Column<string>(type: "TEXT", nullable: false),
                    SessionId = table.Column<string>(type: "TEXT", nullable: false),
                    Consumed = table.Column<bool>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RefreshCredentials", x => x.Hash);
                    table.ForeignKey(
                        name: "FK_RefreshCredentials_UserSessions_SessionId",
                        column: x => x.SessionId,
                        principalTable: "UserSessions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "CK_Users_SingleUser",
                table: "Users",
                sql: "Id = 1");

            migrationBuilder.CreateIndex(
                name: "IX_Notifications_Status_CreatedAt",
                table: "Notifications",
                columns: new[] { "Status", "CreatedAt" },
                descending: new[] { false, true });

            migrationBuilder.CreateIndex(
                name: "IX_Items_HasLithiumBattery",
                table: "Items",
                column: "HasLithiumBattery");

            migrationBuilder.CreateIndex(
                name: "IX_Items_UpdatedAt_Id",
                table: "Items",
                columns: new[] { "UpdatedAt", "Id" },
                descending: new bool[0]);

            migrationBuilder.CreateIndex(
                name: "IX_FinanceTransactions_AccountId_OccurredOn",
                table: "FinanceTransactions",
                columns: new[] { "AccountId", "OccurredOn" });

            migrationBuilder.CreateIndex(
                name: "IX_FinanceTransactions_OccurredOn_Id",
                table: "FinanceTransactions",
                columns: new[] { "OccurredOn", "Id" },
                descending: new bool[0]);

            migrationBuilder.CreateIndex(
                name: "IX_FinanceTransactions_RecurrenceKey",
                table: "FinanceTransactions",
                column: "RecurrenceKey",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_FinanceTransactions_Status_OccurredOn",
                table: "FinanceTransactions",
                columns: new[] { "Status", "OccurredOn" });

            migrationBuilder.CreateIndex(
                name: "IX_FinanceBudgets_Month_Category",
                table: "FinanceBudgets",
                columns: new[] { "Month", "Category" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_RefreshCredentials_SessionId",
                table: "RefreshCredentials",
                column: "SessionId");

            migrationBuilder.CreateIndex(
                name: "IX_UserSessions_ExpiresAt",
                table: "UserSessions",
                column: "ExpiresAt");

            migrationBuilder.CreateIndex(
                name: "IX_UserSessions_UserId",
                table: "UserSessions",
                column: "UserId");
            migrationBuilder.Sql("""
                UPDATE Items SET Version = lower(hex(randomblob(16)));
                UPDATE Subscriptions SET Version = lower(hex(randomblob(16)));
                UPDATE FinanceTransactions SET Version = lower(hex(randomblob(16)));
                WITH RECURSIVE tags(Id, token, rest) AS (
                 SELECT Id, '', TagsCsv || ',' FROM FinanceTransactions
                 UNION ALL SELECT Id, substr(rest,1,instr(rest,',')-1), substr(rest,instr(rest,',')+1) FROM tags WHERE rest <> ''
                ), candidates AS (SELECT Id, trim(token) AS token FROM tags WHERE trim(token) GLOB 'subscription:[0-9]*:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
                firsts AS (SELECT MIN(Id) AS Id, token FROM candidates GROUP BY token)
                UPDATE FinanceTransactions SET RecurrenceKey = (SELECT token FROM firsts WHERE firsts.Id = FinanceTransactions.Id LIMIT 1);
                CREATE VIRTUAL TABLE ItemSearch USING fts5(Id UNINDEXED, Text, tokenize='trigram');
                INSERT INTO ItemSearch(Id, Text) SELECT t.Id, coalesce(t.Name, '') || char(10) || coalesce(t.Category, '') || char(10) || coalesce(t.Brand, '') || char(10) || coalesce(t.Model, '') || char(10) || coalesce(t.SerialNumber, '') || char(10) || coalesce(t.TagsCsv, '') FROM Items t;
                CREATE TRIGGER ItemSearch_insert AFTER INSERT ON Items BEGIN INSERT INTO ItemSearch(Id, Text) VALUES (new.Id, coalesce(new.Name, '') || char(10) || coalesce(new.Category, '') || char(10) || coalesce(new.Brand, '') || char(10) || coalesce(new.Model, '') || char(10) || coalesce(new.SerialNumber, '') || char(10) || coalesce(new.TagsCsv, '')); END;
                CREATE TRIGGER ItemSearch_update AFTER UPDATE ON Items BEGIN DELETE FROM ItemSearch WHERE Id = old.Id; INSERT INTO ItemSearch(Id, Text) VALUES (new.Id, coalesce(new.Name, '') || char(10) || coalesce(new.Category, '') || char(10) || coalesce(new.Brand, '') || char(10) || coalesce(new.Model, '') || char(10) || coalesce(new.SerialNumber, '') || char(10) || coalesce(new.TagsCsv, '')); END;
                CREATE TRIGGER ItemSearch_delete AFTER DELETE ON Items BEGIN DELETE FROM ItemSearch WHERE Id = old.Id; END;
                CREATE VIRTUAL TABLE TransactionSearch USING fts5(Id UNINDEXED, Text, tokenize='trigram');
                INSERT INTO TransactionSearch(Id, Text) SELECT t.Id, coalesce(t.Payee, '') || char(10) || coalesce(t.Category, '') || char(10) || coalesce(t.Description, '') || char(10) || coalesce(t.Notes, '') || char(10) || coalesce(t.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = t.Id),'') FROM FinanceTransactions t;
                CREATE TRIGGER TransactionSearch_insert AFTER INSERT ON FinanceTransactions BEGIN INSERT INTO TransactionSearch(Id, Text) VALUES (new.Id, coalesce(new.Payee, '') || char(10) || coalesce(new.Category, '') || char(10) || coalesce(new.Description, '') || char(10) || coalesce(new.Notes, '') || char(10) || coalesce(new.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = new.Id),'')); END;
                CREATE TRIGGER TransactionSearch_update AFTER UPDATE ON FinanceTransactions BEGIN DELETE FROM TransactionSearch WHERE Id = old.Id; INSERT INTO TransactionSearch(Id, Text) VALUES (new.Id, coalesce(new.Payee, '') || char(10) || coalesce(new.Category, '') || char(10) || coalesce(new.Description, '') || char(10) || coalesce(new.Notes, '') || char(10) || coalesce(new.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = new.Id),'')); END;
                CREATE TRIGGER TransactionSearch_delete AFTER DELETE ON FinanceTransactions BEGIN DELETE FROM TransactionSearch WHERE Id = old.Id; END;
                CREATE TRIGGER TransactionSearch_split_insert AFTER INSERT ON TransactionSplits BEGIN DELETE FROM TransactionSearch WHERE Id IN (new.TransactionId); INSERT INTO TransactionSearch(Id, Text) SELECT t.Id, coalesce(t.Payee, '') || char(10) || coalesce(t.Category, '') || char(10) || coalesce(t.Description, '') || char(10) || coalesce(t.Notes, '') || char(10) || coalesce(t.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = t.Id),'') FROM FinanceTransactions t WHERE t.Id IN (new.TransactionId); END;
                CREATE TRIGGER TransactionSearch_split_update AFTER UPDATE ON TransactionSplits BEGIN DELETE FROM TransactionSearch WHERE Id IN (old.TransactionId, new.TransactionId); INSERT INTO TransactionSearch(Id, Text) SELECT t.Id, coalesce(t.Payee, '') || char(10) || coalesce(t.Category, '') || char(10) || coalesce(t.Description, '') || char(10) || coalesce(t.Notes, '') || char(10) || coalesce(t.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = t.Id),'') FROM FinanceTransactions t WHERE t.Id IN (old.TransactionId, new.TransactionId); END;
                CREATE TRIGGER TransactionSearch_split_delete AFTER DELETE ON TransactionSplits BEGIN DELETE FROM TransactionSearch WHERE Id IN (old.TransactionId); INSERT INTO TransactionSearch(Id, Text) SELECT t.Id, coalesce(t.Payee, '') || char(10) || coalesce(t.Category, '') || char(10) || coalesce(t.Description, '') || char(10) || coalesce(t.Notes, '') || char(10) || coalesce(t.TagsCsv, '') || char(10) || coalesce((SELECT group_concat(Category, char(10)) FROM TransactionSplits WHERE TransactionId = t.Id),'') FROM FinanceTransactions t WHERE t.Id IN (old.TransactionId); END;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TRIGGER IF EXISTS ItemSearch_insert; DROP TRIGGER IF EXISTS ItemSearch_update; DROP TRIGGER IF EXISTS ItemSearch_delete; DROP TRIGGER IF EXISTS TransactionSearch_insert; DROP TRIGGER IF EXISTS TransactionSearch_update; DROP TRIGGER IF EXISTS TransactionSearch_delete; DROP TRIGGER IF EXISTS TransactionSearch_split_insert; DROP TRIGGER IF EXISTS TransactionSearch_split_update; DROP TRIGGER IF EXISTS TransactionSearch_split_delete; DROP TABLE IF EXISTS ItemSearch; DROP TABLE IF EXISTS TransactionSearch;");
            migrationBuilder.DropTable(
                name: "RefreshCredentials");

            migrationBuilder.DropTable(
                name: "UserSessions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_Users_SingleUser",
                table: "Users");

            migrationBuilder.DropIndex(
                name: "IX_Notifications_Status_CreatedAt",
                table: "Notifications");

            migrationBuilder.DropIndex(
                name: "IX_Items_HasLithiumBattery",
                table: "Items");

            migrationBuilder.DropIndex(
                name: "IX_Items_UpdatedAt_Id",
                table: "Items");

            migrationBuilder.DropIndex(
                name: "IX_FinanceTransactions_AccountId_OccurredOn",
                table: "FinanceTransactions");

            migrationBuilder.DropIndex(
                name: "IX_FinanceTransactions_OccurredOn_Id",
                table: "FinanceTransactions");

            migrationBuilder.DropIndex(
                name: "IX_FinanceTransactions_RecurrenceKey",
                table: "FinanceTransactions");

            migrationBuilder.DropIndex(
                name: "IX_FinanceTransactions_Status_OccurredOn",
                table: "FinanceTransactions");

            migrationBuilder.DropIndex(
                name: "IX_FinanceBudgets_Month_Category",
                table: "FinanceBudgets");

            migrationBuilder.DropColumn(
                name: "LastTotpTimeStep",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "MfaChallengeExpiresAt",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "MfaChallengeHash",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "Version",
                table: "Subscriptions");

            migrationBuilder.DropColumn(
                name: "Version",
                table: "Items");

            migrationBuilder.DropColumn(
                name: "RecurrenceKey",
                table: "FinanceTransactions");

            migrationBuilder.DropColumn(
                name: "Version",
                table: "FinanceTransactions");

            migrationBuilder.AlterColumn<int>(
                name: "Id",
                table: "Users",
                type: "INTEGER",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "INTEGER")
                .Annotation("Sqlite:Autoincrement", true);

            migrationBuilder.CreateIndex(
                name: "IX_Notifications_Status",
                table: "Notifications",
                column: "Status");

            migrationBuilder.CreateIndex(
                name: "IX_FinanceTransactions_AccountId",
                table: "FinanceTransactions",
                column: "AccountId");

            migrationBuilder.CreateIndex(
                name: "IX_FinanceBudgets_Category_Month",
                table: "FinanceBudgets",
                columns: new[] { "Category", "Month" },
                unique: true);
        }
    }
}
