using System.Net;
using LuminaVault.Desktop;
using Microsoft.AspNetCore.Http;

namespace LuminaVault.Tests;

public sealed class DesktopRuntimeTests
{
    [Fact]
    public void Local_transport_requires_both_loopback_and_the_exact_launch_secret()
    {
        var path = Path.Combine(Path.GetTempPath(), "lumina-desktop-unit-" + Guid.NewGuid().ToString("N"));
        var bootstrap = new DesktopBootstrap(Guid.NewGuid().ToString("N"), new string('j', 64), new string('t', 64), new string('s', 64), new string('r', 64));
        try
        {
            using var runtime = new DesktopRuntime(bootstrap, path, "0.1.0");
            var context = new DefaultHttpContext();
            context.Connection.RemoteIpAddress = IPAddress.Loopback;
            Assert.False(runtime.Allows(context));
            context.Request.Headers[DesktopRuntime.TransportHeader] = bootstrap.TransportSecret;
            Assert.True(runtime.Allows(context));
            context.Connection.RemoteIpAddress = IPAddress.Parse("192.0.2.1");
            Assert.False(runtime.Allows(context));
            context.Connection.RemoteIpAddress = IPAddress.Loopback;
            context.Request.Headers[DesktopRuntime.TransportHeader] = bootstrap.SetupSecret;
            Assert.False(runtime.Allows(context));
        }
        finally { Directory.Delete(path, true); }
    }

    [Fact]
    public void Desktop_bootstrap_rejects_missing_keys_before_creating_a_vault()
    {
        var path = Path.Combine(Path.GetTempPath(), "lumina-desktop-unit-" + Guid.NewGuid().ToString("N"));
        Assert.Throws<InvalidDataException>(() => new DesktopRuntime(new DesktopBootstrap("../unsafe", "", "", "", ""), path, "0.1.0"));
        Assert.False(Directory.Exists(path));
    }
}
