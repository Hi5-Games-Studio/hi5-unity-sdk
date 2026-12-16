/* H5 Platform SDK runtime core. Platform-agnostic: adapters (adapters/*.js) do the portal work.
 * Injected by the H5 Packager; config comes from window.__H5_CONFIG__ = { platform, <platformId>: {...} }.
 * Contract with Unity: Assets/Plugins/H5PlatformSDK/Core/h5sdk.jslib (H5.attach / H5.call). */
(function () {
  'use strict';
  // Registered before Unity's loader (this file is a head script), so it runs first. Unity's loader turns EVERY page
  // error during start-up into a rejection of createUnityInstance, even when the engine keeps running; a portal SDK or
  // ad script from another origin (e.g. a SecurityError reading the parent frame) then left the game behind the loading
  // screen. Errors from other origins are not the game's: stop them here (still traced). Same-origin errors pass through.
  function isForeignError(e) {
    var f = e.filename || '';
    if (!f) return !e.error && /^Script error\.?$/.test(e.message || '');   // cross-origin script, details muted by the browser
    try { var u = new URL(f, location.href); return /^https?:$/.test(u.protocol) && u.origin !== location.origin; }
    catch (x) { return false; }
  }
  window.addEventListener('error', function (e) {
    if (!(e instanceof ErrorEvent) || !isForeignError(e)) return;
    e.stopImmediatePropagation();
    try { tr('W', 'ignored error from another origin: ' + (e.message || 'error') + (e.filename ? ' @' + e.filename : '')); } catch (x) {}
  });
  var adapters = {};
  var sink = null;
  var queue = [];
  var readyMsg = null;
  var lastInterstitial = 0;
  var prerollDone = false;
  var booting = null;
  var bootDone = false;      // CU-z8q7hc423w: adapter.init finished (ok or not); Unity may start before that
  var lastProgress = -1;     // loader progress reported before bootDone, replayed to the adapter once it is ready
  var lastMute = false;
  // CU-z8q7hc34c2: a platform that is already muting when the game starts sends `mute` during adapter init, before Unity attached
  // and long before the game's audio manager subscribed to OnMuteRequested (an event, not a state: a handler added later
  // never hears it). The game then plays with sound although the platform is muted (flaky: depends on whether the game
  // subscribes before or after attach). Fix: when the game says it is ready, say again what the platform wants. Repeating the
  // same state is harmless; a later unmute or an ended ad (lastMute false) cancels it.
  function reassertMute() {
    var again = function () { if (lastMute && sink) H5.emit({ type: 'mute', flag: true }); };
    again();
    setTimeout(again, 1500); setTimeout(again, 5000);
  }
  // Shared cooldown (config.general.minInterstitialIntervalSec, 0 = off): skip instead of queueing.
  function interstitial(a, placement) {
    var min = ((H5.config.general || {}).minInterstitialIntervalSec || 0) * 1000, now = Date.now();
    if (min > 0 && lastInterstitial && now - lastInterstitial < min) return Promise.resolve(0);
    if (!a.showInterstitial) return Promise.resolve(0);
    try { return Promise.resolve(a.showInterstitial(placement)).then(function (v) { lastInterstitial = Date.now(); return v; }); }
    catch (e) { return Promise.reject(e); }
  }
  // ---------------------------------------------------------------- trace log (development builds)
  // Ring buffer of console output (Unity logs arrive here too), page errors and SDK calls/signals, recorded from page load.
  // Unity tells us at start-up: development build -> 'on' (shows the "H5 log" button), release -> 'off' (stops recording,
  // restores console). The report has no query string, cookies or saves.
  var trace = { rec: true, on: false, lines: [], max: 400, t0: Date.now(), orig: {}, state: null, stateWait: null };
  function fmt(v) {
    if (v instanceof Error) return v.message + (v.stack ? '\n' + String(v.stack).split('\n').slice(1, 5).join('\n') : '');
    if (typeof v === 'object') { try { return JSON.stringify(v); } catch (e) { return String(v); } }
    return String(v);
  }
  function tr(kind, text) {
    if (!trace.rec) return;
    var s = String(text).replace(/%c/g, '').replace(/\s+$/, '').slice(0, 1200), l = trace.lines, last = l[l.length - 1];
    if (last && last.k === kind && last.s === s) { last.n++; return; }
    l.push({ t: Date.now() - trace.t0, k: kind, s: s, n: 1 });
    if (l.length > trace.max) l.shift();
  }
  ['error', 'warn', 'log', 'info'].forEach(function (level) {
    var orig = trace.orig[level] = console[level];
    if (!orig) return;
    console[level] = function () {
      try { tr(level === 'error' ? 'E' : level === 'warn' ? 'W' : 'I', Array.prototype.map.call(arguments, fmt).join(' ')); } catch (e) {}
      return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (e) { tr('E', (e.message || 'error') + (e.filename ? ' @' + e.filename.split('/').pop() + ':' + e.lineno : '')); });
  window.addEventListener('unhandledrejection', function (e) { tr('E', 'unhandled rejection: ' + fmt(e.reason)); });

  function traceCmd(type, json) {
    if (type === 'off') {
      trace.rec = false; trace.lines = [];
      for (var k in trace.orig) if (trace.orig[k]) console[k] = trace.orig[k];
    } else if (type === 'on' && !trace.on) {
      trace.on = true;
      var b = document.createElement('button');
      b.textContent = 'H5 log';
      b.setAttribute('style', 'position:fixed;left:4px;bottom:4px;z-index:2147483000;font:11px sans-serif;padding:3px 6px;' +
        'opacity:.45;background:#222;color:#fff;border:1px solid #888;border-radius:4px;cursor:pointer');
      b.onclick = function (e) { e.stopPropagation(); openReport(); };
      document.body.appendChild(b);
    } else if (type === 'state') {
      trace.state = json;
      if (trace.stateWait) { var w = trace.stateWait; trace.stateWait = null; w(); }
    }
  }
  function buildReport() {
    var a = H5.adapter ? H5.adapter.id : '-', out = [];
    out.push('=== H5 trace report ===');
    out.push('time: ' + new Date().toISOString() + '   page age: ' + ((Date.now() - trace.t0) / 1000).toFixed(1) + 's');
    out.push('page: ' + location.host + location.pathname + '   adapter: ' + a + '   in iframe: ' + (window.top !== window));
    out.push('browser: ' + navigator.userAgent);
    out.push('window: ' + innerWidth + 'x' + innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x   visibility: ' + document.visibilityState);
    out.push('unity: ' + (trace.state || '(no reply)'));
    out.push('--- log (oldest first, ' + trace.lines.length + ' entries) ---');
    trace.lines.forEach(function (l) {
      out.push('[' + (l.t / 1000).toFixed(1) + 's] ' + l.k + ' ' + l.s + (l.n > 1 ? '  (x' + l.n + ')' : ''));
    });
    return out.join('\n');
  }
  function openReport() {
    if (!trace.on) { (trace.orig.warn || console.warn).call(console, '[H5] the trace report is only in development builds'); return; }
    trace.state = null;
    var shown = false, show = function () { if (shown) return; shown = true; showPanel(buildReport()); };
    trace.stateWait = show;
    H5.emit({ type: 'traceRequest' });
    setTimeout(show, 1000);
  }
  function showPanel(text) {
    var old = document.getElementById('h5-trace'); if (old) old.remove();
    var d = document.createElement('div');
    d.id = 'h5-trace';
    d.setAttribute('style', 'position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center');
    d.innerHTML = '<div style="background:#fff;color:#111;width:min(900px,94vw);max-height:90vh;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:8px;font:13px sans-serif">' +
      '<b>H5 trace report</b><span>Copy and paste it into the chat.</span>' +
      '<textarea readonly style="width:100%;height:60vh;font:11px monospace;white-space:pre"></textarea>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><span class="st" style="align-self:center;color:#080"></span>' +
      '<button class="cp" style="padding:6px 14px">Copy</button><button class="cl" style="padding:6px 14px">Close</button></div></div>';
    var ta = d.querySelector('textarea'), st = d.querySelector('.st');
    ta.value = text;
    ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'wheel'].forEach(function (ev) { d.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    d.querySelector('.cl').onclick = function () { d.remove(); };
    d.querySelector('.cp').onclick = function () {
      var fallback = function () {
        ta.focus(); ta.select();
        var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
        st.textContent = ok ? 'Copied' : 'Select all (Ctrl/Cmd+A) and copy';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { st.textContent = 'Copied'; }, fallback);
      else fallback();
    };
    document.body.appendChild(d);
  }

  // ---------------------------------------------------------------- Device type
  // 'desktop' | 'mobile' | 'tablet' | 'tv' (same words as the Playgama Bridge). Order: ?h5device= (browser tests), the adapter's own
  // deviceType() (Playgama: bridge.device.type), then the browser. Never throws; unknown = 'desktop'.
  var DEVICES = { desktop: 1, mobile: 1, tablet: 1, tv: 1 };
  function detectDevice() {
    try {
      var ua = ((navigator && navigator.userAgent) || '').toLowerCase();
      var mm = function (q) { return !!(window.matchMedia && window.matchMedia(q).matches); };
      var touchPoints = (navigator && navigator.maxTouchPoints) || 0;
      if (/smart-?tv|hbbtv|tizen|web0s|webos|appletv|googletv|android tv|crkey|\baft[a-z]{1,4}\b|bravia|vidaa/.test(ua)) return 'tv';
      // iPadOS 13+ reports a Mac user agent; a real Mac has no touch points.
      if (/ipad|tablet|kindle|silk|playbook/.test(ua) || (/macintosh/.test(ua) && touchPoints > 1) || (/android/.test(ua) && !/mobile/.test(ua))) return 'tablet';
      if (/iphone|ipod|android|windows phone|iemobile|blackberry|opera mini|mobile/.test(ua)) return 'mobile';
      // Desktop-looking user agent ("request desktop site") on a touch-only device: primary pointer coarse and no hover.
      if (touchPoints > 0 && mm('(pointer: coarse)') && mm('(hover: none)')) {
        var s = Math.min((window.screen && window.screen.width) || 0, (window.screen && window.screen.height) || 0);
        return s >= 600 ? 'tablet' : 'mobile';
      }
    } catch (e) {}
    return 'desktop';
  }
  function resolveDevice(adapter) {
    var qs = ((window.location && window.location.search || '').match(/[?&]h5device=([^&]+)/) || [])[1];
    qs = qs && qs.toLowerCase();
    if (qs && DEVICES[qs] === 1) return qs;
    try {
      var d = adapter && adapter.deviceType ? String(adapter.deviceType() || '').toLowerCase() : '';
      if (DEVICES[d] === 1) return d;
    } catch (e) {}
    return detectDevice();
  }

  // ---------------------------------------------------------------- IAP and analytics (adapter optional)
  // An adapter opts in with capabilities.iap / capabilities.analytics (boolean or function) and the methods
  //   iapCatalog() -> Promise<[{id,title,description,priceText,priceValue,priceCurrency}]>
  //   iapPurchases() -> Promise<[{id}]>
  //   iapPurchase(id) -> Promise<'success'|'cancelled'|'error'>      (rejection = 'error')
  //   iapConsume(id) -> Promise<boolean>
  //   analyticsTrack(name, data)                                   (data already sanitised)
  // Without them every call answers "unsupported" (empty catalog, no purchases, no-op track): never throws, never hangs.
  function capOn(v) { try { return !!(typeof v === 'function' ? v() : v); } catch (e) { return false; } }
  function iapOn(a) { return !!(a && a.iapPurchase && capOn((a.capabilities || {}).iap)); }
  function analyticsOn(a) { return !!(a && a.analyticsTrack && capOn((a.capabilities || {}).analytics)); }
  function items(list, pick) {
    var out = [];
    for (var i = 0; i < (list || []).length; i++) if (list[i] && list[i].id != null) out.push(pick(list[i]));
    return JSON.stringify({ items: out });
  }
  var str = function (v, n) { return v == null ? '' : String(v).slice(0, n || 256); };
  // Analytics limits (client side, until measured on a real portal): name <= 64 chars, <= 20 keys, strings <= 256 chars,
  // <= ANALYTICS_PER_MIN events per minute. Anything else is dropped, with a trace line.
  var ANALYTICS_PER_MIN = 120, analyticsTimes = [];
  function cleanEvent(name, json) {
    name = String(name == null ? '' : name).replace(/^\s+|\s+$/g, '');
    if (!name) return null;
    var data = {}, raw = null, n = 0;
    try { raw = json ? JSON.parse(json) : null; } catch (e) { raw = null; }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (var k in raw) {
        var v = raw[k], t = typeof v;
        if (t === 'string') v = v.slice(0, 256); else if (t === 'number') { if (!isFinite(v)) continue; } else if (t !== 'boolean') continue;
        if (++n > 20) break;
        data[String(k).slice(0, 64)] = v;
      }
    }
    return { name: name.slice(0, 64), data: data };
  }
  function analyticsAllowed() {
    var now = Date.now();
    while (analyticsTimes.length && now - analyticsTimes[0] > 60000) analyticsTimes.shift();
    if (analyticsTimes.length >= ANALYTICS_PER_MIN) return false;
    analyticsTimes.push(now); return true;
  }

  var H5 = window.H5 = {
    adapter: null,
    config: window.__H5_CONFIG__ || {},
    registerAdapter: function (a) { adapters[a.id] = a; },

    // localStorage key of a save: 'h5:<gameId>:<key>'. Portals serve every game from one origin (GD, GM...), so a key
    // without the game would let one game read another's save. gameId is written by the Packager (general.gameId:
    // platform id from the config, else the build's product name). Saves under the old 'h5:<key>' are not read (decision 03/12).
    gameId: function () {
      var c = H5.config || {}, g = c.general || {}, p = c[c.platform] || {};
      var id = g.gameId || p.gameKey || p.gameId || 'game';
      return String(id).replace(/[\s:]+/g, '-');
    },
    saveKey: function (k) { return 'h5:' + H5.gameId() + ':' + k; },

    // Shared helper for adapters that must load a portal SDK themselves. Rejects on error/timeout.
    loadScript: function (src, ms) {
      return new Promise(function (resolve, reject) {
        var s = document.createElement('script'), t = null, done = false;
        var fin = function (fn, v) { if (done) return; done = true; clearTimeout(t); fn(v); };
        s.src = src; s.async = true;
        s.onload = function () { fin(resolve); };
        s.onerror = function () { fin(reject, new Error('load failed: ' + src)); };
        if (ms) t = setTimeout(function () { fin(reject, new Error('timeout: ' + src)); }, ms);
        document.head.appendChild(s);
      });
    },

    emit: function (msg) {
      // Mute state as the game sees it (Unity: mute / adStart / adEnd all end in RaiseMuteRequested). See reassertMute.
      if (msg.type === 'mute') lastMute = !!msg.flag; else if (msg.type === 'adStart') lastMute = true; else if (msg.type === 'adEnd') lastMute = false;
      if (msg.type !== 'result' && msg.type !== 'qaCommand' && msg.type !== 'traceRequest') tr('<', 'signal ' + msg.type + (msg.flag != null ? ' ' + msg.flag : ''));
      if (sink) sink(msg); else queue.push(msg);
    },

    // Called from h5sdk.jslib once Unity is up.
    attach: function (fn) {
      sink = fn;
      if (!H5.engineStarted) {
        // The engine is up even if createUnityInstance rejected (see the error filter above). Unity names kept for old pages.
        H5.engineStarted = H5.unityStarted = true;
        try { window.dispatchEvent(new Event('h5:enginestarted')); } catch (e) {}
        try { window.dispatchEvent(new Event('h5:unitystarted')); } catch (e) {}
      }
      if (readyMsg) fn(readyMsg);
      var q = queue; queue = [];
      for (var i = 0; i < q.length; i++) fn(q[i]);
    },

    // Called by the page BEFORE the engine starts (or by the web SDK client). Never rejects: falls back to a no-op adapter.
    // Idempotent: a second call returns the first call's promise.
    boot: function () {
      if (booting) return booting;
      var cfg = H5.config;
      var qs = (location.search.match(/[?&]h5platform=([^&]+)/) || [])[1];
      var id = qs || cfg.platform;
      var adapter = adapters[id];
      if (!adapter) {
        for (var k in adapters) { if (adapters[k].detect && adapters[k].detect()) { adapter = adapters[k]; break; } }
      }
      adapter = adapter || adapters.none;
      H5.adapter = adapter;
      var done = function (ok) {
        bootDone = true;
        if (!ok) console.warn('[H5] adapter init failed, continuing without portal features:', adapter.id);
        var caps = adapter.capabilities || {};
        readyMsg = {
          type: 'ready', platform: adapter.id, flag: !!caps.ownsPause,
          banner: !!caps.banner, advancedBanner: !!(caps.advancedBanner && (typeof caps.advancedBanner !== 'function' || caps.advancedBanner())),
          adblock: false,
          iap: capOn(caps.iap), analytics: capOn(caps.analytics),
          device: resolveDevice(adapter)
        };
        H5.emit(readyMsg);
        if (lastProgress >= 0) H5.progress(lastProgress);
      };
      var p;
      try { p = Promise.resolve(adapter.init ? adapter.init(cfg[adapter.id] || {}, H5) : true); } catch (e) { p = Promise.reject(e); }
      booting = p.then(function () { done(true); }, function (e) { console.error(e); done(false); });
      return booting;
    },

    // CU-z8q7hc423w: what a page awaits before starting the engine. Normally already resolved, so the engine downloads
    // in parallel with the portal SDK (call H5.boot() first, then this). An adapter that must finish init before the
    // engine touches the page (capabilities.serialBoot, e.g. Playgama: the bridge clears Unity's IndexedDB cache) gets the
    // old behaviour: the boot promise. Pages written before this existed await H5.boot() itself and stay serial.
    engineGate: function () {
      var a = H5.adapter || adapters.none;
      return ((a.capabilities || {}).serialBoot && booting) ? booting : Promise.resolve();
    },

    // Before the adapter is initialised the value is kept and replayed from boot's done(): a portal that wants the loading
    // progress (MiniGame setLoadingProgress, Playgama) still gets the latest value.
    progress: function (p) {
      lastProgress = p;
      if (booting && !bootDone) return;
      try { if (H5.adapter && H5.adapter.progress) H5.adapter.progress(p); } catch (e) {}
    },

    // Unity -> adapter. Results are sent back as {type:'result', id, ok, value}.
    call: function (method, args, id) {
      // CU-z8q7hc423w: the engine may run before the portal SDK is initialised (parallel boot). A game call made in that
      // window waits for adapter.init and then runs, in order; the diagnostic calls below never wait.
      if (booting && !bootDone && method !== 'trace' && method !== 'traceReport' && method !== 'qaResult' && method !== 'qaState') {
        booting.then(function () { H5.call(method, args, id); });
        return;
      }
      var a = H5.adapter || adapters.none;
      if (method !== 'trace' && method !== 'qaResult' && method !== 'qaState')
        tr('>', method + (args.placement ? ' ' + args.placement : '') + (args.type ? ' ' + args.type : '') + (args.key ? ' ' + args.key : '') + (args.json ? ' (' + args.json.length + ' bytes)' : ''));
      var reply = function (ok, value) {
        if (method !== 'trace') tr('<', method + ' ' + (ok ? 'ok' : 'FAILED') + (method === 'load' || value == null || value === '' ? '' : ' ' + String(value).slice(0, 40)));
        if (id > 0) H5.emit({ type: 'result', id: id, ok: ok, value: value == null ? '' : String(value) });
      };
      var run = function (fn) {
        try { Promise.resolve(fn()).then(function (v) { reply(true, v); }, function (e) { if (!(method === 'load' && e && e.message === 'not found')) console.error('[H5]', method, e); reply(false, ''); }); }
        catch (e) { console.error('[H5]', method, e); reply(false, ''); }
      };
      switch (method) {
        case 'showInterstitial': return run(function () { return interstitial(a, args.placement); });
        case 'showRewarded': return run(function () { return a.showRewarded ? a.showRewarded(args.placement).then(function (ok) { return ok ? '1' : '0'; }) : '0'; });
        case 'showBanner': return run(function () { return a.showBanner && a.showBanner(args.position); });
        case 'hideBanner': return run(function () { return a.hideBanner && a.hideBanner(); });
        case 'showAdvancedBanners': return run(function () { return a.showAdvancedBanners && a.showAdvancedBanners(args.placement); });
        case 'hideAdvancedBanners': return run(function () { return a.hideAdvancedBanners && a.hideAdvancedBanners(); });
        case 'event': return run(function () {
          // Portals that require an ad as soon as the game is ready (capabilities.adOnGameReady: GameMonetize,
          // GameDistribution) get exactly one interstitial on the first game_ready. All other portals forbid it.
          if (args.type === 'game_ready') reassertMute();
          if (args.type === 'game_ready' && !prerollDone && (a.capabilities || {}).adOnGameReady) {
            prerollDone = true;
            interstitial(a, 'game_ready').catch(function (e) { console.warn('[H5] preroll failed', e); });
          }
          return a.event && a.event(args.type, args.name);
        });
        // IAP: values are JSON objects ({items:[...]} / {status}); ok=false (adapter threw) is read as status 'error' by the client.
        case 'iapCatalog': return run(function () {
          if (!iapOn(a) || !a.iapCatalog) return items([], String);
          return Promise.resolve(a.iapCatalog()).then(function (l) {
            return items(l, function (p) { return { id: str(p.id), title: str(p.title), description: str(p.description), priceText: str(p.priceText), priceValue: Number(p.priceValue) || 0, priceCurrency: str(p.priceCurrency, 8) }; });
          });
        });
        case 'iapPurchases': return run(function () {
          if (!iapOn(a) || !a.iapPurchases) return items([], String);
          return Promise.resolve(a.iapPurchases()).then(function (l) { return items(l, function (p) { return { id: str(p.id) }; }); });
        });
        case 'iapPurchase': return run(function () {
          if (!iapOn(a)) return JSON.stringify({ status: 'unsupported' });
          return Promise.resolve(a.iapPurchase(args.key)).then(function (st) { return JSON.stringify({ status: st === 'success' || st === 'cancelled' ? st : 'error' }); });
        });
        case 'iapConsume': return run(function () {
          if (!iapOn(a) || !a.iapConsume) return JSON.stringify({ status: 'unsupported' });
          return Promise.resolve(a.iapConsume(args.key)).then(function (ok) { return JSON.stringify({ status: ok ? 'success' : 'error' }); });
        });
        case 'analytics': return run(function () {
          if (!analyticsOn(a)) return '';
          var ev = cleanEvent(args.name, args.json);
          if (!ev) { tr('W', 'analytics: empty event name, dropped'); return ''; }
          if (!analyticsAllowed()) { tr('W', 'analytics: rate limit, dropped ' + ev.name); return ''; }
          a.analyticsTrack(ev.name, ev.data);
          return '';
        });
        case 'save': return run(function () { return a.save ? a.save(args.key, args.json).then(function () { return ''; }) : Promise.reject(new Error('no storage')); });
        case 'load': return run(function () { return a.load ? a.load(args.key).then(function (v) { if (v == null) throw new Error('not found'); return v; }) : Promise.reject(new Error('no storage')); });
        case 'playerName': return run(function () { return a.playerName ? a.playerName() : 'Player'; });
        case 'locale': return run(function () { return a.locale ? a.locale() : (navigator.language || 'en').split('-')[0]; });
        // Only the internal QA adapter implements this (game state sampled after pause/mute/ad signals).
        case 'qaResult': return run(function () { return a.qaResult && a.qaResult(args.key, args.type === '1', args.json); });
        case 'qaState': return run(function () { return a.qaState && a.qaState(args.type, args.json); });
        case 'trace': return run(function () { traceCmd(args.type, args.json); });
        case 'traceReport': return run(function () { openReport(); });
        default: console.warn('[H5] unknown call', method);
      }
    }
  };

  H5.traceReport = openReport;   // also from the browser console: H5.traceReport()

  // Landscape guard (CU-z8q7hc3gp6, from 1.8 Xiaomi template): only when general.orientation === 'landscape'.
  // screen.orientation.lock is best-effort (missing/throws on low-end WebViews); portrait is detected from innerWidth/innerHeight
  // and a blocking "rotate" overlay hides the game. Games without the flag are untouched.
  (function () {
    var g = (H5.config || {}).general || {};
    if (g.orientation !== 'landscape') return;
    function start() {
      var ov = document.getElementById('h5-rotate-overlay');
      if (!ov) {
        ov = document.createElement('div');
        ov.id = 'h5-rotate-overlay';
        ov.style.cssText = 'display:none;position:fixed;top:0;left:0;width:100%;height:100%;z-index:2147483647;background:#231F20;color:#fff;font-family:sans-serif;flex-direction:column;align-items:center;justify-content:center;text-align:center';
        ov.innerHTML = '<div id="h5-rotate-icon" style="font-size:64px;margin-bottom:16px">&#x21bb;</div><div style="font-size:18px;max-width:280px">Please rotate your device to landscape mode to play</div>';
        document.body.appendChild(ov);
      }
      function update() {
        var portrait = window.innerHeight > window.innerWidth;
        ov.style.display = portrait ? 'flex' : 'none';
        var c = document.getElementById('unity-container') || document.querySelector('canvas');
        if (c) c.style.visibility = portrait ? 'hidden' : '';
      }
      function lock() { try { if (screen.orientation && screen.orientation.lock) { var r = screen.orientation.lock('landscape'); if (r && r.catch) r.catch(function () {}); } } catch (e) {} }
      update(); lock();
      window.addEventListener('resize', update);
      window.addEventListener('orientationchange', function () { lock(); update(); });
      H5.landscapeGuard = update;
    }
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  })();

  // Fallback: no portal features, localStorage persistence.
  H5.registerAdapter({
    id: 'none',
    capabilities: {},
    showRewarded: function () { return Promise.resolve(true); },
    save: function (k, v) { try { localStorage.setItem(H5.saveKey(k), v); return Promise.resolve(); } catch (e) { return Promise.reject(e); } },
    load: function (k) { try { return Promise.resolve(localStorage.getItem(H5.saveKey(k))); } catch (e) { return Promise.reject(e); } }
  });
})();
