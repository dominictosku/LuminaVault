using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Data;

internal static class SearchIndex
{
    public static IQueryable<int> Items(AppDbContext db, string search) => search.Trim().Length >= 3
        ? db.Database.SqlQuery<int>($"SELECT CAST(Id AS INTEGER) AS Value FROM ItemSearch WHERE ItemSearch MATCH {Phrase(search)}")
        : db.Database.SqlQuery<int>($"SELECT CAST(Id AS INTEGER) AS Value FROM ItemSearch WHERE Text LIKE {Pattern(search)} ESCAPE '\\'");
    public static IQueryable<int> Transactions(AppDbContext db, string search) => search.Trim().Length >= 3
        ? db.Database.SqlQuery<int>($"SELECT CAST(Id AS INTEGER) AS Value FROM TransactionSearch WHERE TransactionSearch MATCH {Phrase(search)}")
        : db.Database.SqlQuery<int>($"SELECT CAST(Id AS INTEGER) AS Value FROM TransactionSearch WHERE Text LIKE {Pattern(search)} ESCAPE '\\'");
    private static string Phrase(string value) => "\"" + value.Trim().Replace("\"", "\"\"") + "\"";
    private static string Pattern(string value) => "%" + value.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
}
