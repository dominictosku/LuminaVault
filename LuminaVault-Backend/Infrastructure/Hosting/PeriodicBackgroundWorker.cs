namespace LuminaVault.Hosting;

/// Shared PeriodicTimer-backed loop for scheduled background jobs. Handles startup grace
/// delays, clean shutdown cancellation, scoped DI creation, and error logging consistently.
internal abstract class PeriodicBackgroundWorker(
    IServiceScopeFactory scopeFactory,
    ILogger logger) : BackgroundService
{
    protected abstract string JobName { get; }
    protected abstract bool IsEnabled { get; }
    protected abstract TimeSpan Interval { get; }
    protected virtual TimeSpan StartupDelay => TimeSpan.Zero;

    protected abstract Task RunOnceAsync(IServiceProvider services, CancellationToken ct);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!IsEnabled)
        {
            logger.LogInformation("{JobName} is disabled.", JobName);
            return;
        }

        if (StartupDelay > TimeSpan.Zero)
        {
            try
            {
                await Task.Delay(StartupDelay, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
        }

        var interval = Interval < TimeSpan.FromSeconds(1) ? TimeSpan.FromSeconds(1) : Interval;
        using var timer = new PeriodicTimer(interval);

        do
        {
            try
            {
                using var scope = scopeFactory.CreateScope();
                await RunOnceAsync(scope.ServiceProvider, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "{JobName} failed.", JobName);
            }
        } while (await WaitForNextTickAsync(timer, stoppingToken));
    }

    private static async Task<bool> WaitForNextTickAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try
        {
            return await timer.WaitForNextTickAsync(ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            return false;
        }
    }
}
