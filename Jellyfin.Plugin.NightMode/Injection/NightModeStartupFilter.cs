// SPDX-License-Identifier: GPL-3.0-or-later

using System;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;

namespace Jellyfin.Plugin.NightMode.Injection;

/// <summary>
/// Puts <see cref="IndexHtmlInjectionMiddleware"/> at the very front of the server's pipeline.
/// </summary>
public class NightModeStartupFilter : IStartupFilter
{
    /// <inheritdoc />
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
    {
        return app =>
        {
            // Runs before Jellyfin's Startup.Configure, so it sees every request first and its
            // response last: after the static file middleware has written index.html and before
            // anything is sent to the client.
            app.UseMiddleware<IndexHtmlInjectionMiddleware>();
            next(app);
        };
    }
}
