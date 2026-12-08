using LuminaVault.Data;
using LuminaVault.Domain;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public sealed record NotificationCandidate(
    string Source,
    string Type,
    NotificationSeverity Severity,
    string Title,
    string Message,
    string? Link);

/// All notification mutations route through here so the Source-dedup invariant is
/// owned in one place. Scanners just describe what they detected; this service
/// decides whether to insert, update, or skip.
public class NotificationService
{
    public const string BatteryChargeType = "BatteryChargeDue";

    public static string BatteryChargeSourcePrefix(int itemId) =>
        $"item:{itemId}:battery-charge:";

    public static string BatteryChargeSource(int itemId, DateTime nextDue) =>
        $"{BatteryChargeSourcePrefix(itemId)}{nextDue:yyyy-MM-dd}";

    /// Upsert by Source. If a notification with the same Source already exists and is
    /// still Unread/Read, we leave it alone (don't re-spam the user). If it was
    /// Dismissed and the condition is still true, we resurface it.
    public async Task<Notification> UpsertAsync(
        AppDbContext db,
        string source,
        string type,
        NotificationSeverity severity,
        string title,
        string message,
        string? link,
        CancellationToken ct = default)
    {
        var results = await UpsertBatchAsync(
            db,
            [new NotificationCandidate(source, type, severity, title, message, link)],
            ct);
        return results[0];
    }

    /// Batches multiple notification upserts into a single SELECT and a single SaveChangesAsync.
    public async Task<List<Notification>> UpsertBatchAsync(
        AppDbContext db,
        IReadOnlyList<NotificationCandidate> candidates,
        CancellationToken ct = default)
    {
        if (candidates.Count == 0) return [];

        // Deduplicate by Source within the batch (last write wins).
        var deduped = new Dictionary<string, NotificationCandidate>(StringComparer.Ordinal);
        foreach (var c in candidates)
            deduped[c.Source] = c;

        var sources = deduped.Keys.ToList();
        var existingRows = await db.Notifications
            .Where(n => sources.Contains(n.Source))
            .ToListAsync(ct);
        var existingBySource = existingRows.ToDictionary(n => n.Source, StringComparer.Ordinal);

        var now = DateTime.UtcNow;
        var touched = new List<Notification>(deduped.Count);

        foreach (var candidate in deduped.Values)
        {
            if (existingBySource.TryGetValue(candidate.Source, out var existing))
            {
                if (existing.Status == NotificationStatus.Dismissed)
                {
                    existing.Status = NotificationStatus.Unread;
                    existing.DismissedAt = null;
                    existing.ReadAt = null;
                    existing.CreatedAt = now;
                }
                existing.Title = candidate.Title;
                existing.Message = candidate.Message;
                existing.Link = candidate.Link;
                existing.Severity = candidate.Severity;
                touched.Add(existing);
            }
            else
            {
                var notification = new Notification
                {
                    Source = candidate.Source,
                    Type = candidate.Type,
                    Severity = candidate.Severity,
                    Title = candidate.Title,
                    Message = candidate.Message,
                    Link = candidate.Link,
                    Status = NotificationStatus.Unread,
                    CreatedAt = now,
                };
                db.Notifications.Add(notification);
                touched.Add(notification);
            }
        }

        try
        {
            await db.SaveChangesAsync(ct);
            return touched;
        }
        catch (DbUpdateException)
        {
            // Concurrent scan (e.g. manual /scan racing the background worker) hit the
            // unique index on Source. Retry once against the latest DB rows.
            db.ChangeTracker.Clear();
            var reloaded = await db.Notifications
                .Where(n => sources.Contains(n.Source))
                .ToListAsync(ct);
            var reloadedMap = reloaded.ToDictionary(n => n.Source, StringComparer.Ordinal);
            var retried = new List<Notification>(deduped.Count);
            foreach (var candidate in deduped.Values)
            {
                if (reloadedMap.TryGetValue(candidate.Source, out var existing))
                {
                    if (existing.Status == NotificationStatus.Dismissed)
                    {
                        existing.Status = NotificationStatus.Unread;
                        existing.DismissedAt = null;
                        existing.ReadAt = null;
                        existing.CreatedAt = now;
                    }
                    existing.Title = candidate.Title;
                    existing.Message = candidate.Message;
                    existing.Link = candidate.Link;
                    existing.Severity = candidate.Severity;
                    retried.Add(existing);
                }
                else
                {
                    var notification = new Notification
                    {
                        Source = candidate.Source,
                        Type = candidate.Type,
                        Severity = candidate.Severity,
                        Title = candidate.Title,
                        Message = candidate.Message,
                        Link = candidate.Link,
                        Status = NotificationStatus.Unread,
                        CreatedAt = now,
                    };
                    db.Notifications.Add(notification);
                    retried.Add(notification);
                }
            }
            await db.SaveChangesAsync(ct);
            return retried;
        }
    }

    public Task<int> DismissBatteryChargeAlertsAsync(AppDbContext db, int itemId, CancellationToken ct = default)
    {
        var prefix = BatteryChargeSourcePrefix(itemId);
        var now = DateTime.UtcNow;
        return db.Notifications
            .Where(n => n.Type == BatteryChargeType && n.Source.StartsWith(prefix) && n.Status != NotificationStatus.Dismissed)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(n => n.Status, NotificationStatus.Dismissed)
                .SetProperty(n => n.DismissedAt, now), ct);
    }
}
