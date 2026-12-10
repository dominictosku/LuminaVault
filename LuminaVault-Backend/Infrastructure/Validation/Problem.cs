using Microsoft.AspNetCore.WebUtilities;

namespace LuminaVault.Validation;

public record ApiError(string Error);

public static class Problem
{
    public static IResult Error(int status, string detail, string? field = null)
    {
        // Keep the legacy error extension while clients move to detail/errors.
        var extensions = new Dictionary<string, object?> { ["error"] = detail };
        if (field is not null) extensions["errors"] = new Dictionary<string, string[]> { [field] = [detail] };
        return Results.Problem(statusCode: status, title: ReasonPhrases.GetReasonPhrase(status), detail: detail,
            type: $"https://httpstatuses.com/{status}", extensions: extensions);
    }
    public static IResult BadRequest(string error, string? field = null) => Error(400, error, field);
    public static IResult Conflict(string error) => Error(409, error);
    public static IResult NotFound(string error = "The requested resource was not found.") => Error(404, error);
}
