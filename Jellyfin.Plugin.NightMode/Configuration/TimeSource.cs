// SPDX-License-Identifier: GPL-3.0-or-later

namespace Jellyfin.Plugin.NightMode.Configuration;

/// <summary>
/// Which clock decides whether the night window is active.
/// </summary>
public enum TimeSource
{
    /// <summary>
    /// The local clock of the device running the web client.
    /// </summary>
    Device = 0,

    /// <summary>
    /// The server's local time zone.
    /// </summary>
    Server = 1
}
