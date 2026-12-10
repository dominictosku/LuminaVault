namespace LuminaVault.Domain;

public sealed class UserSession
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public int UserId { get; set; }
    public User? User { get; set; }
    public string Device { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime LastUsedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; } = DateTime.UtcNow.AddDays(30);
    public DateTime? RevokedAt { get; set; }
}

// Consumed hashes remain until the session expires, so reuse of any old token revokes
// the entire device session. Refresh credentials are never stored in plaintext.
public sealed class RefreshCredential
{
    public string Hash { get; set; } = "";
    public string SessionId { get; set; } = "";
    public UserSession? Session { get; set; }
    public bool Consumed { get; set; }
}
