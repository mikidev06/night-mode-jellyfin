// SPDX-License-Identifier: GPL-3.0-or-later

using System;
using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.NightMode.Configuration;

/// <summary>
/// Night Mode configuration.
/// </summary>
public class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>
    /// Gets or sets a value indicating whether Night Mode is enabled.
    /// </summary>
    public bool Enabled { get; set; } = true;

    /// <summary>
    /// Gets or sets the start of the night window, as HH:mm.
    /// </summary>
    public string StartTime { get; set; } = "21:00";

    /// <summary>
    /// Gets or sets the end of the night window, as HH:mm. May be earlier than <see cref="StartTime"/> to cross midnight.
    /// </summary>
    public string EndTime { get; set; } = "07:00";

    /// <summary>
    /// Gets or sets the clock used to evaluate the window.
    /// </summary>
    public TimeSource TimeSource { get; set; } = TimeSource.Device;

    /// <summary>
    /// Gets or sets a value indicating whether the screen is dimmed.
    /// </summary>
    public bool DimEnabled { get; set; } = true;

    /// <summary>
    /// Gets or sets the brightness applied to video during the night window (0.2 to 1.0).
    /// </summary>
    public double DimBrightness { get; set; } = 0.7;

    /// <summary>
    /// Gets or sets the fade duration in seconds for both effects.
    /// </summary>
    public double FadeSeconds { get; set; } = 3;

    /// <summary>
    /// Gets or sets a value indicating whether the audio limiter is applied.
    /// </summary>
    public bool LimiterEnabled { get; set; } = true;

    /// <summary>
    /// Gets or sets the selected limiter preset: Gentle, Medium, Strong or Custom.
    /// </summary>
    public string LimiterPreset { get; set; } = "Medium";

    /// <summary>
    /// Gets or sets the limiter threshold in dBFS (-60 to 0).
    /// </summary>
    public double ThresholdDb { get; set; } = -24;

    /// <summary>
    /// Gets or sets the compression ratio (1 to 20).
    /// </summary>
    public double Ratio { get; set; } = 8;

    /// <summary>
    /// Gets or sets the attack time in milliseconds (0 to 1000).
    /// </summary>
    public double AttackMs { get; set; } = 5;

    /// <summary>
    /// Gets or sets the release time in milliseconds (0 to 1000).
    /// </summary>
    public double ReleaseMs { get; set; } = 200;

    /// <summary>
    /// Gets or sets the makeup gain in dB (0 to 24).
    /// </summary>
    public double MakeupGainDb { get; set; } = 6;

    /// <summary>
    /// Gets or sets a value indicating whether Night Mode applies only to <see cref="SelectedUserIds"/>.
    /// </summary>
    public bool LimitToSelectedUsers { get; set; }

    /// <summary>
    /// Gets or sets the users Night Mode applies to when <see cref="LimitToSelectedUsers"/> is set.
    /// </summary>
#pragma warning disable CA1819 // Arrays are what the XML and JSON serializers round-trip cleanly.
    public string[] SelectedUserIds { get; set; } = Array.Empty<string>();
#pragma warning restore CA1819

    /// <summary>
    /// Gets or sets a value indicating whether the moon icon and toast are shown.
    /// </summary>
    public bool ShowIndicator { get; set; } = true;

    /// <summary>
    /// Gets or sets a value indicating whether Night Mode is forced on regardless of the clock (for testing).
    /// </summary>
    public bool ForceNightMode { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether the client script logs verbosely.
    /// </summary>
    public bool DebugLogging { get; set; }
}
