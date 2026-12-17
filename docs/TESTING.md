# Testing report

## Reliability fixes (branch `fix/reliability-fixes`)

**Environment:**
- The live game at orteil.dashnet.org, **v2.058**, in the Claude desktop app's built-in Chromium browser.
- That browser has its own profile and a **disposable save** ("Snazzy Portal"), separate from anyone's real save. No real save was opened, wiped or overwritten. The test save was given cookies and lumps with `Game.Earn` / `Game.gainLumps`.
- **How the code was loaded:** a comment-stripped copy of `dist/cookie-autopilot.page.js` plus `tests/regression.page.js`, hash-checked against the built files. It was injected through a `<script>` element, which is the same mechanism the userscript's bridge uses (page context, not an isolated content-script world).
- **CSP:** the game page sends no `Content-Security-Policy` header and has no CSP `<meta>`, so a `<script>` element with inline text runs. Checked by fetching the page and by the injection itself. A Cloudflare challenge page, if one is ever shown, does carry a nonce CSP; the bot only loads on the real game page.
- **Not tested: the install itself.** Tampermonkey, Violentmonkey and Userscripts were not installed or run in any browser, Safari/macOS included. Whether a given manager runs the script at `document-idle` on this page, and how Safari's userscript extensions handle `@grant none` and the bridge, is unverified.

**Regression suite** (`tests/regression.page.js`, `await CCAtests.run()`): **52 / 52 passed** on the final build. Earlier runs found the bugs listed below, which were fixed before the final run.

| Group | Tests | Result |
|---|---|---|
| Ascension + wrinklers | If the payout can't be verified (`UpdateWrinklers` stubbed), `prepare()` aborts **before** selling or the egg | ✅ buildings 66 → 66, egg not bought |
| | 3 ordinary wrinklers (2e9, 3e9, 5e9 sucked) and 1 shiny (7e9): payout reaches `Game.cookiesEarned` synchronously | ✅ expected 1.1e10, gained 1.1e10 (difference within one ulp of a 1.7e20 bank) |
| | Ordinary wrinklers dead; shiny untouched with allowShiny off | ✅ |
| | Buildings sold after the payout, one Grandma kept | ✅ owned 1, Grandma 1 |
| | Chocolate egg paid ≥ 5% of a bank that includes the wrinkler cookies | ✅ |
| | No duplicate payout over the next 2.5 s of game frames (every large `Game.Earn` recorded) | ✅ 0 earned |
| | Shiny still alive after those frames | ✅ hp 6.3, phase 2 |
| | Pledge policy doesn't buy Elder Pledge while a protected shiny lives | ✅ (control: with no shiny, the same tick did buy it) |
| Backups | Two quick backups: distinct keys, first not overwritten, newest first | ✅ |
| | Validation accepts a real save, rejects garbage and empty strings | ✅ |
| | Declined restore changes nothing | ✅ |
| | Confirmed restore via `Game.ImportSaveCode`: cookies earned, Cursor count and the exact set of bought upgrade ids match the backup | ✅ |
| | Pre-restore backup made first; bot stopped afterwards; restored game still exports a valid save | ✅ |
| | Corrupt backup refused, nothing changed | ✅ |
| Prices | For no buff, Everything must go, Crafty pixies, Nasty goblins, Haggler's luck and Haggler's misery: buffs identical after evaluation, no simulation left open | ✅ 6 / 6 |
| | Predicted price equals the cookies actually charged, for 1× building, 10× building and an upgrade under each buff | ✅ exact to the cookie (bank held at 1e11 so a double resolves single cookies). On the final run the store had been sold down, so only the 1× case had candidates; the 10× and upgrade cases passed on the run before, with the same price code |
| Garden | A young parent on a tile the layout wanted empty is kept | ✅ |
| | Farm level-up (plot grows, layout recomputed): no parent removed | ✅ level 2 → 3, 3 / 3 kept |
| | Plot planted full of parents: only mutation tiles cleared | ✅ 9 tiles, 7 parents left, 2 emptied |
| | Sacrifice refused with the option off, refused before all seeds are unlocked (1/34), not done when the confirmation is declined | ✅ |
| | Confirmed sacrifice: backup first, +10 lumps, seeds reset to 1 | ✅ |
| Boot | Loads stopped (`autoStart` false), tabs Status / Settings / Backups / Log | ✅ |

**Valuation audit** (`audit` group, added after a report that the bot wouldn't buy Bingo center at a 3.3-quintillion bank). Every non-heavenly upgrade was run through the simulator with 10+ of every building. 640 of 678 change CpS or clicks. The other 38 were classified one by one, which found these gaps, now fixed:
- **Research chain not credited:** Bingo center was valued only by Grandmas ×4.
  - Now, at 94 T CpS, it is credited +131% of income from the chain, with a payback under 15 s.
  - Live with a 3.3-quintillion bank, the bot bought it 1.8 s after start.
- **One mind could never be bought:** the game's confirmation prompt blocked `buy()`, which would have reopened the prompt on every tick. Now it is bought with the bypass, with no prompt left open.
- **Wrinklers' stored cookies ignored:** the bot counted the drain but not the payback, so with 10 wrinklers it valued production at 0.5× CpS instead of 6×.
  - The model matched the game's measured income within 0.1% (255.5 vs 255.7 M/s).
  - One mind is now valued with its wrinklers: +188% of income in the test.
- **Reindeer upgrades valued at zero:** now valued during Christmas (about +10.2 M/s each at 42 M CpS).
- **A crumbly egg valued at zero,** so the dragon never hatched. Now it is bought.
- **Shimmering veil never turned on in idle mode:** now it is a candidate worth +50% CpS with the Golden switch on. While it is on, golden cookies are left alone and the big cookie isn't clicked.
- **Golden switch ignored by the golden-cookie model:** income is now zero while the switch is on.
- **Milk from count achievements not credited:** reaching an upgrade-count achievement (Upgrader in the test) now adds its milk in the simulator.
- **Regression guard:** the test fails if any purchasable upgrade is invisible to the simulator and not explicitly handled. Result: none.
- The full suite passed **64 / 64**. Three price checks were skipped because no upgrade was affordable under those buffs on this run; they passed on earlier runs.

**Golden cookie valuation** (`golden` group, added after a report that the bot wouldn't buy Serendipity with 8 trillion banked):
- The old flat weight credited Serendipity with 10.5% of income in hybrid mode, a payback of about 23 h at a 385-billion-bank economy, so it was never chosen.
- The spawn interval from the model matches a Monte Carlo of the game's spawn loop: 7.44 / 3.87 / 2.02 min, within 0.1%.
- With a real mid-game building mix (96 Cursors … 1 Alchemy lab), Serendipity is valued at about +170% of income. Its payback is 1.5 h, ahead of every building (best 3.2 h); only cheaper CpS upgrades rank before it.
- In idle mode it is worth under a third of the hybrid value.
- Live: with the bot running, it bought Serendipity 1.8 s after start, right after one cheaper upgrade with a better payback.
- The full suite passed **56 / 56** after this change.

**Bugs the tests found, now fixed:**
- **Bulk-buy price off by a few cookies:** the game's `getSumPrice(n)` rounds once per batch, but `buy(n)` rounds each unit, so a 10× buy cost 2 cookies more than predicted. Prices are now summed per unit (`exactPrice`).
- **Selling the last Grandma popped the shiny:** the sell-all before an ascension popped the protected shiny. In v2.058 the Grandma's `sellFunction` calls `Game.CollectWrinklers()` when the count reaches 0. Now one Grandma is kept while any wrinkler lives. The same game call is behind Elder Pledge/Covenant and dragon sacrifices, and those are guarded too.
- **Garden cleared the plot:** in a small plot full of parents, no layout scored, so the plan fell back to "weeds" and harvested everything. Now the layout that clears the fewest parents is used instead.
- **False payout-check failure at huge banks:** the tolerance didn't allow for doubles at a 1e20 bank, where one ulp is about 16,000 cookies. It now does.

## Grimoire seed planning (branch `feat/grimoire-seed-planning`)

Tested on a fresh disposable save: 60 Wizard towers, level 1, max magic 39–53. The full suite passed **74 / 74**.
- **Found and fixed: the stall.** At a predicted FtHoF backfire, Haggler's Charm backfires too (same roll, 0.996 vs 15% fail), so the old "find a cheap spell that succeeds" search never found one. With the fix, the bot skipped at full magic; in the live loop the count went 6 → 7, and the next outcome became Frenzy.
- **Predictions match the game:** all 30 FtHoF casts and all 12 GFD casts matched exactly (sub-spell, outcome, refunds). A GFD → FtHoF gave Click frenzy, and the next standalone FtHoF gave Click frenzy too.
- **Dualcast:** sold 3 of 60 towers (max magic 38, cost 32, magic 32), cast the second FtHoF (Click frenzy, during a Frenzy), and the purchase engine rebought to 60.
- **Test fixes found on the new save:**
  - The coverage audit now also measures each upgrade with every other upgrade owned. This found **A festive hat** valued at zero, so Santa could never level; it now has a value.
  - The wrinkler check now integrates CpS in game frames against an emptied bank. It previously lost income to float rounding with a 10^30 bank. It now matches the game to 13 digits.
- **Garden on a 2×2 plot:** the bot removed one young Baker's wheat to free a breeding tile. This is the existing small-plot design, which costs one cheap seed; it passed on the larger plot.

## Earlier testing (v1.0.0)

Same disposable-save approach, code evaluated in the page; the install path was not exercised.

| Area | What was checked | Result |
|---|---|---|
| Boot | API check, version detection, mod registration, panel | ✅ "Detected Cookie Clicker v2.058", 0 errors |
| Clicking | Accepted clicks (`Game.cookieClicks`) over 10 s and 16 s | ✅ 42–44/s (game cap 50/s). Idle mode → target 0 |
| Click cost | Time spent inside `Game.ClickCookie` per second at full rate | ✅ 40.7 ms/s with sound and particles → **0.22 ms/s** with silent clicks |
| Purchases | Decisions and explanations from 0 cookies; bulk spending with a 10-trillion bank | ✅ Sensible order; 239 → 718 buildings in 20 s at about 7 ms per tick |
| Golden cookies | Forced and natural spawns; reindeer | ✅ |
| Force the Hand of Fate prediction | 80 real casts compared with predictions | ✅ **80 / 80 exact** |
| Grimoire seed planning (`grimoire` group) | 30 more FtHoF casts; 12 GFD casts (picked spell, its outcome, refunds); GFD → FtHoF copy matches the next standalone FtHoF; skip at a shared backfire; forced Ruin left alone; max-magic formula = the game's (1–300 towers); dualcast sells 3 towers, casts Click frenzy, and towers are rebought | ✅ **10 / 10** |
| Grimoire, lumps, Pantheon | Auto-cast; unlocks and levels; preset slotting | ✅ |
| Garden | Layout planning, planting, clearing, soil | ✅ |
| Godzamok combo | Forced Frenzy + Click frenzy | ✅ Sold only when gain ≫ rebuy cost; rebought to the exact previous counts |
| Santa | Levelled 7 → 10 | ✅ |
| Ascension (test save only) | Thresholds lowered | ✅ Heavenly upgrades parents-first, no Born Again, reincarnated |
| Save safety | `localStorage.CookieClickerGame` before and after a backup | ✅ Byte-identical |
| Error isolation | Injected an engine that throws | ✅ Paused after 5 failures; others kept running |
| Stop | 3 s after ■ | ✅ 0 clicks, 0 purchases |

## Not verified

- **Installing through Tampermonkey, Violentmonkey or Userscripts**, in any browser, Safari/macOS included, and the bridge's fallback path.
- **A full real ascension after the fixes:** `prepare()` (backup, wrinklers, sell, egg) was tested; the `Game.Ascend()` call and reincarnation were tested only in v1.0.0.
- **Restore through the panel's buttons:** the tests call `CCA.save.restore()`, which those buttons call, with `confirm()` auto-answered.
- **Garden mutations completing** over hours of game time; only planning, keeping and clearing were tested.
- **Dualcast's gain estimate** in a real endgame combo: the test forces it with `sellSafety` near 0. In normal play it fires only when the estimate beats the rebuy loss × 1.5. Building special's building is random, so its gain is an average.
- **Stock Market**, Krumblor training and auras, season cycling, the Golden switch, FtHoF inside a combo, Sugar frenzy, Loans, permanent upgrade slots, Holobore handling, Skruuia swaps, and the covenant policy's purchase path.
- Runs longer than about 15 minutes, and background-tab behaviour.

## Known limitations

- **Clicks:** the game accepts one click per 20 ms, so about 40–50/s is the real maximum. The bot doesn't bypass this.
- **Background tabs:** browsers throttle hidden tabs. The worker heartbeat helps, but the game's own loop also slows down.
- **Models, not simulations:**
  - Golden cookies, reindeer, wrinklers and the research chain use models of the game's rules. Golden cookies are modelled conservatively: no buff stacking, and chain and storm valued as a Lucky.
  - The wrinkler factor assumes the stored cookies are eventually collected, which the bot does when it pops for purchases or before ascending.
  - The research horizon (8 h) and the wrinkler ramp horizon (4 h) are fixed choices.
  - A handful of upgrades (A crumbly egg, price discounts, drop rates) use fixed weights in `purchase.js` `STRATEGIC`.
- **Not modelled at all:** Elder frenzy from wrath cookies is counted as a wrath outcome only through the game's outcome list. Sugar lumps and minigame effects of upgrades are not valued.
- **Godzamok** uses a heuristic estimate of click income during Devastation, guarded by `sellSafety`.
- **No aura swaps during combos.**
- **Garden:** Juicy queenbeet takes days, and the Everdaisy 3+3 layout is approximated. When a plot is full of parents, a few are still cleared to make room for a mutation.
- **Stock Market** strategy is simple mean reversion with no prediction.
- **Ascension timing** uses milestone and ratio rules, not a full optimisation of run length.
- **Shiny wrinklers** are lost on ascension unless popping them is allowed. One Grandma is kept unsold in that case.
- **Backups use browser storage:** large saves times many backups can fill `localStorage`. The Backups tab shows the total; delete old ones there.
- **Third-party achievement:** registering with the mod API awards *Third-party*. It adds no data to the save.
- **Other game versions:** tested only on v2.058. Other versions log a warning; if a required API is missing, the bot refuses to start.
