using LuminaVault.Data;
using LuminaVault.Domain;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record HouseDto(int Id, string Name, string? Description);
public record HouseInput(string Name, string? Description);

public record RoomDto(int Id, int HouseId, string Name, string Color,
    double X, double Z, double Width, double Depth, double Height);
public record RoomInput(string Name, string Color,
    double X, double Z, double Width, double Depth, double Height);

public static class HouseEndpoints
{
    public static IEndpointRouteBuilder MapHouses(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/houses").RequireAuthorization().WithTags("Houses");

        g.MapGet("/", async (AppDbContext db, CancellationToken ct) =>
            await db.Houses.AsNoTracking().Select(h => new HouseDto(h.Id, h.Name, h.Description)).ToListAsync(ct));

        g.MapPost("/", async ([FromBody] HouseInput input, AppDbContext db) =>
        {
            if (Validate.Required(input.Name, "House name") is { } failure) return failure;
            var h = new House { Name = input.Name.Trim(), Description = input.Description };
            db.Houses.Add(h);
            await db.SaveChangesAsync();
            return Results.Created($"/api/houses/{h.Id}", new HouseDto(h.Id, h.Name, h.Description));
        }).Produces<HouseDto>(StatusCodes.Status201Created);

        g.MapPut("/{id:int}", async (int id, [FromBody] HouseInput input, AppDbContext db) =>
        {
            if (Validate.Required(input.Name, "House name") is { } failure) return failure;
            var h = await db.Houses.FindAsync(id);
            if (h is null) return Problem.NotFound();
            h.Name = input.Name.Trim();
            h.Description = input.Description;
            await db.SaveChangesAsync();
            return Results.Ok(new HouseDto(h.Id, h.Name, h.Description));
        }).Produces<HouseDto>();

        g.MapDelete("/{id:int}", async (int id, AppDbContext db) =>
        {
            var h = await db.Houses.FindAsync(id);
            if (h is null) return Problem.NotFound();
            db.Houses.Remove(h);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // Rooms nested under house
        g.MapGet("/{houseId:int}/rooms", async (int houseId, AppDbContext db, CancellationToken ct) =>
            await db.Rooms.AsNoTracking().Where(r => r.HouseId == houseId)
                .Select(r => new RoomDto(r.Id, r.HouseId, r.Name, r.Color, r.X, r.Z, r.Width, r.Depth, r.Height))
                .ToListAsync(ct));

        g.MapPost("/{houseId:int}/rooms", async (int houseId, [FromBody] RoomInput input, AppDbContext db) =>
        {
            if (ValidateRoom(input) is { } failure) return failure;
            if (!await db.Houses.AnyAsync(h => h.Id == houseId)) return Problem.NotFound();
            var r = new Room
            {
                HouseId = houseId,
                Name = input.Name.Trim(),
                Color = string.IsNullOrWhiteSpace(input.Color) ? "#6366f1" : input.Color.Trim(),
                X = input.X, Z = input.Z,
                Width = input.Width, Depth = input.Depth, Height = input.Height
            };
            db.Rooms.Add(r);
            await db.SaveChangesAsync();
            return Results.Created($"/api/rooms/{r.Id}",
                new RoomDto(r.Id, r.HouseId, r.Name, r.Color, r.X, r.Z, r.Width, r.Depth, r.Height));
        }).Produces<RoomDto>(StatusCodes.Status201Created);

        var r = app.MapGroup("/api/rooms").RequireAuthorization().WithTags("Rooms");

        r.MapPut("/{id:int}", async (int id, [FromBody] RoomInput input, AppDbContext db) =>
        {
            if (ValidateRoom(input) is { } failure) return failure;
            var room = await db.Rooms.FindAsync(id);
            if (room is null) return Problem.NotFound();
            room.Name = input.Name.Trim();
            room.Color = string.IsNullOrWhiteSpace(input.Color) ? "#6366f1" : input.Color.Trim();
            room.X = input.X; room.Z = input.Z;
            room.Width = input.Width; room.Depth = input.Depth; room.Height = input.Height;
            await db.SaveChangesAsync();
            return Results.Ok(new RoomDto(room.Id, room.HouseId, room.Name, room.Color,
                room.X, room.Z, room.Width, room.Depth, room.Height));
        }).Produces<RoomDto>();

        r.MapDelete("/{id:int}", async (int id, AppDbContext db) =>
        {
            var room = await db.Rooms.FindAsync(id);
            if (room is null) return Problem.NotFound();
            db.Rooms.Remove(room);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        return app;
    }

    static IResult? ValidateRoom(RoomInput input)
    {
        if (Validate.Required(input.Name, "Room name") is { } nameFailure) return nameFailure;
        if (!double.IsFinite(input.X) || !double.IsFinite(input.Z) ||
            !double.IsFinite(input.Width) || !double.IsFinite(input.Depth) || !double.IsFinite(input.Height))
            return Problem.BadRequest("Room coordinates and dimensions must be finite numbers.");
        if (input.Width <= 0 || input.Depth <= 0 || input.Height <= 0)
            return Problem.BadRequest("Room width, depth, and height must be greater than zero.");
        return null;
    }
}
