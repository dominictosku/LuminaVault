using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Storage;
using LuminaVault.Validation;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record ItemPageDto(ItemDto[] Items, string? NextCursor);
public record ItemModelUploadDto(string ModelUrl);
public record ItemStatsByRoomDto(int RoomId, string RoomName, int Count);
public record RecentItemSummaryDto(int Id, string Name, DateTime CreatedAt);
public record ItemStatsSummaryDto(
    int TotalItems,
    decimal TotalValue,
    ItemStatsByRoomDto[] ByRoom,
    RecentItemSummaryDto[] Recent);

public sealed record ItemQuery(
    string? Search,
    int? FurnitureId,
    int? ContainerId,
    int? RoomId,
    bool? NeedsBatteryCharge,
    string? Cursor,
    int? PageSize);

/// Scoped vertical-slice service for home inventory items (search/cursor paging,
/// CRUD, battery maintenance, 3D model storage, and inventory stats).
public sealed class ItemService
{
    private readonly AppDbContext _db;
    private readonly UploadStorage _uploads;
    private readonly NotificationService _notifications;

    public ItemService(AppDbContext db, UploadStorage uploads, NotificationService notifications)
    {
        _db = db;
        _uploads = uploads;
        _notifications = notifications;
    }

    private static readonly UploadSaveOptions ModelUploadOptions = new()
    {
        MaxBytes = 50 * 1024 * 1024,
        MaxSizeMessage = "Max 50MB.",
        AllowedExtensions = [".glb", ".gltf"],
        UnsupportedTypeMessage = "Only .glb or .gltf files are allowed.",
        ContentTypeForExtension = (extension, _) =>
            extension == ".glb" ? "model/gltf-binary" : "model/gltf+json"
    };

    public async Task<ItemPageDto> ListAsync(ItemQuery filter, CancellationToken ct = default)
    {
        var query = _db.Items
            .AsNoTracking()
            .Include(i => i.Photos)
            .Include(i => i.Attachments)
            .Include(i => i.Room)
            .Include(i => i.Furniture).ThenInclude(f => f!.Room)
            .Include(i => i.Container)
            .AsQueryable();

        if (filter.NeedsBatteryCharge == true)
            query = query.Where(i => i.HasLithiumBattery);

        if (!string.IsNullOrWhiteSpace(filter.Search))
        {
            var s = filter.Search.Trim().ToLower();
            query = query.Where(i =>
                i.Name.ToLower().Contains(s) ||
                (i.Category ?? "").ToLower().Contains(s) ||
                (i.Brand ?? "").ToLower().Contains(s) ||
                (i.Model ?? "").ToLower().Contains(s) ||
                (i.SerialNumber ?? "").ToLower().Contains(s) ||
                i.TagsCsv.ToLower().Contains(s));
        }
        if (filter.FurnitureId.HasValue) query = query.Where(i => i.FurnitureId == filter.FurnitureId);
        if (filter.ContainerId.HasValue) query = query.Where(i => i.ContainerId == filter.ContainerId);
        if (filter.RoomId.HasValue) query = query.Where(i =>
            i.RoomId == filter.RoomId ||
            (i.Furniture != null && i.Furniture.RoomId == filter.RoomId));

        if (ItemCursor.TryDecode(filter.Cursor, out var cursorUpdated, out var cursorId))
        {
            query = query.Where(i =>
                i.UpdatedAt < cursorUpdated ||
                (i.UpdatedAt == cursorUpdated && i.Id < cursorId));
        }

        var size = Math.Clamp(filter.PageSize ?? 100, 1, 500);
        List<Item> page;
        if (filter.NeedsBatteryCharge == true)
        {
            page = new List<Item>(size + 1);
            var now = DateTime.UtcNow;
            var chunkSize = Math.Max(size + 1, 100);
            var chunkQuery = query;
            while (page.Count <= size)
            {
                var chunk = await chunkQuery
                    .OrderByDescending(i => i.UpdatedAt)
                    .ThenByDescending(i => i.Id)
                    .Take(chunkSize)
                    .ToListAsync(ct);
                if (chunk.Count == 0) break;

                foreach (var candidate in chunk)
                {
                    if (!candidate.NeedsBatteryCharge(now)) continue;
                    page.Add(candidate);
                    if (page.Count > size) break;
                }

                if (chunk.Count < chunkSize || page.Count > size) break;
                var lastSeen = chunk[^1];
                var lastUpdated = lastSeen.UpdatedAt;
                var lastId = lastSeen.Id;
                chunkQuery = query.Where(i =>
                    i.UpdatedAt < lastUpdated ||
                    (i.UpdatedAt == lastUpdated && i.Id < lastId));
            }
        }
        else
        {
            page = await query
                .OrderByDescending(i => i.UpdatedAt)
                .ThenByDescending(i => i.Id)
                .Take(size + 1)
                .ToListAsync(ct);
        }

        string? nextCursor = null;
        if (page.Count > size)
        {
            page.RemoveAt(page.Count - 1);
            var last = page[^1];
            nextCursor = ItemCursor.Encode(last.UpdatedAt, last.Id);
        }

        return new ItemPageDto(page.Select(ItemEndpoints.MapToDto).ToArray(), nextCursor);
    }

    public async Task<ItemDto?> GetByIdAsync(int id, CancellationToken ct = default)
    {
        var item = await _db.Items
            .AsNoTracking()
            .Include(x => x.Photos)
            .Include(x => x.Attachments)
            .Include(x => x.Room)
            .Include(x => x.Furniture).ThenInclude(f => f!.Room)
            .Include(x => x.Container)
            .FirstOrDefaultAsync(x => x.Id == id, ct);
        return item is null ? null : ItemEndpoints.MapToDto(item);
    }

    public async Task<(ItemDto? Created, IResult? Error)> CreateAsync(ItemInput input, CancellationToken ct = default)
    {
        if (await ValidateItemAsync(input, ct) is { } failure)
            return (null, failure);

        var item = new Item();
        ApplyInput(item, input);
        _db.Items.Add(item);
        await _db.SaveChangesAsync(ct);
        await LoadItemReferencesAsync(item, ct);
        return (ItemEndpoints.MapToDto(item), null);
    }

    public async Task<(ItemDto? Updated, IResult? Error, bool NotFound)> UpdateAsync(
        int id,
        ItemInput input,
        CancellationToken ct = default)
    {
        if (await ValidateItemAsync(input, ct) is { } failure)
            return (null, failure, false);

        var item = await _db.Items
            .Include(x => x.Photos)
            .Include(x => x.Attachments)
            .Include(x => x.Room)
            .Include(x => x.Furniture).ThenInclude(f => f!.Room)
            .Include(x => x.Container)
            .FirstOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return (null, null, true);

        ApplyInput(item, input);
        item.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        await LoadItemReferencesAsync(item, ct);
        return (ItemEndpoints.MapToDto(item), null, false);
    }

    public async Task<bool> DeleteAsync(int id, CancellationToken ct = default)
    {
        var item = await _db.Items
            .Include(x => x.Photos)
            .Include(x => x.Attachments)
            .FirstOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return false;

        var filesToDelete = item.Photos.Select(p => p.FileName)
            .Concat(item.Attachments.Select(a => a.FileName))
            .Append(item.ModelFileName)
            .ToList();
        _db.Items.Remove(item);
        await _db.SaveChangesAsync(ct);
        foreach (var fileName in filesToDelete)
            _uploads.DeleteIfExists(fileName);
        return true;
    }

    public async Task<ItemDto?> MarkChargedAsync(int id, CancellationToken ct = default)
    {
        var item = await _db.Items
            .Include(x => x.Photos)
            .Include(x => x.Attachments)
            .Include(x => x.Room)
            .Include(x => x.Furniture).ThenInclude(f => f!.Room)
            .Include(x => x.Container)
            .FirstOrDefaultAsync(x => x.Id == id, ct);
        if (item is null) return null;

        item.HasLithiumBattery = true;
        item.LastChargedAt = DateTime.UtcNow;
        item.UpdatedAt = DateTime.UtcNow;

        await _db.SaveChangesAsync(ct);
        await _notifications.DismissBatteryChargeAlertsAsync(_db, item.Id, ct);
        return ItemEndpoints.MapToDto(item);
    }

    public async Task<(ItemModelUploadDto? Result, IResult? Error, bool NotFound)> UploadModelAsync(
        int id,
        IFormFile file,
        CancellationToken ct = default)
    {
        var item = await _db.Items.FindAsync([id], ct);
        if (item is null) return (null, null, true);

        var saved = await _uploads.SaveAsync(file, ModelUploadOptions, ct);
        if (saved.Error is not null) return (null, Problem.BadRequest(saved.Error), false);

        var previousFile = item.ModelFileName;
        var upload = saved.Upload!;
        item.ModelFileName = upload.FileName;
        item.ModelContentType = upload.ContentType;
        item.UpdatedAt = DateTime.UtcNow;
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch
        {
            _uploads.DeleteIfExists(upload.FileName);
            throw;
        }
        _uploads.DeleteIfExists(previousFile);
        return (new ItemModelUploadDto($"/api/items/{item.Id}/model"), null, false);
    }

    public async Task<bool> DeleteModelAsync(int id, CancellationToken ct = default)
    {
        var item = await _db.Items.FindAsync([id], ct);
        if (item is null || item.ModelFileName is null) return false;
        var previousFile = item.ModelFileName;
        item.ModelFileName = null;
        item.ModelContentType = null;
        item.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        _uploads.DeleteIfExists(previousFile);
        return true;
    }

    public async Task<(string FilePath, string ContentType)?> ResolveModelFileAsync(int id, CancellationToken ct = default)
    {
        var item = await _db.Items.AsNoTracking()
            .Where(i => i.Id == id)
            .Select(i => new { i.ModelFileName, i.ModelContentType })
            .FirstOrDefaultAsync(ct);
        if (item?.ModelFileName is null) return null;
        var path = _uploads.GetExistingFilePath(item.ModelFileName);
        if (path is null) return null;
        return (path, item.ModelContentType ?? "application/octet-stream");
    }

    public async Task<ItemStatsSummaryDto> GetStatsSummaryAsync(CancellationToken ct = default)
    {
        var totalItems = await _db.Items.AsNoTracking().SumAsync(i => (int?)i.Quantity, ct) ?? 0;
        var totalValue = await _db.Items.AsNoTracking().SumAsync(i => (decimal?)(i.Value * i.Quantity), ct) ?? 0m;

        var rooms = await _db.Rooms.AsNoTracking().ToDictionaryAsync(r => r.Id, r => r.Name, ct);
        var itemLocations = await _db.Items.AsNoTracking()
            .Select(i => new
            {
                RoomId = i.RoomId ?? (i.Furniture != null ? i.Furniture.RoomId : (int?)null),
                i.Quantity
            })
            .Where(x => x.RoomId.HasValue)
            .ToListAsync(ct);
        var byRoom = itemLocations
            .GroupBy(x => x.RoomId!.Value)
            .Where(g => rooms.ContainsKey(g.Key))
            .Select(g => new ItemStatsByRoomDto(g.Key, rooms[g.Key], g.Sum(x => x.Quantity)))
            .OrderByDescending(x => x.Count)
            .ToArray();

        var recent = await _db.Items.AsNoTracking()
            .OrderByDescending(i => i.CreatedAt).Take(5)
            .Select(i => new RecentItemSummaryDto(i.Id, i.Name, i.CreatedAt))
            .ToArrayAsync(ct);
        return new ItemStatsSummaryDto(totalItems, totalValue, byRoom, recent);
    }

    private async Task<IResult?> ValidateItemAsync(ItemInput input, CancellationToken ct)
    {
        var basic = Validate.FirstFailure(
            Validate.Required(input.Name, "Item name"),
            input.Value is < 0m ? Problem.BadRequest("Value cannot be negative.") : null);
        if (basic is not null) return basic;

        if (input.RoomId is { } roomId && !await _db.Rooms.AnyAsync(r => r.Id == roomId, ct))
            return Problem.BadRequest("Selected room was not found.");
        if (input.FurnitureId is { } furnitureId && !await _db.Furniture.AnyAsync(f => f.Id == furnitureId, ct))
            return Problem.BadRequest("Selected furniture was not found.");
        if (input.ContainerId is { } containerId && !await _db.Containers.AnyAsync(c => c.Id == containerId, ct))
            return Problem.BadRequest("Selected container was not found.");
        return null;
    }

    private async Task LoadItemReferencesAsync(Item item, CancellationToken ct)
    {
        await _db.Entry(item).Reference(x => x.Room).LoadAsync(ct);
        await _db.Entry(item).Reference(x => x.Furniture).LoadAsync(ct);
        if (item.Furniture is not null)
            await _db.Entry(item.Furniture).Reference(f => f.Room).LoadAsync(ct);
        await _db.Entry(item).Reference(x => x.Container).LoadAsync(ct);
    }

    private static void ApplyInput(Item item, ItemInput input)
    {
        item.Name = input.Name.Trim();
        item.Category = string.IsNullOrWhiteSpace(input.Category) ? null : input.Category.Trim();
        item.Description = input.Description;
        item.Brand = input.Brand;
        item.Model = input.Model;
        item.SerialNumber = input.SerialNumber;
        item.Value = input.Value;
        item.PurchaseDate = input.PurchaseDate;
        item.WarrantyUntil = input.WarrantyUntil;
        item.Quantity = Math.Max(1, input.Quantity);
        item.Notes = input.Notes;
        item.TagsCsv = string.Join(",", (input.Tags ?? Array.Empty<string>())
            .Select(t => t.Trim()).Where(t => t.Length > 0));
        item.RoomId = input.RoomId;
        item.FurnitureId = input.FurnitureId;
        item.ContainerId = input.ContainerId;
        item.HasLithiumBattery = input.HasLithiumBattery;
        item.BatteryChargeIntervalMonths = input.HasLithiumBattery
            ? Math.Max(1, input.BatteryChargeIntervalMonths ?? 3)
            : null;
        item.LastChargedAt = input.HasLithiumBattery ? input.LastChargedAt : null;
    }
}
