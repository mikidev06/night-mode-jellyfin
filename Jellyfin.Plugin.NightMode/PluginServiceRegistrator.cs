// SPDX-License-Identifier: GPL-3.0-or-later

using Jellyfin.Plugin.NightMode.Injection;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.NightMode;

/// <summary>
/// Registers the Night Mode services with the server.
/// </summary>
/// <remarks>
/// Jellyfin calls this from ApplicationHost.Init, inside the host builder's ConfigureServices,
/// so the IStartupFilter lands in the same service collection that ASP.NET Core reads when it
/// builds the request pipeline.
/// </remarks>
public class PluginServiceRegistrator : IPluginServiceRegistrator
{
    /// <inheritdoc />
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddTransient<IStartupFilter, NightModeStartupFilter>();
    }
}
