using System.Text.Json.Serialization;
using LuminaVault.Auth;
using Microsoft.AspNetCore.DataProtection;
using System.Threading.RateLimiting;
using LuminaVault.Data;
using LuminaVault.Endpoints;
using LuminaVault.Pricing;
using LuminaVault.Storage;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Http.Resilience;
using Serilog;
using Serilog.Events;

namespace LuminaVault.Hosting;

public static class LuminaVaultHostingExtensions
{
    private const string CorsPolicyName = "LuminaVaultCors";

    // The API only ever returns JSON or file bytes — never HTML — so a `default-src 'none'`
    // policy is safe and stops a content-sniffed response (e.g. an inline item photo) from
    // being coerced into executing as a document. The SPA's own (necessarily looser) CSP is
    // served by nginx alongside index.html.
    private const string ApiContentSecurityPolicy =
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

    public static StoragePaths AddLuminaVaultStorage(this WebApplicationBuilder builder)
    {
        var dataDirOverride = builder.Configuration["Storage:DataDir"]
            ?? Environment.GetEnvironmentVariable("LUMINA_DATA_DIR");
        var storage = StorageBootstrap.Resolve(builder.Environment.ContentRootPath, dataDirOverride);
        storage.RestoredAtStartup = BackupService.ApplyPendingRestore(storage) || File.Exists(storage.RestoreSessionResetPath);
        builder.Services.AddSingleton(storage);
        var keyDir = Directory.CreateDirectory(Path.Combine(storage.DataDirectory, "keys"));
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(keyDir.FullName, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        builder.Services.AddDataProtection().SetApplicationName("LuminaVault").PersistKeysToFileSystem(keyDir);
        builder.Services.AddSingleton<UploadStorage>();
        return storage;
    }

    public static IHostBuilder UseLuminaVaultSerilog(this IHostBuilder host, StoragePaths storage) =>
        host.UseSerilog((ctx, services, cfg) => cfg
            .ReadFrom.Configuration(ctx.Configuration)
            .ReadFrom.Services(services)
            .Enrich.FromLogContext()
            .MinimumLevel.Override("Microsoft.AspNetCore", LogEventLevel.Warning)
            .MinimumLevel.Override("Microsoft.EntityFrameworkCore", LogEventLevel.Warning)
            .WriteTo.Console(formatProvider: System.Globalization.CultureInfo.InvariantCulture)
            .WriteTo.File(
                path: Path.Combine(storage.LogsDirectory, "luminavault-.log"),
                formatProvider: System.Globalization.CultureInfo.InvariantCulture,
                rollingInterval: RollingInterval.Day,
                retainedFileCountLimit: 14,
                outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] {SourceContext} {Message:lj} {Properties:j}{NewLine}{Exception}"));

    public static IServiceCollection AddLuminaVaultPersistence(
        this IServiceCollection services,
        StoragePaths storage)
    {
        services.AddMemoryCache();
        services.AddSingleton<ReferenceDataCache>();
        services.AddSingleton<SqlitePragmaInterceptor>();
        services.AddHostedService<SqliteMaintenanceService>();
        services.AddDbContext<AppDbContext>((sp, opt) =>
            opt.UseSqlite($"Data Source={storage.DatabasePath}")
                .AddInterceptors(sp.GetRequiredService<SqlitePragmaInterceptor>()));
        return services;
    }

    public static IServiceCollection AddLuminaVaultWebDefaults(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        // Tunable so self-hosters can loosen/tighten the brute-force window; the integration
        // test suite raises it because its shared fixtures log in far more than a human would.
        var loginPermitLimit = configuration.GetValue("RateLimiting:LoginPermitLimit", 10);

        var allowedOrigins = new List<string>
        {
            "http://localhost:4200",
            "https://localhost:4200",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost"
        };

        var customOrigins = configuration["Cors:AllowedOrigins"]
            ?? Environment.GetEnvironmentVariable("LUMINA_CORS_ORIGINS");
        if (!string.IsNullOrWhiteSpace(customOrigins))
        {
            foreach (var origin in customOrigins.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!allowedOrigins.Contains(origin, StringComparer.OrdinalIgnoreCase))
                    allowedOrigins.Add(origin);
            }
        }

        services.AddCors(o => o.AddPolicy(CorsPolicyName, p => p
            .WithOrigins(allowedOrigins.ToArray())
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials()
            .WithExposedHeaders("ETag")));

        services.Configure<JsonOptions>(o =>
        {
            o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
        });

        services.AddRequestTimeouts(o =>
        {
            o.DefaultPolicy = new Microsoft.AspNetCore.Http.Timeouts.RequestTimeoutPolicy
            {
                Timeout = TimeSpan.FromSeconds(30),
            };
            o.AddPolicy("upload", TimeSpan.FromSeconds(60));
            o.AddPolicy("backup", TimeSpan.FromMinutes(5));
        });

        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            o.OnRejected = async (context, ct) =>
            {
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    context.HttpContext.Response.Headers.RetryAfter =
                        Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
                }
                context.HttpContext.Response.ContentType = "application/json";
                await context.HttpContext.Response.WriteAsJsonAsync(
                    new { error = "Too many requests. Please wait a moment and try again." }, ct);
            };
            o.AddPolicy("price-refresh", httpContext =>
            {
                var key = httpContext.User.Identity?.Name
                          ?? httpContext.Connection.RemoteIpAddress?.ToString()
                          ?? "anonymous";
                return RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 6,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                });
            });
            o.AddPolicy("auth", httpContext =>
            {
                var key = httpContext.Connection.RemoteIpAddress?.ToString() ?? "anonymous";
                return RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 100,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                });
            });
            // Tighter window for the password-guessing surface. Far above a human fat-fingering
            // their password, but it caps brute-force throughput against the single account.
            // Keyed on the connection IP, which — with ForwardedHeaders enabled behind the proxy
            // — is the real caller, so the limit bites per client rather than per proxy.
            o.AddPolicy("login", httpContext =>
            {
                var key = httpContext.Connection.RemoteIpAddress?.ToString() ?? "anonymous";
                return RateLimitPartition.GetFixedWindowLimiter(key, _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = loginPermitLimit,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                });
            });
        });

        services.AddProblemDetails();
        services.AddOpenApi();
        return services;
    }

    public static IServiceCollection AddLuminaVaultPriceProviders(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services.AddHttpClient<CoinGeckoPriceProvider>(c =>
        {
            c.BaseAddress = new Uri(configuration["PriceProviders:CoinGecko:BaseUrl"]
                ?? "https://api.coingecko.com/api/v3/");
            c.Timeout = TimeSpan.FromSeconds(20);
            c.DefaultRequestHeaders.UserAgent.ParseAdd("LuminaVault/1.0");
            var apiKey = configuration["PriceProviders:CoinGecko:ApiKey"];
            if (!string.IsNullOrWhiteSpace(apiKey))
                c.DefaultRequestHeaders.Add("x-cg-demo-api-key", apiKey);
        }).AddStandardResilienceHandler(options => options.Retry.DisableForUnsafeHttpMethods());
        services.AddTransient<IPriceProvider>(sp => sp.GetRequiredService<CoinGeckoPriceProvider>());

        services.AddHttpClient<FinnhubPriceProvider>(c =>
        {
            c.BaseAddress = new Uri(configuration["PriceProviders:Finnhub:BaseUrl"]
                ?? "https://finnhub.io/api/v1/");
            c.Timeout = TimeSpan.FromSeconds(20);
            c.DefaultRequestHeaders.UserAgent.ParseAdd("LuminaVault/1.0");
        }).AddStandardResilienceHandler(options => options.Retry.DisableForUnsafeHttpMethods());
        services.AddTransient<IPriceProvider>(sp => sp.GetRequiredService<FinnhubPriceProvider>());

        services.AddScoped<PriceProviderService>();
        return services;
    }

    public static IServiceCollection AddLuminaVaultFeatureServices(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        var backupOptions = new BackupOptions();
        configuration.GetSection("Backup").Bind(backupOptions);
        services.AddSingleton(backupOptions);
        services.AddSingleton<BackupService>();
        services.AddHostedService<BackupBackgroundService>();

        var subscriptionAutomationOptions = new SubscriptionAutomationOptions();
        configuration.GetSection("SubscriptionAutomation").Bind(subscriptionAutomationOptions);
        services.AddSingleton(subscriptionAutomationOptions);
        services.AddScoped<SubscriptionAutomationService>();
        services.AddHostedService<SubscriptionAutomationBackgroundService>();

        var netWorthOptions = new NetWorthOptions();
        configuration.GetSection("NetWorth").Bind(netWorthOptions);
        services.AddSingleton(netWorthOptions);
        services.AddScoped<NetWorthSnapshotService>();
        services.AddHostedService<NetWorthBackgroundService>();

        services.AddScoped<HoldingsProjectionService>();
        services.AddScoped<AccountBalanceLedger>();
        services.AddScoped<CategorySpendingService>();
        services.AddScoped<FinanceSummaryService>();
        services.AddScoped<TransactionService>();
        services.AddScoped<BankCsvImportService>();
        services.AddScoped<ItemService>();
        services.AddScoped<CashFlowForecastService>();

        var notificationOptions = new NotificationOptions();
        configuration.GetSection("Notifications").Bind(notificationOptions);
        services.AddSingleton(notificationOptions);
        services.AddScoped<NotificationService>();
        services.AddScoped<NotificationScanner>();
        services.AddHostedService<NotificationBackgroundService>();

        return services;
    }

    public static void MigrateAndSeedDatabase(this WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Database.Migrate();
        Seeder.Seed(db);
        var protector = scope.ServiceProvider.GetRequiredService<AuthSecretProtector>();
        foreach (var user in db.Users.Where(u => u.TwoFactorSecret != null))
            if (!protector.IsProtected(user.TwoFactorSecret!))
                user.TwoFactorSecret = protector.Protect(user.TwoFactorSecret!);
        if (scope.ServiceProvider.GetRequiredService<StoragePaths>().RestoredAtStartup)
        {
            foreach (var user in db.Users) { user.SecurityStamp = Guid.NewGuid().ToString("N"); user.MfaChallengeHash = null; }
            db.UserSessions.ExecuteDelete();
        }
        db.SaveChanges();
        var paths = scope.ServiceProvider.GetRequiredService<StoragePaths>();
        if (paths.RestoredAtStartup) File.Delete(paths.RestoreSessionResetPath);
    }

    public static void UseLuminaVaultRequestPipeline(this WebApplication app)
    {
        // Behind a reverse proxy (the bundled nginx, or any TLS terminator) the direct
        // connection IP is the proxy's, not the client's. Honor X-Forwarded-For/Proto so the
        // auth rate limiter partitions per real client and request logs record the right IP.
        // Must run before the rate limiter and request logging. Off by default for direct
        // `dotnet run`, where trusting forwarded headers from any caller would let a client
        // spoof its address; docker-compose sets LUMINA_BEHIND_PROXY=true.
        if (IsBehindProxy(app.Configuration))
        {
            var forwarded = new ForwardedHeadersOptions
            {
                ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
            };
            // The backend is only reachable through the proxy on an isolated container network
            // and the proxy's IP is assigned dynamically by Docker, so there is no fixed address
            // to pin. Clearing the allow-lists trusts the single upstream hop that fronts us.
            forwarded.KnownIPNetworks.Clear();
            forwarded.KnownProxies.Clear();
            app.UseForwardedHeaders(forwarded);
        }

        // Hardening headers on every backend response, registered ahead of the exception
        // handler and applied via OnStarting so they ride onto error and 401 responses too.
        app.Use(async (ctx, next) =>
        {
            ctx.Response.OnStarting(static state =>
            {
                var headers = ((HttpContext)state).Response.Headers;
                headers["X-Content-Type-Options"] = "nosniff";
                headers["X-Frame-Options"] = "DENY";
                headers["Referrer-Policy"] = "no-referrer";
                headers["Content-Security-Policy"] = ApiContentSecurityPolicy;
                return Task.CompletedTask;
            }, ctx);
            await next();
        });

        app.UseExceptionHandler(errorApp =>
        {
            errorApp.Run(async ctx =>
            {
                var feature = ctx.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>();
                var ex = feature?.Error;
                if (ex is not null)
                {
                    var logger = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("UnhandledException");
                    logger.LogError(ex, "Unhandled exception while processing {Method} {Path}",
                        ctx.Request.Method, ctx.Request.Path);
                }

                if (ex is DbUpdateConcurrencyException)
                {
                    await Problem.Error(412, "This record changed in another tab. Reload it before saving.").ExecuteAsync(ctx);
                    return;
                }
                if (ex is BadHttpRequestException badReq)
                {
                    await Problem.Error(badReq.StatusCode, "Invalid request payload.").ExecuteAsync(ctx);
                    return;
                }

                if (ex is InvalidDataException invalidData)
                {
                    await Problem.BadRequest(invalidData.Message).ExecuteAsync(ctx);
                    return;
                }

                ctx.Response.StatusCode = StatusCodes.Status500InternalServerError;
                ctx.Response.ContentType = "application/json";
                var message = app.Environment.IsDevelopment() && ex is not null
                    ? ex.Message
                    : "Something went wrong. Check the server logs.";
                await Problem.Error(500, message).ExecuteAsync(ctx);
            });
        });

        app.UseStatusCodePages(async status =>
            await Problem.Error(status.HttpContext.Response.StatusCode,
                Microsoft.AspNetCore.WebUtilities.ReasonPhrases.GetReasonPhrase(status.HttpContext.Response.StatusCode)).ExecuteAsync(status.HttpContext));
        app.Use(async (ctx, next) =>
        {
            try { await next(); }
            finally
            {
                if (ctx.Request.Method is "POST" or "PUT" or "PATCH" or "DELETE")
                    ctx.RequestServices.GetRequiredService<ReferenceDataCache>().Invalidate();
            }
        });
        app.UseSerilogRequestLogging();

        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi().AllowAnonymous();
        }

        app.UseCors(CorsPolicyName);

        app.UseAuthentication();
        app.UseAuthorization();
        app.UseMiddleware<ResourceVersionMiddleware>();
        app.UseRateLimiter();
        app.UseRequestTimeouts();
    }

    public static WebApplication MapLuminaVaultEndpoints(this WebApplication app)
    {
        app.MapSystem();
        app.MapAuth();
        app.MapTwoFactor();
        app.MapHouses();
        app.MapFurniture();
        app.MapItems();
        app.MapPhotos();
        app.MapAttachments();
        app.MapFinance();
        app.MapOdsData();
        app.MapBankCsvData();
        app.MapBackup();
        app.MapSettings();
        app.MapNotifications();
        return app;
    }

    private static bool IsBehindProxy(IConfiguration configuration)
    {
        var env = Environment.GetEnvironmentVariable("LUMINA_BEHIND_PROXY");
        if (!string.IsNullOrWhiteSpace(env) && bool.TryParse(env, out var enabled))
            return enabled;
        return configuration.GetValue("ForwardedHeaders:Enabled", false);
    }
}
