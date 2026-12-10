using LuminaVault.Domain;

namespace LuminaVault.Data;

public sealed class ResourceVersionMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext ctx, AppDbContext db)
    {
        var parts = ctx.Request.Path.Value?.Trim('/').Split('/') ?? [];
        IVersionedEntity? entity = null;
        if (parts.Length >= 3 && int.TryParse(parts[^1], out var id))
        {
            if (parts.Length == 3 && parts[0] == "api" && parts[1] == "items") entity = await db.Items.FindAsync([id], ctx.RequestAborted);
            if (parts.Length == 4 && parts[0] == "api" && parts[1] == "finance")
                entity = parts[2] switch
                {
                    "transactions" => await db.FinanceTransactions.FindAsync([id], ctx.RequestAborted),
                    "subscriptions" => await db.Subscriptions.FindAsync([id], ctx.RequestAborted),
                    _ => null
                };
        }
        if (entity is not null)
        {
            if (ctx.Request.Method is "PUT" or "PATCH" or "DELETE" && ctx.Request.Headers.TryGetValue("If-Match", out var expected) && expected != $"\"{entity.Version}\"")
            {
                await Problem.Error(412, "This record changed. Reload it before saving.").ExecuteAsync(ctx);
                return;
            }
            ctx.Response.OnStarting(() => { ctx.Response.Headers.ETag = $"\"{entity.Version}\""; return Task.CompletedTask; });
        }
        await next(ctx);
    }
}
