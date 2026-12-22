'use strict';
const fs = require('fs');
const path = require('path');
const { zipDirectory, listFiles } = require('./zip');
const { buildCatalog } = require('./iap-catalog');

const TOOL_ROOT = path.resolve(__dirname, '..');
const ALL_PROFILES = fs.readdirSync(path.join(TOOL_ROOT, 'profiles')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
const isInternal = (id) => { try { return !!JSON.parse(fs.readFileSync(path.join(TOOL_ROOT, 'profiles', id + '.json'), 'utf8')).internal; } catch (e) { return false; } };
// Portal profiles (`--platform all`, `list`). Internal profiles (qa) can still be named explicitly.
const PLATFORMS = ALL_PROFILES.filter(id => !isInternal(id));

const getPath = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const readTool = (rel) => fs.readFileSync(path.join(TOOL_ROOT, rel), 'utf8');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

// Names that only exist when game code still calls a portal SDK directly (C# wrapper -> jslib).
// Found inside the Unity framework file => the build is NOT neutral.
const FORBIDDEN_FRAMEWORK_SYMBOLS = [
  ['getInterstitialState', 'portal C# package (Bridge.*) - use H5SDK instead'],
  ['CrazyGames.SDK', 'CrazyGames SDK wrapper - use H5SDK instead'],
  ['YG2', 'PluginYG2 - use H5SDK instead'],
  ['crazygames-sdk-v3.js', 'CrazyGames Unity SDK jslib - use H5SDK instead'],
  ['YaGames', 'Yandex SDK wrapper - use H5SDK instead'],
  ['MiniGameAds', 'MiniGame SDK wrapper - use H5SDK instead'],
  ['y8.min.js', 'Y8 SDK wrapper - use H5SDK instead'],
  ['GDSDK', 'GameDistribution wrapper - use H5SDK instead'],
  ['html5.api.gamedistribution.com', 'GameDistribution Unity SDK - use H5SDK instead'],
  ['api.gamemonetize.com', 'GameMonetize Unity SDK - use H5SDK instead'],
];

// Portal-specific rules live in lib/compat-portals.js (internal edition only). Without that file only the generic rules apply.
let portalRules = { EXTRA_FORBIDDEN: [], checks: {} };
try { portalRules = require('./compat-portals'); } catch (e) { /* partner edition */ }
FORBIDDEN_FRAMEWORK_SYMBOLS.push(...portalRules.EXTRA_FORBIDDEN);

function readMaybeCompressed(file) {
  const zlib = require('zlib');
  let buf = fs.readFileSync(file);
  if (!/\.(unityweb|br|gz)$/.test(file)) return buf.toString('latin1');
  try { return zlib.brotliDecompressSync(buf).toString('latin1'); } catch (e) { /* not brotli */ }
  try { return zlib.gunzipSync(buf).toString('latin1'); } catch (e) { /* not gzip */ }
  return buf.toString('latin1'); // stored uncompressed (.unityweb with compression off)
}

/** Scans Build/*.framework.js* for leftover portal-SDK glue. Returns {errors, warnings}. */
function scanFramework(inDir) {
  const out = { errors: [], warnings: [] };
  const buildDir = path.join(inDir, 'Build');
  if (!fs.existsSync(buildDir)) return out;
  const frameworks = fs.readdirSync(buildDir).filter(f => /\.framework\.js(\.unityweb|\.br|\.gz)?$/.test(f));
  if (!frameworks.length) { out.warnings.push('No *.framework.js found in Build/; cannot check for leftover portal SDK code.'); return out; }
  for (const f of frameworks) {
    const text = readMaybeCompressed(path.join(buildDir, f));
    for (const [sym, hint] of FORBIDDEN_FRAMEWORK_SYMBOLS) {
      if (text.includes(sym)) out.errors.push(`Build/${f} references '${sym}' - game code still calls a portal SDK directly (${hint}).`);
    }
  }
  return out;
}

// HTML5 builds from other engines (Phaser, plain JS...): portal SDK URLs that must not be in the game's own files. Only long,
// specific strings (no short names like 'YG2', which minified bundles can contain by chance).
const FORBIDDEN_WEB_SDK = [
  ['bridge.playgama.com', 'Playgama Bridge'], ['playgama-bridge', 'Playgama Bridge'],
  ['html5.api.gamedistribution.com', 'GameDistribution SDK'], ['api.gamemonetize.com', 'GameMonetize SDK'],
  ['sdk.crazygames.com', 'CrazyGames SDK'], ['sdk.games.yandex.ru', 'Yandex Games SDK'], ['cdn.y8.com/minimal-sdk', 'Y8 SDK'],
  ['sdk.minigame.vip', 'MiniGame SDK'], ['api.mi-img.com/global-game', 'Xiaomi SDK'],
];
const ENGINES = ['unity', 'phaser', 'cocos', 'web'];

/** Name of the build info file: hi5-build.json, or hi5-build.<md5>.json (Cocos 3.x md5Cache renames build-template files). */
function buildInfoName(inDir) {
  if (fs.existsSync(path.join(inDir, 'hi5-build.json'))) return 'hi5-build.json';
  let names = [];
  try { names = fs.readdirSync(inDir); } catch (e) { return null; }
  return names.find(n => /^hi5-build\.[0-9a-f]+\.json$/.test(n)) || null;
}

/** Reads hi5-build.json (null when absent). Throws on invalid JSON. */
function readBuildInfo(inDir) {
  const name = buildInfoName(inDir);
  if (!name) return null;
  const f = path.join(inDir, name);
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

/** Engine of a neutral build: hi5-build.json "engine", else Unity when Build/*.loader.js exists, else Cocos by its output layout, else 'web'. */
function detectEngine(inDir) {
  let info = null;
  try { info = readBuildInfo(inDir); } catch (e) { /* reported by validateInput */ }
  if (info && typeof info.engine === 'string' && ENGINES.includes(info.engine.toLowerCase())) return info.engine.toLowerCase();
  const b = path.join(inDir, 'Build');
  if (fs.existsSync(b) && fs.readdirSync(b).some(n => /\.loader\.js$/.test(n))) return 'unity';
  // Cocos Creator web-mobile/web-desktop output: 3.x has cocos-js/, 2.4.x has cocos2d-js(-min)[.<md5>].js at the root.
  if (fs.existsSync(path.join(inDir, 'cocos-js')) || fs.readdirSync(inDir).some(n => /^cocos2d-js(-min)?(\.[0-9a-f]+)?\.js$/.test(n))) return 'cocos';
  return 'web';
}

// Save namespace (CU-z8q7hc0gna, decided 03/12): the runtime stores saves under 'h5:<gameId>:<key>'. gameId = the platform's
// own id from the config when it has one, else the build's product name (hi5-build.json "name", Unity productName, <title>).
const PLATFORM_GAME_ID = { gamedistribution: 'gameKey', gamemonetize: 'gameId', y8: 'gameId' };
function safeId(v) { return String(v).trim().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, ''); }
function buildName(inDir) {
  let info = null;
  try { info = readBuildInfo(inDir); } catch (e) { /* reported by validateInput */ }
  if (info && typeof info.name === 'string' && info.name.trim()) return info.name;
  let html = '';
  try { html = fs.readFileSync(path.join(inDir, 'index.html'), 'utf8'); } catch (e) { return ''; }
  const m = html.match(/productName\s*:\s*("(?:[^"\\]|\\.)*")/);   // Unity H5Neutral template: productName: "..."
  if (m) { try { return JSON.parse(m[1]); } catch (e) { /* fall through */ } }
  return ((html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').trim();
}
function deriveGameId(config, platform, inDir, fallback) {
  const field = PLATFORM_GAME_ID[platform];
  const own = field && config[platform] ? config[platform][field] : null;
  return safeId(own != null && own !== '' ? own : '') || safeId(buildName(inDir)) || safeId(fallback || '') || 'game';
}

function walkFiles(dir, rel, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walkFiles(path.join(dir, e.name), r, out); else out.push(r);
  }
  return out;
}

/** Checks for a non-Unity HTML5 build. */
function validateWeb(inDir, html, engine, errors, warnings) {
  for (const m of ['<!-- H5:HEAD -->', '<!-- H5:BODY_END -->']) {
    if (!html.includes(m)) errors.push(`index.html is missing marker ${m} - either this is an already-packaged build (package from the neutral build output) or the markers were not added: put <!-- H5:HEAD --> in <head> before the game's scripts and <!-- H5:BODY_END --> before </body>.`);
  }
  if (html.indexOf('<!-- H5:HEAD -->') > html.search(/<\/head>/i) && /<\/head>/i.test(html)) errors.push('<!-- H5:HEAD --> must be inside <head>.');
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["'](\/(?!\/)[^"']*)["']/gi)) {
    errors.push(`index.html uses the absolute path '${m[1]}' - portals serve the game from a sub-folder; use relative paths ('./...'; Vite: base: './').`);
  }
  for (const m of html.matchAll(/<script[^>]+src=["']((?:https?:)?\/\/[^"']+)["']/gi)) {
    warnings.push(`index.html loads an external script '${m[1]}' - ship every file inside the build (some portals refuse external scripts).`);
  }
  const files = walkFiles(inDir, '', []);
  if (files.length > 5000) warnings.push(`${files.length} files - some portals limit the number of files in a zip; merge small assets.`);
  for (const z of files.filter(n => /\.zip$/i.test(n))) {
    warnings.push(`'${z}' (${(fs.statSync(path.join(inDir, z)).size / 1048576).toFixed(1)} MB) is inside the build and would be copied into every package - remove old zips from the build folder.`);
  }
  let sdkFound = false;
  for (const f of files.filter(n => /\.(m?js|html)$/i.test(n))) {
    const full = path.join(inDir, f);
    if (fs.statSync(full).size > 50 * 1048576) continue;
    const text = fs.readFileSync(full, 'latin1');
    if (text.includes('Hi5 web SDK') || text.includes('__hi5Sdk')) sdkFound = true;
    for (const [sym, name] of FORBIDDEN_WEB_SDK) {
      if (text.includes(sym)) errors.push(`${f} references '${sym}' - the build still contains ${name}; use the Hi5 SDK instead (the packager adds the portal SDK).`);
    }
  }
  if (!sdkFound) warnings.push('Hi5 SDK not found in the build (hi5-sdk.js) - ads, saves and pause/mute will not reach the portal.');
  if (!buildInfoName(inDir)) warnings.push(`hi5-build.json not found - engine guessed as '${engine}'. Add { "name": "My Game", "engine": "phaser", "engineVersion": "...", "sdkVersion": "...", "buildVersion": "..." }.`);
}

function validateInput(inDir, extra) {
  const errors = [];
  if (!fs.existsSync(inDir) || !fs.statSync(inDir).isDirectory()) return [`Input folder not found: ${inDir}`];
  const index = path.join(inDir, 'index.html');
  if (!fs.existsSync(index)) { errors.push('index.html not found in input folder. Point --in at the build folder (the one that contains index.html).'); return errors; }
  try { readBuildInfo(inDir); } catch (e) { errors.push('hi5-build.json is not valid JSON: ' + e.message); }
  const engine = detectEngine(inDir);
  if (extra) extra.engine = engine;
  if (engine !== 'unity') {
    validateWeb(inDir, fs.readFileSync(index, 'utf8'), engine, errors, extra && extra.warnings ? extra.warnings : []);
    return errors;
  }
  const buildDir = path.join(inDir, 'Build');
  if (!fs.existsSync(buildDir)) errors.push('Build/ folder not found.');
  else {
    const names = fs.readdirSync(buildDir);
    for (const [label, re] of [['loader (*.loader.js)', /\.loader\.js$/], ['framework (*.framework.js*)', /\.framework\.js/], ['wasm (*.wasm*)', /\.wasm/], ['data (*.data*)', /\.data/]]) {
      if (!names.some(n => re.test(n))) errors.push(`Build/ has no ${label} file - the build looks incomplete.`);
    }
  }
  const html = fs.readFileSync(index, 'utf8');
  for (const m of ['<!-- H5:HEAD -->', '<!-- H5:BODY_END -->']) {
    if (!html.includes(m)) errors.push(`index.html is missing marker ${m} - either this is an already-packaged build (package from the neutral build output) or it was not built with the H5Neutral WebGL template (Project Settings > Player > WebGL > Resolution and Presentation > H5Neutral).`);
  }
  const fw = scanFramework(inDir);
  errors.push(...fw.errors);
  if (extra && extra.warnings) extra.warnings.push(...fw.warnings);
  return errors;
}

/**
 * In-app products the game declares: h5-iap.json at the root of the build (Unity: Assets/StreamingAssets/h5-iap.json, which
 * lands in <build>/StreamingAssets/).
 * { "products": [ { "id": "remove_ads", "type": "permanent"|"non_consumable"|"consumable", "priceUsd": 0.99, "title": "...", "description": "..." } ] }
 * `title` and `description` are optional here (needed only for the Playgama catalog file, see iap-catalog.js); `permanent` and
 * `non_consumable` mean the same. Returns { found, file, products, errors }.
 */
function readIapManifest(inDir) {
  const file = ['h5-iap.json', 'StreamingAssets/h5-iap.json'].find(f => fs.existsSync(path.join(inDir, f)));
  if (!file) return { found: false, file: null, products: [], errors: [] };
  return readIapFile(path.join(inDir, file), file);
}

/** Same as readIapManifest for one known file; `label` is the name used in messages. */
function readIapFile(abs, label) {
  const out = { found: true, file: label, products: [], errors: [] };
  const file = label;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { out.errors.push(`${file} is not valid JSON: ${e.message}`); return out; }
  const list = doc && Array.isArray(doc.products) ? doc.products : null;
  if (!list) { out.errors.push(`${file}: expected { "products": [ { "id": "...", "type": "consumable"|"non_consumable", "priceUsd": 0.99, "title": "...", "description": "..." } ] }.`); return out; }
  const seen = new Set();
  list.forEach((p, i) => {
    const id = p && typeof p.id === 'string' ? p.id.trim() : '';
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id)) { out.errors.push(`${file}: products[${i}].id must be 1-64 characters of letters, digits, _ . -`); return; }
    if (seen.has(id)) { out.errors.push(`${file}: duplicate product id '${id}'.`); return; }
    seen.add(id);
    if (p.type !== undefined && !['consumable', 'permanent', 'non_consumable'].includes(p.type)) out.errors.push(`${file}: product '${id}' type must be 'consumable' or 'non_consumable' (the old name 'permanent' still works).`);
    for (const k of ['title', 'description']) if (p[k] !== undefined && typeof p[k] !== 'string') out.errors.push(`${file}: product '${id}' ${k} must be text.`);
    out.products.push({ id, type: p.type, priceUsd: p.priceUsd, title: p.title, description: p.description });
  });
  return out;
}

/** Version of the Playgama Bridge bundled in a package: reads `version(){return"x.y.z"}` of the bridge file. null when not found. */
function readBridgeVersion(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  const m = text.match(/\bversion\(\)\s*\{\s*return\s*["'](\d+\.\d+\.\d+[^"']*)["']/);
  return m ? m[1] : null;
}
/** true when a >= b for 'x.y.z' (pre-release suffix ignored). */
function versionAtLeast(a, b) {
  const pa = String(a).split(/[.-]/).slice(0, 3).map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== pb[i]) return (pa[i] || 0) > pb[i]; }
  return true;
}

function packageOne(opts, platform) {
  const result = { platform, ok: false, errors: [], warnings: [] };
  const profilePath = path.join(TOOL_ROOT, 'profiles', platform + '.json');
  if (!fs.existsSync(profilePath)) { result.errors.push(`Unknown platform '${platform}'. Available: ${PLATFORMS.join(', ')}`); return result; }
  const stageOnly = !!opts.stageOnly;
  const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const config = opts.config || {};
  const engine = opts.engine || 'unity';
  if (profile.engines && !profile.engines.includes(engine)) { result.errors.push(`${profile.name || platform} packages support ${profile.engines.join(', ')} builds only (this build: ${engine}).`); return result; }
  const outAbs = path.resolve(opts.out), inAbs = path.resolve(opts.in);
  if (outAbs === inAbs || outAbs.startsWith(inAbs + path.sep)) { result.errors.push('--out must not be inside --in (it would be copied into itself). Use a sibling folder, e.g. Builds/Packages.'); return result; }

  for (const key of profile.requiredConfig || []) {
    const v = getPath(config, key);
    if (v === undefined || v === null || v === '') result.errors.push(`Missing required config '${key}'.`);
  }
  if (result.errors.length) return result;

  const stage = stageOnly ? path.join(opts.out, platform) : path.join(opts.out, '_stage', platform);
  fs.rmSync(stage, { recursive: true, force: true });
  copyDir(opts.in, stage);

  for (const f of profile.files || []) {
    const dst = path.join(stage, f.to);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(TOOL_ROOT, f.from), dst);
  }

  // Generated JSON files (e.g. minigame.json): template + values copied from config; empty/missing config keeps the template default.
  for (const jf of profile.jsonFiles || []) {
    const obj = JSON.parse(fs.readFileSync(path.join(TOOL_ROOT, jf.from), 'utf8'));
    for (const [target, cfgKey] of Object.entries(jf.fill || {})) {
      const v = getPath(config, cfgKey);
      if (v === undefined || v === null || v === '') continue;
      const parts = target.split('.'); let o = obj;
      for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] = o[parts[i]] || {};
      o[parts[parts.length - 1]] = v;
    }
    fs.writeFileSync(path.join(stage, jf.to), JSON.stringify(obj, null, '\t'));
  }

  // In-app products (h5-iap.json). Only a profile with "iap": true (Playgama) sells; elsewhere the game hides its shop at runtime
  // (IsIapSupported=false), so declared products are only a warning. A broken file blocks the iap platform, never the others.
  const iapDecl = readIapManifest(inAbs);
  let iapCatalog = null;
  if (iapDecl.found && !profile.internal) {
    if (profile.iap) {
      if (iapDecl.errors.length) result.errors.push(...iapDecl.errors);
      else if (iapDecl.products.length) {
        const cfgFile = path.join(stage, 'playgama-bridge-config.json');
        const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
        cfg.payments = iapDecl.products.map(p => ({ id: p.id }));
        fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 4));
        // Console catalog file (written next to the zip, below). A problem here never blocks the package: it is a warning.
        // Not for the QA stage (stageOnly): nobody uploads from there.
        if (!stageOnly) iapCatalog = buildCatalog(iapDecl);
        if (iapCatalog) result.warnings.push(...iapCatalog.warnings);
        if (iapCatalog && iapCatalog.errors.length) { result.warnings.push(`Playgama in-app catalog file not written: ${iapCatalog.errors.join(' ')}`); iapCatalog = null; }
      }
    } else if (iapDecl.products.length) {
      result.warnings.push(`${iapDecl.file} declares ${iapDecl.products.length} in-app product(s) but ${profile.name || platform} has no in-app purchases: IsIapSupported is false there; the game must hide its shop and stay fully playable.`);
    }
  }
  if (result.errors.length) return result;

  // Config slice: only the selected platform's values are baked in.
  const gameId = deriveGameId(config, platform, inAbs, opts.name);
  if (stageOnly) result.gameId = gameId;   // for the QA tool; report.json results keep their shape
  // Orientation (CU-z8q7hc3gp6): only 'landscape' is honoured. Order: config general.orientation > hi5-build.json orientation. Absent = no guard.
  let orientation = config.general && config.general.orientation;
  if (orientation == null) { try { const bi = readBuildInfo(inAbs); orientation = bi && bi.orientation; } catch (e) { /* reported by validateInput */ } }
  const orient = String(orientation || '').toLowerCase() === 'landscape' ? { orientation: 'landscape' } : {};
  const general = Object.assign({}, config.general || {}, { engine, gameId });
  delete general.orientation;
  const slice = { platform, general: Object.assign(general, orient), [platform]: config[platform] || {} };
  // QA tool fake store: sell the game's own h5-iap.json products instead of the two built-in ones (a broken file keeps the defaults).
  if (profile.internal && iapDecl.found && !iapDecl.errors.length && iapDecl.products.length) {
    slice[platform] = Object.assign({}, slice[platform], { products: iapDecl.products.map(p => {
      const price = typeof p.priceUsd === 'number' ? p.priceUsd : 0.99;
      return { id: p.id, title: p.title || p.id, description: p.description || '', consumable: p.type === 'consumable', priceText: '$' + price.toFixed(2), priceValue: price, priceCurrency: 'USD' };
    }) });
  } else if (profile.internal && iapDecl.found && iapDecl.errors.length) result.warnings.push(...iapDecl.errors.map(e => e + ' QA fake store keeps its default products.'));
  const configScript = `<script>window.__H5_CONFIG__ = ${JSON.stringify(slice)};</script>`;
  const scriptTags = [];
  for (const u of profile.headScriptUrls || []) scriptTags.push(`<script src="${u}"></script>`);
  for (const key of profile.headScriptsFromConfig || []) scriptTags.push(`<script src="${getPath(config, key)}"></script>`);
  for (const s of profile.headScripts || []) scriptTags.push(`<script src="./${s}"></script>`);
  const headBlock = [configScript, ...scriptTags].join('\n    ');

  const indexPath = path.join(stage, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html.replace('<!-- H5:HEAD -->', () => headBlock);
  if (profile.bodyEndFile && (!profile.bodyEndEngines || profile.bodyEndEngines.includes(engine))) html = html.replace('<!-- H5:BODY_END -->', () => readTool(profile.bodyEndFile));
  if (profile.headFirstFile) {
    const before = html;
    html = html.replace(/<head[^>]*>/i, (m) => m + '\n' + readTool(profile.headFirstFile));
    if (before === html) result.errors.push('Could not find <head> to inject platform head-first snippet.');
  }
  fs.writeFileSync(indexPath, html);

  // Output validation (incl. platform compat rules).
  for (const f of profile.requiredOutput || []) if (!fs.existsSync(path.join(stage, f))) result.errors.push(`Required file missing in output: ${f}`);
  for (const bad of profile.forbiddenInHtml || []) {
    if (html.includes(bad)) result.errors.push(`index.html contains forbidden marker '${bad}' for ${platform} package.`);
  }
  // Bridge version (CU-z8q7hc71wj): Playgama's "SDK detected" check needs Bridge >= 2.2.0. Additive field results[].playgamaBridge.
  if (profile.bridge) {
    const version = readBridgeVersion(path.join(stage, profile.bridge.file));
    const sdkDetected = !!version && versionAtLeast(version, profile.bridge.minVersion);
    result.playgamaBridge = { version, minVersion: profile.bridge.minVersion, sdkDetected };
    if (!sdkDetected) result.warnings.push(version ? `Playgama Bridge ${version} is older than ${profile.bridge.minVersion}: Playgama will not show 'SDK detected'.` : `Could not read the Playgama Bridge version from ${profile.bridge.file}: Playgama may not show 'SDK detected'.`);
  }
  if (profile.compat && portalRules.checks[profile.compat]) result.errors.push(...portalRules.checks[profile.compat](stage, html));
  if (result.errors.length) return result;
  if (stageOnly) { result.ok = true; result.dir = stage; return result; }

  fs.mkdirSync(opts.out, { recursive: true });
  const zipName = `${String(opts.name).replace(/[^A-Za-z0-9._-]+/g, '_')}_${platform}_${opts.version}.zip`;
  const zipPath = path.join(opts.out, zipName);
  const count = zipDirectory(stage, zipPath);
  result.ok = true;
  result.zip = zipPath;
  result.files = count;
  result.sizeBytes = fs.statSync(zipPath).size;
  if (iapCatalog) {
    const catPath = path.join(opts.out, zipName.replace(/\.zip$/, '') + '_iap-catalog.json');
    fs.writeFileSync(catPath, JSON.stringify(iapCatalog.catalog, null, 2) + '\n');
    result.iapCatalog = catPath;
  }
  return result;
}

function run(opts) {
  const report = { tool: 'h5-packager', version: require('../package.json').version, input: opts.in, results: [] };
  const extra = { warnings: [] };
  const inputErrors = validateInput(opts.in, extra);
  report.warnings = extra.warnings;
  if (extra.engine) report.engine = extra.engine;   // 'unity' | 'phaser' | 'cocos' | 'web' (added in 2.1.3)
  if (!opts.platforms.length) inputErrors.push('No platform selected. Use --platform <id>[,<id>] or --platform all');
  if (inputErrors.length) { report.ok = false; report.errors = inputErrors; return report; }
  const withEngine = Object.assign({}, opts, { engine: extra.engine });
  for (const p of opts.platforms) report.results.push(packageOne(withEngine, p));
  fs.rmSync(path.join(opts.out, '_stage'), { recursive: true, force: true });
  report.ok = report.results.every(r => r.ok);
  fs.mkdirSync(opts.out, { recursive: true });
  fs.writeFileSync(path.join(opts.out, 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

/** Builds the unzipped package for one platform into <out>/<platform> (used by `qa`). */
function stage(opts, platform) {
  const extra = { warnings: [] };
  const errors = validateInput(opts.in, extra);
  if (errors.length) return { platform, ok: false, errors, warnings: extra.warnings };
  const r = packageOne(Object.assign({}, opts, { stageOnly: true, engine: extra.engine }), platform);
  r.engine = extra.engine;
  r.warnings = (r.warnings || []).concat(extra.warnings);
  return r;
}

module.exports = { run, stage, validateInput, readIapManifest, readIapFile, detectEngine, deriveGameId, readBridgeVersion, versionAtLeast, PLATFORMS, ALL_PROFILES };
