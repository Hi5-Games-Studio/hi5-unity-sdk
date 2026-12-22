# Changelog

Changes that matter when you integrate the SDK and prepare your build.

## 2.2.3-rc.1 (22/12, release candidate)

**Install by tag only: `https://github.com/Hi5-Games-Studio/hi5-unity-sdk.git#v2.2.3-rc.1`.** It also contains 2.2.1 and 2.2.2. Rebuild your game.

- **Shorter in-game loading (new, opt-in).** In `Assets/Resources/H5SdkConfig.asset`, fill *Preload Addressables* with the keys, GUIDs or labels your first screen needs. Their bundles are then downloaded while the engine is still starting. Leave it empty and nothing changes. Guide: `Documentation~/Optimization.md`.
- **Smaller loading icon.** The icon on the loading screen is now written at 256 px at most and compressed (for example 706 KB to 36 KB). Nothing to set up.

## 2.2.2 (19/12)

A change in the packaging report only; nothing for you to do. Included in 2.2.3-rc.1.

## 2.2.1 (18/12)

Included in 2.2.3-rc.1. Small, additive; nothing to change in your game.

- **QA tool shop uses your products.** With in-app purchases switched on in the QA tool, the test shop now sells the products from your `h5-iap.json` (title, price, consumable or not) instead of two built-in sample products. If the file is missing the sample products stay; if it is broken you get a warning.
- **Warning for a `.zip` inside a web build.** `h5-packager validate` warns when an HTML5 build folder contains an old `.zip`, because it would be copied into every package and double its size.

## 2.2.0 (17/12)

**Install: `https://github.com/Hi5-Games-Studio/hi5-unity-sdk.git#v2.2.0`** (or no tag: this is now the latest stable release). It replaces 2.2.0-rc.1, rc.2 and rc.3 (those tags stay as published; if you installed one, change the tag in your manifest, or remove `com.hi5games.h5platformsdk` from `Packages/packages-lock.json` and add the package again). Games built with 2.1.x keep working; re-package them to get the runtime fixes.

- **In-app purchases and analytics API (new, additive).** `H5SDK.IsIapSupported`, `GetCatalog`, `GetPurchases`, `Purchase`, `ConsumePurchase`, `IsAnalyticsSupported`, `TrackEvent`, a standard event set and a ready C# helper. **Only the Playgama package sells items** (`IsIapSupported` is `true` there when the platform supports payments); on every other platform purchase calls answer "not supported" safely, so build your shop to hide itself. Declare your products in `Assets/StreamingAssets/h5-iap.json` and create the same ids in the Playgama console; the packager fills the Playgama configuration and warns on other packages. **Analytics** reach Playgama; elsewhere `TrackEvent` does nothing. Purchases and analytics are tested on the real Playgama platform with several games. Guide: `Documentation~/api/iap-analytics.md`.
- **Playgama in-app list file.** `h5-iap.json` can now hold a `title` and `description` for each product, and `type` can be `non_consumable` (`permanent` still works). New command `h5-packager iap-catalog --in <your Unity project> [--out file]` writes the JSON file the Playgama console takes for in-app products; the Playgama package comes with the same file. Missing title or description is a warning, a wrong id, type or price is an error. Guide: `Documentation~/api/iap-analytics.md`.
- **Faster start (new).** The game now downloads while the portal SDK starts, instead of after it. Saves the portal SDK load time (usually 0.3 to 2 s, up to 8 s on a slow connection). Calls to the SDK made before it is ready wait and run in order, so your code does not change. Playgama keeps the old order.
- **iPhone sound fix.** Sound that iOS leaves in the "interrupted" state (after a call or screen lock) now comes back on the next tap.
- **Landscape-only games (new, additive).** On low-end phones the browser may refuse to lock the screen to landscape. A game declared landscape-only (`general.orientation: "landscape"` in the package config, or `orientation` in `hi5-build.json`) now shows a "Please rotate your device" screen while the device is held upright. Games without the setting are unchanged.
- **Device type (new, additive).** `H5SDK.DeviceType` (`Desktop`, `Mobile`, `Tablet`, `TV`) and `H5SDK.IsMobile`, valid once `IsReady`. Use it to hide touch controls on desktop. Playgama gives the value from the Playgama Bridge; other portals derive it from the browser; the Editor reports `Desktop` (set `editorSimulatedDeviceType` in the SDK config to test others; in a browser add `?h5device=mobile` to the page URL). Re-package the build to get it. Guide: `Documentation~/api/platform.md`.
- **Playgama Bridge updated to 2.5.1** (in the packages we build; nothing for you to do).
- **Ads and sound fixes** (2.1.4 to 2.1.7): long ads keep the game muted until they close, sound stops when the tab is hidden, a mute that is already on survives a reload, and the QA tool counts an ad only after its step began.
- **QA tool:** guided certification steps, *Initial Load Size* (shown, never blocks), `qa --headless` for containers.
- **Custom `IPlatformBridge` implementations** (rare): the interface gained 8 members. If you wrote your own bridge class, add them (return `false` / empty / no-op; `DeviceType` returns `H5DeviceType.Desktop`).

## 2.1.10

- **QA tool: Initial Load Size is measured once per session**, at the first game load; reloading the game keeps the number. Re-package; no rebuild.

## 2.1.9

- **QA tool: Initial Load Size always finishes.** If the game does not send `GameReady()`, the tool stops waiting after 60 s and shows what was measured so far (a warning, never blocks Submit), or "not measured" with the reason. Re-package; no rebuild.

## 2.1.8

- **QA tool: Initial Load Size.** After *Build startup* the tool shows how much the game downloads before `GameReady()` (after decompression): under 5 MB excellent, under 10 MB good, under 30 MB acceptable, 30 MB or more is a warning with a link to the optimization guide. A warning never blocks Submit. Re-package; no rebuild.

## 2.1.7

- **Mute held across a reload.** When the platform is already muting as the game starts, the runtime repeats the mute when the game calls `GameReady()` (and again after 1.5 s and 5 s). Games that subscribe to `OnMuteRequested` late no longer start with sound. Re-package; no rebuild.
- **QA tool: an ad counts only after its step began.** Interstitial / Rewarded steps no longer pass from ads shown in earlier steps. A failed background check (`ad_silent`, `ad_resume`, ...) now fails its step, so the tool no longer shows 100% for a report that fails the certification.
- **QA tool: `qa --skip <steps>`** shows steps kept from an earlier build as "Kept" and does not test them again. `startup` always runs.
- **Playgama Bridge updated to 2.5.1**; the Playgama adapter no longer stops the page from starting if `initialize()` is rejected.
- **In-app purchases and analytics API (additive):** `H5SDK.IsIapSupported`, `GetCatalog`, `GetPurchases`, `Purchase`, `ConsumePurchase`, `TrackEvent` (web: `Hi5.iap`, `Hi5.analytics`). Playgama sends analytics events; no portal sells items yet, so purchase calls answer "not supported". See `Documentation~/api/iap-analytics.md`.
- **`doctor`:** new `webgl-trap` and `release-settings` groups (warnings for code that compiles but breaks on WebGL).

## 2.1.6

- **QA tool: answered steps stay answered.** Ads the game shows in a later step no longer ask the rewarded / interstitial questions again. *Restart test* asks them again.
- **QA tool: reload and full screen** are icons at the bottom left of the game in the guided steps.
- **QA tool in the Hi5 portal:** a *Submit game* button replaces *Export report*. The stand-alone tool keeps *Export report*.

## 2.1.5

- **QA tool runs headless in Linux containers.** `qa --headless` adds the Chrome flags a container needs, and stops at once with Chrome's error if Chrome fails to start.
- **QA tool certification sessions for the Hi5 portal** (`qa --session`). Without `--session` nothing changes.

## 2.1.4

- **Long ads keep the game muted until they close, and rewards are not lost.** Previously an ad running past 90 seconds resumed the game sound and gave no reward when closed. Re-package your build to get the fix.
- **Sound stops as soon as the tab is hidden.** Rebuild to get the fix.

## 2.1.3

- **Saves are kept per game.** Games hosted on the same site no longer read each other's saves. Saves made with earlier versions on those sites are not carried over, so check the data you load (see *Storage*). In the QA tool, *Game Storage* shows only the game you are testing.
- **Build checks.** `validate` also reports the detected build type (`engine`).

## 2.1.2

- **Game no longer stuck on the loading screen when another script fails.** An error thrown by a script from another origin (a host's SDK or ad script) during start-up no longer stops the game from starting. Rebuild with the reinstalled *H5Neutral* template to also get the loading-screen safeguard.

## 2.1.1

- **Decompression fallback is now an option.** Choose it in *Build Settings* or on the *Release build* step (recommended: On). The release build keeps the value you set instead of always turning it on.
- **New repository address.** The SDK now lives at `https://github.com/Hi5-Games-Studio/hi5-unity-sdk.git`. The old address still redirects, but update your `Packages/manifest.json` when convenient.

## 2.1.0

First official release. Includes everything from the 2.1 betas, plus:

- **QA tool.** Redesigned to follow a guided, step-by-step certification flow, with a manual mode for free testing. Includes mute-after-reload and pause/mute confirmation checks.
- **Update check.** The Editor warns when a newer SDK release is available, and the SDK window offers an **Update** button.
- **Install.** Add the package from `https://github.com/Hi5-Games-Studio/hi5-unity-sdk.git` (no tag) to always get the latest release.

## 2.1.0-beta.5

- **Editor window redesign.** *Home* gives an overview (status, setup checks, quick actions). The **Optimize Wizard** walks through six steps, one at a time: Build & Analyze, Textures, Audio, Shaders & Fonts, Test (QA tool), Release build.
- **Two builds.** A fast *analysis build* finds the assets worth optimizing (your settings are restored afterwards). The *release build* uses your choices; only four size options are editable: compression, managed stripping, IL2CPP code generation and decompression fallback.
- **QA tool.** Opens your build in the browser and guides you through the checks one step at a time: SDK start, saving and loading, interstitial and rewarded ads, pause and mute, and screen layouts. Start it from *Home* or from the wizard, and export the report when every step passes.
- **Optimizers.** Texture, audio, shader and font tools preview each change before applying it and support undo.
- **Neutral build.** Your build contains no portal SDK and no platform defines. The `H5SDK` API is unchanged.
