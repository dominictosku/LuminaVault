using LuminaVault.Auth;
using LuminaVault.Data;
using LuminaVault.Validation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace LuminaVault.Endpoints;

public record BackupExportRequest(string? Passphrase);
public record BackupRestoreRequest(string RestoreId, string Password, string Confirmation);
public record BackupRestoreResponse(bool RestartRequired, string Message);

public static class BackupEndpoints
{
    public static IEndpointRouteBuilder MapBackup(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/data").RequireAuthorization().WithTags("Data");
        g.MapGet("/backup", async (AppDbContext db, BackupService backup, CancellationToken ct) =>
            Results.File(await backup.OpenBackupZipStreamAsync(db, ct), "application/zip", $"luminavault-backup-{DateTime.UtcNow:yyyy-MM-dd}.zip"))
            .WithRequestTimeout("backup");
        g.MapPost("/backup", async (BackupExportRequest request, AppDbContext db, BackupService backup, CancellationToken ct) =>
        {
            var encrypted = !string.IsNullOrEmpty(request.Passphrase);
            var stream = await backup.OpenBackupZipStreamAsync(db, ct, encrypted ? request.Passphrase : null);
            return Results.File(stream, encrypted ? "application/octet-stream" : "application/zip",
                $"luminavault-backup-{DateTime.UtcNow:yyyy-MM-dd}" + (encrypted ? ".lvbackup" : ".zip"));
        }).WithRequestTimeout("backup");
        g.MapPost("/backup/verify", async (IFormFile file, [FromForm] string? passphrase, BackupService backup, CancellationToken ct) =>
        {
            await using var stream = file.OpenReadStream();
            return TypedResults.Ok(await backup.VerifyAsync(stream, passphrase, ct));
        }).DisableAntiforgery().WithMetadata(new RequestSizeLimitAttribute(1024L * 1024 * 1024))
            .WithMetadata(new RequestFormLimitsAttribute { MultipartBodyLengthLimit = 1024L * 1024 * 1024 }).WithRequestTimeout("backup");
        g.MapPost("/backup/restore", async (BackupRestoreRequest request, AppDbContext db, IPasswordHasher hasher, BackupService backup, CancellationToken ct) =>
        {
            var user = await db.Users.AsNoTracking().SingleAsync(ct);
            if (request.Confirmation != "RESTORE" || string.IsNullOrEmpty(request.Password) || !hasher.Verify(request.Password, user.PasswordHash))
                return Problem.BadRequest("Enter your current password and type RESTORE to confirm.");
            await backup.StageRestoreAsync(request.RestoreId, ct);
            return Results.Ok(new BackupRestoreResponse(true, "Backup verified and staged. Restart the server to restore it. Current data is preserved in the restore-completed directory."));
        }).Produces<BackupRestoreResponse>().RequireRateLimiting("login");
        return app;
    }
}
