# Modules

Every module is one file under `src/` that exposes a `tick()`.
- `core/scheduler.js` calls each `tick()` on its own period, from a 10 ms Web Worker heartbeat. Each call is wrapped in try/catch.
- Each module can be switched off under *Settings → Modules*.
- All thresholds below are settings; the names in `code` are keys in `core/config.js`.

## Core

| File | Role |
|---|---|
| `core/util.js` | Shared helpers, e.g. buff multipliers, `buyModeGuard` (makes sure a buy never sells when the store is in sell mode), and `quietLumps` (suppresses the "spend a lump?" prompt for one call). |
| `core/config.js` | Defaults, deep-merge with stored settings, `get` / `set` / `reset`. |
| `core/log.js` | 300-entry ring buffer shown in the Log tab. |
| `core/sim.js` | **What-if simulator.** It does the following: 1. Stubs `Game.Win` and clears buffs. 2. Applies a hypothetical change (n more buildings, including the tiered achievements they would unlock, or an upgrade bought). 3. Runs the game's own `Game.CalculateGains()`. 4. Restores everything. Every gain estimate in the bot comes from the game's formulas this way, not from a re-implementation. |
| `core/save.js` | Save export (download as `.txt`) and backups to `localStorage`. Uses `Game.WriteSave(1)`, which only *returns* the string. |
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
  - Δ(CpS after wrinkler drain) + click rate × Δ(cookies per click);
  - plus a *strategic value* for upgrades with no direct CpS effect, such as golden-cookie frequency and wrinkler upgrades. That value is weighted by mode.
- Ranking is by **payback = time to afford + price / gain**. Each choice is logged with the runner-up and 1 min / 10 min / 1 h / 24 h net-gain horizons.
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

**Ascension** (`engines/ascension.js`, 2 s; off by default)
- When to ascend:
  - the first ascension at prestige 365;
  - later ones when pending prestige ≥ current prestige × `minGainRatio`, or when the next heavenly-upgrade milestone becomes affordable;
  - never before `minRunMinutes`.
- Before ascending: back up the save, pop wrinklers, sell buildings, buy the Chocolate egg.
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
- Out of combos it casts FtHoF at full magic when the outcome is good.
- It steps past a predicted backfire with the cheapest spell predicted to succeed.
- It casts Conjure Baked Goods when nothing better is queued.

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
- Spends at most `garden.spendFraction` of the spendable bank.

**Stock Market** (`minigames/market.js`, 5 s; off by default)
- Mean-reversion around each good's resting value (10 + 10·id + bank level − 1):
  - **buy** below `buyBelow` × resting value once the 3-tick trend flattens;
  - **sell** above max(`sellAbove` × resting value, paid × 1.2) on a downturn.
- Hires brokers when they cost under 10% of the bank.
- Upgrades the office only when the cursor sacrifice costs under one minute of CpS.

## UI (`ui/panel.js`)

The panel has three tabs: Status, Settings and Log. It updates text in place every 500 ms, and stops key presses from leaking to the game's hotkeys while you type.
