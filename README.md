# Night Mode for Jellyfin

A standalone Jellyfin server plugin that makes late-night viewing easier on the ears and eyes. During a
night window (21:00 to 07:00 by default), playback in the Jellyfin web client gets:

1. **An audio limiter.** The `<video>`/`<audio>` element is routed through a Web Audio
   `DynamicsCompressorNode` set up as a limiter (threshold, ratio, attack, release, makeup gain), so
   explosions stay in check and dialogue stays audible.
2. **Screen dimming.** A CSS `brightness()` filter on the video, faded in and out (3 s by default).

Both switch on and off by themselves when the window starts or ends, including in the middle of
playback, with no page reload. It needs **no other plugin** (no JavaScript Injector, no File
Transformation).

Targets **Jellyfin 10.11.x** (.NET 9).

> **Which clients?** Night Mode runs inside jellyfin-web, so it only works in clients that load
> jellyfin-web: web browsers, **Jellyfin Media Player** and the **Jellyfin Android app** (phone and
> tablet). It does **not** work in native clients such as **Android TV**, **Roku**, **Swiftfin**
> (iOS/tvOS), Kodi or Infuse.

## Install

### From the plugin repository

1. In Jellyfin, open **Dashboard → Plugins → Repositories** (the button may read *Manage
   Repositories*) and add a repository:
   - Name: `Night Mode`
   - URL: `https://raw.githubusercontent.com/mikidev06/night-mode-jellyfin/master/manifest.json`
2. Go to **Catalog**, find **Night Mode** under *General*, and install it.
3. Restart the server.
4. Reload any open Jellyfin tabs and apps once so they pick up the script.

The repository URL only works once the GitHub repository is public and at least one release has been
published (see [Releasing](#releasing)).

### Manual install (drop in the dll)

1. Download `night-mode_<version>.zip` from the
   [releases page](https://github.com/mikidev06/night-mode-jellyfin/releases), or build it yourself
   (see [Build](#build)).
2. Create a folder named `Night Mode_<version>` (for example `Night Mode_1.0.0.0`) in the server's
   plugin folder and unzip both files (`Jellyfin.Plugin.NightMode.dll` and `meta.json`) into it:
   - Linux packages: `/var/lib/jellyfin/plugins/`
   - Docker: `/config/plugins/` inside the container
   - Windows: `%LOCALAPPDATA%\jellyfin\plugins\` (or `C:\ProgramData\Jellyfin\Server\plugins\`)
3. Restart the server.

### Docker notes

- Night Mode never writes to the jellyfin-web folder. It adds its `<script>` tag to `index.html` in
  memory as the page is served, so it works with the official read-only image, survives image updates,
  and needs no extra volume.
- Install it from the repository like any other plugin, or put the files in `/config/plugins/Night
  Mode_<version>/` on your config volume and restart the container.
- If the container runs with `--nowebclient` / `JELLYFIN_NOWEBCLIENT=true` and you host jellyfin-web
  somewhere else (for example behind nginx), the server never serves `index.html`, so nothing is
  injected. Add this line to the `<head>` of that `index.html` yourself, adjusting the server path:
  `<script src="/NightMode/script.js"></script>`.
- A reverse proxy or CDN that caches `/web/index.html` can serve an old copy without the script for a
  while. Jellyfin sends it with `Cache-Control: no-cache`, so normally this sorts itself out.

## Settings

**Dashboard → Plugins → Night Mode**:

| Setting | Meaning |
| --- | --- |
| Enable Night Mode | Master switch. |
| Start time / End time | The night window. An end earlier than the start crosses midnight (21:00–07:00). Same start and end means never. |
| Time source | *Viewer's device time* (each device uses its own clock) or *Server time zone* (the server's local time, corrected for device clock drift). |
| Fade duration | Seconds for the dimming and limiter to fade in and out. |
| Dim video / Brightness | Brightness factor from 0.2 to 1.0 applied to video. |
| Limit loud audio / Preset | *Gentle*, *Medium*, *Strong* fill in the values; editing any value switches to *Custom*. |
| Threshold, Ratio, Attack, Release, Makeup gain | The limiter itself. Knee is fixed at 0 dB (hard limiter). |
| Apply only to selected users | Limit Night Mode to the ticked users. |
| Show the moon icon and toast | A small moon in the bottom-left corner while Night Mode is on, and an "Night Mode on" toast when it starts. Clicking the moon pauses Night Mode in that tab until it is closed. |
| Force Night Mode on (debug) | Ignore the clock. For testing. |
| Verbose browser console logging | Extra `[NightMode]` messages in the browser console. |

Open clients re-read the settings at least once a minute, so changes apply without a reload.

Presets:

| Preset | Threshold | Ratio | Attack | Release | Makeup |
| --- | --- | --- | --- | --- | --- |
| Gentle | -18 dB | 4:1 | 10 ms | 250 ms | +3 dB |
| Medium | -24 dB | 8:1 | 5 ms | 200 ms | +6 dB |
| Strong | -32 dB | 20:1 | 2 ms | 150 ms | +9 dB |

## How to test it

1. Install the plugin and restart the server.
2. Open the web client and check that the page source (`view-source:` of `/web/`) contains
   `<script src="../NightMode/script.js?v=…" data-nightmode-plugin>`. The server log also says
   `[NightMode] Injecting the Night Mode script into jellyfin-web index.html` on the first page load.
3. Open the browser console (F12). You should see `[NightMode] Loaded`.
4. **Fake the night window**, any of these:
   - Dashboard → Plugins → Night Mode → tick **Force Night Mode on (debug)** → Save. Within a minute
     (or after a reload) Night Mode turns on.
   - Or set the window to start one or two minutes from now and watch it switch on by itself while a
     video plays (the clock is checked every 30 seconds), then set the end a minute later to see it
     fade back.
   - Or, just for your tab, in the console: `NightMode.force('on')`, `NightMode.force('off')`,
     `NightMode.force('auto')`.
5. Play a video. When Night Mode turns on, the picture fades to the set brightness over the fade time,
   the moon appears bottom left, and a toast says "Night Mode on".
6. Check the limiter in the console with `NightMode.status()`. While it is on, `limiter[0]` shows
   `contextState: "running"`, `on: true`, `wet: 1`, and `gainReductionDb` goes negative on loud
   passages. Turn it off and `on` goes `false`, `dry: 1`, and after the fade the compressor leaves the
   graph (`compressorInGraph: false`).
7. Click the moon: Night Mode pauses for that tab ("Night Mode paused for this session").

Tested against the official `jellyfin/jellyfin:10.11.0` Docker image in Chromium with a video library
and a music library: injection, automatic on and off mid-playback, dimming fade, limiter gain
reduction, the music player's own normalization graph, the moon toggle, and the settings page.

## How it works

### Getting the script into jellyfin-web without another plugin

Three ways were considered:

- **a) Middleware that rewrites the `index.html` response in memory** (chosen).
- b) Patch `index.html` on disk at startup.
- c) Harmony runtime patching.

**(a)** was checked against the Jellyfin 10.11 source (`release-10.11.z`):

- `Jellyfin.Server/Program.cs` builds the host with
  `Host.CreateDefaultBuilder().ConfigureServices(services => appHost.Init(services)).ConfigureWebHostDefaults(...)`.
- `ApplicationHost.Init` ends with `_pluginManager.RegisterServices(serviceCollection)`, which
  calls every plugin's `IPluginServiceRegistrator.RegisterServices` on that same collection.
- `WebHostBuilderExtensions` uses `UseStartup(...)`, and ASP.NET Core's generic web host runs every
  registered `IStartupFilter` around `Startup.Configure` when it builds the pipeline.
- `Startup.Configure` serves jellyfin-web with `UseDefaultFiles` + `UseStaticFiles` on
  `RequestPath = "/web"` inside `app.Map(BaseUrl, ...)`, with `UseResponseCompression` before them.

So the plugin registers an `IStartupFilter` whose middleware sits in front of everything. For
`GET {BaseUrl}/web/` and `{BaseUrl}/web/index.html` it removes `Accept-Encoding` and the
conditional/range headers (so it gets a plain, full 200 instead of gzip, 304 or 206), buffers the
response, inserts the script tag before the first `<script>` in `<head>`, fixes `Content-Length`, and
drops the file's `ETag`/`Last-Modified`. Every other request passes straight through.

Why this over the alternatives:

- **No file writes**, so it works on read-only installs and the official Docker image, and nothing is
  left behind when the plugin is removed.
- **Survives server and jellyfin-web updates**, because it patches whatever `index.html` is served.
- **Uses only public, supported extension points** (`IPluginServiceRegistrator`, `IStartupFilter`).
  Harmony (c) patches private methods that can change in any release, can break the server outright,
  and needs another dependency. Disk patching (b) fails on read-only installs, is undone by every
  jellyfin-web update, and can corrupt the file if two servers share it.
- Limitation: if jellyfin-web is hosted outside Jellyfin (`--nowebclient`), add the script tag by hand
  (see [Docker notes](#docker-notes)).

The tag is placed before jellyfin-web's own (deferred) bundles, so the script runs first.

### Endpoints

- `GET /NightMode/script.js`: the client script, embedded in the dll.
- `GET /NightMode/config?userId=…`: the current settings, validated and clamped, plus the server's
  UTC offset and clock. Both are anonymous because the script loads before sign-in, and they expose
  nothing secret. With *Apply only to selected users* on, the answer only says whether the given user
  is included.

### Client script

- Plain JS in an IIFE, no dependencies, logs prefixed with `[NightMode]`.
- Finds players with a capturing `play` listener plus a `MutationObserver` for new `<video>` elements.
- Each media element gets exactly one `MediaElementAudioSourceNode`, cached in a `WeakMap`. Each
  `AudioContext` gets one router: `input → dry → destination` and
  `input → compressor → makeup → wet → destination`. Switching crossfades dry and wet, then connects
  or disconnects the compressor branch (bypass). Nothing is rebuilt.
- jellyfin-web's music player creates its own `MediaElementSource` for volume normalization. The
  script notices that and sends that graph through the limiter too, instead of fighting over the
  element.
- Resumes a suspended `AudioContext` on `play`, and only takes over an element once its context is
  running, so the autoplay policy can never leave you with silence.
- Fails safe: if Web Audio is missing or the hookup throws, it logs a warning and playback carries on
  without the limiter. Cross-origin media and native HLS (Safari) are left alone, because routing them
  through Web Audio outputs silence. Dimming still applies.
- Checks the clock every 30 seconds, re-reads settings every minute, and fades every change.

## Build

Requires the .NET 9 SDK (or newer, which can target .NET 9).

```sh
dotnet build -c Release
# dll: Jellyfin.Plugin.NightMode/bin/Release/net9.0/Jellyfin.Plugin.NightMode.dll
```

To build the same zip as a release, with [jprm](https://github.com/oddstr13/jellyfin-plugin-repository-manager):

```sh
pip install jprm
jprm plugin build . --output=artifacts --dotnet-framework=net9.0
```

## Releasing

1. Make the GitHub repository public (Jellyfin cannot read a private repository's manifest or
   release files).
2. Bump `version` in `build.yaml` and `Directory.Build.props` if you like (the tag wins), commit, then
   tag and push:
   ```sh
   git tag v1.0.0.0
   git push origin v1.0.0.0
   ```
3. The **Release** workflow builds the zip with jprm, attaches it to a GitHub release, and adds the
   version with its MD5 checksum to `manifest.json` on `master`. The **Build** workflow builds every
   push and pull request.

## License

Copyright (C) 2026 Night Mode contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU
General Public License as published by the Free Software Foundation, either version 3 of the License,
or (at your option) any later version (**GPL-3.0-or-later**).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even
the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
[LICENSE](LICENSE) file for the full text.

Jellyfin and jellyfin-web are themselves GPL-licensed; this plugin links against the Jellyfin.Controller
and Jellyfin.Model packages.
