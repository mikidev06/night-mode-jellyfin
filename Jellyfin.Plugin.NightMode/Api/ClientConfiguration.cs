// SPDX-License-Identifier: GPL-3.0-or-later

namespace Jellyfin.Plugin.NightMode.Api;

/// <summary>
/// The settings the client script needs, already validated and clamped.
/// </summary>
public class ClientConfiguration
{
    /// <summary>
    /// Gets or sets a value indicating whether Night Mode applies to this viewer at all.
    /// </summary>
    public bool Enabled { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether the answer depends on a user id the client has not sent yet.
    /// </summary>
    public bool NeedsUserId { get; set; }

    /// <summary>
    /// Gets or sets the start of the window, in minutes after midnight.
    /// </summary>
    public int StartMinutes { get; set; }

    /// <summary>
    /// Gets or sets the end of the window, in minutes after midnight.
    /// </summary>
    public int EndMinutes { get; set; }

    /// <summary>
    /// Gets or sets the clock to use: "Device" or "Server".
    /// </summary>
    public string TimeSource { get; set; } = "Device";

    /// <summary>
    /// Gets or sets the server's current UTC offset in minutes.
    /// </summary>
    public int ServerUtcOffsetMinutes { get; set; }

    /// <summary>
    /// Gets or sets the server's current time as Unix milliseconds, to correct device clock drift.
    /// </summary>
    public long ServerTimeMs { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether dimming is on.
    /// </summary>
    public bool DimEnabled { get; set; }

    /// <summary>
    /// Gets or sets the brightness factor.
    /// </summary>
    public double DimBrightness { get; set; }

    /// <summary>
    /// Gets or sets the fade duration in seconds.
    /// </summary>
    public double FadeSeconds { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether the limiter is on.
    /// </summary>
    public bool LimiterEnabled { get; set; }

    /// <summary>
    /// Gets or sets the threshold in dB.
    /// </summary>
    public double ThresholdDb { get; set; }

    /// <summary>
    /// Gets or sets the ratio.
    /// </summary>
    public double Ratio { get; set; }

    /// <summary>
    /// Gets or sets the attack in seconds.
    /// </summary>
    public double AttackSeconds { get; set; }

    /// <summary>
    /// Gets or sets the release in seconds.
    /// </summary>
    public double ReleaseSeconds { get; set; }

    /// <summary>
    /// Gets or sets the makeup gain in dB.
    /// </summary>
    public double MakeupGainDb { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether the indicator is shown.
    /// </summary>
    public bool ShowIndicator { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether Night Mode is forced on.
    /// </summary>
    public bool ForceNightMode { get; set; }

    /// <summary>
    /// Gets or sets a value indicating whether verbose logging is on.
    /// </summary>
    public bool DebugLogging { get; set; }
}
