namespace LuminaVault.Validation;

public record ApiError(string Error);

/// Consistent error response shape across all endpoints.
/// Emits a typed `ApiError` OpenAPI schema while keeping the `{ "error": "message" }`
/// wire format that the Angular client and test suite expect.
public static class Problem
{
    public static IResult BadRequest(string error) => TypedResults.BadRequest(new ApiError(error));
    public static IResult Conflict(string error) => TypedResults.Conflict(new ApiError(error));
    public static IResult NotFound(string error) => TypedResults.NotFound(new ApiError(error));
}
