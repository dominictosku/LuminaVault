using Microsoft.AspNetCore.DataProtection;

namespace LuminaVault.Auth;

public sealed class AuthSecretProtector(IDataProtectionProvider provider)
{
    private const string Prefix = "protected:v1:";
    private readonly IDataProtector _protector = provider.CreateProtector("LuminaVault.Totp.v1");
    public string Protect(string secret) => Prefix + _protector.Protect(secret);
    public string Unprotect(string secret) => secret.StartsWith(Prefix, StringComparison.Ordinal)
        ? _protector.Unprotect(secret[Prefix.Length..]) : secret;
    public bool IsProtected(string secret) => secret.StartsWith(Prefix, StringComparison.Ordinal);
}
