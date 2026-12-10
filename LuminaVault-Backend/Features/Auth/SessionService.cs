using System.Security.Cryptography;
using System.Text;
using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Auth;

public sealed class SessionService(AppDbContext db, JwtService jwt)
{
    public const string CookieName = "lv_refresh";
    public const string ClientHeader = "X-Lumina-Client";
    public static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    public static bool IsDesktop(HttpContext ctx) => ctx.Request.Headers[ClientHeader] == "desktop";

    public async Task<AuthResponse> CreateAsync(User user, HttpContext ctx)
    {
        var device = ctx.Request.Headers.UserAgent.ToString();
        var session = new UserSession { UserId = user.Id, Device = device[..Math.Min(device.Length, 200)] };
        db.UserSessions.Add(session);
        return await IssueAsync(user, session, ctx);
    }

    private async Task<AuthResponse> IssueAsync(User user, UserSession session, HttpContext ctx)
    {
        var secret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
        db.RefreshCredentials.Add(new RefreshCredential { Hash = Hash(secret), SessionId = session.Id });
        session.LastUsedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ctx.RequestAborted);
        if (!IsDesktop(ctx))
            ctx.Response.Cookies.Append(CookieName, secret, CookieOptions(ctx, session.ExpiresAt));
        ctx.Response.Headers.CacheControl = "no-store";
        return new AuthResponse(jwt.Issue(user, session.Id), user.Username, IsDesktop(ctx) ? secret : null);
    }

    public async Task<AuthResponse?> RefreshAsync(HttpContext ctx, string? suppliedToken)
    {
        // A custom header forces browser preflight and prevents form-based refresh CSRF.
        if (ctx.Request.Headers[ClientHeader] is not { Count: 1 } client ||
            (client != "web" && client != "desktop")) return null;
        var secret = IsDesktop(ctx) ? suppliedToken : ctx.Request.Cookies[CookieName];
        if (string.IsNullOrEmpty(secret) || secret.Length > 256) return null;

        await using var transaction = await db.Database.BeginTransactionAsync(ctx.RequestAborted);
        var hash = Hash(secret);
        var credential = await db.RefreshCredentials.Include(c => c.Session).ThenInclude(s => s!.User)
            .SingleOrDefaultAsync(c => c.Hash == hash, ctx.RequestAborted);
        var session = credential?.Session;
        if (session is null || session.RevokedAt.HasValue || session.ExpiresAt <= DateTime.UtcNow) return null;
        if (credential!.Consumed)
        {
            session.RevokedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ctx.RequestAborted);
            await transaction.CommitAsync(ctx.RequestAborted);
            ClearCookie(ctx);
            return null;
        }
        credential.Consumed = true;
        var response = await IssueAsync(session.User!, session, ctx);
        await transaction.CommitAsync(ctx.RequestAborted);
        return response;
    }

    public async Task RevokeAllAsync(int userId, CancellationToken ct)
    {
        await db.UserSessions.Where(s => s.UserId == userId && s.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, DateTime.UtcNow), ct);
    }

    public static void ClearCookie(HttpContext ctx) => ctx.Response.Cookies.Delete(CookieName, CookieOptions(ctx, DateTime.UtcNow));
    private static CookieOptions CookieOptions(HttpContext ctx, DateTime expires) => new()
    {
        HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Strict,
        Path = "/api/auth", Expires = new DateTimeOffset(expires), IsEssential = true
    };
}
