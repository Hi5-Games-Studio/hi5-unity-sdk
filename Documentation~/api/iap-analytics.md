# In-app purchases and analytics

One API for every platform. A platform without in-app purchases answers "unsupported" safely: nothing throws, nothing hangs, and the build stays one neutral build (no `#if` per platform).

**Status (2.2.0, 17/12):**
- **The API is complete and safe on every platform.** Calls never throw, never hang, and every callback runs exactly once.
- **In-app purchases:** only the Playgama package sells items (`IsIapSupported` is `true` there when the platform supports payments). On every other package `IsIapSupported` is `false`, `GetCatalog` / `GetPurchases` return empty lists, `Purchase` reports `Unsupported`, `ConsumePurchase` reports `false`. Playgama purchases are tested on the real platform with several games. You can test your shop flow with the QA tool's fake store (see below).
- **Analytics:** on Playgama `TrackEvent` reaches the platform's game analytics (tested on the real platform). On every other platform it does nothing (`IsAnalyticsSupported` is `false`).
- **Backward compatible:** nothing was removed or changed. A game built with 2.1.x keeps working. A game that never calls these methods behaves exactly as before. Re-package after updating (the runtime is added at packaging time).

## Unity (`H5SDK`)

```csharp
bool H5SDK.IsIapSupported { get; }          // valid after OnReady
bool H5SDK.IsAnalyticsSupported { get; }
void H5SDK.GetCatalog(Action<IReadOnlyList<H5Product>> done);      // H5Product: Id, Title, Description, PriceText, PriceValue, PriceCurrency
void H5SDK.GetPurchases(Action<IReadOnlyList<H5Purchase>> done);   // bought, not consumed yet (H5Purchase.Id)
void H5SDK.Purchase(string id, Action<H5PurchaseResult> done);     // Ok, Status (Success, Cancelled, Unsupported, Error), Id
void H5SDK.ConsumePurchase(string id, Action<bool> done = null);
void H5SDK.TrackEvent(string name, IDictionary<string, object> parameters = null);
```

Every callback runs exactly once, also when the platform does not support the call (empty list, `Unsupported`, `false`).

### Rules for the game
1. Remove Unity IAP / store SDKs from the WebGL build. Call only `H5SDK`.
2. Check `H5SDK.IsIapSupported` before showing the shop or any real-money button. `false`: hide it completely (no greyed button, no external link).
3. Show prices from `GetCatalog()` (`PriceText`); never hardcode them.
4. Grant the item and save first, then `ConsumePurchase`. Consume consumable products only, never permanent ones. Never grant twice.
5. At start-up call `GetPurchases()` and grant what is missing (a lost connection can leave a purchase open). If the item is already granted, only consume again.
6. Call `Purchase` only from a player action.
7. Free content must stay fully playable on platforms without IAP.

```csharp
void Start() {
    shopTab.SetActive(H5SDK.IsIapSupported);
    if (!H5SDK.IsIapSupported) return;
    H5SDK.GetPurchases(list => { foreach (var p in list) GrantOnce(p.Id); });
    H5SDK.GetCatalog(items => { foreach (var i in items) shop.Bind(i.Id, i.PriceText); });
}
void OnBuyClicked(string id) => H5SDK.Purchase(id, r => { if (r.Ok) GrantOnce(id); else ShowToast("Purchase failed"); });
```

### Analytics
`TrackEvent("tutorial_step", new Dictionary<string, object> { { "step", 3 }, { "name", "move" } })`. Fire and forget. Names are `snake_case` and stable; variable values go into the parameters, not the name. Values are string, number or bool; anything else is skipped. Limits (client side): name 64 characters, 20 parameters, strings 256 characters, 120 events per minute; the rest is dropped. Do not send personal data. Do not track `game_ready` or level start/complete/fail: `H5SDK.GameReady/LevelStarted/LevelCompleted/LevelFailed` already report them.

#### Standard event set
Use these names and parameters so the dashboards of all games read the same way. Send only the events your game really has (about 10 types at most).

| Event | Parameters | When |
|---|---|---|
| `tutorial_step` | `step` (number), `name` | a tutorial step is done |
| `level_failed_reason` | `level`, `reason` | next to `LevelFailed`, to say why |
| `ad_offer_shown` | `placement`, `type` (`rewarded`/`interstitial`) | the game offers an ad (before the ad call) |
| `shop_opened` | `source` | the shop screen opens |
| `item_bought` | `item_id`, `price_usd` | an item is bought with soft currency or real money |
| `currency_earned` | `currency`, `amount`, `source` | the player gains currency |
| `currency_spent` | `currency`, `amount`, `sink` | the player spends currency |
| `feature_used` | `feature`, `value` | a feature is used for the first time or each time |
| `settings_changed` | `setting`, `value` | a setting changes |

A ready-to-copy C# helper with one method per event: `Documentation~/api/H5Events.cs.txt` (rename to `H5Events.cs`).

## What happens on each platform
| Platform | `IsIapSupported` | `IsAnalyticsSupported` |
|---|---|---|
| Playgama | `true` when the platform supports payments (it can be `false` when Playgama re-publishes the game to a portal without them) | `true`: events go to Playgama analytics |
| Every other platform | `false` | `false`: `TrackEvent` does nothing |
| Unity Editor (Play Mode) | `false` | `false` |
| QA tool | `false`, or `true` with the fake store | `true`: events appear in the QA log |

Always read `IsIapSupported` after `OnReady` and hide the shop when it is `false`. Never show a greyed-out buy button and never link to an outside store.

## Playgama
**Declaring your products.** Put `h5-iap.json` in the build (Unity: `Assets/StreamingAssets/h5-iap.json`; Phaser/Cocos: the root of the build folder):

```json
{ "products": [
  { "id": "coins_100", "type": "consumable", "priceUsd": 0.99, "title": "100 Coins", "description": "Buy 100 in-game coins" },
  { "id": "remove_ads", "type": "non_consumable", "priceUsd": 2.99, "title": "Remove Ads", "description": "No more ads" } ] }
```
`id`: 1-64 characters of letters, digits, `_` `.` `-`; the same id is created in the Playgama console. `type`: `consumable` or `non_consumable` (the older name `permanent` still works and means `non_consumable`). `priceUsd`: number above 0. `title` and `description` are optional in the file but the console needs them (see below). The packager copies the ids into the `payments` list of `playgama-bridge-config.json` for the Playgama package. A broken file stops the Playgama package with a clear error. Other packages ignore the file and print a warning, because they have no purchases: your game must hide its shop there (`IsIapSupported` is `false`).

**Catalog file for the Playgama console.** The console takes the in-app list as a JSON file. Generate it from `h5-iap.json`:

```
node "$H5CLI" iap-catalog --in <Unity project | build folder | h5-iap.json> [--out playgama-iap-catalog.json] [--json]
```
Needs no build and no packaging. `--in` can be the Unity project folder (it reads `Assets/StreamingAssets/h5-iap.json`), a build folder, or the file itself. Result (the format the console expects, `permanent` becomes `non_consumable`):

```json
[ { "productId": "coins_100", "type": "consumable", "priceUsd": 0.99, "title": "100 Coins", "description": "Buy 100 in-game coins" } ]
```
- A product without `title` or `description` is written without that field and the command prints `WARN` (the console needs both: fill them in `h5-iap.json` or in the output before you upload).
- A wrong `id`, a missing or unknown `type`, a `priceUsd` that is not a number above 0, no products, or no `h5-iap.json`: `ERROR`, exit code 1, no file written.
- `package` also writes this file next to the Playgama zip (`<name>_playgama_<version>_iap-catalog.json`, path in `results[].iapCatalog` of the report). There a problem never blocks the zip: it shows as a warning (`results[].warnings`) and the catalog file is not written when `type` or `priceUsd` is wrong.

**How calls map.** `GetCatalog` is `bridge.payments.getCatalog` (`PriceText` is the localised price Playgama gives), `GetPurchases` is `getPurchases`, `Purchase` is `purchase`, `ConsumePurchase` is `consumePurchase`. Playgama gives no error codes: a rejected purchase is `Error`, except when its text says the player closed the dialog (`Cancelled`). Buying a consumable that was not consumed yet fails, and consuming a permanent product fails: follow rule 4.

**Analytics.** Playgama turns analytics on: `track` calls `bridge.analytics.send(name, data)`, so the events reach the Playgama game analytics (and, from Bridge 2.5.1, the host platform's own SDK). Playgama already records SDK init, ads, purchases, session start/end and, from `platform.sendMessage`, `game_ready` and `level_*`; that is why the game must not track them again. Nothing is sent from the Unity Editor; test in a WebGL build. If Playgama's `initialize()` fails the module is missing and `IsAnalyticsSupported` is false.

## Web SDK (Phaser, Cocos, plain JS)

```js
Hi5.iap.isSupported                          // also Hi5.isIapSupported, ready info .iap
await Hi5.iap.getCatalog()                   // [{id,title,description,priceText,priceValue,priceCurrency}]
await Hi5.iap.getPurchases()                 // [{id}]
await Hi5.iap.purchase('coins_100')          // {ok, status: 'success'|'cancelled'|'unsupported'|'error', id}
await Hi5.iap.consume('coins_100')           // true on success
Hi5.analytics.track('item_bought', { item_id: 'coins_100', price_usd: 0.99 })
```
Promises never reject; `track` never throws.

## Testing without a real store (QA tool)
The QA tool's game page has a fake store, off by default (it then behaves like a platform without IAP, so you can check that your game hides the shop). Turn it on by opening the game page directly with `?h5qa_iap=on`: start the tool from *Home > Test with QA tool* (or `qa --in <build> --open`, see [QA tool](../QA-Tool-Advanced.md)) and open `http://localhost:8080/game/?h5qa_iap=on` (use the port the tool printed). Products: `remove_ads` (permanent) and `coins_100` (consumable); every purchase succeeds. Buying a product that is not consumed yet fails; permanent products cannot be consumed; open purchases survive a reload. Analytics events appear in the QA log (`analytics` entries).

## Runtime contract (for adapters)
Adapter capabilities `iap` / `analytics` (boolean or function) go to the game in the `ready` message. An adapter that sets `iap` implements `iapCatalog()`, `iapPurchases()`, `iapPurchase(id)` (resolves `'success'|'cancelled'|'error'`), `iapConsume(id)`; one that sets `analytics` implements `analyticsTrack(name, data)` (data already sanitised). See `runtime/adapters/qa.js`.
