// H5 preload: downloads the Addressables files of the first screen while the engine is still compiling, and hands them
// to Unity when it asks for the same URL. Inlined into index.html by the neutral build (H5Preload.cs), which fills the
// two arguments. The files stay in memory for the life of the page: with a server that sends "no-store" and no ETag,
// Unity would otherwise download the same bundle again each time the game loads it. Any failure = the normal request.
(function (files, cacheName) {
  if (!window.fetch || !window.URL || !window.performance || !performance.getEntriesByType) return;
  var realFetch = window.fetch.bind(window);
  var wanted = Object.create(null);   // absolute URL -> null (not started) or a promise of the file (null = failed/skipped)
  files.forEach(function (f) { wanted[new URL(f, document.baseURI).href] = null; });

  function header(headers, name) {
    if (!headers) return false;
    if (typeof headers.get === 'function') return headers.get(name) !== null;
    return Object.keys(headers).some(function (k) { return k.toLowerCase() === name; });
  }

  window.fetch = function (input, init) {
    var url, method = (init && init.method) || (input && input.method) || 'GET';
    try { url = new URL(typeof input === 'string' ? input : input.url || String(input), document.baseURI).href; }
    catch (e) { return realFetch(input, init); }
    if (!(url in wanted) || method.toUpperCase() !== 'GET') return realFetch(input, init);
    var entry = wanted[url];
    // Unity asked before we started: leave this file to Unity for good.
    if (!entry) wanted[url] = Promise.resolve(null);
    var headers = (init && init.headers) || (input && input.headers);
    // A conditional or partial request means Unity has its own cached copy: let it talk to the server itself.
    if (!entry || header(headers, 'if-modified-since') || header(headers, 'if-none-match') || header(headers, 'range')) return realFetch(input, init);
    var signal = init && init.signal;
    return new Promise(function (resolve, reject) {
      function aborted() { reject(new DOMException('The operation was aborted.', 'AbortError')); }
      if (signal) {
        if (signal.aborted) return aborted();
        signal.addEventListener('abort', aborted);
      }
      entry.then(function (file) {
        if (signal && signal.aborted) return;
        if (!file) return realFetch(input, init).then(resolve, reject);
        var response = new Response(file.body, { status: 200, statusText: 'OK', headers: file.headers });
        Object.defineProperty(response, 'url', { value: file.url });
        resolve(response);
      });
    });
  };

  // Already in Unity's own cache (IndexedDB + Cache API)? Then downloading it again would only waste the player's data.
  function inUnityCache(url) {
    if (!window.caches) return Promise.resolve(false);
    return caches.open(cacheName).then(function (c) { return c.match(url); }).then(Boolean, function () { return false; });
  }

  function download(url) {
    return inUnityCache(url).then(function (cached) {
      if (cached) return null;
      return realFetch(url).then(function (res) {
        if (res.status !== 200) return null;
        return res.blob().then(function (body) { return { body: body, headers: res.headers, url: res.url }; });
      });
    }).catch(function () { return null; });
  }

  function start() {
    Object.keys(wanted).forEach(function (url) { if (!wanted[url]) wanted[url] = download(url); });
  }

  // Start only when the engine's data and wasm are fully downloaded, so they never share bandwidth with the preload.
  // (A resource timing entry appears when a response has completed.)
  var timer = setInterval(function () {
    var data = false, wasm = false;
    performance.getEntriesByType('resource').forEach(function (e) {
      var path = e.name.split('?')[0];
      if (/\.data(\.unityweb|\.br|\.gz)?$/.test(path)) data = true;
      if (/\.wasm(\.unityweb|\.br|\.gz)?$/.test(path)) wasm = true;
    });
    if ((data && wasm) || window.unityInstance) { clearInterval(timer); start(); }
  }, 100);
})
