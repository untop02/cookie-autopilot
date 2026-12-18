# Modules

Every module is one file under `src/` that exposes a `tick()`.
- `core/scheduler.js` calls each `tick()` on its own period, from a 10 ms Web Worker heartbeat. Each call is wrapped in try/catch.
- Each module can be switched off under *Settings → Modules*.
- All thresholds below are settings; the names in `code` are keys in `core/config.js`.

## Core

| File | Role |
|---|---|
| `core/util.js` | Shared helpers, e.g. buff multipliers, `buyModeGuard` (makes sure a buy never sells when the store is in sell mode), and `quietLumps` (suppresses the "spend a lump?" prompt for one call). |
| `core/config.js` | Defaults, deep-merge with stored settings, `get` / `set` / `reset`. `autoStart` defaults to `false`, so a fresh install loads stopped. `garden.sacrifice` defaults to `false`. |
| `core/log.js` | 300-entry ring buffer shown in the Log tab. |
| `core/sim.js` | **What-if simulator.** It does the following: 1. Stubs `Game.Win` and clears buffs. 2. Applies a hypothetical change (n more buildings, including the tiered achievements they would unlock, or an upgrade bought). 3. Runs the game's own `Game.CalculateGains()`. 4. Restores everything. Every gain estimate in the bot comes from the game's formulas this way, not from a re-implementation. |
| `core/save.js` | Save export (download as `.txt`) and a backup history in `localStorage`. Uses `Game.WriteSave(1)`, which only *returns* the string. Each backup has its own timestamped key (`CookieAutopilot.backup.<kind>.<ISO>`, plus a `~n` suffix for same-millisecond backups) and is never overwritten. The index is `CookieAutopilot.backups.v1`. `validate()` checks that the backup decodes as a v2 save. `restore(key)` asks for confirmation, validates, writes a *pre-restore* backup, stops the bot, imports with `Game.ImportSaveCode`, and rolls back if the import fails. `remove(key)` asks first. Nothing is restored or deleted automatically. |
| `core/scheduler.js` | Start / pause / stop, per-engine periods, error isolation, UI refresh. |
| `core/boot.js` | Waits for `Game.ready`, checks the API, registers the mod hooks, builds the panel. |

## Engines

**Clicker** (`engines/clicker.js`, every heartbeat)
- Calls `Game.ClickCookie()`. The target rate is recomputed every 250 ms:
  - 50/s while any click buff or combo is active;
  - the configured rate normally;
  - `lowRate` when clicking earns less than 0.2% of CpS;
  - 0 in idle mode.
- The game rejects clicks less than 20 ms apart, so 50/s is the real ceiling. Measured in testing: about 42–44 accepted clicks/s.
- **Silent clicks** (`clicker.quiet`, on by default): bot clicks skip the click sound and the three particles the game draws per click. Those effects cost about 1 ms per click, which is 40+ ms of every second at full rate, and more in Safari, which reloads the sound file on every play. Your sound and particle settings are put back within the same call, so your own clicks still look and sound normal.
- **Idle mode:** no clicking, except during click buffs (Click frenzy, Dragonflight, Elder frenzy with Godzamok), when clicks are worth hundreds of times more. Turn on *Click in idle mode* to click all the time.

**Golden cookies** (`engines/golden.js`, 100 ms)
- Pops golden cookies, cookie-storm drops and reindeer.
- Wrath cookies follow `golden.wrath`.
- Does not pop while Holobore is slotted (outside active mode), since that would unslot him.
- Logs every outcome and buff change.

**Purchases** (`engines/purchase.js`, 300 ms)
- For every building at 1, 10, 100 and max-affordable, and for every store upgrade, the simulator measures the gain:
  - the change in **realised income**, measured with the candidate applied: CpS × the *wrinkler factor* + click rate × cookies per click + *golden-cookie* and *reindeer* income (models below);
  - plus, for Bingo center and each research upgrade, the *research option value* of what it unlocks;
  - plus a *strategic value* for the few upgrades no model covers (A crumbly egg, price discounts, drop rates).
- **Coverage audit:** every non-heavenly upgrade in the game was run through the simulator. 640 of 678 change CpS or clicks directly. Each of the other 38 is either handled explicitly (a model above, a strategic value, a module) or documented as worthless to the bot: Weighted sleighs (the bot pops reindeer at once), and Fern tea and Fortune #102 (offline production only). The `audit` regression test fails if a new upgrade appears that the bot can't value.
- **Wrinkler factor:** with n wrinklers attached, the bank gets CpS × (1 − c), where c = min(1, n/20) (× wrinklerEat, × Dragon Guts). Each wrinkler also stores c × CpS and pays it back × its pop multiplier. Realised production is CpS × (1 − c + popMult × n × c), about 6× with 10 wrinklers, and the bot collects it when it pops them for purchases or before ascending.
  - New wrinklers spawn only while the elder wrath is > 0: each empty slot has chance 0.00001 × wrath per frame (× Unholy bait, Skruuia, wrinklerSpawn effects). The factor is averaged over 4 hours as the slots fill.
  - The wrath used is the one the grandma policy leads to: under *embrace*, One mind / Communal brainsweep / Elder Pact raise it, so One mind is valued with the wrinklers it brings. Under *pledge* or *covenant* they add none.
  - Checked against the game: with 10 wrinklers attached, realised income was 255.5 M/s against 255.7 M/s predicted.
- **Research chain:** Bingo center starts the research chain, and each research upgrade starts the next (30 min each, 3 min with Persistent memory).
  - A chain upgrade is also credited, for each later item j, with max(0, gain_j × (8 h − t_j) − price_j) / 8 h, where t_j is that item's research delay. gain_j is measured with every earlier item bought.
  - The setting *Buy research* (default on) controls this.
  - **One mind** asks for confirmation in a game prompt. The bot buys it with the game's bypass, logging that the grandma policy and the *Buy research* setting are the confirmation. Without the bypass, `buy()` only reopens the prompt on every tick.
- **Reindeer** (Christmas only, when reindeer are popped): each pays max(25, 60 s of CpS), ×2 with Ho ho ho-flavored frosting, on a 3–6 min timer that Reindeer baking grounds halves.
- **Shimmering veil:** +50% CpS, but it breaks when the big cookie, a golden cookie or a reindeer is clicked.
  - In idle mode (without idle clicking), turning it on is a purchase candidate, valued by the simulator against the golden-cookie and reindeer income it gives up.
  - While it is on, the bot pops no golden cookies or reindeer and doesn't click.
  - In other modes clicking would break it, so the bot doesn't buy it.
- **Golden switch:** while it is on, no golden cookies spawn, so golden-cookie income is zero.
- **Milk:** besides the per-building "own N" achievements, the simulator credits the achievements for total buildings, upgrades owned and the lowest building count (Builder …, Enhancer …, Centennial …), which add milk for kitten upgrades.
- **Golden cookie model** (`gcIncome`): expected golden-cookie income in cookies/s, from the game's own rules.
  - *Interval:* the game's spawn timer (`shimmerTypes.golden.getMinTime/getMaxTime`, so every frequency upgrade, aura and god is included) and its per-frame spawn chance ((t − min)/(max − min))^5. That works out to 7.44 min with no upgrades, 3.87 min with Lucky day and 2.02 min with Serendipity too, matching a Monte Carlo of the game's loop.
  - *Outcomes:* the game's outcome list, each equally likely: Frenzy, Lucky, Click frenzy, building special, chain/storm and the dragon-aura outcomes. When the Grandmapocalypse is on, wrath cookies at the game's odds (clot, ruin, blood frenzy …).
  - *Values:*
    - Frenzy: 6 × CpS × 77 s;
    - Lucky: min(15% of bank, 900 s of CpS), with the bank at least the reserve;
    - Click frenzy: 776 × click income × 13 s;
    - building special: (amount/10) × CpS × 30 s;
    - durations × the game's effect-duration multiplier (Get lucky …), payouts × its gain multiplier (Dragon fang …).

    Chain and storm count as one Lucky each, and stacked buffs (Frenzy × Click frenzy) are not counted, so the model is on the low side.
  - The result is scaled by the mode's golden-cookie weight: active 1, hybrid 0.7, idle 0.2 (0 with Asceticism).
  - Buff payouts (Frenzy and the others) use realised production, so they include what wrinklers store. Lucky and Ruin use the game's own CpS cap.
- Ranking is by **payback = time to afford + price / gain**. Each choice is logged with the runner-up and 1 min / 10 min / 1 h / 24 h net-gain horizons.
- **Prices are what the game will actually charge:**
  - Live state: every price goes through `Game.modifyBuildingPrice` / `getPrice()` at evaluation time, so Everything must go, Crafty pixies, Nasty goblins and Haggler's luck/misery are included.
  - Building prices are summed per unit with `ceil` on each unit, exactly as `Building.buy(n)` charges. The game's own `getSumPrice(n)` rounds once for the whole batch, so it under-reports bulk buys by up to n cookies.
  - Gains still come from the simulator with temporary buffs cleared (unbuffed production), and the simulator restores every buff afterwards.
- Between full evaluations a greedy pass buys single buildings at their live prices. It stops where an upgrade would pay back sooner.
- **Bank reserve** (`auto`):
  - none until *Lucky day*;
  - then 6000 × CpS, the bank that maximises a Lucky payout;
  - in active mode with *Get lucky*, 42000 × CpS (Lucky during Frenzy);
  - plus a Lucky reserve when the next Force the Hand of Fate is predicted to be Lucky.
- Never buys switches, pledges, the Chocolate egg, season biscuits or selectors, because other modules own those.

**Combos** (`engines/combo.js`, 150 ms)
- A combo window is open while click buffs reach ×10 or more, CpS buffs reach ×14 or more, or Devastation is active. Inside it:
  - **Force the Hand of Fate:** cast when the predicted outcome stacks. Click frenzy is cast onto ≥ ×7 CpS buffs with ≥ 6 s left; Building special and Frenzy are also used.
    - If the next outcome doesn't stack but the one after does, and both the skip and the cast fit in the magic available, the bot first casts the cheapest harmless spell to advance the count.
    - **Dualcast:** after a combo cast, if the next predicted outcome also stacks, the bot sells Wizard towers until FtHoF costs no more than the magic left, casts again, and the purchase engine buys the towers back. It does this only when the estimated gain exceeds (rebuy price − sale refund) × `sellSafety`. Setting: *Dualcast in combos*.
  - **Godzamok:** sells the cheapest-to-rebuy buildings only when the extra click income over the Devastation buff exceeds rebuy cost × `sellSafety` (1.5). The purchase engine rebuys them to the exact previous counts.
  - Sugar frenzy and Loan 1 (Stock Market) are opt-in.

**Wrinklers / Grandmapocalypse** (`engines/wrinklers.js`, 2 s)
- Grandma policy:
  - *auto* = embrace, because wrinklers pay 1.1× or more of what they eat;
  - *pledge* and *covenant* are also available.
- Pops wrinklers when:
  - the best purchase is more than 10 minutes away and their payout covers it;
  - Halloween or Easter drops are still missing;
  - before an ascension.
- Shiny wrinklers are excluded unless `wrinklers.allowShiny` is on.
  - While a protected shiny lives, the pledge and covenant policies don't buy Elder Pledge or Covenant: both call `Game.CollectWrinklers()`, which pops every wrinkler.
  - The dragon never sacrifices the last Grandma, either for training or for an aura swap.
- **Synchronous payout (`pop`):** the game pays a wrinkler only inside `Game.UpdateWrinklers()`, at its death check. `pop()` sets the target wrinklers' hp below the threshold and calls `Game.UpdateWrinklers()` once, so the game's own code applies the multipliers, drops and `Game.Earn` immediately. It then checks:
  - every target is dead (`phase 0`, `sucked 0`), so the next game frame cannot pay them again;
  - `Game.cookiesEarned` rose by the expected amount (Σ sucked × multiplier, plus at most one frame of feeding), within floating-point tolerance.

  It returns `{n, expected, gained, ok}`.

**Ascension** (`engines/ascension.js`, 2 s; off by default)
- When to ascend:
  - the first ascension at prestige 365;
  - later ones when pending prestige ≥ current prestige × `minGainRatio`, or when the next heavenly-upgrade milestone becomes affordable;
  - never before `minRunMinutes`.
- Before ascending (`prepare()`), each step checked and in this order:
  1. back up the save;
  2. pop wrinklers and verify the payout;
  3. sell buildings, keeping one Grandma while any wrinkler lives;
  4. buy the Chocolate egg and verify it paid 5% of a bank that already includes the wrinkler cookies.

  If any check fails, the ascension is aborted before the next step and held off for 10 minutes.
- In heaven:
  - buys heavenly upgrades one milestone group at a time, parents first, and finishes a group before starting the next. The groups run: Legacy, Heavenly cookies, the dragon, the boxes, Heavenly luck, slot I and Heralds; then Season switcher, Golden switch and Starter kit; then the Twin Gates and angels with Kitten angels; then Lucky digit and the slot II group; then the Synergies and demons; then the Unshackled, Star and wrinkler group; then sugar upgrades and Aura gloves; then Fortune cookies and Pet the dragon. Leftover chips go to anything costing under 5% of them;
  - fills empty permanent upgrade slots with the most expensive upgrades owned in the past run, kittens first;
  - forces `ascensionMode = 0` (never Born Again);
  - reincarnates.

**Sugar lumps** (`engines/lumps.js`, 5 s)
- Harvests only when ripe, never an unripe click.
- Spends in this order:
  1. unlock the minigames (Wizard tower, Temple, Farm, Bank);
  2. Farm to level 9 for the 6×6 garden;
  3. Cursor up to 10 or 20 with Aura gloves (not in idle);
  4. otherwise the building whose +1% gives the most CpS per lump.
- Respects `lumps.reserve`, raised to 100 when *Sugar baking* is owned.

**Krumblor** (`engines/dragon.js`, 5 s)
- Trains the dragon when the cost is under 10% of the spendable bank (levels 1–4), or when the buildings sacrificed rebuy within `maxSacrificeMinutes` of CpS.
- Simulates every reachable aura pair with the CpS simulator plus golden-cookie weights. It switches only for a >1% gain, at most once every 10 minutes (each switch sacrifices one building).
- Pets the dragon for its drops.

**Seasons** (`engines/seasons.js`, 5 s)
- Levels Santa to 14.
- Cycles Christmas → Halloween → Easter → Valentine's while their drops are incomplete, if the switch costs under 5% of the bank.
- Golden switch on in idle mode, off otherwise.

## Minigames

**Grimoire** (`minigames/grimoire.js`, 1 s)
- **Outcome prediction:** `castSpell` seeds the RNG with `Game.seed + '/' + spellsCastTotal`. The bot replays exactly the rolls the game makes:
  - the fail roll;
  - the season sprite roll (Valentine's, April Fools, Easter, Halloween);
  - the shimmer's x/y position rolls;
  - the choice rolls.

  So it knows what the next two Force the Hand of Fate casts will produce.
- Out of combos it casts FtHoF at full magic when the outcome is good. Click frenzy is held for a combo in active and hybrid modes.
- **Spell-order (seed) manipulation**, following the Cookie Clicker wiki's Grimoire page:
  - **Shared backfires:** the backfire roll is the first draw at each spell count, so a backfire at a count hits every spell cast there. Only FtHoF differs, by +15% per golden cookie on screen.
    - Before this version, the bot looked for a cheap spell that would *succeed* at a backfire count. None ever does, so FtHoF stalled for good with full magic.
    - Now, when the next FtHoF backfires or is a Blab, the bot advances the count with the cheapest acceptable spell. If the backfire comes only from golden cookies on screen, it waits for them to be popped instead.
  - **Gambler's Fever Dream (GFD)** is predicted fully. It has no backfire roll; its first draw picks a spell from those costing at most twice (magic − GFD cost). That spell is cast one second later at half cost, with backfire chance max(own, 50%), at the next count, and refunds the GFD if it has no effect.
    - Because the pick depends on current magic, the bot checks every second as magic refills. It casts a GFD as soon as the pick is free (no effect, refunded) or good.
    - A good pick includes a successful FtHoF. That cookie has the same outcome as the next standalone FtHoF (the wiki's "scrying"), so it's an extra copy.
    - At full magic, the bot takes the cheapest acceptable skip. That may be a GFD, or a Haggler's Charm / Crafty Pixies whose backfire only raises prices 2% for an hour.
    - Picks that could hurt are never taken: Conjure Baked Goods, Stretch Time, Spontaneous Edifice or Diminish Ineptitude backfires, and Resurrect Abomination backfires, which could pop a shiny wrinkler.
  - **Forced wrath cookies:** a FtHoF backfire's wrath cookie has a known outcome. Clot and Ruin are left alone; the wiki notes clicking a wrath cookie is optional.
- It casts Conjure Baked Goods when FtHoF isn't available yet. A predicted Conjure backfire is skipped the same way.
- **Not used:**
  - Save/reload tricks such as "GFD skip": the bot never reloads the save.
  - The season-switch reroll: it costs cookies and fights the seasons module.
  - Sugar-lump magic refills for quad- and hexcasting: lumps go to building levels.
  - Tuning the Wizard tower count to the wiki's most efficient max magic (38): towers also produce CpS, so the purchase engine decides their count.

**Pantheon** (`minigames/pantheon.js`, 5 s)
- Presets:
  - active: Godzamok / Mokalsium / Muridal;
  - idle before prestige 365: Holobore / Jeremy / Mokalsium;
  - idle after 365: Mokalsium / Holobore / Jeremy;
  - hybrid: the active set when the Combos module is on and the Grimoire is unlocked, otherwise the idle set.
- Always keeps one worship swap spare, never changes gods during a combo, and waits at least 60 s between changes.

**Garden** (`minigames/garden.js`, 3 s)
- **Unlock mode:** walks a recipe table (Thumbcorn → Cronerice → Gildmillet → Clover → … → Queenbeet, Duketater, Everdaisy, Juicy queenbeet).
  - It plans a parent layout that maximises empty tiles with the right neighbours: brute force on small plots, period-3 strip patterns on large ones, sparse layouts for "exactly one neighbour" recipes, and 3×3 rings for Juicy queenbeet.
  - It staggers planting so both parents mature together.
  - It harvests each new plant once mature, which unlocks its seed.
  - It grows Meddleweed when spores are still missing.
  - Soil: Wood chips or Fertilizer while breeding.
- **Production mode:** Golden clover / Clover / Baker's wheat by mode, on Clay soil.
- **Keeps useful plants:** young parent plants that are already in the ground count as part of the layout, so they aren't uprooted when the layout is recomputed (a new recipe, or a Farm level-up growing the plot). A layout change needs a clear score gain (hysteresis).
  - If the plot is so full of parents that no layout leaves room for a mutation, it picks the layout that clears the **fewest** parents (`clearParents`) instead of clearing the plot.
- **Sacrifice** (`M.convert`, +10 lumps, re-locks every seed but Baker's wheat): only from the *Sacrifice garden…* button, only with all 34 seeds unlocked, only with `garden.sacrifice` on, and only after a confirmation that explains the seed reset. A backup is made first. Never automatic.
- Spends at most `garden.spendFraction` of the spendable bank.

**Stock Market** (`minigames/market.js`, 5 s; off by default)
- Mean-reversion around each good's resting value (10 + 10·id + bank level − 1):
  - **buy** below `buyBelow` × resting value once the 3-tick trend flattens;
  - **sell** above max(`sellAbove` × resting value, paid × 1.2) on a downturn.
- Hires brokers when they cost under 10% of the bank.
- Upgrades the office only when the cursor sacrifice costs under one minute of CpS.

## UI (`ui/panel.js`)

The panel has four tabs: Status, Settings, Backups (history, Restore…, Download, Delete…) and Log. It updates text in place every 500 ms, and stops key presses from leaking to the game's hotkeys while you type.
