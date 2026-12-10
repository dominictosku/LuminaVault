using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using LuminaVault.Domain;
using Microsoft.IdentityModel.Tokens;

namespace LuminaVault.Auth;

public class JwtOptions
{
    public string Issuer { get; set; } = "lumina-vault";
    public string Audience { get; set; } = "lumina-vault";
    public string Key { get; set; } = "";
    public int ExpiryMinutes { get; set; } = 10;
}

public class JwtService
{
    public const string SecurityStampClaim = "sst";

    private readonly JwtOptions _opt;
    private readonly SigningCredentials _creds;

    public JwtService(JwtOptions opt)
    {
        _opt = opt;
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_opt.Key));
        _creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
    }

    public string Issue(User user, string sessionId)
    {
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)),
            new Claim(JwtRegisteredClaimNames.UniqueName, user.Username),
            new Claim(SecurityStampClaim, user.SecurityStamp),
            new Claim("sid", sessionId),
            new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };
        var token = new JwtSecurityToken(
            issuer: _opt.Issuer,
            audience: _opt.Audience,
            claims: claims,
            expires: DateTime.UtcNow.AddMinutes(Math.Clamp(_opt.ExpiryMinutes, 1, 15)),
            signingCredentials: _creds);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
