# H5 QA tool: command line, automatic runs and scenario tests (internal)

The everyday guide for developers is [QA-Tool.md](QA-Tool.md). This page keeps the command-line details.

A local copy of what portal QA tools check, run against your **neutral build**
before you upload anything. It packages the build with an internal fake portal (`qa` adapter), serves it with the
same `Content-Encoding` headers a CDN sends, and checks the game in a browser page.

```bash
node "$H5CLI" build --project .                       # optional: neutral build in batchmode (close the Editor first)
node "$H5CLI" qa --in Builds/None/WEBGL_x --open      # http://localhost:8080
node "$H5CLI" qa --in Builds/None/WEBGL_x --host 0.0.0.0   # also prints a LAN URL to open on a phone
```
Automatic run (CI, agents, or a quick check before a manual session):
```bash
node "$H5CLI" qa --in Builds/None/WEBGL_x --headless [--timeout 90] [--report Builds/qa-report.json]
```
Opens the build in headless Chrome (or Edge; `--chrome <path>`), waits for `GameReady`, takes a screenshot at every
screen preset, shows one **probe interstitial** (the tool calls the ad itself, so the game's pause/mute reaction is
tested without gameplay), hides the tab, toggles platform mute, reloads once for the persistence check, then prints the
results, writes the report and `qa-screens/*.png` next to it. Exit code `1` when any check fails. Checks that need real
gameplay (the game's own ads, rewarded, no-fill handling) stay `pending`: do those in the interactive page.
Screenshots need Node 22+ (built-in WebSocket); older Node runs everything else.
On Linux (`node:22-bookworm-slim` + `apt-get install chromium`) Chrome starts with `--disable-dev-shm-usage`, and with `--no-sandbox`
when it runs as root or in a container (`/.dockerenv`, `/run/.containerenv`) or when `H5QA_NO_SANDBOX=1`. If Chrome exits before the
run finishes, `qa` stops at once with exit code 1 and Chrome's last error lines.

`qa` never changes the build folder (it stages a copy in the temp folder). The `qa` build is for testing only and must never be uploaded to a portal.

## What it checks automatically
| Group | Check |
|---|---|
| SDK mandatory | SDK initializes · Unity attaches (`H5SdkBootstrapper` ran) · `GameReady()` exactly once, after loading reached 100% · no interstitial before `GameReady()` · an interstitial shows and closes · progress saved with `SaveData` · saves loaded before `GameReady()` · **saves survive a reload** (press *Reload game*) · no console errors/exceptions |
| SDK optional | rewarded completes · rewarded closed early / no fill (then confirm no reward) · `GetLocale` · level events · banner |
| System events | game is not silent · **silent while an ad is on screen** · **gameplay paused during the ad and resumed after it** (`Time.timeScale` reported by the SDK) · silent while the tab is hidden (*Hide tab*) · obeys platform mute (*Platform mute*) |

The pause checks need a build made with SDK 2.1.0-beta.5 or newer: with the `qa` adapter only, the SDK samples
`Time.timeScale`, `AudioListener.pause/volume` 0.5 s after each pause/mute/ad signal and reports it. A game that pauses
without `Time.timeScale` gets a `warn` (confirm by eye), never a `fail`; still 0 after the ad closed is a `fail`.

Audio is measured, not assumed: the adapter routes everything Unity sends to the speakers through an `AnalyserNode`.
Browsers start audio only after a user gesture, so click inside the game once.

## Tester controls
- **Ads tab**: next interstitial = show / no fill; next rewarded = watched / closed early / no fill; ad duration.
  The game must keep working in every case and give a reward only when watched.
- **Storage tab**: view, edit or delete the `h5qa:` saves, then *Reload game* to test loading (corrupt or old saves).
- **Platform tab**: locale and player name returned by the SDK, platform pause/resume.
- **Screen**: 16:9, 9:16, 1:1, iPhone portrait/landscape, tablet, and *Resize test* (cycles sizes live).
- **Feature questions** (Requirements tab): whether the game uses interstitial / rewarded ads. Saved per game in the
  browser and written to the report as `featuresUsed`. Save data is required, so answering No fails it. Rewarded and layout cases also ask the tester to confirm the outcome.

## Scenario tests (`--tests`)
Each game gets an `h5-tests.json`, written during the port from the survey (one scenario per ad placement,
rewarded reward, hidden purchase, save type, start-up path). Scenarios jump straight to the situation instead of playing:
a seeded save + test hooks. Needs a **development build** (hooks are compiled out of release builds).
```bash
node "$H5CLI" qa --in Builds/None/WEBGL_dev --headless --tests h5-tests.json [--only inter_level_win,shop_watch_ad]
```
```json
{ "saveKey": "save_v1", "saveFormat": "typeMap",
  "tests": [ { "id": "inter_level_win", "save": { "GameData": { "currentLevel": 12 } },
    "settings": { "interstitial": "success" },
    "steps": ["hook:play", "waitfor:scene=GamePlay", "hook:call:GamePlayManager.WinLevel",
              "waitfor:exists:PopupWinLose", "hook:call:PopupWinLose.OnNextBtnClick", "waitfor:ad:interstitial:close:level_win"],
    "expect": ["paused@ad", "silent@ad", "hook:level=13", "noerrors"] } ] }
```
- **save**: written to the QA storage before the game loads. `typeMap` = one key holding `{"Type": "<json>"}` (objects are
  stringified for you); `raw` = the object as is. `{today}` becomes the local date `yyyy-MM-dd`; `{nowTicks}` becomes the current UTC time in .NET ticks (for `DateTime.UtcNow.Ticks.ToString()` fields).
- **steps**: `hook:<cmd>` · `wait:<ms>` · `waitfor:<expect>[:<ms>]` · `settings:<key>=<value>` · `reload` · `mutereload`
  (platform mute on, then reload; the mute stays on, as on a portal) · `preset:<WxH|fit>` · `screenshot:<name>` · `hide:<ms>` · `mute:<ms>`
- **expect** (polled until true, 8 s; a leading `!` = must stay false): `ad:<kind>:<open|close|completed|skipped|nofill>[:placement]` ·
  `paused@ad` · `silent@ad` · `silent` / `audible` (audio since the test start or the last reload; needs a user gesture in a
  normal browser, headless Chrome plays without one) · `noerrors` · `gameready` · `event:<type>` · `scene=<Name>` · `exists:<GameObject>` / `!exists:` ·
  `hook:<cmd><op><value>` · `save:<Type>.<field><op><value>` (op `= != > < >= <=`)
- **Hooks** (`H5PlatformSDK.H5QAHooks`, `#if DEVELOPMENT_BUILD || UNITY_EDITOR`): built in `scene`, `timeScale`, `exists:<name>`,
  `tap:<button name>`, `call:<Component>.<Method>` (public, parameterless); games add their own with
  `H5QAHooks.Register("coin", _ => ...)`. Only reachable when the game runs in the QA tool.
- Results go to the report (`tests[]`), each test's screenshots to `qa-screens/<id>-*.png`; exit code 1 if a test fails.

## Editor run (Play Mode) — run this first
The same `h5-tests.json` runs in the Unity Editor, without a WebGL build: `H5PlatformSDK.QA.H5EditorQA.Run(testsPath, only)`
(from code, an Editor script or Unity MCP; `Cancel()`, `Status()`).
Each test seeds the save into the Editor storage, enters Play Mode from the first enabled build scene, waits for GameReady, runs the
steps and expectations and exits Play Mode; **all tests run even when some fail** (about 15–25 s per test).
Report: `Library/H5SDK/qa-editor-report.json`, screenshots `Library/H5SDK/qa-editor-screens/`, summary in the Console.
- Simulated like the qa adapter: interstitial/rewarded with `success` / `nofill` / `skip` and the pause+mute bracket, `hide:`, `mute:`,
  `reload` (Play Mode restarts, the save is kept).
- Differences: `preset:` is skipped (browser only); `silent@ad`, `silent` and `audible` are read from `AudioListener` (pause / volume 0), not measured.
- Browser-only problems still need the build run: compression/loading, real audio, tab visibility, `Screen.safeArea` in the
  browser, WebGL-only code (`#if UNITY_WEBGL && !UNITY_EDITOR`).

**Test loop:** run the whole suite → sort every failure (game bug / test bug / environment) → fix all of them → re-run in the Editor
until green → **one** development build → `qa --headless --tests` as the gate. Do not rebuild per failure.

## Trace log on real portals (development builds)
A **development** build shows a small **H5 log** button at the bottom-left of the page. It opens the trace report: page/browser/window,
the game state (scene, timeScale, audio, SDK pause/mute, plus game hooks `state`, `popups`, `level`, `coin` when registered), and the
last 400 log lines from page load: Unity logs, page errors, the portal SDK's console output, every SDK call and its result, and the
platform signals (pause, mute, adStart, adEnd). **Copy** puts it on the clipboard (select-all fallback inside portal iframes); paste it
into the chat and turn it into a scenario test. `H5.traceReport()` opens it from the browser console too. No query string, cookies or
save contents are included (only save sizes). Release builds turn the recording off and show no button.

## Report
*Export report* downloads `qa-report.json` and also writes it next to where `qa` was started (`--report <file>`).
`window.H5QA_REPORT()` returns the same object (for headless runs).
```json
{ "game": "Jewel Jam", "runs": 2, "checks": [ { "id": "persist", "group": "SDK mandatory", "status": "pass", "detail": "1 key(s) restored" } ],
  "featuresUsed": { "save": "yes", "interstitial": "yes", "rewarded": "no" }, "ads": [ { "kind": "interstitial", "completed": true, "audioPeak": 0 } ], "errors": [] }
```
Statuses: `pass`, `fail`, `warn`, `pending` (not exercised yet), `ask` (waiting for the tester's answer).

## Portal certification (`--session`, report schema 2)
Contract between the QA tool and the Hi5 portal (approved 04/12). The partner runs the six guided steps in the portal, in
the QA tool embedded on a QA host (qa1–qa4). The automatic checks run in the partner's browser during that session. No
headless run on the portal server.

**Start (portal):** one `qa` process per session, on the unzipped neutral build that passed intake:
```bash
node bin/h5-packager.js qa --in <build> --port 0 --host <HOST> --report <dir>/qa-report.json \
  --session <id> --build-id <portal build id> --embed-origin https://console.hi5games.site
```
- `--session`: 1–64 characters `A-Z a-z 0-9 _ -`, new for every certification attempt. Required for everything below.
- `--build-id`: the portal's id of the build (1–128 characters `A-Z a-z 0-9 _ . : -`), copied into the report.
- `--embed-origin`: the portal page that embeds the tool. Responses carry `Content-Security-Policy: frame-ancestors 'self' <origin>`, and progress
  messages go only to that origin.
- At start the server computes `build.sha256` from the files in `--in`: one line per file, `<sha256 hex>  <bytes>  <posix path>`, sorted by
  path, joined with `\n` plus a final `\n`, then the sha256 of that text. The portal computes the same hash on its copy and compares.

**Browser (QA tool):**
- Tool state (feature answers, confirmations, flags, answers) is stored in localStorage per session. When a new session opens on a
  QA host, the tool deletes the state of other sessions and this game's saves (`h5qa:<gameId>:*`), so the partner starts clean.
- Every SDK event (except audio samples and intermediate loading progress), every tool action (`action`) and every tester answer
  (`answer`) is sent to `POST /__qa/events`.
- Whenever the six step statuses change, the tool sends the whole report to `POST /__qa/report`, then posts a message to the parent page.
  In a session the *Export report* button is hidden; the portal gets the final report through *Submit game* (below).
- Both POSTs need the header `X-H5QA-Session: <id>`, or the server answers 403. Size limits: report 5 MB, event batch 1 MB.

**postMessage (progress only)** to `--embed-origin`:
```json
{ "source": "h5qa", "type": "ready | progress | complete", "session": "s1", "buildId": "b42", "receivedAt": "2026-12-04T10:02:13.838Z",
  "certification": { "complete": false, "steps": [ { "id": "startup", "title": "Build startup", "status": "pass" } ] } }
```
The portal uses it only to refresh its page. The source of truth is the report file the server wrote.
Statuses can go back (`pass` to `pending` after *Restart test*, a passing check can fail later), so read the report when the partner presses Submit.

**Submit game / Update game** (CU-z8q7hc114x): the portal adds `submitLabel=submit|update` to the tool URL. Without it there is no
button (stand-alone tool keeps *Export report*). The button is enabled only when all six steps passed. On press the tool sends the
pending events, then the report to `POST /__qa/report?final=1` (the response carries the stamped report as `report`), then:
```js
window.parent.postMessage({ type: 'hi5-qa:submit', sessionId, report }, embedOrigin || '*')   // report = the server-stamped report
```
The portal may answer `{ type: 'hi5-qa:submit-result', ok: true|false, message }` (accepted only from the parent window, and from
`--embed-origin` when set). The tool shows *Sending…*, then the portal's message (success disables the button, an error re-enables it).
With no answer within 20 s the button is enabled again with "Sent to the portal."

**Kept steps** (`--skip save,rewarded`, CU-z8q7hc35bt): ids from `save, rewarded, interstitial, system, scale` (never `startup`; anything else exits with code 2).
The portal passes the ids of steps it already holds from an earlier build of the same round. The tool shows them dimmed as "Kept", does not ask
them, and its Submit button / `complete` postMessage do not wait for them. **The report and event log are unchanged**: a kept step keeps the
status the tool measured (normally `pending`), `certification.complete` stays false, and the portal merges the kept results itself.

The game keeps running after the report is written, so the event log can grow past `events.count`. The portal must check the
chain up to line `events.count` and that this line's `h` equals `events.lastHash`; later lines are allowed.

**Report (schema 2)** = the existing report plus these fields. The server sets `schema`, `tool`, `toolVersion`, `game`, `session`, `build`,
`receivedAt` and `events` itself and ignores the client's values:
```json
{ "schema": 2, "session": "s1", "buildId": "b42",
  "build": { "id": "b42", "sha256": "3b9b…", "files": 6, "bytes": 41724001 },
  "receivedAt": "2026-12-04T10:02:13.838Z",
  "events": { "file": "qa-report.events.jsonl", "count": 1342, "lastHash": "6b29…" },
  "certification": { "complete": true, "steps": [
    { "id": "startup", "title": "Build startup", "status": "pass" }, { "id": "save", "title": "Game saves", "status": "pass" },
    { "id": "rewarded", "title": "Rewarded ads", "status": "pass" }, { "id": "interstitial", "title": "Interstitial ads", "status": "pass" },
    { "id": "system", "title": "System events", "status": "pass" }, { "id": "scale", "title": "Scale test", "status": "pass" } ] },
  "answers": [ { "id": "startup", "answer": "yes", "at": "2026-12-04T10:02:12.054Z" } ],
  "checks": [ … ], "featuresUsed": { … }, "confirmations": { … }, "ads": [ … ], "errors": [ … ] }
```
- Step statuses: `pass`, `fail`, `pending`. A step passes when all its cases passed. A failed case the tester moved past
  (*Continue*) stays `fail`. A feature the tester answered *No* (rewarded, interstitial) passes that step. *No* to saves fails it.
- `answers[]`: the tester's answers, in order. `id` is a case id (`startup`, `persist`, `rewarded`, `rewarded_fail`, `interstitial`,
  `mute_reload`, `layout_16x9`, `layout_9x16`, `layout_1x1`), `q:<feature>` for the feature questions, or a comma-separated list for a restart.
  `answer` is `yes | no` (cases, feature questions), `cant_trigger`, `continue_after_fail`, `retry` or `restart`. These answers are
  self-reported: who answered is the portal user who owns the session, when is `at`.
- `checks[].status` can also be `ask` (waiting for the tester's answer) and `warn` (a finding that does not block: `initial_load` over 30 MB).

**Initial load size** (CU-z8q7hc3a3j, additive: `schema` stays 2, CLI unchanged). Report field `loadSize` (`null` until the game sent `game_ready`) and one entry in `checks[]` (`id: "initial_load"`, group `1. Build startup`, `pass` or `warn`, never `fail`; the portal gate is unchanged):
```json
"loadSize": { "stopAt": "game_ready", "stopMs": 2401, "transferBytes": 36433788, "decodedBytes": 77854141, "files": 19,
  "tier": "heavy", "afterReadyBytes": 0, "packageBytes": 96000000, "decompressionFallback": false,
  "top": [ { "name": "Build/<hash>.wasm.br", "transfer": 8571030, "decoded": 39922302 } ] }
```
- Measured in the game window from Resource Timing: every resource that finished between the page load and the first `game_ready` (the index page included). `decodedBytes` ranks the build: `tier` is `excellent` (<5 MB), `good` (<10 MB), `acceptable` (<30 MB, decimal MB) or `heavy` (30 MB or more, status `warn`). `transferBytes` = bytes on the wire.
- `afterReadyBytes`: decoded bytes the game fetched after `game_ready` up to the moment the report is written (not counted in the tier). `packageBytes`: size of all files of the build as shipped (information only, includes files never loaded at startup). `top`: the 10 largest files before `game_ready`.
- `decompressionFallback: true` means a compressed file arrived without `Content-Encoding` (Unity JS fallback inflates it), so `decodedBytes` is understated.
- The step always ends (CU-z8q7hc3a8u, 2.1.9): if the run has no `game_ready` 60 s after the page load, the tool stops waiting. It reads what the game window fetched so far and reports it with `loadSize.partial: true`, `loadSize.stopAt: "timeout"`, `loadSize.note: "GameReady() not received after 60 s"`, and `initial_load` = `warn` (never blocks Submit). If Resource Timing cannot be read, `loadSize` stays `null` and `initial_load` = `warn` with `could not be measured: <reason>`. A `game_ready` that arrives later replaces the partial result. Without `game_ready` the separate check `game_ready` still fails as before.
- Measured once per QA session (CU-z8q7hc3avt, 2.1.10): the first game load. Later game reloads do not measure again; `loadSize` and `initial_load` keep the first result. The QA server keeps it (`GET/POST /__qa/loadsize`, file `<report>.loadsize.json` in a `--session` run), so reloading the tool page keeps it as well. *Measure again* on the card reloads the game and measures anew.
- The size is computed by the tester's browser, like the other client-side checks. The same snapshot is in the event log as one `loadsize` event.

**Event log** `<report name>.events.jsonl` next to the report. One JSON line per event:
`{seq, session, at (server time), t (ms since the page loaded), run, kind, data, h}`. `h = sha256(previous h + the line without h)`,
the first line's previous h is `""`. The first line is `session-start` (build id and hash), and each report sent adds a `report` line.
`data` longer than 4 KB is cut to `{truncated}`. A restarted process with the same `--session` and `--report` continues the chain.

**Portal gate (Submit):** read `qa-report.json` from the server, never from the browser, and accept when:
1. `schema == 2`, `session` is the portal's session for this build, `build.id` and `build.sha256` match the build being submitted;
2. `certification.complete == true` and all six `steps[].status == "pass"`;
3. no `checks[].status == "fail"`;
4. the event log chain checks out and its `count` and last `h` match `events` in the report.

Level A protection: the report is tied to the build and the session, and the server keeps the event log. The client
still computes the checks and step statuses, and the answers are the tester's word. Hi5 can compare them with the event log when in doubt.

## Limits
- It tests the game's use of `H5SDK`, not a portal's own SDK: still run each zip in the portal's QA tool before publishing.
- It cannot see whether the game *granted* a reward; that is game logic the tool cannot observe, so the tester answers "reward received?" after each rewarded case (and "layout OK?" after each screen case); the answers are stored in the report as `confirmations`.
