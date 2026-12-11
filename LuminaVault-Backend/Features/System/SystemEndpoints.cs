using System.Net;
using LuminaVault.Data;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record AppInfoDto(string App, string Version);
public record HealthStatusDto(string Status, string Database, string? Message = null);

public static class SystemEndpoints
{
    public static IEndpointRouteBuilder MapSystem(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/system/compatibility", () => TypedResults.Ok(new LuminaVault.Desktop.DesktopCompatibility(
            LuminaVault.Desktop.DesktopRuntime.ApiVersion,
            typeof(Program).Assembly.GetName().Version?.ToString(3) ?? "0.1.0", 1, 1)))
            .AllowAnonymous().WithTags("System");
        app.MapGet("/", () => TypedResults.Ok(new AppInfoDto("LuminaVault", "1.0")))
            .RequireAuthorization();

        // Authenticated API healthcheck for operators.
        app.MapGet("/api/health", async (AppDbContext db, IHostEnvironment env, ILoggerFactory loggerFactory, CancellationToken ct) =>
            await CheckHealth(db, env, loggerFactory, ct))
            .Produces<HealthStatusDto>()
            .WithTags("Health")
            .RequireAuthorization();

        // Unauthenticated container-only healthcheck. The public nginx config does not proxy
        // /internal/*, and the endpoint refuses non-loopback callers even on the Docker network.
        // Accepts both GET and HEAD so tools like `wget --spider` work too.
        app.MapMethods("/internal/health", ["GET", "HEAD"], async (HttpContext ctx, AppDbContext db, IHostEnvironment env, ILoggerFactory loggerFactory, CancellationToken ct) =>
        {
            var remoteIp = ctx.Connection.RemoteIpAddress;
            if (remoteIp is null || !IPAddress.IsLoopback(remoteIp))
                return Problem.NotFound();

            return await CheckHealth(db, env, loggerFactory, ct);
        })
        .WithTags("Health")
        .AllowAnonymous();

        return app;
    }

    private static async Task<IResult> CheckHealth(
        AppDbContext db,
        IHostEnvironment env,
        ILoggerFactory loggerFactory,
        CancellationToken ct)
    {
        try
        {
            await db.Database.ExecuteSqlRawAsync("SELECT 1", ct);
            return Results.Ok(new HealthStatusDto("ok", "ok"));
        }
        catch (Exception ex)
        {
            loggerFactory.CreateLogger("Health").LogError(ex, "Database health check failed.");
            var message = env.IsDevelopment() ? ex.Message : "Database check failed.";
            return Results.Json(
                new HealthStatusDto("degraded", "error", message),
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }
    }
}
