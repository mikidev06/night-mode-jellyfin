// SPDX-License-Identifier: GPL-3.0-or-later

using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.NightMode.Injection;

/// <summary>
/// Adds the Night Mode script tag to jellyfin-web's index.html as it is served. Nothing is written to disk.
/// </summary>
public class IndexHtmlInjectionMiddleware
{
    /// <summary>
    /// Marker that identifies the injected tag, so a page is never patched twice.
    /// </summary>
    public const string Marker = "data-nightmode-plugin";

    private static readonly string[] _legacyPrefixes = ["/emby", "/mediabrowser"];

    private readonly RequestDelegate _next;
    private readonly ILogger<IndexHtmlInjectionMiddleware> _logger;
    private readonly IServerConfigurationManager _configurationManager;
    private bool _loggedSuccess;

    /// <summary>
    /// Initializes a new instance of the <see cref="IndexHtmlInjectionMiddleware"/> class.
    /// </summary>
    /// <param name="next">The next delegate in the pipeline.</param>
    /// <param name="logger">The logger.</param>
    /// <param name="configurationManager">The server configuration manager.</param>
    public IndexHtmlInjectionMiddleware(
        RequestDelegate next,
        ILogger<IndexHtmlInjectionMiddleware> logger,
        IServerConfigurationManager configurationManager)
    {
        _next = next;
        _logger = logger;
        _configurationManager = configurationManager;
    }

    /// <summary>
    /// Processes a request.
    /// </summary>
    /// <param name="context">The HTTP context.</param>
    /// <returns>A task.</returns>
    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);

        if (!IsIndexRequest(context.Request))
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        // Ask for an uncompressed, complete copy: compression and 304/206 responses are produced
        // further down the pipeline and would leave nothing to rewrite.
        var headers = context.Request.Headers;
        headers.Remove(HeaderNames.AcceptEncoding);
        headers.Remove(HeaderNames.IfNoneMatch);
        headers.Remove(HeaderNames.IfModifiedSince);
        headers.Remove(HeaderNames.Range);
        headers.Remove(HeaderNames.IfRange);

        var originalBody = context.Response.Body;
        using var buffer = new MemoryStream();
        context.Response.Body = buffer;
        try
        {
            await _next(context).ConfigureAwait(false);
        }
        finally
        {
            context.Response.Body = originalBody;
        }

        buffer.Position = 0;
        var response = context.Response;
        var isHtml = response.ContentType?.StartsWith("text/html", StringComparison.OrdinalIgnoreCase) == true;
        var isEncoded = response.Headers.ContainsKey(HeaderNames.ContentEncoding);

        if (response.StatusCode != StatusCodes.Status200OK || !isHtml || isEncoded || response.HasStarted)
        {
            await buffer.CopyToAsync(originalBody, context.RequestAborted).ConfigureAwait(false);
            return;
        }

        string html;
        try
        {
            html = Encoding.UTF8.GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
        }
        catch (ArgumentException ex)
        {
            _logger.LogWarning(ex, "[NightMode] index.html is not valid UTF-8; serving it unchanged");
            buffer.Position = 0;
            await buffer.CopyToAsync(originalBody, context.RequestAborted).ConfigureAwait(false);
            return;
        }

        var patched = Inject(html, ScriptTag());
        var bytes = Encoding.UTF8.GetBytes(patched);

        // The ETag and Last-Modified describe the file on disk, not this response.
        response.Headers.Remove(HeaderNames.ETag);
        response.Headers.Remove(HeaderNames.LastModified);
        response.Headers.CacheControl = "no-cache";
        response.ContentLength = bytes.Length;

        if (!_loggedSuccess)
        {
            _loggedSuccess = true;
            _logger.LogInformation("[NightMode] Injecting the Night Mode script into jellyfin-web index.html");
        }

        await originalBody.WriteAsync(bytes, context.RequestAborted).ConfigureAwait(false);
    }

    /// <summary>
    /// Inserts <paramref name="tag"/> into the head of <paramref name="html"/>.
    /// </summary>
    /// <param name="html">The page.</param>
    /// <param name="tag">The tag to insert.</param>
    /// <returns>The patched page.</returns>
    public static string Inject(string html, string tag)
    {
        ArgumentNullException.ThrowIfNull(html);

        if (html.Contains(Marker, StringComparison.Ordinal))
        {
            return html;
        }

        // Before the first script so it runs before jellyfin-web's deferred bundles create any
        // AudioContext; otherwise before </head>; otherwise at the end.
        var at = html.IndexOf("<script", StringComparison.OrdinalIgnoreCase);
        var head = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (at < 0 || (head >= 0 && head < at))
        {
            at = head;
        }

        return at < 0 ? html + tag : html.Insert(at, tag);
    }

    private static string ScriptTag()
    {
        var version = typeof(IndexHtmlInjectionMiddleware).Assembly.GetName().Version?.ToString() ?? "0";

        // Relative to /web/, so it follows any base URL or reverse proxy prefix.
        return "<script src=\"../NightMode/script.js?v=" + version + "\" " + Marker + "></script>";
    }

    private bool IsIndexRequest(HttpRequest request)
    {
        if (!HttpMethods.IsGet(request.Method))
        {
            return false;
        }

        var path = request.Path.Value;
        if (string.IsNullOrEmpty(path))
        {
            return false;
        }

        // This middleware runs outside Jellyfin's app.Map(BaseUrl), so the base URL is still on the path.
        var baseUrl = _configurationManager.GetNetworkConfiguration().BaseUrl;
        if (!string.IsNullOrEmpty(baseUrl))
        {
            if (!path.StartsWith(baseUrl, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            path = path[baseUrl.Length..];
        }

        foreach (var prefix in _legacyPrefixes)
        {
            if (path.StartsWith(prefix + "/", StringComparison.OrdinalIgnoreCase))
            {
                path = path[prefix.Length..];
                break;
            }
        }

        return path.Equals("/web/", StringComparison.OrdinalIgnoreCase)
            || path.Equals("/web/index.html", StringComparison.OrdinalIgnoreCase);
    }
}
