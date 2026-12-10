using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using LuminaVault.Auth;
using LuminaVault.Data;
using LuminaVault.Endpoints;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaVault.Tests;

public class VaultHardeningTests
{
    [Fact]
    public void Migrations_match_the_current_model()
    {
        using var factory = new LuminaVaultFactory();
        using var scope = factory.Services.CreateScope();
        Assert.False(scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.HasPendingModelChanges());
    }

    [Fact]
    public async Task Rotating_refresh_rejects_replay_and_revokes_the_device_access_token()
    {
        using var factory = new LuminaVaultFactory();
        var http = factory.CreateClient();
        http.DefaultRequestHeaders.Add(SessionService.ClientHeader, "desktop");
        var registered = await http.PostAsJsonAsync("/api/auth/register", new { username = "owner", password = "password123" });
        var first = (await registered.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.NotNull(first.RefreshToken);
        var jwt = new JwtSecurityTokenHandler().ReadJwtToken(first.Token);
        Assert.InRange(jwt.ValidTo - DateTime.UtcNow, TimeSpan.FromMinutes(8), TimeSpan.FromMinutes(11));
        var rotated = await http.PostAsJsonAsync("/api/auth/refresh", new { first.RefreshToken });
        rotated.EnsureSuccessStatusCode();
        var second = (await rotated.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.NotEqual(first.RefreshToken, second.RefreshToken);
        var replay = await http.PostAsJsonAsync("/api/auth/refresh", new { first.RefreshToken });
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", second.Token);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync("/api/finance/accounts")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsJsonAsync("/api/auth/refresh", new { second.RefreshToken })).StatusCode);
    }

    [Fact]
    public async Task Browser_refresh_is_httponly_strict_and_requires_the_custom_header()
    {
        using var factory = new LuminaVaultFactory();
        var http = factory.CreateClient();
        var response = await http.PostAsJsonAsync("/api/auth/register", new { username = "owner", password = "password123" });
        var json = (await response.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Null(json.RefreshToken);
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.Contains("httponly", cookie.ToLowerInvariant());
        Assert.Contains("samesite=strict", cookie.ToLowerInvariant());
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.PostAsJsonAsync("/api/auth/refresh", new { })).StatusCode);
        http.DefaultRequestHeaders.Add(SessionService.ClientHeader, "web");
        (await http.PostAsJsonAsync("/api/auth/refresh", new { })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Totp_secret_is_protected_and_enrollment_code_cannot_be_replayed()
    {
        using var factory = new LuminaVaultFactory();
        var api = new ApiClient(factory.CreateClient());
        await api.EnsureAuthedAsync("owner", "password123");
        var setup = (await (await api.Raw.PostAsync("/api/auth/2fa/setup", null)).Content.ReadFromJsonAsync<TwoFactorSetupResponse>())!;
        using (var scope = factory.Services.CreateScope())
        {
            var user = await scope.ServiceProvider.GetRequiredService<AppDbContext>().Users.SingleAsync();
            Assert.NotEqual(setup.Secret, user.TwoFactorSecret);
            Assert.StartsWith("protected:v1:", user.TwoFactorSecret);
        }
        var code = new TotpService().ComputeCode(TotpService.Base32Decode(setup.Secret), DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30);
        (await api.Raw.PostAsJsonAsync("/api/auth/2fa/enable", new { code })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Raw.GetAsync("/api/auth/2fa/status")).StatusCode);
        var challenge = (await (await api.Raw.PostAsJsonAsync("/api/auth/login", new { username = "owner", password = "password123" })).Content.ReadFromJsonAsync<TwoFactorChallengeResponse>())!;
        Assert.Equal(HttpStatusCode.Unauthorized, (await api.Raw.PostAsJsonAsync("/api/auth/login", new { challenge.ChallengeToken, totpCode = code })).StatusCode);
    }

    [Fact]
    public async Task Uploads_reject_forged_signatures_and_use_canonical_mime()
    {
        using var factory = new LuminaVaultFactory();
        var api = new ApiClient(factory.CreateClient());
        await api.EnsureAuthedAsync();
        var created = await api.Raw.PostAsJsonAsync("/api/items", new { name = "Manual", quantity = 1, tags = Array.Empty<string>() });
        var item = (await created.Content.ReadFromJsonAsync<ItemDto>())!;
        async Task<HttpResponseMessage> Upload(byte[] bytes, string type)
        {
            using var form = new MultipartFormDataContent();
            var file = new ByteArrayContent(bytes); file.Headers.ContentType = new MediaTypeHeaderValue(type);
            form.Add(file, "file", "manual.pdf");
            return await api.Raw.PostAsync($"/api/items/{item.Id}/attachments", form);
        }
        Assert.Equal(HttpStatusCode.BadRequest, (await Upload("<script>bad</script>"u8.ToArray(), "application/pdf")).StatusCode);
        var accepted = await Upload("%PDF-1.7\n%%EOF"u8.ToArray(), "text/html");
        accepted.EnsureSuccessStatusCode();
        Assert.Equal("application/pdf", (await accepted.Content.ReadFromJsonAsync<DocumentAttachmentDto>())!.ContentType);
    }

    [Fact]
    public async Task Stale_item_edits_and_deletes_are_rejected()
    {
        using var factory = new LuminaVaultFactory();
        var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        var item = (await (await api.Raw.PostAsJsonAsync("/api/items", new { name = "Original", quantity = 1, tags = Array.Empty<string>() })).Content.ReadFromJsonAsync<ItemDto>())!;
        (await api.Raw.PutAsJsonAsync($"/api/items/{item.Id}", new { name = "Changed", quantity = 1, tags = Array.Empty<string>(), item.Version })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await api.Raw.PutAsJsonAsync($"/api/items/{item.Id}", new { name = "Stale", quantity = 1, tags = Array.Empty<string>(), item.Version })).StatusCode);
        using var deletion = new HttpRequestMessage(HttpMethod.Delete, $"/api/items/{item.Id}");
        deletion.Headers.TryAddWithoutValidation("If-Match", $"\"{item.Version}\"");
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await api.Raw.SendAsync(deletion)).StatusCode);
    }

    [Fact]
    public async Task Encrypted_backup_verifies_and_rejects_wrong_password_and_tampering()
    {
        using var factory = new LuminaVaultFactory();
        var api = new ApiClient(factory.CreateClient()); await api.EnsureAuthedAsync();
        const string passphrase = "correct-horse-battery-staple";
        var backup = await api.Raw.PostAsJsonAsync("/api/data/backup", new { passphrase });
        backup.EnsureSuccessStatusCode();
        var bytes = await backup.Content.ReadAsByteArrayAsync();
        Assert.Equal("LVBK001\0", Encoding.ASCII.GetString(bytes[..8]));
        async Task<HttpResponseMessage> Verify(byte[] content, string password)
        {
            using var form = new MultipartFormDataContent();
            form.Add(new ByteArrayContent(content), "file", "backup.lvbackup"); form.Add(new StringContent(password), "passphrase");
            return await api.Raw.PostAsync("/api/data/backup/verify", form);
        }
        var valid = await Verify(bytes, passphrase); valid.EnsureSuccessStatusCode();
        var verified = (await valid.Content.ReadFromJsonAsync<BackupVerification>())!;
        Assert.True(verified.IncludesEncryptionKeys);
        Assert.Equal(HttpStatusCode.BadRequest, (await Verify(bytes, "incorrect-long-password")).StatusCode);
        bytes[^1] ^= 1;
        Assert.Equal(HttpStatusCode.BadRequest, (await Verify(bytes, passphrase)).StatusCode);
        (await api.Raw.PostAsJsonAsync("/api/data/backup/restore", new { verified.RestoreId, password = "password123", confirmation = "RESTORE" })).EnsureSuccessStatusCode();
        Assert.True(Directory.Exists(Path.Combine(factory.DataDirectory, ".restore-pending")));
    }
}
