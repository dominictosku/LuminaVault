using LuminaVault.Domain;
using Microsoft.AspNetCore.Mvc;

namespace LuminaVault.Endpoints;

public record ItemPhotoDto(int Id, string Url, string ContentType);

public record ItemDto(
    int Id, string Name, string? Category, string? Description, string? Brand, string? Model,
    string? SerialNumber, decimal? Value, DateTime? PurchaseDate, DateTime? WarrantyUntil,
    int Quantity, string? Notes, string[] Tags,
    int? FurnitureId, string? FurnitureName,
    int? ContainerId, string? ContainerName,
    int? RoomId, string? RoomName,
    DateTime CreatedAt, DateTime UpdatedAt,
    ItemPhotoDto[] Photos,
    DocumentAttachmentDto[] Attachments,
    string? ModelUrl,
    bool HasLithiumBattery = false,
    int? BatteryChargeIntervalMonths = null,
    DateTime? LastChargedAt = null,
    bool NeedsBatteryCharge = false,
    DateTime? NextBatteryChargeDue = null, string? Version = null);

public record ItemInput(
    string Name, string? Category, string? Description, string? Brand, string? Model,
    string? SerialNumber, decimal? Value, DateTime? PurchaseDate, DateTime? WarrantyUntil,
    int Quantity, string? Notes, string[] Tags,
    int? RoomId, int? FurnitureId, int? ContainerId,
    bool HasLithiumBattery = false,
    int? BatteryChargeIntervalMonths = 3,
    DateTime? LastChargedAt = null, string? Version = null);

/// Thin HTTP adapter for `/api/items`. Business logic and querying live in `ItemService`.
public static class ItemEndpoints
{
    public static IEndpointRouteBuilder MapItems(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/items").RequireAuthorization().WithTags("Items");

        g.MapGet("/", async (
            ItemService service, string? q, int? furnitureId, int? containerId, int? roomId,
            bool? needsBatteryCharge, string? cursor, int? pageSize, CancellationToken ct) =>
            TypedResults.Ok(await service.ListAsync(
                new ItemQuery(q, furnitureId, containerId, roomId, needsBatteryCharge, cursor, pageSize), ct)));

        g.MapGet("/{id:int}", async (int id, ItemService service, CancellationToken ct) =>
        {
            var item = await service.GetByIdAsync(id, ct);
            return item is null ? Problem.NotFound() : Results.Ok(item);
        }).Produces<ItemDto>();

        g.MapPost("/", async ([FromBody] ItemInput input, ItemService service, CancellationToken ct) =>
        {
            var (created, error) = await service.CreateAsync(input, ct);
            return error ?? Results.Created($"/api/items/{created!.Id}", created);
        }).Produces<ItemDto>(StatusCodes.Status201Created);

        g.MapPut("/{id:int}", async (int id, [FromBody] ItemInput input, ItemService service, CancellationToken ct) =>
        {
            var (updated, error, notFound) = await service.UpdateAsync(id, input, ct);
            if (notFound) return Problem.NotFound();
            return error ?? Results.Ok(updated);
        }).Produces<ItemDto>();

        g.MapDelete("/{id:int}", async (int id, ItemService service, CancellationToken ct) =>
            await service.DeleteAsync(id, ct) ? Results.NoContent() : Problem.NotFound());

        g.MapPost("/{id:int}/charge", async (int id, ItemService service, CancellationToken ct) =>
        {
            var updated = await service.MarkChargedAsync(id, ct);
            return updated is null ? Problem.NotFound() : Results.Ok(updated);
        }).Produces<ItemDto>();

        g.MapPost("/{id:int}/model", async (int id, IFormFile file, ItemService service, CancellationToken ct) =>
        {
            var (result, error, notFound) = await service.UploadModelAsync(id, file, ct);
            if (notFound) return Problem.NotFound();
            return error ?? Results.Ok(result);
        }).Produces<ItemModelUploadDto>().DisableAntiforgery().WithRequestTimeout("upload");

        g.MapDelete("/{id:int}/model", async (int id, ItemService service, CancellationToken ct) =>
            await service.DeleteModelAsync(id, ct) ? Results.NoContent() : Problem.NotFound());

        app.MapGet("/api/items/{id:int}/model", async (int id, ItemService service, CancellationToken ct) =>
        {
            var resolved = await service.ResolveModelFileAsync(id, ct);
            return resolved is null
                ? Problem.NotFound()
                : Results.File(resolved.Value.FilePath, resolved.Value.ContentType, enableRangeProcessing: true);
        }).RequireAuthorization().WithTags("Items");

        g.MapGet("/stats/summary", async (ItemService service, CancellationToken ct) =>
            TypedResults.Ok(await service.GetStatsSummaryAsync(ct)));

        return app;
    }

    public static ItemDto MapToDto(Item i)
    {
        var roomId = i.RoomId ?? i.Furniture?.RoomId;
        var roomName = i.Room?.Name ?? i.Furniture?.Room?.Name;
        return new ItemDto(
            i.Id, i.Name, i.Category, i.Description, i.Brand, i.Model,
            i.SerialNumber, i.Value, i.PurchaseDate, i.WarrantyUntil,
            i.Quantity, i.Notes,
            string.IsNullOrWhiteSpace(i.TagsCsv) ? Array.Empty<string>() : i.TagsCsv.Split(','),
            i.FurnitureId, i.Furniture?.Name,
            i.ContainerId, i.Container?.Name,
            roomId, roomName,
            i.CreatedAt, i.UpdatedAt,
            i.Photos.Select(p => new ItemPhotoDto(p.Id, $"/api/photos/{p.Id}", p.ContentType)).ToArray(),
            i.Attachments.Select(AttachmentEndpoints.MapAttachment).ToArray(),
            i.ModelFileName == null ? null : $"/api/items/{i.Id}/model",
            i.HasLithiumBattery,
            i.BatteryChargeIntervalMonths,
            i.LastChargedAt,
            i.NeedsBatteryCharge(),
            i.GetNextBatteryChargeDue(), i.Version);
    }
}

/// Opaque base64 cursor pinning keyset pagination to (UpdatedAt, Id).
internal static class ItemCursor
{
    public static string Encode(DateTime updatedAt, int id) =>
        Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(
            $"{updatedAt.Ticks}|{id}"));

    public static bool TryDecode(string? cursor, out DateTime updatedAt, out int id)
    {
        updatedAt = default;
        id = 0;
        if (string.IsNullOrWhiteSpace(cursor)) return false;
        try
        {
            var decoded = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(cursor));
            var parts = decoded.Split('|', 2);
            if (parts.Length != 2) return false;
            if (!long.TryParse(parts[0], out var ticks)) return false;
            if (ticks < DateTime.MinValue.Ticks || ticks > DateTime.MaxValue.Ticks) return false;
            updatedAt = new DateTime(ticks);
            return int.TryParse(parts[1], out id);
        }
        catch
        {
            return false;
        }
    }
}
