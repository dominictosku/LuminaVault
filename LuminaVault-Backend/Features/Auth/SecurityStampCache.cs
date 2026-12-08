using System.Collections.Concurrent;

namespace LuminaVault.Auth;

/// In-memory cache of each user's current SecurityStamp so JwtBearer validation doesn't
/// hit SQLite on every authenticated request (e.g. parallel photo/model fetches).
/// Invalidated immediately whenever credentials or 2FA settings change.
public sealed class SecurityStampCache
{
    private readonly ConcurrentDictionary<int, string> _stamps = new();

    public bool TryGet(int userId, out string stamp) =>
        _stamps.TryGetValue(userId, out stamp!);

    public void Set(int userId, string stamp) =>
        _stamps[userId] = stamp;

    public void Invalidate(int userId) =>
        _stamps.TryRemove(userId, out _);
}
