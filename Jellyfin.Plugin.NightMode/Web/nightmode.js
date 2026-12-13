/*
 * Night Mode for Jellyfin: audio limiter and screen dimming during a nightly window.
 * Copyright (C) 2026 Night Mode contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Served by the Night Mode server plugin at /NightMode/script.js and loaded from jellyfin-web's
 * index.html. Plain JS, no dependencies. Everything here must fail safe: if anything goes wrong,
 * playback carries on exactly as it would without the plugin.
 */
(function () {
    'use strict';

    if (window.__nightModeLoaded) {
        return;
    }
    window.__nightModeLoaded = true;

    var TAG = '[NightMode]';
    var CHECK_INTERVAL_MS = 30 * 1000;
    var CONFIG_MAX_AGE_MS = 60 * 1000;
    var OVERRIDE_KEY = 'nightmode-override';

    var scriptSrc = (document.currentScript && document.currentScript.src) || (location.origin + '/NightMode/script.js');
    var configUrl = new URL('config', scriptSrc).toString();

    var config = null;
    var configFetchedAt = 0;
    var configUserId = null;
    var configPending = null;
    var clockSkewMs = 0;
    var active = false;
    var lastToastState = null;

    function log() {
        if (config && config.DebugLogging) {
            console.log.apply(console, [TAG].concat([].slice.call(arguments)));
        }
    }

    function info() {
        console.info.apply(console, [TAG].concat([].slice.call(arguments)));
    }

    function warn() {
        console.warn.apply(console, [TAG].concat([].slice.call(arguments)));
    }

    // ---------------------------------------------------------------- session override

    function getOverride() {
        try {
            var v = sessionStorage.getItem(OVERRIDE_KEY);
            return v === 'on' || v === 'off' ? v : null;
        } catch (e) {
            return null;
        }
    }

    function setOverride(v) {
        try {
            if (v === 'on' || v === 'off') {
                sessionStorage.setItem(OVERRIDE_KEY, v);
            } else {
                sessionStorage.removeItem(OVERRIDE_KEY);
            }
        } catch (e) {
            // Storage can be blocked; the override then only lasts for this page.
        }
        memoryOverride = v === 'on' || v === 'off' ? v : null;
    }

    var memoryOverride = getOverride();

    function currentOverride() {
        return getOverride() || memoryOverride;
    }

    // ---------------------------------------------------------------- Web Audio
    //
    // Each media element gets one MediaElementAudioSourceNode for its whole life (the browser
    // allows only one), cached in a WeakMap. Every AudioContext that carries media gets one
    // router:
    //
    //   input ─┬─ dry ───────────────────────────► destination
    //          └─ compressor ─ makeup ─ wet ─────► destination
    //
    // Turning the limiter on or off crossfades dry/wet and then connects or disconnects the
    // compressor branch (a bypass). Nothing is ever rebuilt.
    //
    // jellyfin-web's own audio normalization calls createMediaElementSource on the music player
    // and connects its gain node to the destination. We watch for that, and send those
    // connections into the router of that context instead, so the limiter works there too and
    // the two never fight over the element.

    var AC = window.AudioContext || window.webkitAudioContext;
    var sources = new WeakMap();         // element -> { ctx, node } | { failed: true }
    var pageSources = new WeakMap();     // element -> context, for sources jellyfin-web created
    var pageContexts = new WeakSet();    // contexts in which jellyfin-web created a media source
    var routersByCtx = new WeakMap();    // context -> router
    var routers = [];                    // all routers, to toggle them together
    var ownNodes = new WeakSet();        // nodes this script created
    var redirected = new WeakMap();      // page node -> router input it was redirected to
    var ownCtx = null;
    var creatingOwnSource = false;
    var origConnect = null;
    var origDisconnect = null;
    var warnedCrossOrigin = false;
    var audioGrace = new WeakSet();      // audio elements already given time for jellyfin-web's own graph
    var AUDIO_GRACE_MS = 1500;

    function patchWebAudio() {
        if (!AC || !window.AudioNode) {
            return;
        }
        try {
            var proto = AC.prototype;
            var origCreate = proto.createMediaElementSource;
            if (typeof origCreate === 'function') {
                proto.createMediaElementSource = function (el) {
                    var node = origCreate.apply(this, arguments);
                    if (!creatingOwnSource) {
                        pageContexts.add(this);
                        if (el) {
                            pageSources.set(el, this);
                        }
                        log('jellyfin-web created its own media source; the limiter will attach to its graph');
                        // If it is night already, set the router up now so it starts in the right state.
                        if (active) {
                            setRouterState(getRouter(this), true, 0);
                        }
                    }
                    return node;
                };
            }

            origConnect = AudioNode.prototype.connect;
            origDisconnect = AudioNode.prototype.disconnect;

            AudioNode.prototype.connect = function (target) {
                if (target && !ownNodes.has(this) && this.context && target === this.context.destination && pageContexts.has(this.context)) {
                    try {
                        var router = getRouter(this.context);
                        redirected.set(this, router.input);
                        var args = [].slice.call(arguments);
                        args[0] = router.input;
                        origConnect.apply(this, args);
                        return target;
                    } catch (e) {
                        warn('Could not attach the limiter to jellyfin-web audio; leaving it unchanged.', e);
                    }
                }
                return origConnect.apply(this, arguments);
            };

            AudioNode.prototype.disconnect = function (target) {
                if (target && redirected.has(this) && this.context && target === this.context.destination) {
                    var args = [].slice.call(arguments);
                    args[0] = redirected.get(this);
                    return origDisconnect.apply(this, args);
                }
                return origDisconnect.apply(this, arguments);
            };
        } catch (e) {
            warn('Web Audio could not be prepared; the limiter is off for this page.', e);
            AC = null;
        }
    }

    function connect(from, to) {
        (origConnect || from.connect).call(from, to);
    }

    function disconnect(from, to) {
        try {
            (origDisconnect || from.disconnect).call(from, to);
        } catch (e) {
            // Already disconnected.
        }
    }

    function own(node) {
        ownNodes.add(node);
        return node;
    }

    function getRouter(ctx) {
        var r = routersByCtx.get(ctx);
        if (r) {
            return r;
        }
        r = {
            ctx: ctx,
            input: own(ctx.createGain()),
            dry: own(ctx.createGain()),
            comp: own(ctx.createDynamicsCompressor()),
            makeup: own(ctx.createGain()),
            wet: own(ctx.createGain()),
            on: false,
            compConnected: false,
            bypassTimer: null
        };
        r.dry.gain.value = 1;
        r.wet.gain.value = 0;
        connect(r.input, r.dry);
        connect(r.dry, ctx.destination);
        connect(r.comp, r.makeup);
        connect(r.makeup, r.wet);
        connect(r.wet, ctx.destination);
        applyLimiterParams(r);
        routersByCtx.set(ctx, r);
        routers.push(r);
        return r;
    }

    function applyLimiterParams(r) {
        if (!config) {
            return;
        }
        var t = r.ctx.currentTime;
        var c = r.comp;
        c.threshold.setValueAtTime(config.ThresholdDb, t);
        c.knee.setValueAtTime(0, t);
        c.ratio.setValueAtTime(config.Ratio, t);
        c.attack.setValueAtTime(config.AttackSeconds, t);
        c.release.setValueAtTime(config.ReleaseSeconds, t);
        r.makeup.gain.setValueAtTime(Math.pow(10, config.MakeupGainDb / 20), t);
    }

    function ramp(param, value, seconds, ctx) {
        var t = ctx.currentTime;
        param.cancelScheduledValues(t);
        param.setValueAtTime(param.value, t);
        if (seconds > 0) {
            param.linearRampToValueAtTime(value, t + seconds);
        } else {
            param.setValueAtTime(value, t);
        }
    }

    function setRouterState(r, on, fadeSeconds) {
        if (r.bypassTimer) {
            clearTimeout(r.bypassTimer);
            r.bypassTimer = null;
        }
        r.on = on;
        try {
            if (on && !r.compConnected) {
                connect(r.input, r.comp);
                r.compConnected = true;
            }
            ramp(r.dry.gain, on ? 0 : 1, fadeSeconds, r.ctx);
            ramp(r.wet.gain, on ? 1 : 0, fadeSeconds, r.ctx);
            if (!on && r.compConnected) {
                // Bypass: once the fade is done, take the compressor out of the graph.
                r.bypassTimer = setTimeout(function () {
                    r.bypassTimer = null;
                    if (!r.on && r.compConnected) {
                        disconnect(r.input, r.comp);
                        r.compConnected = false;
                    }
                }, fadeSeconds * 1000 + 250);
            }
        } catch (e) {
            warn('Could not switch the limiter; audio continues unprocessed.', e);
            try {
                r.dry.gain.value = 1;
                r.wet.gain.value = 0;
            } catch (e2) {
                // Nothing more to do.
            }
        }
    }

    // A media element whose audio we cannot read must never go through Web Audio: the browser
    // would output silence instead of the sound.
    function isSafeSource(el) {
        var src = el.currentSrc || el.src || '';
        if (!src || src.indexOf('blob:') === 0 || src.indexOf('data:') === 0) {
            return true;
        }
        try {
            var url = new URL(src, location.href);
            if (/\.m3u8$/i.test(url.pathname)) {
                // Native HLS (mainly Safari) gives silence through a MediaElementSource.
                return false;
            }
            if (url.origin === location.origin) {
                return true;
            }
            return !!el.crossOrigin;
        } catch (e) {
            return false;
        }
    }

    function getOwnContext() {
        if (!ownCtx) {
            ownCtx = new AC();
            log('Created AudioContext, state', ownCtx.state);
        }
        return ownCtx;
    }

    function resumeAll() {
        var list = routers.map(function (r) { return r.ctx; });
        if (ownCtx && list.indexOf(ownCtx) < 0) {
            list.push(ownCtx);
        }
        list.forEach(function (ctx) {
            if (ctx.state === 'suspended') {
                ctx.resume().catch(function () { /* resumed on the next play */ });
            }
        });
    }

    // Routes the element through the limiter. Only called while Night Mode is active, so in the
    // daytime nothing about playback is touched.
    function hookElement(el) {
        if (!AC || !config || !config.LimiterEnabled) {
            return;
        }
        if (sources.has(el)) {
            return;
        }
        if (pageSources.has(el)) {
            setRouterState(getRouter(pageSources.get(el)), active && config.LimiterEnabled, config.FadeSeconds);
            return;
        }
        if (el.tagName === 'AUDIO' && !audioGrace.has(el)) {
            // jellyfin-web's music player sets up its own normalization graph just after playback
            // starts. Give it a moment, then join that graph instead of competing for the element.
            audioGrace.add(el);
            setTimeout(function () {
                if (active) {
                    hookElement(el);
                }
            }, AUDIO_GRACE_MS);
            return;
        }
        if (!isSafeSource(el)) {
            if (!warnedCrossOrigin) {
                warnedCrossOrigin = true;
                warn('Media is cross-origin or native HLS; skipping the limiter for it (dimming still works).');
            }
            return;
        }

        var ctx;
        try {
            ctx = getOwnContext();
        } catch (e) {
            warn('AudioContext unavailable; skipping the limiter.', e);
            sources.set(el, { failed: true });
            return;
        }

        // Only take the element over once the context is running. A suspended context would
        // silence the element, so until then it simply plays unprocessed.
        var attach = function () {
            if (sources.has(el) || ctx.state !== 'running') {
                return;
            }
            try {
                creatingOwnSource = true;
                var node = ctx.createMediaElementSource(el);
                creatingOwnSource = false;
                own(node);
                var r = getRouter(ctx);
                connect(node, r.input);
                sources.set(el, { ctx: ctx, node: node });
                setRouterState(r, active && config.LimiterEnabled, config.FadeSeconds);
                log('Limiter attached to', el.tagName.toLowerCase());
            } catch (e) {
                creatingOwnSource = false;
                sources.set(el, { failed: true });
                warn('Web Audio hookup failed; playing without the limiter.', e);
            }
        };

        if (ctx.state === 'running') {
            attach();
        } else {
            ctx.resume().then(attach).catch(function (e) {
                log('AudioContext could not start yet', e);
            });
        }
    }

    // ---------------------------------------------------------------- dimming

    var styleEl = null;

    function ensureStyle() {
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.setAttribute('data-nightmode', '');
            (document.head || document.documentElement).appendChild(styleEl);
        }
        var fade = config ? config.FadeSeconds : 3;
        var brightness = config ? config.DimBrightness : 0.7;
        styleEl.textContent =
            'video.nm-video{transition:filter ' + fade + 's ease;}' +
            'video.nm-video.nm-dim{filter:brightness(' + brightness + ') !important;}' +
            '#nightmode-indicator{position:fixed;left:12px;bottom:12px;z-index:2147483000;width:36px;height:36px;' +
            'border-radius:50%;border:0;padding:7px;margin:0;cursor:pointer;background:rgba(20,20,30,.55);color:#ffd77a;' +
            'opacity:.55;transition:opacity .3s;display:none;line-height:0;}' +
            '#nightmode-indicator:hover,#nightmode-indicator:focus-visible{opacity:1;}' +
            '#nightmode-indicator.nm-paused{color:#999;}' +
            '#nightmode-indicator svg{width:22px;height:22px;}' +
            '#nightmode-toast{position:fixed;left:56px;bottom:14px;z-index:2147483000;padding:7px 12px;border-radius:6px;' +
            'background:rgba(20,20,30,.85);color:#fff;font:14px/1.3 sans-serif;opacity:0;transition:opacity .4s;pointer-events:none;}' +
            '#nightmode-toast.nm-show{opacity:1;}';
    }

    function trackVideo(v) {
        if (!v.classList.contains('nm-video')) {
            v.classList.add('nm-video');
        }
        v.classList.toggle('nm-dim', active && !!config && config.DimEnabled);
    }

    function allMedia() {
        return [].slice.call(document.querySelectorAll('video, audio'));
    }

    // ---------------------------------------------------------------- indicator and toast

    var indicator = null;
    var toast = null;
    var toastTimer = null;

    var MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.3 2a9.9 9.9 0 0 0 0 20 10 10 0 0 0 9.7-7.6A8 8 0 0 1 12.3 2z"/></svg>';
    var MOON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.3 2a9.9 9.9 0 0 0 0 20 10 10 0 0 0 9.7-7.6A8 8 0 0 1 12.3 2z" opacity=".5"/><path stroke="currentColor" stroke-width="2" d="M3 3l18 18"/></svg>';

    function ensureIndicator() {
        if (indicator || !document.body) {
            return;
        }
        indicator = document.createElement('button');
        indicator.id = 'nightmode-indicator';
        indicator.type = 'button';
        indicator.addEventListener('click', function (e) {
            e.stopPropagation();
            var ov = currentOverride();
            if (active) {
                setOverride('off');
                showToast('Night Mode paused for this session');
            } else if (ov === 'off') {
                setOverride(null);
                showToast('Night Mode resumed');
            } else {
                setOverride(null);
            }
            evaluate();
        });
        document.body.appendChild(indicator);

        toast = document.createElement('div');
        toast.id = 'nightmode-toast';
        toast.setAttribute('role', 'status');
        document.body.appendChild(toast);
    }

    function updateIndicator(inWindow) {
        ensureIndicator();
        if (!indicator) {
            return;
        }
        var ov = currentOverride();
        var show = !!config && config.ShowIndicator && config.Enabled && (active || ov === 'off' && inWindow);
        indicator.style.display = show ? 'block' : 'none';
        indicator.classList.toggle('nm-paused', !active);
        indicator.innerHTML = active ? MOON : MOON_OFF;
        var label = active ? 'Night Mode is on. Click to pause it for this session.' : 'Night Mode is paused. Click to resume.';
        indicator.title = label;
        indicator.setAttribute('aria-label', label);
    }

    function showToast(text) {
        if (!config || !config.ShowIndicator) {
            return;
        }
        ensureIndicator();
        if (!toast) {
            return;
        }
        toast.textContent = text;
        toast.classList.add('nm-show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toast.classList.remove('nm-show');
        }, 3500);
    }

    // ---------------------------------------------------------------- clock

    function minutesNow() {
        if (config.TimeSource === 'Server') {
            var serverLocal = new Date(Date.now() + clockSkewMs + config.ServerUtcOffsetMinutes * 60000);
            return serverLocal.getUTCHours() * 60 + serverLocal.getUTCMinutes();
        }
        var d = new Date();
        return d.getHours() * 60 + d.getMinutes();
    }

    // start === end means an empty window.
    function inWindow(m, start, end) {
        if (start === end) {
            return false;
        }
        if (start < end) {
            return m >= start && m < end;
        }
        return m >= start || m < end; // crosses midnight
    }

    function evaluate() {
        if (!config) {
            return;
        }
        var ov = currentOverride();
        var windowActive = config.Enabled && (config.ForceNightMode || inWindow(minutesNow(), config.StartMinutes, config.EndMinutes));
        var next;
        if (ov === 'on') {
            next = true;
        } else if (ov === 'off') {
            next = false;
        } else {
            next = windowActive;
        }

        var changed = next !== active;
        active = next;

        if (changed) {
            info(active ? 'Night Mode on' : 'Night Mode off');
            if (lastToastState !== null || active) {
                showToast(active ? 'Night Mode on' : 'Night Mode off');
            }
            lastToastState = active;
        }
        apply();
        updateIndicator(windowActive);
    }

    function apply() {
        if (!config) {
            return;
        }
        ensureStyle();
        var fade = config.FadeSeconds;
        allMedia().forEach(function (el) {
            if (el.tagName === 'VIDEO') {
                trackVideo(el);
            }
            if (active && !el.paused) {
                hookElement(el);
            }
        });
        routers.forEach(function (r) {
            applyLimiterParams(r);
            var on = active && config.LimiterEnabled;
            if (r.on !== on) {
                setRouterState(r, on, fade);
            }
        });
    }

    // ---------------------------------------------------------------- settings

    function currentUserId() {
        try {
            var api = window.ApiClient;
            if (api && typeof api.getCurrentUserId === 'function') {
                return api.getCurrentUserId() || null;
            }
        } catch (e) {
            // Not signed in yet.
        }
        return null;
    }

    function loadConfig(force) {
        var userId = currentUserId();
        var stale = Date.now() - configFetchedAt > CONFIG_MAX_AGE_MS;
        if (!force && config && !stale && userId === configUserId) {
            return Promise.resolve(config);
        }
        if (configPending) {
            return configPending;
        }
        var url = configUrl + (userId ? '?userId=' + encodeURIComponent(userId) : '');
        var started = Date.now();
        configPending = fetch(url, { credentials: 'same-origin', cache: 'no-store' })
            .then(function (res) {
                if (!res.ok) {
                    throw new Error('HTTP ' + res.status);
                }
                return res.json();
            })
            .then(function (c) {
                var rtt = Date.now() - started;
                clockSkewMs = c.ServerTimeMs + rtt / 2 - Date.now();
                config = c;
                configFetchedAt = Date.now();
                configUserId = userId;
                log('Settings loaded', c);
                evaluate();
                return c;
            })
            .catch(function (e) {
                warn('Could not load settings; trying again later.', e);
                configFetchedAt = Date.now() - CONFIG_MAX_AGE_MS + 60000; // retry in a minute
                return config;
            })
            .then(function (c) {
                configPending = null;
                return c;
            });
        return configPending;
    }

    // ---------------------------------------------------------------- player detection

    function onPlay(e) {
        var el = e.target;
        if (!el || (el.tagName !== 'VIDEO' && el.tagName !== 'AUDIO')) {
            return;
        }
        resumeAll();
        loadConfig(false).then(function () {
            if (!config) {
                return;
            }
            if (el.tagName === 'VIDEO') {
                trackVideo(el);
            }
            if (active) {
                hookElement(el);
            }
        });
    }

    function watchDom() {
        if (!window.MutationObserver || !document.documentElement) {
            return;
        }
        new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                var added = mutations[i].addedNodes;
                for (var j = 0; j < added.length; j++) {
                    var n = added[j];
                    if (n.nodeType !== 1) {
                        continue;
                    }
                    if (n.tagName === 'VIDEO') {
                        trackVideo(n);
                    } else if (n.querySelectorAll) {
                        var vids = n.querySelectorAll('video');
                        for (var k = 0; k < vids.length; k++) {
                            trackVideo(vids[k]);
                        }
                    }
                }
            }
        }).observe(document.documentElement, { childList: true, subtree: true });
    }

    // ---------------------------------------------------------------- start

    patchWebAudio();

    // 'play' does not bubble, so listen in the capture phase to see every player jellyfin-web creates.
    document.addEventListener('play', onPlay, true);
    document.addEventListener('playing', resumeAll, true);

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
            loadConfig(false);
            evaluate();
        }
    });

    setInterval(function () {
        loadConfig(false);
        evaluate();
    }, CHECK_INTERVAL_MS);

    function start() {
        watchDom();
        loadConfig(true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }

    // Console helpers, e.g. NightMode.force('on') to test outside the night window.
    window.NightMode = {
        status: function () {
            return {
                active: active,
                override: currentOverride(),
                config: config,
                minutesNow: config ? minutesNow() : null,
                limiter: routers.map(function (r) {
                    return {
                        contextState: r.ctx.state,
                        on: r.on,
                        compressorInGraph: r.compConnected,
                        gainReductionDb: r.comp.reduction,
                        dry: r.dry.gain.value,
                        wet: r.wet.gain.value
                    };
                })
            };
        },
        force: function (mode) {
            setOverride(mode === 'on' || mode === 'off' ? mode : null);
            evaluate();
            return this.status();
        },
        refresh: function () {
            return loadConfig(true).then(function () { return window.NightMode.status(); });
        }
    };

    info('Loaded');
})();
