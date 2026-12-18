/* core/config.js — bot settings. Stored in localStorage under its own key, never inside the game save. */
CCA.SETTINGS_KEY = 'CookieAutopilot.settings.v1';

CCA.defaults = {
  autoStart: false,           // the user must press ▶ once after installing; ▶ and ■ then remember the choice
  mode: 'hybrid',              // 'active' | 'idle' | 'hybrid'
  modules: {
    clicker: true, golden: true, purchase: true, combo: true, grimoire: true,
    pantheon: true, wrinklers: true, ascension: false, lumps: true, garden: true,
    market: false, dragon: true, seasons: true
  },
  clicker: {
    rate: 50,                  // clicks/s requested; the game itself accepts at most one click per 20 ms (50/s)
    boostDuringBuffs: true,    // jump to max rate during Click frenzy / Dragonflight / Elder frenzy / Godzamok
    autoThrottle: true,        // drop to lowRate when clicks are economically negligible
    lowRate: 4,
    uselessShare: 0.002,       // clicks worth < 0.2% of CpS (and no click buff) => throttle
    clickInIdle: false,
    quiet: true                // bot clicks skip the click sound and particles (big lag reduction, esp. Safari)
  },
  purchase: {
    reserve: 'auto',           // 'auto' | 'none' | 'lucky' | 'luckyFrenzy' | 'custom'
    customReserveMinutes: 0,
    horizonsMin: [1, 10, 60, 1440],
    allowTech: true,           // research upgrades (incl. those that advance the Grandmapocalypse)
    maxBuysPerTick: 400,       // safety cap on purchases per 300 ms tick; the real limit is the 25 ms time budget
    cheapUtilityFraction: 0.002 // buy zero-CpS upgrades costing < 0.2% of spendable bank
  },
  golden: {
    wrath: 'always',           // 'always' | 'notDuringCombo' | 'never'
    respectHolobore: true,     // don't pop golden cookies while Holobore is slotted (it would unslot him)
    reindeer: true
  },
  grimoire: {
    fthof: true,
    predict: true,             // read the game's own seeded RNG to know each Force the Hand of Fate outcome
    skipBadOutcomes: true,     // cast a cheap spell to step past a predicted backfire
    conjure: true,             // Conjure Baked Goods when magic is full and nothing better is queued
    comboMinCpsMult: 7         // only fire a Click frenzy cast when CpS buffs reach this multiplier
  },
  combo: {
    godzamok: true,
    sellSafety: 1.5,           // expected Godzamok gain must exceed repurchase loss × this
    sugarFrenzy: false,
    loans: false,
    goldenSwitchIdle: true
  },
  grandma: { policy: 'auto' }, // 'auto' | 'embrace' | 'pledge' | 'covenant'
  wrinklers: {
    popForPurchase: true,
    popBeforeAscend: true,
    allowShiny: false,
    popForSeasonDrops: true,
    skruuiaSwap: true
  },
  ascension: {
    auto: false,               // MUST be explicitly enabled: ascending resets the run
    firstPrestige: 365,
    minGainRatio: 1.0,         // later runs: ascend when pending prestige >= current prestige × ratio …
    milestoneMode: true,       // … or when the next heavenly-upgrade milestone becomes affordable
    minRunMinutes: 30,
    sellAndEgg: true,          // sell buildings and buy Chocolate egg right before ascending
    autoReincarnate: true
  },
  lumps: { harvest: true, spend: true, reserve: 0 },
  garden: { mode: 'auto', production: 'auto', spendFraction: 0.05, sacrifice: false }, // sacrifice: only shows the Sacrifice button; never automatic
  market: { buyBelow: 0.6, sellAbove: 1.25, spendFraction: 0.1, brokers: true, office: true },
  dragon: { train: true, maxSacrificeMinutes: 15, auras: true, pet: true },
  seasons: { cycle: true, maxSwitchCostFraction: 0.05, santa: true },
  ui: { collapsed: false, tab: 'status', x: null, y: null }
};

CCA.config = (function () {
  function deepMerge(base, over) {
    var out = Array.isArray(base) ? base.slice() : {};
    if (!Array.isArray(base)) for (var k in base) out[k] = base[k];
    if (!over || typeof over !== 'object') return out;
    for (var k2 in over) {
      if (!(k2 in base)) continue; // drop unknown/obsolete keys
      if (base[k2] && typeof base[k2] === 'object' && !Array.isArray(base[k2])) out[k2] = deepMerge(base[k2], over[k2]);
      else if (typeof over[k2] === typeof base[k2]) out[k2] = over[k2];
    }
    return out;
  }
  var cfg;
  try { cfg = deepMerge(CCA.defaults, JSON.parse(localStorage.getItem(CCA.SETTINGS_KEY) || '{}')); }
  catch (e) { cfg = deepMerge(CCA.defaults, {}); }
  // Migration: the old default cap of 8 purchases per tick (not a panel setting) throttled batch buying.
  if (cfg.purchase.maxBuysPerTick === 8) cfg.purchase.maxBuysPerTick = CCA.defaults.purchase.maxBuysPerTick;

  return {
    get: function () { return cfg; },
    save: function () { try { localStorage.setItem(CCA.SETTINGS_KEY, JSON.stringify(cfg)); } catch (e) {} },
    reset: function () { cfg = deepMerge(CCA.defaults, {}); this.save(); return cfg; },
    /** set('combo.godzamok', false) */
    set: function (path, value) {
      var parts = path.split('.'), o = cfg;
      for (var i = 0; i < parts.length - 1; i++) o = o[parts[i]];
      o[parts[parts.length - 1]] = value;
      this.save();
    },
    getPath: function (path) {
      var parts = path.split('.'), o = cfg;
      for (var i = 0; i < parts.length; i++) o = o[parts[i]];
      return o;
    }
  };
})();
CCA.cfg = function () { return CCA.config.get(); };
