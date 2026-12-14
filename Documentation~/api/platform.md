# Platform

Ready state, device type, pause and mute requests, audio and diagnostics. This page is **required**.

## Ready state

| Member | Description |
|---|---|
| `static bool IsReady` | `true` after the platform adapter is initialised. Saves and ads before this are unreliable. |
| `static event Action OnReady` | Fires once when the SDK is ready. Subscribe in `Start`. If `IsReady` is already `true`, run your code directly. |

```csharp
void Start()
{
    if (H5SDK.IsReady) OnSdkReady(); else H5SDK.OnReady += OnSdkReady;
}
```

## Device type

Read the kind of device to show or hide touch controls (for example the on-screen joystick must not show on desktop). Valid from the moment `IsReady` is `true`, so read it in or after `OnReady`.

| Member | Description |
|---|---|
| `static H5DeviceType DeviceType` | `Desktop`, `Mobile`, `Tablet` or `TV`. |
| `static bool IsMobile` | `true` for `Mobile` and `Tablet` (a touch-first device). `false` for `Desktop` and `TV`. |

```csharp
void OnSdkReady()
{
    touchHud.SetActive(H5SDK.IsMobile);   // or switch on H5SDK.DeviceType
}
```

- **Where the value comes from:** the portal, when its own SDK reports the device type. Otherwise it is worked out from the browser (user agent, touch support, pointer type). If nothing says otherwise the value is `Desktop`.
- **Unity Editor and before ready:** `Desktop`. To test other values in the Editor, set `editorSimulatedDeviceType` in the SDK config (*H5 Platform SDK > Open*, or `Resources/H5SdkConfig.asset`).
- **Test a WebGL build in a browser:** add `?h5device=mobile` (or `tablet`, `desktop`, `tv`) to the page URL.
- The value is read once, when the SDK becomes ready. It does not change if the player rotates the device or resizes the window. Re-package the build to get it (the runtime is added at packaging time).

## Pause and mute

The platform asks your game to stop and to be silent while an ad or an overlay is on screen, and when the browser tab is hidden.

| Member | Description |
|---|---|
| `static event Action<bool> OnPauseRequested` | `true`: stop the simulation. `false`: resume. Typically `Time.timeScale = paused ? 0 : 1`. |
| `static event Action<bool> OnMuteRequested` | `true`: mute all audio. `false`: restore it. |
| `static bool IsPaused` | The latest pause state the platform requested. Use it if you prefer polling to events. |
| `static bool IsMuted` | The latest mute state the platform requested. |

```csharp
H5SDK.OnPauseRequested += paused => Time.timeScale = paused ? 0f : 1f;
H5SDK.OnMuteRequested  += muted  => AudioListener.pause = muted;
```

Rules that the QA tool checks:

- The game must be silent and paused while an ad is on screen, and must resume afterwards.
- Restore the exact previous state. If the player had muted the game, it must stay muted after the ad. If the player had paused the game, do not resume it.
- Resuming after an ad must not open your own pause popup.

## Audio

`static void SetAudioMute(bool muted)` tells the platform about the game's own mute toggle. Call it when the player changes your in-game sound setting, so the platform's sound button stays in sync.

## Diagnostics

| Member | Description |
|---|---|
| `static bool IsBannerSupported` | The platform can show a banner. |
| `static bool IsAdvancedBannersSupported` | The platform can show side-docked banners. |
| `static bool IsAdBlockDetected` | Best effort. It can be `false` even if ads are blocked. |
| `static H5Platform ActivePlatform` | `None` in the Editor. For logs and analytics only. **Never branch game logic on it.** |
| `static string DebugStatusString()` | One line of SDK state for a debug overlay or log. |
