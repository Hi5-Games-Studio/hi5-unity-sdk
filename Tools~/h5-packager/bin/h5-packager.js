#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { run, stage, validateInput, readIapFile, PLATFORMS, ALL_PROFILES } = require('../lib/packager');
const { createServer, listen, lanAddresses } = require('../lib/serve');
let internal = { usage: '', handle() { return false; } };
try { internal = require('../lib/internal-commands'); } catch (e) { /* not part of every edition */ }

function parse(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith('--')) {
      const k = t.slice(2);
      if (['json', 'development', 'open', 'quiet', 'headless'].includes(k)) a[k] = true; else a[k] = argv[++i];
    } else a._.push(t);
  }
  return a;
}

function usage() {
  console.log(`h5-packager <command> [options]

Commands:
  package   --in <webgl-build-dir> --platform <a,b|all> --out <dir> [--config h5-config.json] [--name Game] [--version 1.0.0] [--json]
  validate  --in <build-dir> [--json]
            Unity WebGL (H5Neutral template) or HTML5 build with the two H5 markers (engine from hi5-build.json).
  list      [--json]
  iap-catalog --in <Unity project | build dir | h5-iap.json> [--out playgama-iap-catalog.json] [--json]
            Writes the Playgama console in-app catalog file from h5-iap.json (no packaging, no build needed).
            Exit 1 (no file written) when id/type/priceUsd are wrong; missing title/description is a warning.
${internal.usage}  build     [--project .] [--out Builds/None/WEBGL_<time>] [--development] [--unity <Unity binary>] [--log <file>] [--json]
            Neutral WebGL build in Unity batchmode (close the Editor on that project first).
  serve     --dir <folder> [--port 8080] [--host 127.0.0.1]
            Static server with real Content-Encoding headers for .unityweb/.br/.gz.
  qa        --in <webgl-build-dir> [--port 8080] [--host 127.0.0.1] [--open] [--report qa-report.json]
            Packages the build with the internal QA adapter and serves the H5 QA tool.
            --headless [--timeout 90] [--chrome <path>]: automatic run in headless Chrome, writes the report and
            screenshots (qa-screens/ next to the report), exit code 1 if any check fails.
            --tests <h5-tests.json> [--only id1,id2]: also run scenario tests (development build); see QA-Tool.md.
            --session <id> [--build-id <id>] [--embed-origin <https://host>]: certification session for a portal
            (report schema 2, build sha256, session event log); see QA-Tool-Advanced.md "Portal certification".
            --skip <ids>: steps the portal keeps from an earlier build (save,rewarded,interstitial,system,scale; not startup):
            shown as "Kept", not tested again, do not block Submit. Report and event log unchanged.

Platforms: ${PLATFORMS.join(', ')}
Exit codes: 0 ok, 1 package/validation failed, 2 usage error.`);
}

function out(a, obj, text) { console.log(a.json ? JSON.stringify(obj, null, 2) : text); }

const a = parse(process.argv.slice(2));
const cmd = a._[0];
try {
  if (cmd === 'list') { out(a, PLATFORMS, PLATFORMS.join('\n')); process.exit(0); }
  if (internal.handle(cmd, a)) process.exit(0);
  if (cmd === 'validate') {
    if (!a.in) { usage(); process.exit(2); }
    const extra = { warnings: [] };
    const errors = validateInput(path.resolve(a.in), extra);
    extra.warnings.forEach(w => console.error('WARN: ' + w));
    out(a, Object.assign({ ok: !errors.length, errors }, extra.engine ? { engine: extra.engine } : {}), errors.length ? errors.join('\n') : 'OK' + (extra.engine ? ` (${extra.engine} build)` : ''));
    process.exit(errors.length ? 1 : 0);
  }
  if (cmd === 'iap-catalog') {
    if (!a.in) { usage(); process.exit(2); }
    const { buildCatalog, findIapFile } = require('../lib/iap-catalog');
    const file = findIapFile(a.in);
    const fail = (errors) => { out(a, { ok: false, errors, warnings: [] }, errors.map(e => 'ERROR: ' + e).join('\n')); process.exit(1); };
    if (!file) fail([`No h5-iap.json found in ${a.in} (looked in ., StreamingAssets/ and Assets/StreamingAssets/).`]);
    const r = buildCatalog(readIapFile(file, path.basename(file)));
    if (r.errors.length) fail(r.errors);
    const dest = path.resolve(a.out || 'playgama-iap-catalog.json');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify(r.catalog, null, 2) + '\n');
    if (a.json) console.log(JSON.stringify({ ok: true, source: file, file: dest, products: r.catalog.length, warnings: r.warnings }, null, 2));
    else { r.warnings.forEach(w => console.error('WARN: ' + w)); console.log(`OK   ${r.catalog.length} product(s) from ${file} -> ${dest}`); }
    process.exit(0);
  }
  if (cmd === 'package') {
    if (!a.in || !a.platform || !a.out) { usage(); process.exit(2); }
    const platforms = a.platform === 'all' ? PLATFORMS : a.platform.split(',').map(s => s.trim()).filter(Boolean);
    let config = {};
    if (a.config) {
      if (!fs.existsSync(a.config)) { console.error('ERROR: config file not found: ' + a.config); process.exit(2); }
      try { config = JSON.parse(fs.readFileSync(a.config, 'utf8')); } catch (e) { console.error(`ERROR: ${a.config} is not valid JSON (${e.message})`); process.exit(2); }
    }
    const unknown = platforms.filter(p => !ALL_PROFILES.includes(p));
    if (unknown.length) { console.error(`ERROR: unknown platform '${unknown.join(',')}'. Available: ${PLATFORMS.join(', ')}`); process.exit(2); }
    const report = run({ in: path.resolve(a.in), out: path.resolve(a.out), platforms, config, name: a.name || 'game', version: a.version || '1.0.0' });
    if (a.json) console.log(JSON.stringify(report, null, 2));
    else {
      if (report.errors) report.errors.forEach(e => console.error('ERROR: ' + e));
      (report.warnings || []).forEach(w => console.error('WARN: ' + w));
      for (const r of report.results) {
        (r.warnings || []).forEach(w => console.error(`WARN (${r.platform}): ` + w));
        if (r.ok) console.log(`OK   ${r.platform}: ${r.zip} (${(r.sizeBytes / 1048576).toFixed(2)} MB, ${r.files} files)`);
        else console.error(`FAIL ${r.platform}:\n  - ` + r.errors.join('\n  - '));
      }
    }
    process.exit(report.ok ? 0 : 1);
  }
  if (cmd === 'build') {
    require('../lib/unity-build').build({ project: a.project, out: a.out, development: a.development, unity: a.unity, log: a.log }).then((r) => {
      if (a.json) console.log(JSON.stringify(r, null, 2));
      else if (r.ok) console.log(`OK   neutral build -> ${r.path} (${(r.sizeBytes / 1048576).toFixed(2)} MB, ${r.seconds}s)`);
      else console.error('FAIL build:\n  - ' + (r.errors || []).join('\n  - ') + `\n  log: ${r.log}`);
      process.exit(r.ok ? 0 : 1);
    });
    return;
  }
  if (cmd === 'serve') {
    if (!a.dir) { usage(); process.exit(2); }
    const server = createServer({ mounts: [{ prefix: '/', dir: a.dir }], onRequest: a.quiet ? null : (r) => console.log(`${r.status} ${r.url}${r.encoding ? '  [' + r.encoding + ']' : ''}`) });
    listen(server, a.host || '127.0.0.1', Number(a.port || 8080)).then((port) => printUrls(a.host, port, '/'));
    return;
  }
  if (cmd === 'qa') { qa(a); return; }
  usage(); process.exit(2);
} catch (e) {
  console.error('h5-packager error: ' + e.message);
  process.exit(1);
}

function printUrls(host, port, p) {
  console.log(`Serving on http://localhost:${port}${p}`);
  if (host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  LAN (phone on the same Wi-Fi): http://${ip}:${port}${p}`);
}

function readBody(req, max, cb) {
  let body = '', size = 0, over = false;
  req.on('data', (c) => { size += c.length; if (size > max) { over = true; req.destroy(); } else body += c; });
  req.on('end', () => cb(over ? new Error('too large') : null, body));
  req.on('error', (e) => cb(e));
}

/** sha256 of the build: one line per file ("<sha256>  <bytes>  <posix path>", sorted by path), then sha256 of those lines. */
function hashBuild(dir) {
  const crypto = require('crypto');
  const walk = (rel) => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(rel, e.name)) : e.isFile() ? [path.join(rel, e.name)] : []);
  const files = walk('').map(f => f.split(path.sep).join('/')).sort();
  let bytes = 0;
  const lines = files.map((f) => {
    const buf = fs.readFileSync(path.join(dir, f)); bytes += buf.length;
    return `${crypto.createHash('sha256').update(buf).digest('hex')}  ${buf.length}  ${f}`;
  });
  return { sha256: crypto.createHash('sha256').update(lines.join('\n') + '\n').digest('hex'), files: files.length, bytes };
}

/**
 * Portal certification session (`qa --session`). Null without --session.
 * Event log: <report>.events.jsonl, one JSON line per event with a hash chain (h = sha256(previous h + line without h)).
 */
function certSession(a, inDir, reportPath) {
  if (a.session == null) return null;
  const crypto = require('crypto');
  const session = String(a.session);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(session)) { console.error('ERROR: --session must be 1-64 characters A-Z a-z 0-9 _ -'); process.exit(2); }
  const buildId = a['build-id'] != null ? String(a['build-id']) : null;
  if (buildId != null && !/^[A-Za-z0-9_.:-]{1,128}$/.test(buildId)) { console.error('ERROR: --build-id must be 1-128 characters A-Z a-z 0-9 _ . : -'); process.exit(2); }
  let embedOrigin = null;
  if (a['embed-origin'] != null) {
    try { const u = new URL(String(a['embed-origin'])); if (!/^https?:$/.test(u.protocol)) throw new Error(); embedOrigin = u.origin; }
    catch (_) { console.error('ERROR: --embed-origin must be an origin like https://console.example.com'); process.exit(2); }
  }
  const build = hashBuild(inDir);
  const eventsPath = reportPath.replace(/\.json$/i, '') + '.events.jsonl';
  let count = 0, last = '';
  // Continue an existing log of the same session (the portal restarted the process).
  if (fs.existsSync(eventsPath)) {
    for (const line of fs.readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean)) {
      try { const e = JSON.parse(line); if (e.session === session) { count++; last = e.h; } } catch (_) { /* skip a torn line */ }
    }
  }
  const clip = (v) => { const t = JSON.stringify(v === undefined ? null : v); return t.length > 4096 ? { truncated: t.slice(0, 4000) } : JSON.parse(t); };
  const append = (list) => {
    const out = [];
    for (const e of list.slice(0, 2000)) {
      if (!e || typeof e !== 'object') continue;
      const line = { seq: count + 1, session, at: new Date().toISOString(), t: typeof e.t === 'number' ? Math.round(e.t) : null,
        run: typeof e.run === 'number' ? e.run : null, kind: String(e.kind || '').slice(0, 40), data: clip(e.data) };
      const body = JSON.stringify(line);
      line.h = crypto.createHash('sha256').update(last + body).digest('hex');
      last = line.h; count++;
      out.push(JSON.stringify(line));
    }
    if (out.length) fs.appendFileSync(eventsPath, out.join('\n') + '\n');
  };
  append([{ kind: 'session-start', data: { buildId, buildSha256: build.sha256, tool: require('../package.json').version } }]);
  return {
    session, buildId, embedOrigin, build, append,
    allowed: (req) => req.headers['x-h5qa-session'] === session,
    stamp: (rep, title) => {
      const receivedAt = new Date().toISOString();
      append([{ kind: 'report', data: { certification: rep.certification || null } }]);
      return Object.assign(rep, {
        schema: 2, tool: 'h5-qa', toolVersion: require('../package.json').version, game: title, session,
        build: { id: buildId, sha256: build.sha256, files: build.files, bytes: build.bytes }, receivedAt,
        events: { file: path.basename(eventsPath), count, lastHash: last },
      });
    },
  };
}

function qa(a) {
  if (!a.in) { usage(); process.exit(2); }
  let skip = null;
  if (a.skip != null) {
    const ids = String(a.skip).split(',').map((x) => x.trim()).filter(Boolean);
    const bad = ids.filter((x) => !['save', 'rewarded', 'interstitial', 'system', 'scale'].includes(x));
    if (!ids.length || bad.length) { console.error(`ERROR: --skip takes a comma list of save, rewarded, interstitial, system, scale (startup always runs); got: ${bad.join(',') || '(empty)'}`); process.exit(2); }
    skip = [...new Set(ids)];
  }
  const inDir = path.resolve(a.in);
  const out = path.join(os.tmpdir(), 'h5qa-' + require('crypto').createHash('sha1').update(inDir).digest('hex').slice(0, 10));
  const r = stage({ in: inDir, out, config: {}, name: 'qa', version: '0' }, 'qa');
  (r.warnings || []).forEach(w => console.error('WARN: ' + w));
  if (!r.ok) { console.error('FAIL qa package:\n  - ' + r.errors.join('\n  - ')); process.exit(1); }
  const html = fs.readFileSync(path.join(r.dir, 'index.html'), 'utf8');
  const title = ((html.match(/<title>([^<]*)<\/title>/i) || [])[1] || path.basename(inDir)).trim();
  // Unity: the files in Build/. Other engines: every file of the build (largest first, top 30).
  const sizeOf = (rel) => fs.statSync(path.join(r.dir, rel)).size;
  const listAll = (dir, rel) => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => e.isDirectory() ? listAll(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]);
  const buildFiles = fs.existsSync(path.join(r.dir, 'Build'))
    ? fs.readdirSync(path.join(r.dir, 'Build')).map(n => ({ name: n, size: sizeOf(path.join('Build', n)) }))
    : listAll(r.dir, '').filter(n => !/^h5-(bridge|adapter)\.js$/.test(n)).map(n => ({ name: n.split(path.sep).join('/'), size: sizeOf(n) })).sort((x, y) => y.size - x.size).slice(0, 30);
  // Package total (information only, not ranked): every file of the build as shipped, without the QA adapter files.
  const packageBytes = listAll(r.dir, '').filter(n => !/^h5-(bridge|adapter)\.js$/.test(n) && !/^[^/\\]+\.zip$/i.test(n)).reduce((sum, n) => sum + sizeOf(n), 0);
  const reportPath = path.resolve(a.report || 'qa-report.json');
  const shotsDir = path.join(path.dirname(reportPath), 'qa-screens');
  let chrome = null;
  const info = { name: title, gameId: r.gameId, buildDir: inDir, buildFiles, packageBytes, engine: r.engine || 'unity', tool: require('../package.json').version };
  const cert = certSession(a, inDir, reportPath);
  if (skip) info.skip = skip;
  if (cert) Object.assign(info, { session: cert.session, buildId: cert.buildId, buildSha256: cert.build.sha256, embedOrigin: cert.embedOrigin });
  let tests = null;
  if (a.tests) {
    try { tests = JSON.parse(fs.readFileSync(path.resolve(a.tests), 'utf8')); }
    catch (e) { console.error(`Cannot read --tests ${a.tests}: ${e.message}`); process.exit(2); }
  }
  let loadState = null;
  // Certification session: the portal may restart the process for the same session; the measurement continues from its file.
  const loadStatePath = cert ? reportPath.replace(/\.json$/i, '') + '.loadsize.json' : null;
  if (loadStatePath) { try { loadState = JSON.parse(fs.readFileSync(loadStatePath, 'utf8')); } catch (_) { /* none yet */ } }
  const api = (req, res, url) => {
    if (url.pathname === '/__qa/tests') {
      if (!tests) { res.writeHead(404); res.end(); return true; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(tests)); return true;
    }
    if (url.pathname === '/__qa/info') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(info)); return true; }
    // Initial load size of this QA session (CU-z8q7hc3avt): measured once at the first game load; kept here so that reloading the tool page
    // does not lose it. One process = one session (a new build on the portal starts a new process), so it starts empty.
    if (url.pathname === '/__qa/loadsize') {
      if (cert && req.method === 'POST' && !cert.allowed(req)) { res.writeHead(403); res.end('wrong session'); return true; }
      if (req.method === 'POST') {
        readBody(req, 1 << 20, (err, body) => {
          try { if (err) throw err; const j = JSON.parse(body); loadState = j && j.load && typeof j.load === 'object' ? j.load : null; }
          catch (e) { res.writeHead(400); res.end(e.message); return; }
          if (loadStatePath) { try { if (loadState) fs.writeFileSync(loadStatePath, JSON.stringify(loadState)); else fs.rmSync(loadStatePath, { force: true }); } catch (_) { /* best effort */ } }
          res.writeHead(204); res.end();
        });
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ load: loadState })); return true;
    }
    if (url.pathname === '/__qa/events' && req.method === 'POST') {
      if (!cert) { res.writeHead(404); res.end(); return true; }
      if (!cert.allowed(req)) { res.writeHead(403); res.end('wrong session'); return true; }
      readBody(req, 1 << 20, (err, body) => {
        let list;
        try { if (err) throw err; list = JSON.parse(body); if (!Array.isArray(list)) throw new Error('array expected'); }
        catch (e) { res.writeHead(400); res.end(e.message); return; }
        cert.append(list);
        res.writeHead(204); res.end();
      });
      return true;
    }
    if (url.pathname === '/__qa/report' && req.method === 'POST') {
      if (cert && !cert.allowed(req)) { res.writeHead(403); res.end('wrong session'); return true; }
      readBody(req, 5 << 20, (err, body) => {
        let rep;
        try { if (err) throw err; rep = JSON.parse(body); if (!rep || typeof rep !== 'object' || Array.isArray(rep)) throw new Error('object expected'); }
        catch (e) { res.writeHead(400); res.end('invalid json'); return; }
        // Certification session: the server stamps what it knows itself (build hash, session, time, event log); the
        // client's copy of those fields is ignored.
        if (cert) rep = cert.stamp(rep, title);
        fs.writeFileSync(reportPath, JSON.stringify(rep, null, 2));
        // final=1 (Export report, Submit game): also return the stamped report, which the tool hands to the portal page.
        const out = { path: reportPath, receivedAt: rep.receivedAt || null };
        if (url.searchParams.get('final') === '1') out.report = rep;
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
        if (!cert || url.searchParams.get('final') === '1') console.log('Report saved: ' + reportPath);
        if (a.headless && url.searchParams.get('final') === '1') finishHeadless(rep);
      });
      return true;
    }
    if (url.pathname === '/__qa/progress') { if (a.headless) console.log('  · ' + url.searchParams.get('msg')); res.writeHead(204); res.end(); return true; }
    if (url.pathname === '/__qa/screenshot') {
      if (!chrome || !chrome.cdp) { res.writeHead(501); res.end(); return true; }
      const n = (url.searchParams.get('name') || 'shot').replace(/[^A-Za-z0-9._-]+/g, '_');
      const clip = { x: +url.searchParams.get('x'), y: +url.searchParams.get('y'), width: +url.searchParams.get('w'), height: +url.searchParams.get('h') };
      require('../lib/chrome').screenshot(chrome.cdp, clip, path.join(shotsDir, n + '.png'))
        .then((f) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ file: path.relative(path.dirname(reportPath), f) })); })
        .catch((e) => { res.writeHead(500); res.end(e.message); });
      return true;
    }
    return false;
  };
  const seen = new Set();
  const server = createServer({
    mounts: [{ prefix: '/game/', dir: r.dir }, { prefix: '/', dir: path.join(__dirname, '..', 'qa-tool') }], api,
    // Only the portal page may frame the tool (and the tool its own game frame).
    headers: cert && cert.embedOrigin ? { 'Content-Security-Policy': `frame-ancestors 'self' ${cert.embedOrigin}` } : null,
    onRequest: (q) => { if (!a.headless && q.url.startsWith('/game/Build/') && !seen.has(q.url)) { seen.add(q.url); console.log(`  ${q.url.slice(6)}  Content-Encoding: ${q.encoding || 'none'}`); } }
  });

  function finishHeadless(rep) {
    const icon = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', pending: '-   ', manual: 'MAN ' };
    console.log('');
    for (const c of rep.checks) console.log(`${icon[c.status] || c.status} ${c.title}${c.detail ? '  (' + c.detail + ')' : ''}`);
    const n = (s) => rep.checks.filter(c => c.status === s).length;
    console.log(`\n${n('pass')} pass, ${n('fail')} fail, ${n('warn')} warn, ${n('pending') + n('manual')} need gameplay/manual checks`);
    const tr = rep.tests || [];
    const tfail = tr.filter(t => t.status !== 'pass');
    if (tr.length) {
      console.log(`\nScenario tests: ${tr.length - tfail.length}/${tr.length} pass`);
      for (const t of tr) console.log(`${t.status === 'pass' ? 'PASS' : 'FAIL'} ${t.id} (${t.seconds}s)${t.failures.length ? '\n     - ' + t.failures.join('\n     - ') : ''}`);
    }
    if (rep.screenshots && rep.screenshots.length) console.log(`Screenshots: ${shotsDir}`);
    else if (chrome && !chrome.cdp) console.log('Screenshots skipped (needs Node 22+).');
    console.log(`Report: ${reportPath}`);
    if (chrome) chrome.kill();
    server.close();
    process.exit(n('fail') || tfail.length ? 1 : 0);
  }
  listen(server, a.host || '127.0.0.1', Number(a.headless && !a.port ? 0 : a.port || 8080)).then(async (port) => {
    if (a.headless) {
      const ch = require('../lib/chrome');
      const exe = ch.findChrome(a.chrome);
      if (!exe) { console.error('Chrome/Edge not found. Install Google Chrome or pass --chrome <path>.'); process.exit(2); }
      const loadSec = Number(a.timeout || 90);
      console.log(`H5 QA headless run for "${title}" (${exe})`);
      const q = `auto=1&timeout=${loadSec}` + (tests ? '&tests=1' : '') + (a.only ? '&only=' + encodeURIComponent(a.only) : '');
      chrome = await ch.launch(exe, `http://127.0.0.1:${port}/?${q}`);
      chrome.onExit((code, tail) => {
        console.error(`FAIL: Chrome exited early (${code}) before the run finished.` + (tail.length ? '\n  ' + tail.join('\n  ') : ''));
        if (process.platform === 'linux') console.error('In a container or as root the sandbox needs user namespaces: H5QA_NO_SANDBOX=1 forces --no-sandbox.');
        server.close(); process.exit(1);
      });
      if (!chrome.cdp && chrome.proc.exitCode == null) console.log('  (no DevTools connection: screenshots skipped - needs Node 22+)');
      const limit = loadSec * 2 + 90 + (tests ? (tests.tests || []).length * 150 : 0);
      setTimeout(() => { console.error(`FAIL: headless run did not finish within ${limit}s`); chrome.kill(); process.exit(1); }, limit * 1000).unref();
      return;
    }
    console.log(`H5 QA tool for "${title}"`);
    printUrls(a.host, port, '/');
    console.log('  Game only (e.g. for a phone): /game/');
    if (a.open) { const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'; require('child_process').exec(`${opener} http://localhost:${port}/`); }
  }).catch((e) => { console.error(`Cannot listen on port ${a.port || 8080}: ${e.message}. Use --port.`); process.exit(1); });
}
