# Testing report

**Environment:**
- The live game at orteil.dashnet.org, **v2.058**.
- An isolated browser profile with a **fresh throwaway save**, separate from anyone's real save. No real save was opened, wiped or overwritten.
- To speed things up, the test save was given cookies (`Game.Earn`) and sugar lumps (`Game.gainLumps`).
- The bot ran from a comment-stripped copy of `dist/cookie-autopilot.page.js`. Its hash was checked against the built file, and it was evaluated in the page. That is the same code the userscript's bridge injects.
- **The Tampermonkey install path itself was not exercised.**

## Verified working

| Area | What was checked | Result |
|---|---|---|
| Boot | API check, version detection, mod registration, panel, autostart | ✅ "Detected Cookie Clicker v2.058", running, 0 errors |
| Clicking | Accepted clicks (`Game.cookieClicks`) over 10 s and 16 s | ✅ 42–44/s (game cap 50/s). Idle mode → target 0 |
| Click cost | Time spent inside `Game.ClickCookie` per second at full rate | ✅ 40.7 ms/s with sound and particles → **0.22 ms/s** with silent clicks; same click rate, player prefs unchanged |
| Purchases | Decisions and explanations from 0 cookies; bulk spending with a 10-trillion bank | ✅ Sensible order (Cursors → upgrades → Grandmas …). After adding the greedy pass: 239 → 718 buildings in 20 s at about 7 ms per tick |
| Golden cookies | Forced `new Game.shimmer('golden')`; natural spawns; reindeer | ✅ Popped, outcome and buffs logged |
| Force the Hand of Fate prediction | 80 real casts compared with predictions: 40 in Christmas, 40 in Halloween (the sprite-roll path) | ✅ **80 / 80 exact**, including the backfires (clot, ruin) |
| Grimoire auto-cast | Cast at full magic with a logged reason | ✅ |
| Sugar lumps | Unlocked Grimoire, Pantheon, garden and market, then levelled Farm | ✅ |
| Pantheon | Slotted the preset (Godzamok / Mokalsium / Muridal in hybrid with Grimoire) | ✅ |
| Garden | Layout planning, planting, clearing, Fertilizer soil for a Thumbcorn breed | ✅ (see limitations) |
| Godzamok combo | Forced Frenzy + Click frenzy | ✅ Sold only when gain ≫ rebuy cost (576 T vs 8.8 T; 458 Q vs 1.18 Q); rebought to the exact previous counts |
| Wrinklers | 2 normal + 1 shiny wrinkler, `popAll` | ✅ Payout matched the formula exactly (2.2 T); **shiny left alive** and still alive afterwards |
| Santa | Levelled 7 → 10 with log | ✅ |
| Ascension (test save only) | Thresholds lowered for the test | ✅ Backup written, 7 heavenly upgrades bought parents-first, `ascensionMode` 0 (no Born Again), reincarnated, strategy reset. Settings restored after |
| Save safety | `localStorage.CookieClickerGame` before and after a backup | ✅ Byte-identical; bot keys separate |
| Error isolation | Injected an engine that throws | ✅ Paused that engine for 60 s after 5 failures; the others kept running; no open simulation left behind |
| Stop | 3 s after ■ | ✅ 0 clicks, 0 purchases |

## Not verified (built, but not exercised in testing)

- **Stock Market** (off by default): no trades, brokers or office upgrades were observed.
- **Krumblor** training, aura choice and petting: the test run never bought the crumbly egg.
- **Season cycling** and the **Golden switch**: Season switcher and Golden switch were not owned in the test save.
- **FtHoF cast inside a combo** (Click frenzy on a ×7 stack), Sugar frenzy and Loans.
- **Garden mutations completing**: they need hours of game time. Only planning and planting were observed.
- **Permanent upgrade slots**: no slot was bought in the test ascension.
- Holobore handling, Skruuia swaps, Elder Pledge / Covenant policies.
- Runs longer than about 15 minutes, and background-tab behaviour.
- Installing through Tampermonkey, Violentmonkey or Userscripts, and the bridge's fallback path.

## Known limitations

- **Clicks:** the game accepts one click per 20 ms, so about 40–50/s is the real maximum. The bot doesn't bypass this.
- **Background tabs:** browsers throttle hidden tabs. The worker heartbeat helps, but the game's own loop also slows down.
- **Strategic values are estimates:** for upgrades with no direct CpS effect (golden-cookie frequency, wrinkler upgrades), the weights in `purchase.js` `STRATEGIC` are estimates, not simulations.
- **Godzamok** uses a heuristic estimate of click income during Devastation, guarded by `sellSafety`.
- **No aura swaps during combos:** the dragon module never swaps auras mid-combo (for example to Dragonflight), because each swap costs a building and the timing is fragile.
- **Garden:**
  - When the plot grows (Farm level-up), the layout is recomputed and some young plants may be removed.
  - Special cases are not handled: Juicy queenbeet takes days, and the Everdaisy 3+3 layout is approximated.
- **Stock Market** strategy is simple mean reversion with no prediction.
- **Ascension timing** uses milestone and ratio rules, not a full optimisation of run length.
- **Shiny wrinklers** are lost on ascension unless popping them is allowed. The bot will not pop them on its own.
- **Third-party achievement:** registering with the mod API awards *Third-party*. It adds no data to the save.
- **Other game versions:** tested only on v2.058. Other versions log a warning; if a required API is missing, the bot refuses to start.
