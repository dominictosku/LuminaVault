using Microsoft.Extensions.Caching.Memory;

namespace LuminaVault.Data;

public sealed class ReferenceDataCache(IMemoryCache cache)
{
    private long _generation;
    public void Invalidate() => Interlocked.Increment(ref _generation);
    public async Task<T> GetAsync<T>(string name, Func<Task<T>> load)
    {
        var generation = Volatile.Read(ref _generation);
        var key = (this, generation, name);
        if (cache.TryGetValue(key, out T? value)) return value!;
        value = await load();
        if (generation == Volatile.Read(ref _generation)) cache.Set(key, value, TimeSpan.FromMinutes(5));
        return value;
    }
}
