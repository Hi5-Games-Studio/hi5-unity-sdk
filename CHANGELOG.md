# Changelog

Changes that matter when you integrate the SDK and prepare your build.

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
