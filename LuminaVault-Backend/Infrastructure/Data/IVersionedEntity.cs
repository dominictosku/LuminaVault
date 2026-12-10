namespace LuminaVault.Data;

public interface IVersionedEntity
{
    string Version { get; set; }
}
