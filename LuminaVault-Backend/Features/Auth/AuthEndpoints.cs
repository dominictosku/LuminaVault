using System.Security.Cryptography;
using LuminaVault.Auth;
using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record AuthRequest(string? Username, string? Password, string? SetupSecret = null,
    string? TotpCode = null, string? RecoveryCode = null, string? ChallengeToken = null);
public record AuthStatusResponse(bool HasUser, bool RequiresSetupSecret);
public record AuthResponse(string Token, string Username, string? RefreshToken = null);
public record RefreshRequest(string? RefreshToken = null);
public record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);
public record TwoFactorChallengeResponse(bool TwoFactorRequired, string? Error, string ChallengeToken);
public record DeviceSessionDto(string Id, string Device, DateTime CreatedAt, DateTime LastUsedAt, DateTime ExpiresAt, bool Current);

public static class AuthEndpoints
{
    public static IEndpointRouteBuilder MapAuth(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/auth").WithTags("Auth");
        g.MapGet("/status", async (AppDbContext db, AuthSetupOptions setup, IHostEnvironment env, CancellationToken ct) =>
        {
            var hasUser = await db.Users.AnyAsync(ct);
            return TypedResults.Ok(new AuthStatusResponse(hasUser, !hasUser && setup.RequiresRegistrationSecret(env)));
        }).AllowAnonymous();

        g.MapPost("/register", async (HttpContext ctx, [FromBody] AuthRequest req, AppDbContext db,
            SessionService sessions, IPasswordHasher hasher, AuthSetupOptions setup, SecurityStampCache stampCache, IHostEnvironment env) =>
        {
            if (await db.Users.AnyAsync(ctx.RequestAborted))
                return Problem.Conflict("A user already exists. This is a single-user app.");
            if (setup.RequiresRegistrationSecret(env))
            {
                if (!setup.HasRegistrationSecret) return Problem.BadRequest("Set LUMINA_SETUP_SECRET before registering the first user.");
                if (!setup.VerifyRegistrationSecret(req.SetupSecret)) return Problem.BadRequest("Setup secret is incorrect.");
            }
            if (string.IsNullOrWhiteSpace(req.Username) || req.Username.Trim().Length > 64 || string.IsNullOrEmpty(req.Password) || req.Password.Length < 8)
                return Problem.BadRequest("Username required (max 64 characters) and password must be at least 8 chars.");
            // The fixed primary key and CHECK constraint enforce single-user registration even
            // when two callers pass the existence check concurrently.
            var user = new User { Id = 1, Username = req.Username.Trim(), PasswordHash = hasher.Hash(req.Password) };
            db.Users.Add(user);
            try { await db.SaveChangesAsync(ctx.RequestAborted); }
            catch (DbUpdateException) { return Problem.Conflict("A user already exists. This is a single-user app."); }
            stampCache.Set(user.Id, user.SecurityStamp);
            return Results.Ok(await sessions.CreateAsync(user, ctx));
        }).Produces<AuthResponse>().AllowAnonymous().RequireRateLimiting("auth");

        g.MapPost("/login", async (HttpContext ctx, [FromBody] AuthRequest req, AppDbContext db,
            SessionService sessions, IPasswordHasher hasher, TotpService totp, AuthSecretProtector protector) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ctx.RequestAborted);
            User? user;
            if (!string.IsNullOrEmpty(req.ChallengeToken))
            {
                if (req.ChallengeToken.Length > 256) return Results.Unauthorized();
                var hash = SessionService.Hash(req.ChallengeToken);
                user = await db.Users.SingleOrDefaultAsync(u => u.MfaChallengeHash == hash && u.MfaChallengeExpiresAt > DateTime.UtcNow, ctx.RequestAborted);
                if (user is null || !user.TwoFactorEnabled) return Results.Unauthorized();
            }
            else
            {
                if (string.IsNullOrWhiteSpace(req.Username) || string.IsNullOrEmpty(req.Password)) return Results.Unauthorized();
                var username = req.Username.Trim();
                user = await db.Users.SingleOrDefaultAsync(u => u.Username == username, ctx.RequestAborted);
                if (user is null || !hasher.Verify(req.Password, user.PasswordHash)) return Results.Unauthorized();
                if (user.TwoFactorEnabled)
                {
                    var challenge = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
                    user.MfaChallengeHash = SessionService.Hash(challenge);
                    user.MfaChallengeExpiresAt = DateTime.UtcNow.AddMinutes(5);
                    await db.SaveChangesAsync(ctx.RequestAborted);
                    await transaction.CommitAsync(ctx.RequestAborted);
                    return Challenge(challenge, null);
                }
            }
            if (user.TwoFactorEnabled)
            {
                if (!string.IsNullOrWhiteSpace(req.TotpCode))
                {
                    var step = totp.MatchTimeStep(protector.Unprotect(user.TwoFactorSecret ?? ""), req.TotpCode, user.LastTotpTimeStep);
                    if (!step.HasValue) return Challenge(req.ChallengeToken!, "Invalid or already used authentication code.");
                    user.LastTotpTimeStep = step;
                }
                else
                {
                    var codes = user.TwoFactorRecoveryCodes;
                    if (string.IsNullOrWhiteSpace(req.RecoveryCode) || !RecoveryCodes.TryConsume(ref codes, req.RecoveryCode))
                        return Challenge(req.ChallengeToken!, "Invalid recovery code.");
                    user.TwoFactorRecoveryCodes = codes;
                }
                user.MfaChallengeHash = null;
                user.MfaChallengeExpiresAt = null;
            }
            var response = await sessions.CreateAsync(user, ctx);
            await transaction.CommitAsync(ctx.RequestAborted);
            return Results.Ok(response);
        }).Produces<AuthResponse>().Produces<TwoFactorChallengeResponse>(401).AllowAnonymous().RequireRateLimiting("login");

        g.MapPost("/refresh", async (HttpContext ctx, RefreshRequest req, SessionService sessions) =>
        {
            var response = await sessions.RefreshAsync(ctx, req.RefreshToken);
            return response is null ? Results.Unauthorized() : Results.Ok(response);
        }).Produces<AuthResponse>().AllowAnonymous().RequireRateLimiting("auth");

        g.MapPost("/logout", async (HttpContext ctx, AppDbContext db) =>
        {
            var id = ctx.User.FindFirst("sid")?.Value;
            await db.UserSessions.Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, DateTime.UtcNow), ctx.RequestAborted);
            SessionService.ClearCookie(ctx);
            return Results.NoContent();
        }).RequireAuthorization();

        g.MapGet("/sessions", async (HttpContext ctx, AppDbContext db) =>
        {
            var current = ctx.User.FindFirst("sid")?.Value;
            return TypedResults.Ok(await db.UserSessions.AsNoTracking()
                .Where(s => s.RevokedAt == null && s.ExpiresAt > DateTime.UtcNow)
                .OrderByDescending(s => s.LastUsedAt)
                .Select(s => new DeviceSessionDto(s.Id, s.Device, s.CreatedAt, s.LastUsedAt, s.ExpiresAt, s.Id == current))
                .ToArrayAsync(ctx.RequestAborted));
        }).RequireAuthorization();
        g.MapDelete("/sessions/{id}", async (string id, AppDbContext db, CancellationToken ct) =>
        {
            await db.UserSessions.Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, DateTime.UtcNow), ct);
            return Results.NoContent();
        }).RequireAuthorization();

        g.MapPost("/change-password", async (HttpContext ctx, ChangePasswordRequest req, AppDbContext db,
            SessionService sessions, IPasswordHasher hasher, SecurityStampCache stampCache) =>
        {
            if (string.IsNullOrEmpty(req.CurrentPassword) || string.IsNullOrEmpty(req.NewPassword) || req.NewPassword.Length < 8)
                return Problem.BadRequest("Current password and a new password of at least 8 chars are required.");
            await using var transaction = await db.Database.BeginTransactionAsync(ctx.RequestAborted);
            var user = await db.Users.SingleAsync(u => u.Username == ctx.User.Identity!.Name, ctx.RequestAborted);
            if (!hasher.Verify(req.CurrentPassword, user.PasswordHash)) return Problem.BadRequest("Current password is incorrect.");
            user.PasswordHash = hasher.Hash(req.NewPassword);
            var response = await RotateSessions(user, ctx, sessions);
            await transaction.CommitAsync(ctx.RequestAborted);
            stampCache.Set(user.Id, user.SecurityStamp);
            return Results.Ok(response);
        }).Produces<AuthResponse>().RequireAuthorization().RequireRateLimiting("login");

        g.MapPost("/revoke-sessions", async (HttpContext ctx, AppDbContext db, SessionService sessions, SecurityStampCache stampCache) =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ctx.RequestAborted);
            var user = await db.Users.SingleAsync(u => u.Username == ctx.User.Identity!.Name, ctx.RequestAborted);
            var response = await RotateSessions(user, ctx, sessions);
            await transaction.CommitAsync(ctx.RequestAborted);
            stampCache.Set(user.Id, user.SecurityStamp);
            return Results.Ok(response);
        }).Produces<AuthResponse>().RequireAuthorization().RequireRateLimiting("auth");
        return app;
    }

    internal static async Task<AuthResponse> RotateSessions(User user, HttpContext ctx, SessionService sessions)
    {
        user.SecurityStamp = Guid.NewGuid().ToString("N");
        user.MfaChallengeHash = null;
        user.MfaChallengeExpiresAt = null;
        await sessions.RevokeAllAsync(user.Id, ctx.RequestAborted);
        return await sessions.CreateAsync(user, ctx);
    }
    private static IResult Challenge(string token, string? error) => Results.Json(new TwoFactorChallengeResponse(true, error, token), statusCode: 401);
}
