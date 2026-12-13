// SPDX-License-Identifier: GPL-3.0-or-later

using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Mime;
using Jellyfin.Plugin.NightMode.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.NightMode.Api;

/// <summary>
/// Serves the Night Mode client script and its settings.
/// </summary>
/// <remarks>
/// Both endpoints are anonymous: the script tag in index.html is fetched before anyone signs in,
/// and the settings hold nothing secret (times and audio values).
/// </remarks>
[ApiController]
[Route("NightMode")]
[AllowAnonymous]
public class NightModeController : ControllerBase
{
    private const string ScriptResource = "Jellyfin.Plugin.NightMode.Web.nightmode.js";

    private static readonly Lazy<byte[]> _script = new(LoadScript);

    /// <summary>
    /// Gets the client script.
    /// </summary>
    /// <returns>The JavaScript file.</returns>
    [HttpGet("script.js")]
    [Produces("application/javascript")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult GetScript()
    {
        Response.Headers.CacheControl = "no-cache";
        return File(_script.Value, "application/javascript; charset=utf-8");
    }

    /// <summary>
    /// Gets the settings for the client script.
    /// </summary>
    /// <param name="userId">The signed-in user, when known.</param>
    /// <returns>The settings.</returns>
    [HttpGet("config")]
    [Produces(MediaTypeNames.Application.Json)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult<ClientConfiguration> GetClientConfiguration([FromQuery] string? userId)
    {
        Response.Headers.CacheControl = "no-store";
        var config = Plugin.Instance?.Configuration ?? new PluginConfiguration();
        return Build(config, userId, DateTimeOffset.Now);
    }

    /// <summary>
    /// Turns stored settings into the values the client uses.
    /// </summary>
    /// <param name="config">The stored settings.</param>
    /// <param name="userId">The viewer's user id, if known.</param>
    /// <param name="now">The server's current time.</param>
    /// <returns>The client settings.</returns>
    public static ClientConfiguration Build(PluginConfiguration config, string? userId, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(config);

        var enabled = config.Enabled;
        var needsUserId = false;
        if (enabled && config.LimitToSelectedUsers)
        {
            if (Guid.TryParse(userId, out var user))
            {
                enabled = config.SelectedUserIds.Any(id => Guid.TryParse(id, out var selected) && selected == user);
            }
            else
            {
                enabled = false;
                needsUserId = true;
            }
        }

        return new ClientConfiguration
        {
            Enabled = enabled,
            NeedsUserId = needsUserId,
            StartMinutes = ParseMinutes(config.StartTime, 21 * 60),
            EndMinutes = ParseMinutes(config.EndTime, 7 * 60),
            TimeSource = config.TimeSource == TimeSource.Server ? "Server" : "Device",
            ServerUtcOffsetMinutes = (int)Math.Round(now.Offset.TotalMinutes),
            ServerTimeMs = now.ToUnixTimeMilliseconds(),
            DimEnabled = config.DimEnabled,
            DimBrightness = Clamp(config.DimBrightness, 0.2, 1.0, 0.7),
            FadeSeconds = Clamp(config.FadeSeconds, 0, 30, 3),
            LimiterEnabled = config.LimiterEnabled,
            ThresholdDb = Clamp(config.ThresholdDb, -60, 0, -24),
            Ratio = Clamp(config.Ratio, 1, 20, 8),
            AttackSeconds = Clamp(config.AttackMs, 0, 1000, 5) / 1000.0,
            ReleaseSeconds = Clamp(config.ReleaseMs, 0, 1000, 200) / 1000.0,
            MakeupGainDb = Clamp(config.MakeupGainDb, 0, 24, 6),
            ShowIndicator = config.ShowIndicator,
            ForceNightMode = config.ForceNightMode,
            DebugLogging = config.DebugLogging
        };
    }

    /// <summary>
    /// Parses HH:mm into minutes after midnight.
    /// </summary>
    /// <param name="value">The time text.</param>
    /// <param name="fallback">The value used when the text is not a time.</param>
    /// <returns>Minutes after midnight.</returns>
    public static int ParseMinutes(string? value, int fallback)
    {
        if (TimeOnly.TryParseExact(value?.Trim(), ["H:mm", "HH:mm", "H:mm:ss", "HH:mm:ss"], CultureInfo.InvariantCulture, DateTimeStyles.None, out var time))
        {
            return (time.Hour * 60) + time.Minute;
        }

        return fallback;
    }

    private static double Clamp(double value, double min, double max, double fallback)
    {
        if (double.IsNaN(value) || double.IsInfinity(value))
        {
            return fallback;
        }

        return Math.Clamp(value, min, max);
    }

    private static byte[] LoadScript()
    {
        using var stream = typeof(NightModeController).Assembly.GetManifestResourceStream(ScriptResource)
            ?? throw new InvalidOperationException("Embedded resource " + ScriptResource + " is missing.");
        using var memory = new MemoryStream();
        stream.CopyTo(memory);
        return memory.ToArray();
    }
}
