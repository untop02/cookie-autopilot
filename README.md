# Cookie Autopilot

A fully autonomous Cookie Clicker bot as a single userscript, for https://orteil.dashnet.org/cookieclicker/ (tested on game **v2.058**).

It plays through the game's own JavaScript API (`Game.ClickCookie`, `Object.buy`, `M.castSpell`, `Game.Ascend`, …). It never clicks the screen, never edits the game's source, and sends nothing anywhere: no network requests, no telemetry, and no save upload.

## Install

1. Install a userscript manager:
   - Tampermonkey: Chrome, Edge, Firefox, Safari.
   - Violentmonkey: Chrome, Firefox.
   - Userscripts: Safari, free.
2. Add `dist/cookie-autopilot.user.js` to the manager:
   - **Tampermonkey / Violentmonkey:** click the extension icon → *Create a new script*, delete the template, paste the file's contents, save (⌘S / Ctrl+S).
   - **Userscripts (Safari):** put the file in the folder you chose as the app's save location.
3. Open or reload https://orteil.dashnet.org/cookieclicker/. The **🍪 Cookie Autopilot** panel appears at the top right, in *hybrid* mode and **stopped**. Nothing acts until you press ▶.

Browser notes:
- **Install status:** the code the userscript injects was tested in the live game (Chromium, injected via a `<script>` element, the same way the userscript's bridge injects it). Installing through Tampermonkey, Violentmonkey or Userscripts was **not** tested, in any browser, Safari included. The game page sends no Content-Security-Policy, so the bridge's `<script>` injection should not be blocked, but that is not a tested install.
- **Chrome / Edge (Manifest V3 Tampermonkey):** enable *Allow User Scripts* in the extension's details page, or Developer mode on older Chrome. Otherwise no userscript runs.
- **Firefox:** works out of the box.
- **Safari:** use the Userscripts or Tampermonkey app extension and grant it access to `orteil.dashnet.org`.
- **All browsers:** background tabs are throttled by the browser. The bot ticks from a Web Worker to soften this, but a hidden tab still clicks and plays slower than a visible one. The game itself also slows down in the background.

No userscript manager? Paste `dist/cookie-autopilot.page.js` into the browser console on the game page. It runs until the page is reloaded.

**Before first use: export your save.** Use *Options → Export save* in the game, or *Settings → Export save to file* in the panel.

## Using it

| Control | What it does |
|---|---|
| ▶ | Start or resume. The bot loads **stopped** by default; after you press ▶ it resumes by itself on reload (`autoStart`) until you press ■. |
| ❚❚ | Pause. Engines stop acting; the panel keeps updating. |
| ■ | Stop. Nothing acts until ▶, and it stays stopped after a reload. |
| mode select | **active**: maximum clicking, every combo, golden cookies weighted fully. **idle**: no clicking, the Golden switch, the idle Pantheon set, no golden-cookie weighting. **hybrid**: clicks and pops golden cookies, idle-leaning Pantheon. |
| – | Collapse the panel. Drag the title bar to move it. |

Tabs:
- **Status:** cookies, CpS, click rate, prestige and chips, buffs, the current strategy, the best next purchase with its payback and 1-hour net, the bank reserve, and one line per minigame and system.
- **Settings:** a toggle for every module and every tunable number.
- **Backups:** the backup history (newest first) with Restore…, Download and Delete… per entry. See *Backups and restore* below.
- **Log:** every decision with its reason, for example *"Bought 'Taller tellers' for 14 million: +13,402/s (11.57%), payback 17.4m — beats 1× Farm (payback 20.3m)."*

**Lag:** bot clicks are silent by default (no click sound or particles), which removes nearly all of the clicking cost. If the game still feels slow, lower *Max clicks/s* in Settings, or use idle mode.

## Safety

- **Your save:**
  - The bot never writes, deletes or reformats the game save, and leaves the game's own autosave alone.
  - Bot settings live in `localStorage["CookieAutopilot.settings.v1"]`, never in the game save.
  - The bot registers with the official mod API without a `save()` hook, so it adds no data to your save. The game will award the *Third-party* achievement for this.
- **Ascension:** off by default. Ascending resets your run, so you must enable both *Modules → Ascension* **and** *Auto-ascend*. Before every ascension the bot makes a new timestamped backup, and it aborts if that fails. Then, in order and each checked:
  1. pops the wrinklers (shiny only if allowed) and verifies their payout reached the bank, processed synchronously by the game's own wrinkler code;
  2. sells the buildings, keeping one Grandma while any wrinkler lives (selling the last Grandma makes the game pop every wrinkler, shiny included);
  3. buys the Chocolate egg and verifies it paid 5% of a bank that already includes the wrinkler cookies.

  If any check fails, it aborts before anything irreversible, logs why, and holds off for 10 minutes. It never selects Born Again.
- **Grandmapocalypse:** with *Buy research* on (default) and the grandma policy *auto/embrace* (default), the bot buys **One mind**, confirming the game's warning prompt itself, because the wrinklers it brings are worth several times your CpS. To avoid that, set the grandma policy to *pledge* or *covenant*, or turn off *Buy research*.
- **Hard reset:** the bot never triggers one. If you hard-reset, the bot stops itself.
- **Shiny wrinklers:** never popped unless you enable *Allow popping shiny*. While a protected shiny lives, the bot also skips anything that would make the game pop it: buying Elder Pledge or Covenant, or selling or sacrificing the last Grandma.
- **Garden sacrifice:** never automatic. The *Sacrifice garden…* button works only when all 34 seeds are unlocked **and** *Offer garden sacrifice* is on. It explains that every seed except Baker's wheat will be re-locked, asks for confirmation, and makes a backup first.
- **Click timing:** the bot never touches the game's click-timing variables. The game accepts at most one click per 20 ms (50/s), and the bot respects that.
- **Error recovery:** an engine that throws five times in a row is paused for 60 s while the others keep running. The panel shows it under *Errors*. A half-finished what-if simulation is always rolled back.
- **API changes:** if a future game version removes an API the bot needs, the bot refuses to start and says so in the log.

## Backups and restore

- Each backup gets its own key, `CookieAutopilot.backup.<kind>.<ISO time>`, and is never overwritten. Kinds: *manual*, *ascension* (automatic, before an ascension), *pre-restore* and *sacrifice*. The index is in `CookieAutopilot.backups.v1`.
- **Restore…** asks for confirmation and validates the backup (it must decode as a v2 save). It backs up your current game first, stops the bot, then loads the backup through the game's own `Game.ImportSaveCode`. If the import fails, it rolls back to the pre-restore copy.
- Nothing is ever restored or deleted automatically. Old backups stay until you delete them, and the tab shows how much browser storage they use.

## Repository layout

```
build.js              build script (Node 18+, no dependencies)
src/header.js         userscript metadata block
src/core/             settings, log, what-if simulator, save backup, scheduler, boot
src/engines/          clicker, golden cookies, purchases, combos, wrinklers, ascension, lumps, dragon, seasons
src/minigames/        Grimoire, Pantheon, Garden, Stock Market
src/ui/panel.js       the in-game control panel
dist/                 built files: install cookie-autopilot.user.js
docs/MODULES.md       how each module decides
docs/TESTING.md       what was tested, and known limitations
tests/regression.page.js  in-page regression tests (destructive: disposable saves only)
```

After editing anything in `src/`, run `node build.js` and commit the regenerated `dist/` files with it, so the installable script always matches the source.

## Building from source

```bash
node build.js
```

`build.js` concatenates `src/**` in dependency order, syntax-checks the result, and writes:
- `dist/cookie-autopilot.user.js`: userscript header plus a small bridge that injects the code into the page context, because the game's `Game` object lives there.
- `dist/cookie-autopilot.page.js`: the same code without the header, for console use.

Node 18+ is needed; there are no dependencies.

## Regression tests

`tests/regression.page.js` checks the risky paths in the live game: wrinkler payout before ascension, backups and restore, predicted vs charged prices under every price buff, and garden replanting and sacrifice. **It is destructive**: it pops wrinklers, sells buildings, imports saves and sacrifices the garden. Run it only on a disposable save, for example in a fresh browser profile with the bot loaded:

```js
window.CCA_DISPOSABLE_SAVE = true;   // it refuses to run without this
// paste tests/regression.page.js, then:
await CCAtests.run();                // or CCAtests.run(['prices'])
```

Don't click in the game while it runs: a real click on a wrinkler damages it.

See [docs/MODULES.md](docs/MODULES.md) for how each module decides, and [docs/TESTING.md](docs/TESTING.md) for what was tested and the known limitations.
