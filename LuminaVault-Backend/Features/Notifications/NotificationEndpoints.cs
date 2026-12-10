using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record NotificationDto(
    int Id, string Type, NotificationSeverity Severity, string Title, string Message,
    string? Link, string Source, NotificationStatus Status,
    DateTime CreatedAt, DateTime? ReadAt, DateTime? DismissedAt);

public record NotificationCountsDto(int Unread, int Total);

public record NotificationScanResultDto(int Touched, DateTime ScannedAt);
public record NotificationMarkAllReadResultDto(int Updated);

public static class NotificationEndpoints
{
    public static IEndpointRouteBuilder MapNotifications(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/notifications").RequireAuthorization().WithTags("Notifications");

        group.MapGet("/", async (AppDbContext db, NotificationStatus? status, int limit = 200, CancellationToken ct = default) =>
        {
            var query = db.Notifications.AsNoTracking().AsQueryable();
            if (status.HasValue) query = query.Where(n => n.Status == status.Value);
            else query = query.Where(n => n.Status != NotificationStatus.Dismissed);
            var rows = await query
                .OrderByDescending(n => n.CreatedAt)
                .Take(Math.Clamp(limit, 1, 500))
                .ToListAsync(ct);
            return TypedResults.Ok(rows.Select(Map).ToArray());
        });

        group.MapGet("/counts", async (AppDbContext db, CancellationToken ct) =>
        {
            var unread = await db.Notifications.CountAsync(n => n.Status == NotificationStatus.Unread, ct);
            var total = await db.Notifications.CountAsync(n => n.Status != NotificationStatus.Dismissed, ct);
            return TypedResults.Ok(new NotificationCountsDto(unread, total));
        });

        group.MapPost("/{id:int}/read", async (int id, AppDbContext db) =>
        {
            var n = await db.Notifications.FindAsync(id);
            if (n is null) return Problem.NotFound("Notification not found.");
            if (n.Status == NotificationStatus.Unread)
            {
                n.Status = NotificationStatus.Read;
                n.ReadAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
            }
            return Results.Ok(Map(n));
        }).Produces<NotificationDto>();

        group.MapPost("/{id:int}/dismiss", async (int id, AppDbContext db) =>
        {
            var n = await db.Notifications.FindAsync(id);
            if (n is null) return Problem.NotFound("Notification not found.");
            n.Status = NotificationStatus.Dismissed;
            n.DismissedAt = DateTime.UtcNow;
            if (n.ReadAt is null) n.ReadAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            return Results.Ok(Map(n));
        }).Produces<NotificationDto>();

        group.MapPost("/mark-all-read", async (AppDbContext db, CancellationToken ct) =>
        {
            var now = DateTime.UtcNow;
            var updated = await db.Notifications
                .Where(n => n.Status == NotificationStatus.Unread)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(n => n.Status, NotificationStatus.Read)
                    .SetProperty(n => n.ReadAt, now), ct);
            return TypedResults.Ok(new NotificationMarkAllReadResultDto(updated));
        });

        group.MapDelete("/{id:int}", async (int id, AppDbContext db) =>
        {
            var n = await db.Notifications.FindAsync(id);
            if (n is null) return Problem.NotFound("Notification not found.");
            db.Notifications.Remove(n);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // Manual trigger — useful for testing, for a "rescan now" button, and for
        // the integration tests which can't wait 6 hours for the background tick.
        group.MapPost("/scan", async (NotificationScanner scanner, AppDbContext db, CancellationToken ct) =>
        {
            var touched = await scanner.ScanAllAsync(db, ct);
            return TypedResults.Ok(new NotificationScanResultDto(touched, DateTime.UtcNow));
        });

        return app;
    }

    static NotificationDto Map(Notification n) => new(
        n.Id, n.Type, n.Severity, n.Title, n.Message,
        n.Link, n.Source, n.Status,
        n.CreatedAt, n.ReadAt, n.DismissedAt);
}
