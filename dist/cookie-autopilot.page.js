(function CookieAutopilotPage(){
'use strict';
if (window.CCA && window.CCA.core) { console.warn('[CookieAutopilot] already loaded'); return; }
/* ===== core/util.js ===== */
/* core/util.js — shared helpers. Runs in the page context (see bridge). */
var CCA = window.CCA = window.CCA || {};
CCA.VERSION = '1.0.0';
CCA.TESTED_GAME_VERSION = 2.058;

CCA.util = {
  now: function () { return Date.now(); },

  fmt: function (n) {
    if (!isFinite(n)) return String(n);
    try { return Beautify(n, Math.abs(n) < 100 ? 1 : 0); } catch (e) { return String(Math.round(n)); }
  },

  fmtTime: function (sec) {
    if (!isFinite(sec)) return '∞';
    if (sec < 0) sec = 0;
    if (sec < 60) return sec.toFixed(sec < 10 ? 1 : 0) + 's';
    if (sec < 3600) return (sec / 60).toFixed(1) + 'm';
    if (sec < 86400) return (sec / 3600).toFixed(1) + 'h';
    if (sec < 86400 * 365) return (sec / 86400).toFixed(1) + 'd';
    return (sec / 86400 / 365).toFixed(1) + 'y';
  },

  clamp: function (x, a, b) { return Math.max(a, Math.min(b, x)); },

  /** Product of all active buff multipliers (CpS and click). */
  buffMults: function () {
    var cps = 1, click = 1;
    for (var k in Game.buffs) {
      var b = Game.buffs[k];
      if (typeof b.multCpS !== 'undefined') cps *= b.multCpS;
      if (typeof b.multClick !== 'undefined') click *= b.multClick;
    }
    return { cps: cps, click: click };
  },

  /** Seconds left on a buff by display name ('Frenzy', 'Click frenzy', ...). */
  buffLeft: function (name) {
    var b = Game.buffs[name];
    return b ? b.time / Game.fps : 0;
  },

  /** Remaining seconds of the shortest buff that multiplies clicks by >= minMult. */
  clickBuffLeft: function (minMult) {
    var best = 0;
    for (var k in Game.buffs) {
      var b = Game.buffs[k];
      if (typeof b.multClick !== 'undefined' && b.multClick >= (minMult || 2)) best = Math.max(best, b.time / Game.fps);
    }
    return best;
  },

  minigame: function (buildingName) {
    var o = Game.Objects[buildingName];
    return (o && o.minigameLoaded && o.minigame) ? o.minigame : null;
  },

  /** Run fn with the "ask before spending lumps" prompt disabled, then restore the player's preference. */
  quietLumps: function (fn) {
    var p = Game.prefs.askLumps;
    Game.prefs.askLumps = 0;
    try { return fn(); } finally { Game.prefs.askLumps = p; }
  },

  /** Run fn with the store in "buy" mode so Object.buy() never sells, then restore. */
  buyModeGuard: function (fn) {
    var m = Game.buyMode, b = Game.buyBulk;
    Game.buyMode = 1;
    try { return fn(); } finally { Game.buyMode = m; Game.buyBulk = b; }
  },

  /** True while the game is in a state where automation must not act. */
  gameBusy: function () {
    return !Game.ready || Game.OnAscend || Game.AscendTimer > 0 || Game.ReincarnateTimer > 0 || Game.T < 3;
  },

  /** Unbuffed CpS net of wrinkler consumption (what you actually bank per second without buffs). */
  baseCps: function () {
    return Math.max(Game.unbuffedCps * (1 - Game.cpsSucked), 1e-9);
  },

  godLevel: function (key) {
    if (!Game.hasGod) return 0;
    return Game.hasGod(key) || 0;
  },

  sumPriceToRebuy: function (me, n) {
    // cost to buy back n buildings after selling them (price of the n highest-numbered copies)
    var price = 0;
    for (var i = Math.max(0, me.amount - n); i < me.amount; i++) price += me.basePrice * Math.pow(Game.priceIncrease, Math.max(0, i - me.free));
    return Math.ceil(Game.modifyBuildingPrice(me, price));
  }
};

/* ===== core/config.js ===== */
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
    maxBuysPerTick: 8,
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
    skipBadOutcomes: true,     // cast a cheap spell to step past a predicted backfire or Blab
    gfd: true,                 // use Gambler's Fever Dream for skips when its predicted pick is harmless
    dualcast: true,            // in combos, sell Wizard towers for a second FtHoF when it pays for the rebuy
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

/* ===== core/log.js ===== */
/* core/log.js — activity log (ring buffer) shown in the panel. */
CCA.logBuf = [];
CCA.logVersion = 0;
CCA.log = function (module, msg, level) {
  var e = { t: Date.now(), m: module, s: msg, l: level || 'info' };
  CCA.logBuf.push(e);
  if (CCA.logBuf.length > 300) CCA.logBuf.shift();
  CCA.logVersion++;
  if (level === 'error') console.error('[CookieAutopilot/' + module + ']', msg);
  else if (CCA.debug) console.log('[CookieAutopilot/' + module + ']', msg);
};

/* ===== core/sim.js ===== */
/* core/sim.js — exact what-if CpS evaluation using the game's own Game.CalculateGains().
 *
 * Inside a session we:
 *   - stub Game.Win so hypothetical CpS can't award real achievements,
 *   - remove buffs so every comparison is on unbuffed (permanent) production,
 *   - apply a hypothetical change, call CalculateGains, read cookiesPs / computedMouseCps, undo.
 * end() restores everything and recalculates the real state. All of this is synchronous, so
 * the game loop never observes the intermediate states.
 */
CCA.sim = (function () {
  var ctx = null;

  function begin() {
    if (ctx) throw new Error('sim session already open');
    ctx = {
      win: Game.Win,
      buffs: Game.buffs,
      highest: Game.cookiesPsRawHighest,
      recalc: Game.recalculateGains,
      achOwned: Game.AchievementsOwned,
      upOwned: Game.UpgradesOwned,
      bOwned: Game.BuildingsOwned
    };
    Game.Win = function () {};
    Game.buffs = {};
  }

  function measure() {
    Game.CalculateGains();
    return { cps: Game.cookiesPs, click: Game.computedMouseCps, sucked: Game.cpsSucked };
  }

  function end() {
    if (!ctx) return;
    var c = ctx;
    ctx = null;
    Game.Win = c.win;
    Game.buffs = c.buffs;
    Game.AchievementsOwned = c.achOwned;
    Game.UpgradesOwned = c.upOwned;
    Game.BuildingsOwned = c.bOwned;
    Game.CalculateGains();
    Game.cookiesPsRawHighest = Math.max(c.highest, Game.cookiesPsRaw || 0);
    Game.recalculateGains = c.recalc;
  }

  /** Number of not-yet-won "Have N <building>" achievements crossed by going from a to b. */
  function newTieredAchievs(me, a, b) {
    var n = 0;
    for (var t in me.tieredAchievs) {
      var ach = me.tieredAchievs[t];
      if (!ach || ach.won) continue;
      var thr = Game.Tiers[t] && Game.Tiers[t].achievUnlock;
      if (thr && a < thr && b >= thr) n++;
    }
    return n;
  }

  // v2.058 achievements for total buildings, upgrades owned and the lowest building count (milk → kittens).
  var COUNT_ACHIEVS = {
    buildings: [[100, 'Builder'], [500, 'Architect'], [1000, 'Engineer'], [2500, 'Lord of Constructs'], [5000, 'Grand design'], [7500, 'Ecumenopolis'], [10000, 'Myriad']],
    upgrades: [[20, 'Enhancer'], [50, 'Augmenter'], [100, 'Upgrader'], [200, 'Lord of Progress'], [300, 'The full picture'], [400, 'When there\'s nothing left to add'],
      [500, 'Kaizen'], [600, 'Beyond quality'], [700, 'Oft we mar what\'s well']],
    both: [[4000, 300, 'Polymath'], [8000, 400, 'Renaissance baker']],
    min: [[1, 'One with everything'], [100, 'Centennial'], [150, 'Centennial and a half'], [200, 'Bicentennial'], [250, 'Bicentennial and a half'],
      [300, 'Tricentennial'], [350, 'Tricentennial and a half'], [400, 'Quadricentennial'], [450, 'Quadricentennial and a half'],
      [500, 'Quincentennial'], [550, 'Quincentennial and a half'], [600, 'Sexcentennial'], [650, 'Sexcentennial and a half'], [700, 'Septcentennial']]
  };
  function unwon(name) { var a = Game.Achievements[name]; return a && !a.won; }
  /** Number of not-yet-won count achievements whose condition holds in the current (simulated) state. */
  function countAchievsMet() {
    var b = 0, mn = Infinity, up = Game.UpgradesOwned, n = 0;
    for (var k in Game.Objects) { b += Game.Objects[k].amount; mn = Math.min(mn, Game.Objects[k].amount); }
    COUNT_ACHIEVS.buildings.forEach(function (a) { if (b >= a[0] && unwon(a[1])) n++; });
    COUNT_ACHIEVS.upgrades.forEach(function (a) { if (up >= a[0] && unwon(a[1])) n++; });
    COUNT_ACHIEVS.both.forEach(function (a) { if (b >= a[0] && up >= a[1] && unwon(a[2])) n++; });
    COUNT_ACHIEVS.min.forEach(function (a) { if (mn >= a[0] && unwon(a[1])) n++; });
    return n;
  }

  function withBuildings(me, n, fn) {
    var ach = newTieredAchievs(me, me.amount, me.amount + n), c0 = countAchievsMet();
    me.amount += n; Game.BuildingsOwned += n;
    ach += countAchievsMet() - c0;
    Game.AchievementsOwned += ach;
    try { return fn(); } finally { me.amount -= n; Game.BuildingsOwned -= n; Game.AchievementsOwned -= ach; }
  }

  function withUpgrade(u, fn) {
    var prev = u.bought, c0 = countAchievsMet();
    u.bought = 1;
    var counts = Game.CountsAsUpgradeOwned(u.pool);
    if (counts) Game.UpgradesOwned++;
    var ach = countAchievsMet() - c0;
    Game.AchievementsOwned += ach;
    try { return fn(); } finally { u.bought = prev; if (counts) Game.UpgradesOwned--; Game.AchievementsOwned -= ach; }
  }

  return {
    begin: begin, end: end, measure: measure,
    withBuildings: withBuildings, withUpgrade: withUpgrade,
    newTieredAchievs: newTieredAchievs, countAchievsMet: countAchievsMet,
    /** Convenience: run fn(api) inside a session, always closing it. */
    run: function (fn) {
      begin();
      try { return fn({ measure: measure, withBuildings: withBuildings, withUpgrade: withUpgrade }); }
      finally { end(); }
    },
    isOpen: function () { return !!ctx; }
  };
})();

/* ===== core/save.js ===== */
/* core/save.js — save backups, export and (explicitly confirmed) restore.
 *
 * Reading: Game.WriteSave(1) only *returns* the export string (main.js: "type 1 = return string only"); it does
 * not write localStorage, so the game's own autosave schedule is untouched.
 * Backups: every backup gets its own timestamped localStorage key and is never overwritten. An index key lists
 * them for the Backups tab. Nothing is ever deleted automatically and nothing is sent over the network.
 * Restoring: only from the Backups tab, after a confirm() dialog. The string is validated first, the current
 * state is backed up first, and the load goes through the game's own Game.ImportSaveCode() (the same code path
 * as Options → Import save). Nothing is ever restored automatically.
 */
CCA.save = (function () {
  var PREFIX = 'CookieAutopilot.backup.';
  var INDEX = 'CookieAutopilot.backups.v1';
  var KINDS = { manual: 'Manual', ascension: 'Before ascension', 'pre-restore': 'Before a restore', sacrifice: 'Before garden sacrifice', legacy: 'Older backup' };

  function readIndex() {
    try { var a = JSON.parse(localStorage.getItem(INDEX) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeIndex(a) { localStorage.setItem(INDEX, JSON.stringify(a)); }

  /** Decode an export string the way Game.LoadSave does, without loading it. */
  function validate(str) {
    if (typeof str !== 'string' || str.length < 20) return { ok: false, why: 'empty or too short' };
    var dec;
    try {
      var raw = unescape(str);
      if (raw.split('|')[0].length < 1) return { ok: false, why: 'not a Cookie Clicker save' };
      dec = b64_to_utf8(raw.split('!END!')[0]);
    } catch (e) { return { ok: false, why: 'not decodable (' + e.message + ')' }; }
    if (!dec) return { ok: false, why: 'decodes to nothing' };
    var parts = dec.split('|');
    var ver = parseFloat(parts[0]);
    if (!isFinite(ver) || ver < 1) return { ok: false, why: 'no game version in the save' };
    if (ver > Game.version + 1e-6) return { ok: false, why: 'made by a newer game version (' + ver + ')' };
    if (parts.length < 10) return { ok: false, why: 'truncated (' + parts.length + ' sections)' };
    var bakery = (parts[3] || '').split(';')[0] || '';
    return { ok: true, version: ver, bakery: bakery, sections: parts.length };
  }

  /** Pick up backups written by version 1.0.0 (fixed keys, no index), without renaming or deleting them. */
  function migrateLegacy() {
    var idx = readIndex(), known = {};
    idx.forEach(function (e) { known[e.key] = 1; });
    var added = false;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!k || k.indexOf(PREFIX) !== 0 || known[k]) continue;
      try {
        var o = JSON.parse(localStorage.getItem(k));
        if (!o || typeof o.save !== 'string') continue;
        idx.push({ key: k, t: o.t || 0, kind: o.kind || 'legacy', note: o.note || k.slice(PREFIX.length), gv: o.v, len: o.save.length });
        added = true;
      } catch (e) { /* not ours */ }
    }
    if (added) writeIndex(idx);
  }

  function list() {
    migrateLegacy();
    return readIndex().filter(function (e) { return localStorage.getItem(e.key) !== null; })
      .sort(function (a, b) { return b.t - a.t; });
  }

  function read(key) {
    try { var o = JSON.parse(localStorage.getItem(key)); return o && typeof o.save === 'string' ? o : null; } catch (e) { return null; }
  }

  /** Write a new backup. Returns its key, or null on failure (e.g. storage full). Never overwrites. */
  function backup(kind, note) {
    kind = KINDS[kind] ? kind : 'manual';
    try {
      var str = Game.WriteSave(1);
      var v = validate(str);
      if (!v.ok) { CCA.log('save', 'Backup refused: the export string failed validation (' + v.why + ').', 'error'); return null; }
      var t = Date.now();
      var key = PREFIX + kind + '.' + new Date(t).toISOString().replace(/[:.]/g, '-');
      for (var n = 2; localStorage.getItem(key) !== null; n++) key = key.replace(/(~\d+)?$/, '~' + n);
      localStorage.setItem(key, JSON.stringify({ t: t, v: Game.version, kind: kind, note: note || '', save: str }));
      var back = read(key);
      if (!back || back.save !== str) { localStorage.removeItem(key); throw new Error('read-back did not match'); }
      var idx = readIndex();
      idx.push({ key: key, t: t, kind: kind, note: note || '', gv: Game.version, len: str.length, bakery: v.bakery,
        earned: Game.cookiesEarned + Game.cookiesReset, prestige: Game.prestige });
      writeIndex(idx);
      CCA.log('save', 'Backup saved (' + KINDS[kind] + (note ? ', ' + note : '') + ') → localStorage["' + key + '"].');
      return key;
    } catch (e) {
      CCA.log('save', 'Backup FAILED: ' + e.message + '. Free space by deleting old backups in the Backups tab.', 'error');
      return null;
    }
  }

  /**
   * Restore a backup. Asks for confirmation itself (window.confirm), validates, backs up the current state,
   * stops automation, then calls the game's own Game.ImportSaveCode(). Returns true on success.
   */
  function restore(key) {
    var o = read(key);
    if (!o) { alert('Cookie Autopilot: that backup could not be read.'); return false; }
    var v = validate(o.save);
    if (!v.ok) { alert('Cookie Autopilot: this backup is not a valid save (' + v.why + '). Nothing was changed.'); return false; }
    var when = new Date(o.t).toLocaleString();
    if (!window.confirm('Restore this backup?\n\n' + (KINDS[o.kind] || o.kind) + ' — ' + when + '\nBakery: ' + (v.bakery || '?') +
      ', game v' + v.version + '\n\nYour CURRENT progress will be replaced. It is backed up first, and automation is stopped.')) return false;
    var pre = backup('pre-restore', 'before restoring ' + when);
    if (!pre) { alert('Cookie Autopilot: could not back up the current state, so nothing was restored.'); return false; }
    if (CCA.core) CCA.core.stop();
    var ok = false;
    try { ok = !!Game.ImportSaveCode(o.save); } catch (e) { CCA.log('save', 'Import threw: ' + e.message, 'error'); }
    if (ok) {
      CCA.log('save', 'Restored backup from ' + when + ' via the game\'s own import. Automation is stopped; press ▶ when ready. The pre-restore state is in the Backups tab.');
      if (CCA.purchase) CCA.purchase.invalidate();
    } else {
      CCA.log('save', 'The game rejected the import. Re-importing the pre-restore backup.', 'error');
      try { Game.ImportSaveCode(read(pre).save); } catch (e) { /* reported below */ }
      alert('Cookie Autopilot: the game rejected that save. Your previous state was re-imported from the automatic pre-restore backup.');
    }
    return ok;
  }

  function remove(key) {
    var o = read(key);
    if (!window.confirm('Delete this backup permanently?\n\n' + (o ? (KINDS[o.kind] || o.kind) + ' — ' + new Date(o.t).toLocaleString() : key) + '\n\nThis cannot be undone.')) return false;
    localStorage.removeItem(key);
    writeIndex(readIndex().filter(function (e) { return e.key !== key; }));
    CCA.log('save', 'Deleted backup ' + key + '.');
    return true;
  }

  function download(key) {
    var str = key ? (read(key) || {}).save : Game.WriteSave(1);
    if (!str) return;
    var t = key ? new Date((read(key) || {}).t) : new Date();
    var name = (Game.bakeryName || 'bakery').replace(/[^\w-]+/g, '_') + '-' + t.toISOString().replace(/[:.]/g, '-') + '.txt';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([str], { type: 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    CCA.log('save', 'Exported save to ' + name + ' (local download only).');
  }

  return {
    KINDS: KINDS,
    exportString: function () { return Game.WriteSave(1); },
    validate: validate, backup: backup, list: list, read: read, restore: restore, remove: remove, download: download
  };
})();

/* ===== engines/clicker.js ===== */
/* engines/clicker.js — big-cookie clicking engine.
 *
 * Calls the game's own Game.ClickCookie(). The game rejects a click arriving < 20 ms after the
 * previous accepted one (main.js: `now-Game.lastClick<1000/50`), so 50 clicks/s is the true ceiling;
 * we never touch Game.lastClick or other click-detection state to get around it.
 * Runs on the fast heartbeat, independent from every other engine: it does O(1) work per tick.
 */
CCA.clicker = (function () {
  var last = 0, accepted = 0, windowStart = Date.now(), measured = 0, target = 0, reason = '';
  var policyAt = 0;

  /** Decide the click rate. Recomputed at most every 250 ms so the hot path stays trivial. */
  function updatePolicy(now) {
    var c = CCA.cfg().clicker, mode = CCA.cfg().mode;
    var cap = CCA.util.clamp(c.rate, 1, 50);
    var bm = CCA.util.buffMults();
    var clickBuff = bm.click > 1.5 || !!Game.buffs['Devastation'];
    if (mode === 'idle' && !c.clickInIdle && !clickBuff) { target = 0; reason = 'idle mode'; return; }
    if (CCA.purchase && CCA.purchase.veilHeld && CCA.purchase.veilHeld()) { target = 0; reason = 'keeping the Shimmering veil intact'; return; }
    if (clickBuff && c.boostDuringBuffs) { target = 50; reason = 'click buff ×' + CCA.util.fmt(bm.click) + ' — max throughput'; return; }
    if (CCA.combo && CCA.combo.state && CCA.combo.state.active) { target = 50; reason = 'combo active'; return; }
    if (c.autoThrottle) {
      var perSec = Game.computedMouseCps * cap;
      if (Game.cookiesPs > 0 && perSec < c.uselessShare * Game.cookiesPs && Game.cookieClicks > 50) {
        target = Math.min(cap, c.lowRate); reason = 'clicks ≈ ' + (100 * perSec / Game.cookiesPs).toFixed(2) + '% of CpS — throttled';
        return;
      }
    }
    target = cap; reason = 'normal';
  }

  /** One click without the click sound and the 3 particles the game spawns per click. Those effects cost
   *  ~1 ms per click (40+ ms of every second at 45 clicks/s; worse in Safari, which reloads the sound file
   *  on every play). The player's preferences are put back in the same synchronous call, so nothing is saved
   *  in a changed state and manual clicks keep their sound and particles. */
  function quietClick() {
    var p = Game.prefs.particles, n = Game.prefs.numbers, snd = Game.playCookieClickSound;
    Game.prefs.particles = 0; Game.prefs.numbers = 0; Game.playCookieClickSound = function () {};
    try { Game.ClickCookie(); }
    finally { Game.prefs.particles = p; Game.prefs.numbers = n; Game.playCookieClickSound = snd; }
  }

  return {
    tick: function (now) {
      if (now - policyAt > 250) { policyAt = now; updatePolicy(now); }
      if (target <= 0 || CCA.util.gameBusy()) return;
      var interval = 1000 / target;
      if (now - last < interval) return;
      var before = Game.lastClick;
      if (CCA.cfg().clicker.quiet) quietClick(); else Game.ClickCookie();
      last = now;
      if (Game.lastClick !== before) accepted++;
      if (now - windowStart >= 2000) { measured = accepted * 1000 / (now - windowStart); accepted = 0; windowStart = now; }
    },
    /** Accepted clicks per second actually achieved (used to value click upgrades). */
    rate: function () { return measured; },
    /** Clicks/s the purchase engine should assume when valuing click upgrades. */
    planningRate: function () {
      var cfg = CCA.cfg();
      if (!cfg.modules.clicker || (cfg.mode === 'idle' && !cfg.clicker.clickInIdle)) return 0;
      return Math.max(measured, Math.min(target, 50) * 0.8);
    },
    status: function () { return { target: target, measured: measured, reason: reason }; }
  };
})();

/* ===== engines/golden.js ===== */
/* engines/golden.js — golden/wrath cookie, cookie-storm drop and reindeer collection + buff tracking. */
CCA.golden = (function () {
  var stats = { golden: 0, wrath: 0, reindeer: 0, skipped: 0 };
  var lastBuffKeys = '';

  function inCombo() { return CCA.combo && CCA.combo.state && CCA.combo.state.active; }

  function shouldPop(s) {
    var cfg = CCA.cfg();
    if (s.forceObj && s.forceObj.type === 'cookie storm drop') return true;
    if (s.force === 'cookie storm drop') return true;
    // Holobore unslots himself the moment any golden cookie is clicked (and costs a swap).
    if (cfg.golden.respectHolobore && CCA.util.godLevel('asceticism') && cfg.mode !== 'active') return false;
    if (s.wrath) {
      // A spell-forced wrath cookie (FtHoF backfire) has a known outcome: leave Clot and Ruin alone.
      if (s.force === 'clot' || s.force === 'ruin cookies') return false;
      if (cfg.golden.wrath === 'never') return false;
      if (cfg.golden.wrath === 'notDuringCombo' && inCombo()) return false;
    }
    return true;
  }

  return {
    stats: stats,
    tick: function () {
      if (CCA.util.gameBusy()) return;
      var cfg = CCA.cfg();
      // An intact Shimmering veil (+50% CpS) breaks when any golden cookie or reindeer is clicked; in idle
      // mode the bot keeps it (see purchase.veilHeld).
      if (CCA.purchase && CCA.purchase.veilHeld && CCA.purchase.veilHeld()) return;
      for (var i = 0; i < Game.shimmers.length; i++) {
        var s = Game.shimmers[i];
        if (s.popped) continue;
        if (s.type === 'reindeer') {
          if (cfg.golden.reindeer) { s.pop(); stats.reindeer++; CCA.log('golden', 'Popped a reindeer.'); }
          continue;
        }
        if (s.type !== 'golden') continue;
        if (!shouldPop(s)) { if (!s._ccaSkipLogged) { s._ccaSkipLogged = 1; stats.skipped++; CCA.log('golden', 'Left a ' + (s.wrath ? 'wrath' : 'golden') + ' cookie alone (policy).'); } continue; }
        var wrath = s.wrath;
        s.pop();
        if (wrath) stats.wrath++; else stats.golden++;
        var eff = Game.shimmerTypes.golden.last || '?';
        if (eff !== 'cookie storm drop' && eff !== 'chain cookie') CCA.log('golden', (wrath ? 'Wrath' : 'Golden') + ' cookie → ' + eff);
      }
      // log buff transitions (cheap: only string compare)
      var keys = Object.keys(Game.buffs).join(',');
      if (keys !== lastBuffKeys) {
        lastBuffKeys = keys;
        if (keys) CCA.log('golden', 'Active buffs: ' + Object.keys(Game.buffs).map(function (k) {
          return k + ' (' + CCA.util.fmtTime(Game.buffs[k].time / Game.fps) + ')';
        }).join(', '));
      }
    },
    /** Snapshot of active buffs for UI / combo engine. */
    buffs: function () {
      return Object.keys(Game.buffs).map(function (k) {
        var b = Game.buffs[k];
        return { name: k, left: b.time / Game.fps, cps: b.multCpS, click: b.multClick };
      });
    }
  };
})();

/* ===== engines/purchase.js ===== */
/* engines/purchase.js — economic purchase optimizer for buildings and upgrades.
 *
 * Every candidate (1/10/100/max of each building, every store upgrade) is evaluated with the game's own
 * price rules (per-unit rounding exactly as Building.buy charges, with live discounts and free buildings) and the exact
 * CpS + cookies-per-click it would produce (CCA.sim → Game.CalculateGains, buffs stripped).
 *
 *   gain      = Δ(realised income) + research option value + strategic value, where realised income =
 *               CpS × wrinkler factor + clickRate × cookies per click + golden-cookie and reindeer income,
 *               all measured with the candidate applied (see wrinklerFactor, gcIncome, reindeerIncome, chainFrom)
 *   wait      = max(0, price − spendable) / income
 *   payback   = wait + price / gain             ← ranking metric (lower is better)
 *   value(H)  = gain × max(0, H − wait) − price  ← reported for each configured horizon
 *
 * We only buy the top-ranked candidate; if it isn't affordable yet we wait for it, because buying
 * something worse first would delay it (that delay is already priced into `wait`).
 */
CCA.purchase = (function () {
  var U = CCA.util;
  var cache = { sig: '', at: 0, list: [] };
  var restoreTargets = {}; // building name -> amount (set by Godzamok combos)
  var restoreUntil = 0;
  var lastDecision = null;
  var boughtCount = 0;

  // Upgrades never bought by the optimizer (handled by other modules or are switches/selectors).
  var EXCLUDE = {
    'Chocolate egg': 1, 'Elder Pledge': 1, 'Elder Covenant': 1, 'Revoke Elder Covenant': 1,
    'Golden switch [off]': 1, 'Golden switch [on]': 1, 'Shimmering veil [on]': 1,
    'Sugar frenzy': 1, 'Festive biscuit': 1, 'Ghostly biscuit': 1, 'Lovesick biscuit': 1, 'Fool\'s biscuit': 1,
    'Bunny biscuit': 1, 'Background selector': 1, 'Milk selector': 1, 'Golden cookie sound selector': 1,
    'Jukebox': 1, 'Shimmering veil': 1
  };
  var WRATH_RESEARCH = { 'One mind': 1, 'Communal brainsweep': 1, 'Elder Pact': 1 };

  // Strategic value of upgrades the CpS formula can't see, as a fraction of base income.
  // Golden-cookie upgrades are not here: they are valued by the golden cookie model below (gcIncome).
  var STRATEGIC = {
    // Unlocks the dragon (its auras and drops); costs 25 cookies, so any positive value buys it.
    'A crumbly egg': { flat: 0.05 },
    // Unlocks Santa, whose levels give the Christmas cookie upgrades (seasons module levels him).
    'A festive hat': { flat: 0.02 }, 'Dragon teddy bear': { flat: 0.003 }, 'Omelette': { flat: 0.002 },
    'Sacrificial rolling pins': { pledge: 0.005 },
    'Faberge egg': { flat: 0.01 }, 'Toy workshop': { flat: 0.01 }, 'Season savings': { flat: 0.01 },
    'Santa\'s bottomless bag': { flat: 0.005 }, 'Naughty list': { flat: 0.005 },
    'Ichor syrup': { flat: 0.01 }, 'Sugar craving': { flat: 0.01 }, 'Lucky grandmas': { flat: 0 }
  };

  function gcWeight() {
    var cfg = CCA.cfg();
    if (!cfg.modules.golden) return 0;
    if (cfg.mode === 'active') return 1;
    if (cfg.mode === 'hybrid') return 0.7;
    return U.godLevel('asceticism') ? 0 : 0.2;
  }

  // ---- Golden cookie value model -------------------------------------------------------------------
  // Expected golden-cookie income in cookies/s, from the game's own v2.058 rules, so that upgrades which
  // change golden cookies (Lucky day, Serendipity, Get lucky, …) are valued by what they actually add:
  //   interval: the spawn timer from shimmerTypes.golden.getMinTime/getMaxTime (which read Game.Has, so
  //             inside sim.withUpgrade they include the candidate) and the per-frame spawn chance
  //             ((t − min)/(max − min))^5; the timer restarts when the cookie is popped.
  //   outcomes: the game's outcome list (Frenzy, Lucky, Click frenzy, building special, chain/storm,
  //             dragon auras; wrath cookies when the Grandmapocalypse is on), each equally likely.
  //   values:   Frenzy 6 × CpS × 77 s, Lucky min(15% of bank, 900 s CpS) with the bank at least the
  //             reserve, Click frenzy 776 × click income × 13 s, building special (amount/10) × CpS × 30 s,
  //             durations × the game's effect-duration multiplier. Chain and storm are counted
  //             conservatively as one Lucky each. Combos of several buffs are not counted (conservative).
  // The result is multiplied by the mode's gcWeight() (how fully the bot exploits golden cookies).
  var spawnCache = {};
  /** Expected frames from a timer restart to the spawn, for the game's spawn hazard. */
  function meanSpawnFrames(min, max) {
    var key = min + ':' + max;
    if (spawnCache[key] !== undefined) return spawnCache[key];
    var span = Math.max(1, max - min), e = min + 1, s = 1;
    for (var t = min + 1; s > 1e-12 && t <= max + 1; t++) { s *= 1 - Math.min(1, Math.pow((t - min) / span, 5)); e += s; }
    return (spawnCache[key] = e);
  }
  function gcIntervalSec(wrath) {
    var G = Game.shimmerTypes && Game.shimmerTypes['golden'];
    if (!G || !G.getMinTime) return Infinity;
    var me = { wrath: wrath ? 1 : 0 };
    return meanSpawnFrames(G.getMinTime(me), G.getMaxTime(me)) / Game.fps + 1; // +1 s for the pop
  }
  function effDurMod(wrath) {
    var m = 1;
    if (Game.Has('Get lucky')) m *= 2;
    if (Game.Has('Lasting fortune')) m *= 1.1;
    if (Game.Has('Lucky digit')) m *= 1.01;
    if (Game.Has('Lucky number')) m *= 1.01;
    if (Game.Has('Green yeast digestives')) m *= 1.01;
    if (Game.Has('Lucky payout')) m *= 1.01;
    m *= 1 + Game.auraMult('Epoch Manipulator') * 0.05;
    m *= Game.eff(wrath ? 'wrathCookieEffDur' : 'goldenCookieEffDur');
    var g = U.godLevel('decadence');
    if (g === 1) m *= 1.07; else if (g === 2) m *= 1.05; else if (g === 3) m *= 1.02;
    return m;
  }
  function gainMult(wrath) {
    var m = wrath ? 1 + Game.auraMult('Unholy Dominion') * 0.1 : 1 + Game.auraMult('Ancestral Metamorphosis') * 0.1;
    if (Game.Has('Green yeast digestives')) m *= 1.01;
    if (Game.Has('Dragon fang')) m *= 1.03;
    return m * Game.eff(wrath ? 'wrathCookieGain' : 'goldenCookieGain');
  }
  /** Average over the game's random outcome list: base outcomes always present, opts = [[chance, values]]. */
  function outcomeAverage(base, opts) {
    var total = 0, n = opts.length;
    for (var mask = 0; mask < (1 << n); mask++) {
      var p = 1, vals = base.slice();
      for (var i = 0; i < n; i++) {
        if (mask & (1 << i)) { p *= opts[i][0]; vals = vals.concat(opts[i][1]); } else p *= 1 - opts[i][0];
      }
      if (p <= 0) continue;
      var s = 0; for (var j = 0; j < vals.length; j++) s += vals[j];
      total += p * s / vals.length;
    }
    return total;
  }
  /** Expected cookies per golden (or wrath) cookie. Craw: the game's CpS (caps Lucky and Ruin); C: realised
   *  production, including what wrinklers store (CpS buffs multiply it); K: click income; B: bank. */
  function gcValue(Craw, C, K, B, wrath) {
    var d = effDurMod(wrath), mult = gainMult(wrath);
    function dur(s) { return Math.ceil(s * d); }
    var lucky = mult * Math.min(B * 0.15, Craw * 900) + 13;
    var bs = 0, nb = 0, bsDebuff = 0;
    for (var k in Game.Objects) {
      var o = Game.Objects[k];
      if (o.amount >= 10) { nb++; bs += (o.amount / 10) * C * dur(30); bsDebuff -= (1 - 1 / (o.amount / 10 + 1)) * C * dur(30); }
    }
    if (nb) { bs /= nb; bsDebuff /= nb; }
    var harvest = 14 * C * dur(60), flight = 1110 * K * dur(10);
    var chainStorm = [lucky, lucky];
    var pChain = Game.cookiesEarned >= 100000 ? 0.03 : 0;
    var opts;
    if (!wrath) {
      opts = [[pChain, chainStorm], [0.1, [776 * K * dur(13)]]];
      if (Game.BuildingsOwned >= 10 && nb) opts.push([0.25, [bs]]);
      opts.push([0.19 * Game.auraMult('Reaper of Fields'), [harvest]], [0.19 * Game.auraMult('Dragonflight'), [flight]]);
      return outcomeAverage([6 * C * dur(77), lucky], opts);
    }
    var clot = -0.5 * C * dur(66), ruin = -Math.min(B * 0.05, Craw * 600);
    var base = [clot, lucky, ruin];
    if (U.godLevel('scorn')) base = base.concat([clot, ruin, clot, ruin]);
    opts = [[0.3, [665 * C * dur(6)].concat(chainStorm)], [0.7 * pChain, chainStorm], [0.1, [776 * K * dur(13)]], [0.1, [0]]];
    if (Game.BuildingsOwned >= 10 && nb) opts.push([0.25, [0.7 * bs + 0.3 * bsDebuff]]);
    opts.push([0.05 * Game.auraMult('Reaper of Fields'), [harvest]], [0.05 * Game.auraMult('Dragonflight'), [flight]]);
    return outcomeAverage(base, opts);
  }
  /** Expected golden-cookie income (cookies/s), weighted by gcWeight(); w = elder wrath level. */
  function gcIncome(Craw, C, K, bank, gcw, w) {
    // No golden cookies spawn while the Golden switch is on ('Golden switch [off]' bought = switch on).
    if (!gcw || !(Craw > 0) || veilHeld() || Game.Has('Golden switch [off]')) return 0;
    if (w === undefined) w = Game.elderWrath;
    var pw = (U.godLevel('scorn') || w >= 3) ? 1 : w === 2 ? 2 / 3 : w === 1 ? 1 / 3 : 0;
    var v = (1 - pw) * gcValue(Craw, C, K, bank, false) + pw * gcValue(Craw, C, K, bank, true);
    var T = (1 - pw) * gcIntervalSec(false) + pw * gcIntervalSec(true);
    return isFinite(T) && T > 0 ? gcw * v / T : 0;
  }

  // ---- Reindeer (Christmas) -----------------------------------------------------------------------
  // v2.058: a reindeer pays max(25, 60 s of CpS) (×2 with Ho ho ho-flavored frosting), on the same kind of
  // spawn timer as golden cookies (3–6 min, halved by Reindeer baking grounds). Only counted during
  // Christmas, when the bot pops reindeer.
  function reindeerIncome(Craw) {
    var cfg = CCA.cfg(), R = Game.shimmerTypes && Game.shimmerTypes['reindeer'];
    if (Game.season !== 'christmas' || !cfg.modules.golden || !cfg.golden.reindeer || veilHeld() || !R || !R.getMinTime) return 0;
    var T = meanSpawnFrames(R.getMinTime({}), R.getMaxTime({})) / Game.fps + 1;
    var moni = Math.max(25, Craw * 60) * (Game.Has('Ho ho ho-flavored frosting') ? 2 : 1) * Game.eff('reindeerGain');
    return moni / T;
  }

  // ---- Shimmering veil ------------------------------------------------------------------------------
  // The veil (+50% CpS) breaks when the big cookie, a golden cookie or a reindeer is clicked. In idle mode
  // without idle clicking the bot clicks none of them, so it turns the veil on and then keeps it intact.
  function veilWanted() {
    var cfg = CCA.cfg();
    return cfg.mode === 'idle' && !cfg.clicker.clickInIdle && Game.Has('Shimmering veil');
  }
  function veilHeld() { return veilWanted() && Game.Has('Shimmering veil [off]'); }

  // ---- Wrinklers --------------------------------------------------------------------------------------
  // v2.058: with n wrinklers attached, CpS shown in the bank drops by c = min(1, n × 1/20) (× wrinklerEat
  // effects, × Dragon Guts), but every wrinkler stores c × CpS and pays it back × popMult when popped.
  // Realised production is therefore CpS × (1 − c + popMult × n × c): about 6× with 10 wrinklers. The bot
  // pops them for purchases and before ascending, so that value is real. New wrinklers spawn only while
  // the elder wrath is > 0, each empty slot with chance 0.00001 × wrath per frame; the factor is averaged
  // over WR_HORIZON as the empty slots fill. Shiny wrinklers are counted like normal ones (conservative
  // only when popping shinies is allowed).
  var WR_HORIZON = 4 * 3600;
  /** The elder wrath the grandma policy leads to (One mind / Communal brainsweep / Elder Pact). */
  function targetWrath() {
    if (Game.Has('Elder Covenant') || Game.Objects['Grandma'].amount === 0) return 0;
    var full = Game.Has('One mind') + Game.Has('Communal brainsweep') + Game.Has('Elder Pact');
    return grandmaPolicy() === 'embrace' ? Math.max(Game.elderWrath, full) : Math.min(Game.elderWrath, full);
  }
  function wrinklerFactor(wrath) {
    var s1 = (1 / 20) * Game.eff('wrinklerEat') * (1 + Game.auraMult('Dragon Guts') * 0.2);
    var max = Game.getWrinklersMax(), n0 = 0;
    for (var i = 0; i < Game.wrinklers.length; i++) if (Game.wrinklers[i].phase > 0 && Game.wrinklers[i].hp > 0) n0++;
    n0 = Math.min(n0, max);
    var pm = CCA.wrinklers.popMult({ type: 0 });
    function f(n) { var c = Math.min(1, n * s1); return 1 - c + pm * n * c; }
    if (!wrath || n0 >= max) return f(n0);
    var lam = 0.00001 * wrath * Game.eff('wrinklerSpawn') * Game.fps;
    if (Game.Has('Unholy bait')) lam *= 5;
    var g = U.godLevel('scorn');
    if (g === 1) lam *= 2.5; else if (g === 2) lam *= 2; else if (g === 3) lam *= 1.5;
    if (Game.Has('Wrinkler doormat')) lam = 0.1 * Game.fps;
    var acc = 0, N = 48;
    for (var k = 0; k < N; k++) { var t = (k + 0.5) / N * WR_HORIZON; acc += f(max - (max - n0) * Math.exp(-lam * t)); }
    return acc / N;
  }

  // ---- Research chain ---------------------------------------------------------------------------------
  // Bingo center starts the research chain; each research upgrade starts the next one when bought, and each
  // takes 30 min (3 min with Persistent memory). An upgrade in the chain is also worth what it unlocks:
  // for each later item j, max(0, gain_j × (H − t_j) − price_j) / H, with t_j its research delay and
  // H = RESEARCH_HORIZON. gain_j is measured with the simulator with every earlier item bought, so One
  // mind carries the wrinklers it brings (under the embrace policy).
  var RESEARCH = ['Bingo center/Research facility', 'Specialized chocolate chips', 'Designer cocoa beans', 'Ritual rolling pins',
    'Underworld ovens', 'One mind', 'Exotic nuts', 'Communal brainsweep', 'Arcane sugar', 'Elder Pact'];
  var RESEARCH_HORIZON = 8 * 3600;
  function researchStepSec() {
    if (Game.Has('Ultrascience')) return 5;
    return (Game.baseResearchTime || Game.fps * 1800) / Game.fps / (Game.Has('Persistent memory') ? 10 : 1);
  }

  function grandmaPolicy() {
    var p = CCA.cfg().grandma.policy;
    if (p !== 'auto') return p;
    return 'embrace'; // wrinklers + Elder frenzy outweigh wrath penalties in every mode once research is bought
  }

  function excluded(u) {
    if (EXCLUDE[u.name]) return 'reserved for another module';
    if (u.name === 'Shimmering veil [off]') return veilWanted() ? null : 'veil breaks on clicks (idle mode only)';
    if (u.pool === 'toggle' || u.pool === 'debug' || u.pool === 'prestige' || u.pool === 'prestigeDecor' || u.pool === 'unused') return 'switch/selector';
    if (u.choicesFunction) return 'selector';
    if (u.priceLumps > 0) return 'costs sugar lumps';
    if (u.isVaulted && u.isVaulted()) return 'vaulted by player';
    if (u.pool === 'tech' && !CCA.cfg().purchase.allowTech) return 'research disabled';
    // Under the "covenant" policy the wrath-raising research is pointless once the Covenant is signed.
    if (WRATH_RESEARCH[u.name] && grandmaPolicy() === 'covenant' && Game.Has('Elder Covenant')) return 'grandmapocalypse policy';
    return null;
  }

  /** Cookie bank to keep untouched (Lucky! payout = min(15% of bank, 900 s × CpS) → bank ≥ 6000 × CpS). */
  function reserve() {
    var cfg = CCA.cfg(), r = cfg.purchase.reserve, base = Game.unbuffedCps;
    var out = 0;
    if (r === 'lucky') out = base * 6000;
    else if (r === 'luckyFrenzy') out = base * 42000;
    else if (r === 'custom') out = base * 60 * cfg.purchase.customReserveMinutes;
    else if (r === 'auto') {
      if (cfg.mode !== 'idle' && cfg.modules.golden && Game.Has('Lucky day')) out = base * 6000;
      if (cfg.mode === 'active' && Game.Has('Get lucky') && Game.Has('Serendipity')) out = base * 42000;
    }
    // A predicted "Lucky" from Force the Hand of Fate is coming: protect the bank for it.
    if (CCA.grimoire && CCA.grimoire.upcomingLucky && CCA.grimoire.upcomingLucky()) out = Math.max(out, Game.cookiesPs * 6000);
    if (CCA.ascension && CCA.ascension.savingForEgg) out = Math.max(out, 0);
    return out;
  }

  function income() {
    var w = CCA.clicker ? CCA.clicker.planningRate() : 0;
    return Math.max(U.baseCps() + w * Game.computedMouseCps / Math.max(U.buffMults().click, 1), 1e-9);
  }

  function signature() {
    var s = Game.BuildingsOwned + '|' + Game.UpgradesOwned + '|' + Game.UpgradesInStore.length + '|' + Game.AchievementsOwned + '|' +
      Game.dragonAura + ',' + Game.dragonAura2 + '|' + Math.round(Game.cookies / Math.max(Game.cookiesPs * 30, 1)) + '|' + CCA.cfg().mode + '|' +
      Game.wrinklers.filter(function (w) { return w.phase > 0; }).length + '|' + Game.elderWrath + '|' + Game.season + '|' + Game.Has('Shimmering veil [off]');
    var T = U.minigame('Temple'); if (T) s += '|' + T.slot.join(',');
    return s;
  }

  // Exactly what Building.buy(n) charges: buy() rounds each unit up separately, while the game's own
  // getSumPrice(n) rounds the batch once, so getSumPrice under-reports bulk buys by up to n cookies.
  function unitPrice(me, i) {
    return Math.ceil(Game.modifyBuildingPrice(me, me.basePrice * Math.pow(Game.priceIncrease, Math.max(0, i - me.free))));
  }
  function exactPrice(me, n) {
    var p = 0;
    for (var i = me.amount; i < me.amount + n; i++) p += unitPrice(me, i);
    return p;
  }
  function maxAffordable(me, budget) {
    var p = 0, n = 0;
    while (n < 1000) { var u = unitPrice(me, me.amount + n); if (p + u > budget) break; p += u; n++; }
    return n;
  }

  function evaluate() {
    var cfg = CCA.cfg();
    var rate = CCA.clicker ? CCA.clicker.planningRate() : 0;
    var res = reserve();
    var spendable = Math.max(0, Game.cookies - res);
    var inc = income();
    var gcw = gcWeight();
    var list = [];

    // Prices come from the LIVE game state, before the simulator strips buffs: Everything must go,
    // Crafty pixies / Nasty goblins and Haggler's luck / misery are buffs, and Game.modifyBuildingPrice /
    // Upgrade.getPrice read them via Game.hasBuff. Only the *gains* are measured unbuffed, inside the sim.
    var cands = [];
    for (var i in Game.Objects) {
      var me = Game.Objects[i];
      if (me.locked) continue;
      var seen = {};
      var nMax = maxAffordable(me, spendable);
      [1, 10, 100, nMax].forEach(function (n) {
        if (n < 1 || seen[n]) return; seen[n] = 1;
        cands.push({ kind: 'building', obj: me, n: n, price: exactPrice(me, n) });
      });
    }
    for (var j = 0; j < Game.UpgradesInStore.length; j++) {
      var u = Game.UpgradesInStore[j];
      if (u.bought || excluded(u)) continue;
      cands.push({ kind: 'upgrade', obj: u, n: 1, price: u.getPrice() });
    }

    CCA.sim.run(function (S) {
      // Every candidate is valued as the change in realised income: production (CpS × wrinkler factor),
      // clicks, golden cookies and reindeer, each measured in the state with the candidate applied, so
      // upgrades that change wrinklers, golden cookies or reindeer are valued through the same models.
      var bank = Math.max(Game.cookies, res), allowTech = cfg.purchase.allowTech;
      function value(m) {
        var w = targetWrath(), wf = wrinklerFactor(w);
        var prod = m.cps * wf, clk = rate * m.click;
        var gc = gcIncome(m.cps, prod, clk, bank, gcw, w) + reindeerIncome(m.cps);
        return { prod: prod, clk: clk, gc: gc, wf: wf, total: prod + clk + gc };
      }
      function now() { return value(S.measure()); }
      var mb = S.measure(), vb = value(mb);
      var baseEff = Math.max(vb.total, 1e-9), step = researchStepSec();
      // Option value of the rest of the research chain after RESEARCH[j - 1], at delay t.
      function chainFrom(j, t) {
        if (j >= RESEARCH.length || t >= RESEARCH_HORIZON) return 0;
        var nu = Game.Upgrades[RESEARCH[j]];
        if (!nu) return 0;
        if (nu.bought) return chainFrom(j + 1, t);
        var tj = t + step, v0 = now().total, price = nu.getPrice();
        return S.withUpgrade(nu, function () {
          var g = now().total - v0;
          return Math.max(0, g * (RESEARCH_HORIZON - tj) - price) / RESEARCH_HORIZON + chainFrom(j + 1, tj);
        });
      }

      cands.forEach(function (c) {
        var kind = c.kind, obj = c.obj, chain = 0;
        var ri = kind === 'upgrade' && allowTech ? RESEARCH.indexOf(obj.name) : -1;
        var r = (kind === 'building')
          ? S.withBuildings(obj, c.n, function () { var m = S.measure(); m.v = value(m); return m; })
          : S.withUpgrade(obj, function () { var m = S.measure(); m.v = value(m); if (ri >= 0) chain = chainFrom(ri + 1, 0); return m; });
        var v = r.v;
        var dCps = v.prod - vb.prod, dClick = r.click - mb.click;
        var gain = v.total - vb.total;
        var notes = [];
        var dGc = v.gc - vb.gc, dWr = r.cps * (v.wf - vb.wf);
        if (Math.abs(dGc) > Math.abs(gain) * 0.05 && dGc > 0) notes.push('golden cookies/reindeer +' + U.fmt(dGc) + '/s');
        if (Math.abs(dWr) > Math.abs(gain) * 0.05 && dWr > 0) notes.push('wrinklers +' + U.fmt(dWr) + '/s');
        if (chain > 0) { gain += chain; notes.push('unlocks research worth ≈ ' + U.fmt(chain) + '/s'); }
        if (kind === 'upgrade' && STRATEGIC[obj.name]) {
          var st = STRATEGIC[obj.name], extra = 0;
          if (st.flat) extra += st.flat * baseEff;
          if (st.pledge && grandmaPolicy() === 'pledge') extra += st.pledge * baseEff;
          if (extra > 0) { gain += extra; notes.push('strategic value ≈ ' + U.fmt(extra) + '/s'); }
        }
        list.push({ kind: kind, obj: obj, name: kind === 'building' ? obj.name : obj.dname || obj.name, n: c.n, price: c.price,
          dCps: dCps, dClick: dClick, gain: gain, pct: gain / baseEff, note: notes.join(', ') });
      });
    });

    list.forEach(function (c) {
      c.wait = Math.max(0, c.price - spendable) / inc;
      c.payback = c.gain > 0 ? c.wait + c.price / c.gain : Infinity;
      c.horizons = cfg.purchase.horizonsMin.map(function (m) { var H = m * 60; return c.gain * Math.max(0, H - c.wait) - c.price; });
      c.affordable = c.price <= spendable;
    });
    list.sort(function (a, b) { return a.payback - b.payback; });
    return { list: list, reserve: res, spendable: spendable, income: inc };
  }

  function describe(c) {
    var s = (c.kind === 'building' ? (c.n + '× ' + c.name) : ('"' + c.name + '"')) + ' for ' + U.fmt(c.price);
    s += ': +' + U.fmt(c.gain) + '/s (' + (c.pct * 100).toFixed(c.pct < 0.01 ? 3 : 2) + '%), payback ' + U.fmtTime(c.payback);
    if (c.dClick > 0) s += ', +' + U.fmt(c.dClick) + '/click';
    if (c.note) s += ', ' + c.note;
    return s;
  }

  function buy(c) {
    var ok = false;
    if (c.kind === 'building') {
      var before = c.obj.amount;
      U.buyModeGuard(function () { c.obj.buy(c.n); });
      ok = c.obj.amount > before;
    } else if (c.obj.clickFunction && WRATH_RESEARCH[c.obj.name]) {
      // One mind asks for confirmation in the game's own prompt; buy() without bypass only opens that prompt
      // (again on every tick). The grandma policy and the "Buy research" setting are the bot's confirmation.
      ok = !!c.obj.buy(1);
      if (ok) CCA.log('purchase', 'Confirmed "' + c.obj.name + '" (starts the Grandmapocalypse) per grandma policy "' + grandmaPolicy() + '" and the Buy research setting.');
    } else {
      ok = !!c.obj.buy();
    }
    if (ok) boughtCount++;
    return ok;
  }

  // Greedy roll-out between full evaluations: per-building gain barely changes from one copy to the next,
  // so keep buying the single building with the best price/gain using its live price, until an upgrade
  // (whose effect a re-evaluation must measure) would pay back sooner, or the spendable bank runs out.
  function greedyBuildings(ev) {
    var cands = ev.list.filter(function (c) { return c.kind === 'building' && c.n === 1 && c.gain > 0; });
    var bar = Infinity;
    ev.list.forEach(function (c) { if (c.kind === 'upgrade' && c.gain > 0 && c.affordable) bar = Math.min(bar, c.price / c.gain); });
    var bought = {}, total = 0, spent = 0, t0 = performance.now();
    while (total < 200 && performance.now() - t0 < 15) {
      var pick = null, pr = Infinity;
      for (var i = 0; i < cands.length; i++) { var r = unitPrice(cands[i].obj, cands[i].obj.amount) / cands[i].gain; if (r < pr) { pr = r; pick = cands[i]; } }
      if (!pick || pr > bar) break;
      var price = unitPrice(pick.obj, pick.obj.amount);
      if (price > Game.cookies - ev.reserve) break;
      var before = pick.obj.amount;
      U.buyModeGuard(function () { pick.obj.buy(1); });
      if (pick.obj.amount <= before) break;
      boughtCount++; total++; spent += price;
      bought[pick.name] = (bought[pick.name] || 0) + 1;
    }
    if (total) {
      var parts = Object.keys(bought).map(function (k) { return bought[k] + '× ' + k; });
      CCA.log('purchase', 'Bought ' + parts.join(', ') + ' for ' + U.fmt(spent) + ' total — each was the best payback at its price' +
        (bar < Infinity ? ' (stopped where an upgrade pays back sooner)' : '') + '.');
    }
    return total;
  }

  function doRestore() {
    var names = Object.keys(restoreTargets);
    if (!names.length) return false;
    if (Date.now() > restoreUntil) { restoreTargets = {}; return false; }
    var did = false;
    names.forEach(function (name) {
      var me = Game.Objects[name], want = restoreTargets[name];
      if (me.amount >= want) { delete restoreTargets[name]; return; }
      var n = maxAffordable(me, Game.cookies);
      n = Math.min(n, want - me.amount);
      if (n > 0) {
        U.buyModeGuard(function () { me.buy(n); });
        did = true;
        if (me.amount >= want) { delete restoreTargets[name]; CCA.log('purchase', 'Rebought ' + name + ' back to ' + want + ' after Godzamok sale.'); }
      }
    });
    return did;
  }

  return {
    reserve: reserve,
    evaluate: evaluate,
    exactPrice: exactPrice,
    grandmaPolicy: grandmaPolicy,
    gcModel: { income: gcIncome, interval: gcIntervalSec, value: gcValue, weight: gcWeight, durMod: effDurMod },
    models: { wrinklerFactor: wrinklerFactor, targetWrath: targetWrath, reindeerIncome: reindeerIncome, veilHeld: veilHeld, veilWanted: veilWanted, researchStepSec: researchStepSec },
    veilHeld: veilHeld,
    _buy: buy, // for tests
    invalidate: function () { cache.sig = ''; },
    restoreTargets: function () { return restoreTargets; },
    setRestore: function (name, amount) { restoreTargets[name] = Math.max(restoreTargets[name] || 0, amount); restoreUntil = Date.now() + 3600 * 1000; },
    lastDecision: function () { return lastDecision; },
    boughtCount: function () { return boughtCount; },
    tick: function () {
      if (U.gameBusy()) return;
      if (CCA.ascension && CCA.ascension.busy && CCA.ascension.busy()) return;
      if (doRestore()) return;
      var cfg = CCA.cfg();
      var buys = 0;
      var t0 = performance.now();
      while (buys < cfg.purchase.maxBuysPerTick && performance.now() - t0 < 25) {
        var sig = signature();
        var ev;
        if (sig === cache.sig && Date.now() - cache.at < 3000) ev = cache.ev;
        else { ev = evaluate(); cache = { sig: sig, at: Date.now(), ev: ev }; }
        var best = null;
        for (var i = 0; i < ev.list.length; i++) { if (ev.list[i].gain > 0) { best = ev.list[i]; break; } }
        var next = null;
        if (best) for (var k = 0; k < ev.list.length; k++) { var o = ev.list[k]; if (o !== best && o.gain > 0 && o.obj !== best.obj) { next = o; break; } }
        lastDecision = { best: best, next: next, reserve: ev.reserve, spendable: ev.spendable, income: ev.income, top: ev.list.slice(0, 8) };

        if (best && best.affordable && best.kind === 'building' && best.n === 1) {
          var g = greedyBuildings(ev);
          if (g > 0) { buys += g; cache.sig = ''; continue; }
        }
        if (best && best.affordable) {
          if (!buy(best)) { cache.sig = ''; break; }
          CCA.log('purchase', 'Bought ' + describe(best) + (next ? ' — beats ' + (next.kind === 'building' ? next.n + '× ' + next.name : '"' + next.name + '"') + ' (payback ' + U.fmtTime(next.payback) + ')' : '') + '.');
          cache.sig = '';
          buys++;
          continue;
        }
        // Nothing rank-1 is affordable: buy trivially cheap utility upgrades (0 CpS but unlock things / count for achievements).
        var budget = ev.spendable * cfg.purchase.cheapUtilityFraction;
        var did = false;
        for (var j = 0; j < Game.UpgradesInStore.length; j++) {
          var u = Game.UpgradesInStore[j];
          if (u.bought || excluded(u)) continue;
          var p = u.getPrice();
          if (p <= budget && p <= ev.spendable) {
            if (u.buy()) { CCA.log('purchase', 'Bought cheap utility upgrade "' + u.name + '" for ' + U.fmt(p) + ' (< ' + (cfg.purchase.cheapUtilityFraction * 100) + '% of spendable bank).'); did = true; cache.sig = ''; buys++; break; }
          }
        }
        if (!did) break;
      }
    }
  };
})();

/* ===== minigames/grimoire.js ===== */
/* minigames/grimoire.js — magic tracking, seeded spell prediction and spell-order planning.
 *
 * v2.058 rules (minigameGrimoire.js), which the predictions replay exactly:
 *   - castSpell seeds Math.seedrandom(Game.seed + '/' + M.spellsCastTotal). The first draw is the backfire
 *     roll (success when r < 1 − failChance), so a backfire at a given count is shared by every spell cast at
 *     that count (only FtHoF differs, by +15% per golden cookie on screen). Every cast that has an effect,
 *     success or backfire, advances spellsCastTotal by one. Passthrough casts (the spell a Gambler's Fever
 *     Dream casts) don't.
 *   - For Force the Hand of Fate the next draws come from `new Game.shimmer('golden', …)` (a season picture
 *     in Valentine's/Business day/Easter/Halloween, then x and y) before the outcome is chosen.
 *   - Gambler's Fever Dream (GFD) has no backfire roll: its first draw picks, with choose(), one spell from
 *     those that cost at most (magic − GFD cost) × 2, in the game's spell order. One second later that spell is
 *     cast at half cost, failChance = max(its own, 50%), seeded with the count at that moment (the GFD has
 *     already advanced it), as a passthrough. If that spell has no effect, the GFD cost is refunded but the
 *     count stays advanced.
 *
 * What the planner does with that (techniques from the Cookie Clicker wiki's Grimoire page):
 *   - Skipping: when the next FtHoF would backfire (or be a worthless Blab), cast the cheapest harmless spell
 *     to advance the count. A GFD is preferred whenever its predicted sub-spell is harmless: it is the
 *     cheapest skip, free when the sub-spell has no effect, and a bonus when it is a successful FtHoF
 *     ("scrying": that cookie has the same outcome as the next standalone FtHoF, so it is an extra copy).
 *     Because the GFD's pick depends on current magic, the bot checks again every second as magic refills.
 *   - In a combo, the combo engine can skip and cast in the same window (see planCombo).
 *   - Dualcasting: after a combo FtHoF, sell Wizard towers so the lower max magic makes FtHoF cost no more than
 *     the magic left, cast again, and let the purchase engine buy the towers back, but only when the
 *     predicted second outcome is worth more than the repurchase loss × combo.sellSafety (see dualcast).
 * Math.random is restored with Math.seedrandom() after every prediction, as the game itself does.
 */
CCA.grimoire = (function () {
  var U = CCA.util;
  var SEASON_PIC = { valentines: 1, fools: 1, easter: 1, halloween: 1 };
  var GFD = 'gambler\'s fever dream', FTHOF = 'hand of fate';
  var pendingUntil = 0; // a GFD's sub-spell resolves one second after the cast; nothing else is cast meanwhile

  function M() { return U.minigame('Wizard tower'); }

  function cost(key) { var m = M(); return m ? m.getSpellCost(m.spells[key]) : Infinity; }

  /** The game's getFailChance, with optional hypotheticals: o.extraGolden (golden cookies added on screen),
   *  o.failMax (GFD sub-cast: max(f, 0.5)). */
  function failChance(key, o) {
    o = o || {};
    var m = M(), f = m.getFailChance(m.spells[key]);
    if (key === FTHOF && o.extraGolden) f += 0.15 * o.extraGolden;
    if (o.failMax !== undefined) f = Math.max(f, o.failMax);
    return f;
  }

  /** Predict casting `spellKey` as the (spellsCastTotal + offset)-th spell. `extraGolden`: golden cookies that
   *  will be on screen in addition to the current ones. opts.failMax: see failChance. */
  function predict(spellKey, offset, extraGolden, opts) {
    var m = M(); if (!m) return null;
    var spell = m.spells[spellKey];
    var o = { extraGolden: extraGolden || 0 };
    if (opts && opts.failMax !== undefined) o.failMax = opts.failMax;
    var fail = failChance(spellKey, o);
    var out = { spell: spellKey, index: m.spellsCastTotal + (offset || 0), fail: fail };
    Math.seedrandom(Game.seed + '/' + out.index);
    try {
      var r = Math.random();
      out.roll = r;
      out.success = !spell.fail || r < (1 - fail);
      if (spellKey === FTHOF) {
        if (SEASON_PIC[Game.season]) Math.random();
        Math.random(); Math.random(); // shimmer x, y
        var choices;
        if (out.success) {
          choices = ['frenzy', 'multiply cookies'];
          if (!Game.hasBuff('Dragonflight')) choices.push('click frenzy');
          if (Math.random() < 0.1) choices.push('cookie storm', 'cookie storm', 'blab');
          if (Game.BuildingsOwned >= 10 && Math.random() < 0.25) choices.push('building special');
          if (Math.random() < 0.15) choices = ['cookie storm drop'];
          if (Math.random() < 0.0001) choices.push('free sugar lump');
        } else {
          choices = ['clot', 'ruin cookies'];
          if (Math.random() < 0.1) choices.push('cursed finger', 'blood frenzy');
          if (Math.random() < 0.003) choices.push('free sugar lump');
          if (Math.random() < 0.1) choices = ['blab'];
        }
        out.outcome = choose(choices);
      } else {
        out.outcome = out.success ? 'success' : 'backfire';
      }
    } finally { Math.seedrandom(); }
    return out;
  }

  /** Would the spell have no effect (the game returns -1: nothing is spent, and a GFD is refunded)? */
  function noEffect(key, success) {
    var k, n;
    if (key === 'stretch time') { for (k in Game.buffs) return false; return true; }
    if (key === 'spontaneous edifice') {
      if (!success) return Game.BuildingsOwned === 0;
      var max = 0; n = 0;
      for (k in Game.Objects) { if (Game.Objects[k].amount > max) max = Game.Objects[k].amount; if (Game.Objects[k].amount > 0) n++; }
      for (k in Game.Objects) { var o = Game.Objects[k]; if ((o.amount < max || n === 1) && o.getPrice() <= Game.cookies * 2 && o.amount < 400) return false; }
      return true;
    }
    if (key === 'resurrect abomination') {
      var att = 0; for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase > 0) att++;
      if (!success) { for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase > 0 && Game.wrinklers[k].hp > 0) return false; return true; }
      if (Game.elderWrath <= 0 || att >= Game.getWrinklersMax()) return true;
      for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase === 0 && Game.wrinklers[k].id < Game.getWrinklersMax()) return false;
      return true;
    }
    return false;
  }

  var GOOD_FTHOF = { 'frenzy': 1, 'multiply cookies': 1, 'click frenzy': 1, 'building special': 1, 'cookie storm': 1, 'cookie storm drop': 1, 'free sugar lump': 1 };

  /** How acceptable a spell's predicted result is: 'free' (no effect), 'good', 'ok' (mild: a 2% price debuff,
   *  or a forced wrath cookie the bot leaves alone), or 'bad'. */
  function verdict(key, p) {
    if (noEffect(key, p.success)) return 'free';
    switch (key) {
      case FTHOF: return p.success ? (GOOD_FTHOF[p.outcome] ? 'good' : 'ok') : (WRATH_OK[p.outcome] ? 'ok' : 'okWrath');
      case 'conjure baked goods': return p.success ? 'good' : 'bad';
      case 'haggler\'s charm': case 'summon crafty pixies': return p.success ? 'good' : 'ok';
      case 'stretch time': return p.success ? 'good' : 'bad';
      case 'spontaneous edifice': return p.success ? 'good' : 'bad';
      case 'resurrect abomination': return p.success ? 'good' : 'bad'; // its backfire could pop a shiny wrinkler
      case 'diminish ineptitude': return p.success ? 'good' : 'bad';  // Magic inept: ×5 backfire for 10 min
    }
    return 'bad';
  }
  // A forced wrath cookie is only clicked when its outcome is harmless or good (golden.shouldPop).
  var WRATH_OK = { 'blab': 1, 'blood frenzy': 1, 'cursed finger': 1, 'free sugar lump': 1 };

  /** Predict a GFD cast now (count + offset) with `magic` (default: current): which spell it casts, at what
   *  cost, and what that spell does. null when unaffordable or nothing is eligible (no effect, no count). */
  function predictGfd(offset, magic) {
    var m = M(); if (!m) return null;
    var self = cost(GFD);
    if (magic === undefined) magic = m.magic;
    if (magic < self) return null;
    var list = [];
    for (var k in m.spells) if (k !== GFD && (magic - self) >= m.getSpellCost(m.spells[k]) * 0.5) list.push(k);
    if (!list.length) return null;
    var idx = m.spellsCastTotal + (offset || 0), r;
    Math.seedrandom(Game.seed + '/' + idx);
    try { r = Math.random(); } finally { Math.seedrandom(); }
    var sub = list[Math.floor(r * list.length)];
    var p = predict(sub, (offset || 0) + 1, 0, { failMax: 0.5 });
    var v = verdict(sub, p);
    if (v === 'okWrath') v = 'ok';
    var subCost = v === 'free' ? 0 : m.getSpellCost(m.spells[sub]) * 0.5;
    return { sub: sub, pred: p, verdict: v, selfCost: self, subCost: subCost, total: v === 'free' ? 0 : self + subCost, eligible: list };
  }

  /** Seconds until magic reaches `target`, integrating the game's regen (per frame: max(0.002,(m/max(M,100))^0.5)*0.002). */
  function timeToMagic(target) {
    var m = M(); if (!m) return Infinity;
    if (m.magic >= target) return 0;
    if (target > m.magicM) return Infinity;
    var mag = m.magic, frames = 0;
    while (mag < target && frames < Game.fps * 3600 * 3) {
      var ps = Math.max(0.002, Math.pow(mag / Math.max(m.magicM, 100), 0.5)) * 0.002;
      mag += ps * 30; frames += 30; // integrate one second at a time
    }
    return frames / Game.fps;
  }

  function busy() { return Date.now() < pendingUntil; }

  function cast(key, why) {
    var m = M(); if (!m || busy()) return false;
    var p = CCA.cfg().grimoire.predict ? (key === GFD ? predictGfd(0) : predict(key, 0)) : null;
    var ok = m.castSpell(m.spells[key]);
    if (ok) {
      var what = !p ? '' : key === GFD ? ' (predicted: casts ' + m.spells[p.sub].name + ' → ' + (p.pred.outcome) + ')' : ' (predicted: ' + p.outcome + ')';
      CCA.log('grimoire', 'Cast ' + m.spells[key].name + what + ' — ' + why);
      if (key === GFD) pendingUntil = Date.now() + 1600;
    }
    return ok;
  }

  /** Pop the golden cookie a successful FtHoF just spawned (it is the newest one). */
  function popFresh() {
    for (var i = Game.shimmers.length - 1; i >= 0; i--) {
      var s = Game.shimmers[i];
      if (s.type === 'golden' && !s.popped && s.force) { s.pop(); return Game.shimmerTypes.golden.last; }
    }
    return null;
  }

  /** The cheapest acceptable way to advance the spell count by one right now, or null.
   *  allowMild: accept a 2% price debuff (a Haggler's Charm / Crafty Pixies backfire).
   *  noGfd: GFD not allowed (its sub-spell resolves a second later, so not inside a combo burst). */
  function bestSkip(allowMild, noGfd, budget) {
    var m = M(), cfg = CCA.cfg(), best = null;
    if (budget === undefined) budget = m.magic;
    if (cfg.grimoire.gfd && !noGfd) {
      var g = predictGfd(0);
      if (g && g.total <= budget && g.verdict !== 'bad' && (g.verdict !== 'ok' || allowMild || g.sub === FTHOF))
        best = { key: GFD, cost: g.total, why: 'casts ' + m.spells[g.sub].name + ' (' + (g.verdict === 'free' ? 'no effect, GFD refunded' : g.pred.outcome) + ')', gfd: g };
    }
    ['haggler\'s charm', 'summon crafty pixies'].forEach(function (k) {
      var c = cost(k); if (c > budget || (best && best.cost <= c)) return;
      var q = predict(k, 0);
      if (q.success || allowMild) best = { key: k, cost: c, why: q.success ? 'succeeds' : 'backfires harmlessly (+2% prices for 1 h)' };
    });
    return best;
  }

  /** Is the standalone FtHoF at the current count worth casting (or holding)? */
  function nextIsBad(p) { return !p.success || p.outcome === 'blab'; }

  return {
    M: M, predict: predict, predictGfd: predictGfd, failChance: failChance, cost: cost, cast: cast, popFresh: popFresh,
    timeToMagic: timeToMagic, bestSkip: bestSkip, busy: busy, verdict: verdict,

    /** True when the next FtHoF is a Lucky that will be cast soon — the purchase engine protects the bank for it. */
    upcomingLucky: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || !cfg.modules.grimoire || !cfg.grimoire.fthof || !cfg.grimoire.predict) return false;
      var p = predict(FTHOF, 0);
      return p && p.success && p.outcome === 'multiply cookies' && timeToMagic(cost(FTHOF)) < 60;
    },

    status: function () {
      var m = M(); if (!m) return null;
      var p = CCA.cfg().grimoire.predict ? predict(FTHOF, 0) : null;
      var p2 = CCA.cfg().grimoire.predict ? predict(FTHOF, 1) : null;
      return { magic: m.magic, max: m.magicM, cast: m.spellsCastTotal, next: p && (p.success ? p.outcome : 'BACKFIRE: ' + p.outcome), after: p2 && (p2.success ? p2.outcome : 'BACKFIRE: ' + p2.outcome) };
    },

    /** Out-of-combo casting: FtHoF when magic is (nearly) full, so regeneration is never wasted; skips when
     *  the next FtHoF is bad. */
    tick: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || U.gameBusy() || busy()) return;
      if (CCA.combo && CCA.combo.state.active) return; // combo engine owns the Grimoire during combos
      var full = m.magic >= m.magicM - 1;
      var fthofCost = cost(FTHOF);
      var canF = cfg.grimoire.fthof && m.magicM >= fthofCost;
      var bm = U.buffMults();

      if (canF && cfg.grimoire.predict) {
        var p = predict(FTHOF, 0);
        if (!nextIsBad(p)) {
          if (m.magic < fthofCost) return;
          // Click frenzy is saved for a combo (combo engine). Everything else is cast when full,
          // and Lucky/Building special are cast immediately if a Frenzy-class buff is running.
          var good = { 'frenzy': 1, 'building special': 1, 'multiply cookies': 1, 'cookie storm': 1, 'cookie storm drop': 1, 'free sugar lump': 1 };
          if (cfg.mode === 'idle' || !cfg.modules.combo) good['click frenzy'] = 1; // no combo will ever use it
          if (p.outcome === 'free sugar lump') { if (cast(FTHOF, 'predicted a free sugar lump')) popFresh(); return; }
          if (good[p.outcome] && (full || (bm.cps >= 7 && (p.outcome === 'multiply cookies' || p.outcome === 'building special')))) {
            if (cast(FTHOF, full ? 'magic full, outcome ' + p.outcome + ' is not worth holding' : 'stacks with active ×' + U.fmt(bm.cps) + ' CpS buff')) popFresh();
          }
          return;
        }
        if (!cfg.grimoire.skipBadOutcomes) return;
        // Backfire only because golden cookies are on screen: wait for them to be popped instead.
        if (!p.success && Game.shimmerTypes.golden.n > 0 && p.roll < 1 - failChance(FTHOF, {}) + 0.15 * Game.shimmerTypes.golden.n) return;
        var why = p.success ? 'the next FtHoF is a Blab (no effect)' : 'the next FtHoF backfires (' + p.outcome + ')';
        // Before magic is full, only take a GFD whose pick is good/free (its pick changes as magic refills);
        // when full, take the cheapest acceptable skip, accepting a 2% price debuff.
        var s = bestSkip(full, false);
        if (s && (full || s.key === GFD && (s.gfd.verdict === 'free' || s.gfd.verdict === 'good'))) cast(s.key, 'skipping: ' + why + '; ' + s.why);
        return;
      }
      // No FtHoF yet (too few towers): Conjure Baked Goods when full and predicted to succeed.
      if (cfg.grimoire.conjure && full && m.magic >= cost('conjure baked goods') && m.magicM < fthofCost) {
        var c = cfg.grimoire.predict ? predict('conjure baked goods', 0) : { success: true };
        if (c.success) cast('conjure baked goods', 'magic full; +30 min of CpS (capped at 15% of bank)');
        else if (cfg.grimoire.skipBadOutcomes) { var s2 = bestSkip(true, false); if (s2) cast(s2.key, 'skipping a predicted Conjure Baked Goods backfire; ' + s2.why); }
      }
    }
  };
})();

/* ===== engines/combo.js ===== */
/* engines/combo.js — golden cookie combo orchestration.
 *
 * Watches natural buffs and, when a stack is worth amplifying:
 *   1. casts Force the Hand of Fate when the *predicted* outcome stacks with what is running (skipping one
 *      spell first when the outcome after the next one is the one that stacks), and dualcasts by selling
 *      Wizard towers when the second predicted outcome is worth more than buying them back
 *      (Click frenzy onto Frenzy/Harvest/Building special, Building special/Frenzy onto Click frenzy, Lucky onto Frenzy),
 *   2. sells buildings for Godzamok only when the extra click power over the remaining click-buff window
 *      exceeds the repurchase loss × safety factor, then hands rebuy targets to the purchase engine,
 *   3. optionally activates Sugar frenzy / a stock-market loan when the numbers say so,
 *   4. tells the clicker to run at maximum throughput.
 */
CCA.combo = (function () {
  var U = CCA.util;
  var state = { active: false, label: 'none', since: 0, sold: 0, casts: 0 };
  var GODZ_SELL = ['Farm', 'Mine', 'Factory', 'Shipment', 'Alchemy lab', 'Portal', 'Antimatter condenser', 'Prism',
    'Chancemaker', 'Fractal engine', 'Javascript console', 'Idleverse', 'Cortex baker'];

  function cpsBuffLeft(minMult) {
    var best = 0;
    for (var k in Game.buffs) {
      var b = Game.buffs[k];
      if (typeof b.multCpS !== 'undefined' && b.multCpS >= minMult) best = Math.max(best, b.time / Game.fps);
    }
    return best;
  }

  /** Why the predicted FtHoF outcome `p` is worth casting now inside the combo, or null. */
  function fthofReason(p, bm, clickLeft, cpsLeft) {
    var cfg = CCA.cfg();
    if (!p || !p.success) return null;
    if (p.outcome === 'click frenzy' && bm.cps >= cfg.grimoire.comboMinCpsMult && cpsLeft >= 6)
      return 'Click frenzy onto ×' + U.fmt(bm.cps) + ' CpS buffs (' + U.fmtTime(cpsLeft) + ' left)';
    if (p.outcome === 'building special' && (bm.click >= 10 || bm.cps >= cfg.grimoire.comboMinCpsMult))
      return 'Building special stacks with running buffs';
    if (p.outcome === 'frenzy' && clickLeft >= 4)
      return 'Frenzy multiplies the running click buff';
    if (p.outcome === 'multiply cookies' && bm.cps >= cfg.grimoire.comboMinCpsMult && clickLeft < 1)
      return 'Lucky during ×' + U.fmt(bm.cps) + ' CpS';
    if (p.outcome === 'free sugar lump') return 'free sugar lump';
    return null;
  }

  function castFthof(why) {
    var G = CCA.grimoire;
    if (!G.cast('hand of fate', why)) return false;
    var eff = G.popFresh();
    state.casts++;
    CCA.log('combo', 'FtHoF → ' + eff + '. ' + why + '.');
    return true;
  }

  /** Cast FtHoF when the predicted outcome stacks with the running buffs. If the next outcome doesn't but the
   *  one after does, first advance the spell count with the cheapest harmless spell when both fit in the
   *  magic available (no GFD here: its sub-spell would resolve a second later and change the count). */
  function tryFthof(bm, clickLeft) {
    var cfg = CCA.cfg(), G = CCA.grimoire, m = G.M();
    if (!m || !cfg.modules.grimoire || !cfg.grimoire.fthof || !cfg.grimoire.predict || G.busy()) return false;
    var c = G.cost('hand of fate');
    if (m.magic < c) return false;
    var cpsLeft = cpsBuffLeft(cfg.grimoire.comboMinCpsMult);
    var why = fthofReason(G.predict('hand of fate', 0), bm, clickLeft, cpsLeft);
    if (why) return castFthof(why);
    if (!cfg.grimoire.skipBadOutcomes) return false;
    var s = G.bestSkip(true, true, m.magic - c);
    if (!s) return false;
    var why2 = fthofReason(G.predict('hand of fate', 1), bm, clickLeft, cpsLeft);
    if (!why2) return false;
    if (!G.cast(s.key, 'combo: skipping one spell (' + s.why + ') to reach the next FtHoF')) return false;
    return castFthof(why2 + ' (after a skip)');
  }

  // ---- Dualcasting --------------------------------------------------------------------------------------
  // After a combo FtHoF, sell Wizard towers until max magic is low enough that FtHoF costs no more than the
  // magic left (max magic = floor(4 + T^0.6 + 15 ln((T + 10(L−1))/15 + 1)), cost = floor((10 + 0.6 max) ×
  // (1 − 0.1 × Supreme Intellect))), cast again, and have the purchase engine buy the towers back. Done only
  // when the predicted second outcome's estimated gain exceeds (rebuy price − sale refund) × sellSafety.
  function magicMFor(towers, lvl) {
    var t = Math.max(towers, 1), l = Math.max(lvl, 1);
    return Math.floor(4 + Math.pow(t, 0.6) + Math.log((t + (l - 1) * 10) / 15 + 1) * 15);
  }
  function fthofCostFor(maxMagic) {
    return Math.floor((10 + maxMagic * 0.6) * (1 - 0.1 * Game.auraMult('Supreme Intellect')));
  }
  /** Estimated cookies the outcome adds on top of the running buffs. */
  function outcomeGain(outcome, bm, clickLeft) {
    var cfg = CCA.cfg(), d = CCA.purchase.gcModel.durMod(false);
    var rate = Math.min(cfg.clicker.rate, 50) * 0.9, cps = Game.cookiesPs, click = Game.computedMouseCps;
    var cpsLeft = cpsBuffLeft(2);
    switch (outcome) {
      case 'click frenzy':
        if (Game.hasBuff('Click frenzy') || Game.hasBuff('Dragonflight')) return 0;
        var w = Math.ceil(13 * d), w1 = Math.min(w, cpsLeft);
        return 776 * rate * click * (w1 + (w - w1) / Math.max(bm.cps, 1));
      case 'building special':
        var n = 0, sum = 0;
        for (var k in Game.Objects) if (Game.Objects[k].amount >= 10) { n++; sum += Game.Objects[k].amount / 10; }
        if (!n) return 0;
        var t = Math.ceil(30 * d);
        return (sum / n) * (cps * t + rate * click * Math.min(t, clickLeft));
      case 'frenzy':
        if (Game.hasBuff('Frenzy')) return 0;
        var f = Math.ceil(77 * d);
        return 6 * (cps * f + rate * click * Math.min(f, clickLeft));
      case 'multiply cookies':
        return Math.min(Game.cookies * 0.15, cps * 900) + 13;
    }
    return 0;
  }
  function tryDualcast(bm, clickLeft) {
    var cfg = CCA.cfg(), G = CCA.grimoire, m = G.M();
    if (!m || !cfg.grimoire.dualcast || !cfg.grimoire.fthof || !cfg.grimoire.predict || G.busy()) return false;
    var tw = Game.Objects['Wizard tower'], T = tw.amount, L = m.magic;
    if (L >= G.cost('hand of fate') || T < 2) return false;
    var p = G.predict('hand of fate', 0);
    if (!fthofReason(p, bm, clickLeft, cpsBuffLeft(cfg.grimoire.comboMinCpsMult))) return false;
    var gain = outcomeGain(p.outcome, bm, clickLeft);
    if (!(gain > 0)) return false;
    var T2 = 0;
    for (var t = T - 1; t >= 1; t--) { var Mt = magicMFor(t, tw.level); if (fthofCostFor(Mt) <= Math.min(Mt, L)) { T2 = t; break; } }
    if (!T2) return false;
    var k = T - T2, loss = U.sumPriceToRebuy(tw, k) - tw.getReverseSumPrice(k);
    if (gain <= loss * cfg.combo.sellSafety) return false;
    U.buyModeGuard(function () { tw.sell(k); });
    CCA.purchase.setRestore('Wizard tower', T);
    m.computeMagicM();
    CCA.log('combo', 'Dualcast: sold ' + k + ' Wizard towers (max magic ' + Math.floor(m.magicM) + ', FtHoF cost ' + G.cost('hand of fate') + ', magic ' + Math.floor(m.magic) +
      ') for a second FtHoF predicted ' + p.outcome + ': gain ≈ ' + U.fmt(gain) + ' vs rebuy loss ' + U.fmt(loss) + '; rebuying.');
    CCA.purchase.invalidate();
    var p2 = G.predict('hand of fate', 0);
    if (m.magic < G.cost('hand of fate') || !p2.success || p2.outcome !== p.outcome) { CCA.log('combo', 'Dualcast aborted: the second cast is no longer possible as predicted.'); return false; }
    return castFthof('dualcast: ' + p.outcome);
  }

  function tryGodzamok(bm, clickLeft) {
    var cfg = CCA.cfg();
    if (!cfg.combo.godzamok) return;
    var lvl = U.godLevel('ruin');
    if (!lvl || Game.hasBuff('Devastation') || bm.click < 10 || clickLeft < 4) return;
    var per = { 1: 0.01, 2: 0.005, 3: 0.0025 }[lvl];
    var window = Math.min(10, clickLeft);
    var clicks = 50 * 0.9 * window;
    var perClick = Game.computedMouseCps;
    var list = GODZ_SELL.slice();
    if (!cfg.modules.market || !U.minigame('Bank')) list.push('Bank');
    var plan = [], total = 0;
    list.forEach(function (name) {
      var me = Game.Objects[name];
      if (!me || me.amount <= 0) return;
      var n = me.amount;
      var back = me.getReverseSumPrice(n);
      var rebuy = U.sumPriceToRebuy(me, n);
      var loss = rebuy - back;
      var gain = clicks * perClick * n * per;
      if (gain > loss * cfg.combo.sellSafety) { plan.push({ me: me, n: n, gain: gain, loss: loss }); total += n; }
    });
    if (!plan.length) return;
    var g = 0, l = 0;
    U.buyModeGuard(function () {
      plan.forEach(function (x) {
        var want = x.me.amount;
        x.me.sell(x.n);
        CCA.purchase.setRestore(x.me.name, want);
        g += x.gain; l += x.loss;
      });
    });
    state.sold += total;
    CCA.log('combo', 'Godzamok: sold ' + plan.map(function (x) { return x.n + ' ' + x.me.name; }).join(', ') +
      ' → +' + (total * per * 100).toFixed(0) + '% click power for ' + U.fmtTime(window) + '. Expected gain ' + U.fmt(g) + ' vs rebuy loss ' + U.fmt(l) + '; rebuying now.');
    CCA.purchase.invalidate();
  }

  function trySugarFrenzy(bm) {
    var cfg = CCA.cfg();
    if (!cfg.combo.sugarFrenzy) return;
    var u = Game.Upgrades['Sugar frenzy'];
    if (!u || !u.unlocked || u.bought || bm.click < 10 || bm.cps < 7) return;
    if (Game.lumps < 1 + cfg.lumps.reserve) return;
    U.quietLumps(function () { u.buy(); });
    if (u.bought) CCA.log('combo', 'Activated Sugar frenzy (×3 CpS for 1 h) during a ×' + U.fmt(bm.click) + ' click combo.');
  }

  function tryLoan(bm, clickLeft) {
    var cfg = CCA.cfg();
    if (!cfg.combo.loans || !cfg.modules.market) return;
    var M = U.minigame('Bank');
    if (!M || Game.hasBuff('Loan 1') || Game.hasBuff('Loan 1 (interest)')) return;
    if (bm.click < 10 || clickLeft < 8) return;
    // Loan 1: ×1.5 CpS for 2 min, 20% of bank down, then ×0.25 CpS for 4 min.
    var nowRate = Game.cookiesPs + 45 * Game.computedMouseCps;
    var extra = 0.5 * nowRate * Math.min(clickLeft, 120);
    var cost = Game.cookies * 0.2 + 0.75 * U.baseCps() * 240;
    if (extra > 2 * cost) {
      if (M.takeLoan(1)) CCA.log('combo', 'Took Loan 1: expected +' + U.fmt(extra) + ' vs cost ' + U.fmt(cost) + '.');
    }
  }

  return {
    state: state,
    _dualcast: tryDualcast, _magicMFor: magicMFor, _fthofCostFor: fthofCostFor, // for tests
    tick: function () {
      if (U.gameBusy()) return;
      var cfg = CCA.cfg();
      var bm = U.buffMults();
      var clickLeft = U.clickBuffLeft(10);
      var was = state.active;
      state.active = bm.click >= 10 || bm.cps >= cfg.grimoire.comboMinCpsMult * 2 || !!Game.buffs['Devastation'];
      state.label = state.active ? ('×' + U.fmt(bm.cps) + ' CpS, ×' + U.fmt(bm.click) + ' click') : 'none';
      if (state.active && !was) { state.since = Date.now(); CCA.log('combo', 'Combo window opened: ' + state.label + '.'); }
      if (!state.active && was) CCA.log('combo', 'Combo window closed after ' + U.fmtTime((Date.now() - state.since) / 1000) + '.');
      if (cfg.mode === 'idle') return;
      if (tryFthof(bm, clickLeft)) { bm = U.buffMults(); clickLeft = U.clickBuffLeft(10); tryDualcast(bm, clickLeft); }
      bm = U.buffMults(); clickLeft = U.clickBuffLeft(10);
      tryGodzamok(bm, clickLeft);
      trySugarFrenzy(bm);
      tryLoan(bm, clickLeft);
    }
  };
})();

/* ===== minigames/pantheon.js ===== */
/* minigames/pantheon.js — spirit selection with swap budgeting.
 * Slots: 0 = diamond (full effect), 1 = ruby, 2 = jade. Swaps regenerate (1 h / 4 h / 16 h depending on how many are left).
 * Gods are slotted through the game's own drag-and-drop handler (M.dropGod) so DOM, swap cost and sounds stay consistent.
 *
 * God keys: asceticism=Holobore, decadence=Vomitrax, ruin=Godzamok, ages=Cyclius, seasons=Selebrak, creation=Dotjeiess,
 *           labor=Muridal, industry=Jeremy, mother=Mokalsium, scorn=Skruuia, order=Rigidel
 */
CCA.pantheon = (function () {
  var U = CCA.util;
  var tempUntil = 0; // while a temporary swap (e.g. Skruuia for a wrinkler pop) is in effect
  var lastChange = 0;

  // Presets from the wiki Pantheon page, keyed by mode and progression.
  function preset() {
    var cfg = CCA.cfg();
    var mode = cfg.mode;
    if (mode === 'hybrid') mode = (cfg.modules.combo && U.minigame('Wizard tower')) ? 'active' : 'idle';
    if (mode === 'active') return ['ruin', 'mother', 'labor'];        // Godzamok, Mokalsium, Muridal
    if (Game.prestige < 365) return ['asceticism', 'industry', 'mother']; // Holobore, Jeremy, Mokalsium
    return ['mother', 'asceticism', 'industry'];                      // Mokalsium, Holobore, Jeremy
  }

  function slotGod(M, key, slot, why) {
    var god = M.gods[key];
    if (!god || god.slot === slot) return false;
    if (M.swaps < 1) return false;
    M.dragging = god;
    M.slotHovered = slot;
    try { M.dropGod(); } finally { M.slotHovered = -1; M.dragging = false; }
    if (god.slot === slot) { lastChange = Date.now(); CCA.log('pantheon', 'Slotted ' + god.name.split(',')[0] + ' in ' + ['diamond', 'ruby', 'jade'][slot] + ' — ' + why + ' (swaps left ' + M.swaps + ').'); return true; }
    return false;
  }

  return {
    M: function () { return U.minigame('Temple'); },
    preset: preset,
    slotGod: function (key, slot, why) { var M = U.minigame('Temple'); return M ? slotGod(M, key, slot, why) : false; },
    /** Temporarily slot a god (e.g. Skruuia before popping wrinklers). */
    temporary: function (key, slot, why, seconds) {
      var M = U.minigame('Temple'); if (!M) return false;
      if (slotGod(M, key, slot, why)) { tempUntil = Date.now() + (seconds || 5) * 1000; return true; }
      return false;
    },
    status: function () {
      var M = U.minigame('Temple'); if (!M) return null;
      return { slots: M.slot.map(function (id) { return id === -1 ? '—' : M.godsById[id].name.split(',')[0]; }), swaps: M.swaps };
    },
    tick: function () {
      var M = U.minigame('Temple');
      if (!M || U.gameBusy() || Date.now() < tempUntil) return;
      if (CCA.combo && CCA.combo.state.active) return; // never reshuffle mid-combo
      var want = preset();
      // Keep one swap in reserve for tactical use unless a slot is empty.
      for (var s = 0; s < 3; s++) {
        if (s >= want.length) break;
        var cur = M.slot[s];
        var wantGod = M.gods[want[s]];
        if (!wantGod || cur === wantGod.id) continue;
        var empty = cur === -1;
        if (!empty && M.swaps < 2) return;
        if (!empty && Date.now() - lastChange < 60 * 1000) return;
        slotGod(M, want[s], s, 'preset for ' + CCA.cfg().mode + ' mode');
        return; // one change per tick
      }
    }
  };
})();

/* ===== engines/wrinklers.js ===== */
/* engines/wrinklers.js — Grandmapocalypse policy and wrinkler popping.
 *
 * With N wrinklers feeding, each eats 5% of CpS and returns it ×1.1 (more with Sacrilegious corruption,
 * Wrinklerspawn, Skruuia, Dragon Guts; ×3 for shiny ones) when popped, so total output grows like
 * (1 − 0.05N) + 0.05N·N·1.1. Keeping a full set is the long-term optimum; popping costs that compounding.
 * We pop only when the cookies buy something concrete:
 *   - the top-ranked purchase becomes affordable now and would otherwise take > 10 min to save for,
 *   - right before ascending (all cookies count toward prestige),
 *   - seasonal drop farming (Halloween cookies / Easter eggs) when enabled.
 * Shiny wrinklers (type 1) are never popped unless explicitly allowed.
 */
CCA.wrinklers = (function () {
  var U = CCA.util;
  var lastPop = 0;

  function popMult(w) {
    var m = 1.1;
    if (Game.Has('Sacrilegious corruption')) m *= 1.05;
    m *= 1 + Game.auraMult('Dragon Guts') * 0.2;
    if (w.type === 1) m *= 3;
    if (Game.Has('Wrinklerspawn')) m *= 1.05;
    var g = U.godLevel('scorn');
    if (g === 1) m *= 1.15; else if (g === 2) m *= 1.1; else if (g === 3) m *= 1.05;
    return m;
  }

  function list() {
    var out = [];
    for (var i = 0; i < Game.wrinklers.length; i++) {
      var w = Game.wrinklers[i];
      if (w.phase > 0 && w.hp > 0) out.push({ w: w, value: w.sucked * popMult(w), shiny: w.type === 1 });
    }
    return out;
  }

  /**
   * Pop wrinklers and collect their cookies *synchronously*, through the game's own death code.
   *
   * In v2.058 a wrinkler is only paid out inside Game.UpdateWrinklers() (`if (me.hp<=0.5 && me.phase>0)`:
   * multiplier, drops, Game.Earn(me.sucked), then `phase=0; sucked=0`). Setting hp alone defers that to the
   * next game frame, so we call Game.UpdateWrinklers() once ourselves. The death branch clears phase and
   * sucked, so the game's next frame cannot pay the same wrinkler twice. Wrinklers not in `entries`
   * (e.g. shiny ones) keep hp > 0.5 and are not touched by the death branch.
   *
   * Returns { n, expected, gained, ok }. ok means every target died and Game.cookiesEarned rose by the
   * expected payout (within floating-point tolerance).
   */
  function pop(entries, why) {
    var res = { n: 0, expected: 0, gained: 0, ok: true };
    if (!entries.length) return res;
    var targets = entries.map(function (e) { return e.w; });
    targets.forEach(function (w) { res.expected += w.sucked * popMult(w); });
    var earned0 = Game.cookiesEarned;
    targets.forEach(function (w) { w.hp = -10; });
    try { Game.UpdateWrinklers(); }
    catch (err) { res.ok = false; CCA.log('wrinklers', 'Game.UpdateWrinklers failed: ' + err.message, 'error'); }
    res.gained = Game.cookiesEarned - earned0;
    res.n = targets.length;
    var allDead = targets.every(function (w) { return w.phase === 0 && w.sucked === 0; });
    // The loop body feeds a phase-2 wrinkler one more frame (cookiesPs/fps × cpsSucked) before its death
    // check, so the payout may exceed the pre-pop value by at most that much per wrinkler.
    var oneFrame = 0;
    targets.forEach(function (w) { oneFrame += (Game.cookiesPs / Game.fps) * Game.cpsSucked * popMult(w); });
    // A double cannot resolve differences far below the bank's magnitude: at a 1e20 bank one ulp is ~16k
    // cookies, so allow a few ulps of Game.cookiesEarned on top of the relative tolerance.
    var tol = Math.max(1, Math.abs(res.expected) * 1e-9, Math.abs(earned0) * Number.EPSILON * 8);
    if (!allDead || res.gained < res.expected - tol || res.gained > res.expected + oneFrame * 1.01 + tol) res.ok = false;
    lastPop = Date.now();
    CCA.log('wrinklers', 'Popped ' + res.n + ' wrinkler' + (res.n > 1 ? 's' : '') + ' for ' + U.fmt(res.gained) + ' — ' + why + '.' +
      (res.ok ? '' : ' Payout check FAILED (expected ' + U.fmt(res.expected) + (allDead ? '' : ', some wrinklers still alive') + ').'), res.ok ? 'info' : 'error');
    return res;
  }

  // True while a shiny wrinkler lives and popping shinies is not allowed. The game pops every wrinkler when
  // the last Grandma is sold or sacrificed, and when Elder Pledge/Covenant is bought (Game.CollectWrinklers).
  function shinyProtected() {
    return !CCA.cfg().wrinklers.allowShiny && list().some(function (e) { return e.shiny; });
  }

  function grandmaPolicyTick() {
    var policy = CCA.purchase.grandmaPolicy();
    var pledge = Game.Upgrades['Elder Pledge'], cov = Game.Upgrades['Elder Covenant'], revoke = Game.Upgrades['Revoke Elder Covenant'];
    var spend = Game.cookies - CCA.purchase.reserve();
    // Elder Pledge and Elder Covenant call Game.CollectWrinklers(), which pops every wrinkler, shiny ones
    // included. Don't buy either while a shiny is alive and popping shinies isn't allowed.
    if (shinyProtected() && policy !== 'embrace') return;
    if (policy === 'covenant') {
      if (cov && cov.unlocked && !cov.bought && cov.getPrice() <= spend) { if (cov.buy()) CCA.log('wrinklers', 'Signed the Elder Covenant (policy: covenant).'); }
      else if (pledge && pledge.unlocked && !pledge.bought && Game.elderWrath > 0 && pledge.getPrice() <= spend * 0.1) { if (pledge.buy()) CCA.log('wrinklers', 'Elder Pledge while the Covenant is unaffordable.'); }
    } else if (policy === 'pledge') {
      if (pledge && pledge.unlocked && !pledge.bought && Game.elderWrath > 0 && pledge.getPrice() <= spend * 0.1) {
        list().filter(function (e) { return !e.shiny || CCA.cfg().wrinklers.allowShiny; }).length && pop(list().filter(function (e) { return !e.shiny || CCA.cfg().wrinklers.allowShiny; }), 'Elder Pledge removes wrinklers; collecting first');
        if (pledge.buy()) CCA.log('wrinklers', 'Bought Elder Pledge (policy: pledge).');
      }
    } else if (policy === 'embrace') {
      if (Game.Has('Elder Covenant') && revoke && revoke.unlocked && !revoke.bought && revoke.getPrice() <= spend * 0.05) {
        if (revoke.buy()) CCA.log('wrinklers', 'Revoked the Elder Covenant (policy: embrace).');
      }
    }
  }

  return {
    list: list,
    popMult: popMult,
    shinyProtected: shinyProtected,
    /** Pops every live wrinkler (shiny ones only if includeShiny) and returns pop()'s verification result. */
    popAll: function (why, includeShiny) {
      return pop(list().filter(function (e) { return includeShiny || !e.shiny; }), why);
    },
    status: function () {
      var l = list(), tot = 0, shiny = 0;
      l.forEach(function (e) { tot += e.value; if (e.shiny) shiny++; });
      return { n: l.length, max: Game.getWrinklersMax(), value: tot, shiny: shiny, wrath: Game.elderWrath, sucked: Game.cpsSucked };
    },
    tick: function () {
      if (U.gameBusy()) return;
      var cfg = CCA.cfg();
      grandmaPolicyTick();
      var l = list().filter(function (e) { return !e.shiny || cfg.wrinklers.allowShiny; });
      if (!l.length || Date.now() - lastPop < 5000) return;

      // Seasonal drop farming: wrinklers drop Halloween cookies / Easter eggs when popped.
      if (cfg.wrinklers.popForSeasonDrops && CCA.seasons && CCA.seasons.wantsWrinklerDrops()) {
        var ripe = l.filter(function (e) { return e.w.sucked > U.baseCps() * 60; }).slice(0, 1);
        if (ripe.length) { pop(ripe, Game.season + ' drop farming'); return; }
      }

      if (!cfg.wrinklers.popForPurchase) return;
      var d = CCA.purchase.lastDecision();
      if (!d || !d.best || d.best.affordable) return;
      var gap = d.best.price - d.spendable;
      if (gap <= 0 || gap / d.income < 600) return; // would have it within 10 min anyway
      var total = 0; l.forEach(function (e) { total += e.value; });
      if (total < gap) return;
      // Pop the fullest wrinklers until the gap is covered (fewest wrinklers reset).
      l.sort(function (a, b) { return b.value - a.value; });
      var pick = [], acc = 0;
      for (var i = 0; i < l.length && acc < gap; i++) { pick.push(l[i]); acc += l[i].value; }
      if (cfg.wrinklers.skruuiaSwap && CCA.cfg().modules.pantheon && acc > U.baseCps() * 3600 && !U.godLevel('scorn')) {
        var M = CCA.pantheon.M();
        if (M && M.swaps >= 2) CCA.pantheon.temporary('scorn', 0, 'boosts this wrinkler pop by 15%', 5);
        pick.forEach(function (e) { e.value = e.w.sucked * popMult(e.w); });
      }
      pop(pick, 'funds ' + (d.best.kind === 'building' ? d.best.n + '× ' + d.best.name : '"' + d.best.name + '"') + ' ' + U.fmtTime(gap / d.income) + ' sooner');
      CCA.purchase.invalidate();
    }
  };
})();

/* ===== engines/ascension.js ===== */
/* engines/ascension.js — ascension timing, heavenly upgrades, permanent slots, reincarnation.
 *
 * Automatic ascension only runs when settings.ascension.auto is true. Born Again (challenge mode)
 * is never selected; hard reset is never called. A save backup is written before every ascension.
 *
 * Heavenly upgrade order follows the cookieclicker.wiki.gg Ascension guide milestones
 * (first ascension ≈ 365 prestige, then grouped milestones). Names are validated against the live
 * game at runtime; unknown names are skipped with a log line.
 */
CCA.ascension = (function () {
  var U = CCA.util;
  var phase = 'idle'; // idle | preparing | ascending | heaven | reincarnating
  var phaseAt = 0;
  var holdUntil = 0; // after an aborted attempt, wait before trying again

  var MILESTONES = [
    ['Legacy', 'Heavenly cookies', 'How to bake your dragon', 'Box of brand biscuits', 'Tin of british tea biscuits', 'Box of macarons', 'Heavenly luck', 'Permanent upgrade slot I', 'Heralds'],
    ['Season switcher', 'Golden switch', 'Tin of butter cookies', 'Starter kit'],
    ['Twin Gates of Transcendence', 'Angels', 'Archangels', 'Virtues', 'Dominions', 'Kitten angels', 'Persistent memory'],
    ['Lasting fortune', 'Lucky digit', 'Starter kitchen', 'Classic dairy selection', 'Basic wallpaper assortment', 'Halo gloves'],
    ['Decisive fate', 'Permanent upgrade slot II', 'Residual luck'],
    ['Synergies Vol. I', 'Satan', 'Abaddon', 'Mammon', 'Belphegor', 'Divine discounts', 'Divine sales', 'Divine bakeries'],
    ['Synergies Vol. II', 'Beelzebub', 'Seraphim', 'Asmodeus', 'Cherubim', 'Lucky number'],
    ['Unshackled cursors', 'Unshackled flavor', 'Label printer', 'Genius accounting', 'Inspired checklist'],
    ['Starlove', 'Starsnow', 'Starspawn', 'Startrade', 'Starterror', 'Wrinkly cookies', 'Elder spice', 'Sacrilegious corruption', 'Unholy bait',
      'Permanent upgrade slot III', 'Five-finger discount', 'Wrapping paper', 'Distilled essence of redoubled luck', 'Lucky payout', 'Stevia Caelestis'],
    ['Sugar crystal cookies', 'Sugar baking', 'Permanent upgrade slot IV'],
    ['Sugar aging process', 'Sugar craving', 'Diabetica Daemonicus', 'Aura gloves', 'Keepsakes', 'Eye of the wrinkler', 'Chimera', 'Lucifer', 'God'],
    ['Cat ladies', 'Kitten wages', 'Reinforced membrane', 'Shimmering veil', 'Sucralosia Inutilis'],
    ['Fortune cookies', 'Permanent upgrade slot V', 'Pet the dragon'],
    ['Box of pastries', 'Box of maybe cookies', 'Box of not cookies', 'Cosmic beginner\'s luck'],
    ['Luminous gloves', 'Milkhelp® lactose intolerance relief tablets', 'Delicate touch']
  ];
  var SLOT_NAMES = ['Permanent upgrade slot I', 'Permanent upgrade slot II', 'Permanent upgrade slot III', 'Permanent upgrade slot IV', 'Permanent upgrade slot V'];

  function findUpgrade(name) {
    if (Game.Upgrades[name] && Game.Upgrades[name].pool === 'prestige') return Game.Upgrades[name];
    var low = name.toLowerCase();
    for (var i = 0; i < Game.PrestigeUpgrades.length; i++) { var u = Game.PrestigeUpgrades[i]; if (u.name.toLowerCase() === low) return u; }
    return null;
  }

  /** Total chips needed to buy `u` plus every unbought ancestor. */
  function pathCost(u, seen) {
    seen = seen || {};
    if (!u || u.bought || seen[u.id]) return 0;
    seen[u.id] = 1;
    var c = u.getPrice();
    (u.parents || []).forEach(function (p) { if (p !== -1 && p) c += pathCost(p, seen); });
    return c;
  }

  function buyWithParents(u) {
    if (!u || u.bought) return true;
    for (var i = 0; i < (u.parents || []).length; i++) { var p = u.parents[i]; if (p !== -1 && p && !p.bought && !buyWithParents(p)) return false; }
    if (u.showIf && !u.showIf()) return false;
    if (Game.heavenlyChips < u.getPrice()) return false;
    Game.PurchaseHeavenlyUpgrade(u.id);
    if (u.bought) CCA.log('ascension', 'Bought heavenly upgrade "' + u.name + '" for ' + U.fmt(u.getPrice()) + ' chips.');
    return !!u.bought;
  }

  function nextMilestone() {
    for (var i = 0; i < MILESTONES.length; i++) {
      var group = MILESTONES[i].map(findUpgrade).filter(function (u) { return u && !u.bought; });
      if (group.length) {
        var seen = {}, cost = 0;
        group.forEach(function (u) { cost += pathCost(u, seen); });
        return { index: i, upgrades: group, cost: cost };
      }
    }
    return null;
  }

  function pendingPrestige() {
    return Math.floor(Game.HowMuchPrestige(Game.cookiesReset + Game.cookiesEarned)) - Math.floor(Game.prestige);
  }

  /** Should we ascend now? Returns a reason string or null. */
  function decide() {
    var cfg = CCA.cfg().ascension;
    var pend = pendingPrestige();
    if (pend < 1) return null;
    if ((Date.now() - Game.startDate) / 60000 < cfg.minRunMinutes) return null;
    if (CCA.combo && CCA.combo.state.active) return null;
    if (Game.prestige < cfg.firstPrestige) {
      return (Game.prestige + pend >= cfg.firstPrestige) ? 'reached the first-ascension target of ' + cfg.firstPrestige + ' prestige' : null;
    }
    if (pend >= Game.prestige * cfg.minGainRatio) return 'pending prestige +' + U.fmt(pend) + ' ≥ ' + cfg.minGainRatio + '× current';
    if (cfg.milestoneMode) {
      var ms = nextMilestone();
      if (ms && Game.heavenlyChips + pend >= ms.cost && pend >= Game.prestige * 0.1)
        return 'chips after ascending cover milestone #' + (ms.index + 1) + ' (' + ms.upgrades.map(function (u) { return u.name; }).join(', ') + ')';
    }
    return null;
  }

  function backup(tag) {
    return !!CCA.save.backup('ascension', 'automatic, before ' + (tag || 'ascension'));
  }

  /**
   * Last steps before Game.Ascend, strictly in this order, each verified:
   *   1. pop wrinklers (shiny only if allowed); their payout is processed synchronously by the game's own
   *      death code and checked against the expected amount (see CCA.wrinklers.pop);
   *   2. sell every building (keeping one Grandma while any wrinkler is still alive: selling the last
   *      Grandma makes the game call CollectWrinklers(), which would pop a protected shiny wrinkler);
   *   3. open the Chocolate egg: +5% of the bank, which now includes the wrinkler and sale proceeds.
   * Returns { ok, why }. On any failed check the caller aborts the ascension; nothing irreversible
   * (selling, the egg, ascending) happens after a failed wrinkler check.
   */
  function prepare() {
    var cfg = CCA.cfg();
    var report = { wrinklers: 0, sold: 0, egg: 0 };
    if (cfg.wrinklers.popBeforeAscend) {
      var r = CCA.wrinklers.popAll('ascending soon', cfg.wrinklers.allowShiny);
      if (!r.ok) return { ok: false, why: 'wrinkler payout could not be verified (expected ' + U.fmt(r.expected) + ', got ' + U.fmt(r.gained) + ')' };
      report.wrinklers = r.gained;
    }
    if (cfg.ascension.sellAndEgg) {
      var egg = Game.Upgrades['Chocolate egg'];
      if (egg && egg.unlocked && !egg.bought) {
        var c0 = Game.cookies;
        var keepGrandma = CCA.wrinklers.list().length > 0;
        U.buyModeGuard(function () {
          for (var i in Game.Objects) {
            var me = Game.Objects[i], n = me.amount - (keepGrandma && i === 'Grandma' ? 1 : 0);
            if (n > 0) me.sell(n);
          }
        });
        if (keepGrandma && CCA.wrinklers.list().length === 0) return { ok: false, why: 'a wrinkler was popped while selling' };
        report.sold = Game.cookies - c0;
        var bank = Game.cookies, price = egg.getPrice(), e0 = Game.cookiesEarned;
        if (price > bank) return { ok: false, why: 'Chocolate egg costs more than the bank after selling' };
        egg.buy();
        report.egg = Game.cookiesEarned - e0;
        // The egg pays 5% of the bank at the moment it opens; the bank already contains the wrinkler cookies.
        if (!egg.bought || report.egg < (bank - price) * 0.05 * (1 - 1e-9))
          return { ok: false, why: 'Chocolate egg payout could not be verified (got ' + U.fmt(report.egg) + ' from a ' + U.fmt(bank) + ' bank)' };
      }
    }
    CCA.log('ascension', 'Prepared: wrinklers +' + U.fmt(report.wrinklers) + ', buildings sold +' + U.fmt(report.sold) +
      ', Chocolate egg +' + U.fmt(report.egg) + ' (5% of a bank that already included the wrinkler and sale cookies).');
    return { ok: true, report: report };
  }

  function permanentSlots() {
    var mode = CCA.cfg().mode;
    var cands = [];
    for (var i in Game.Upgrades) {
      var me = Game.Upgrades[i];
      if (me.bought && me.unlocked && !me.noPerm && (me.pool === '' || me.pool === 'cookie')) cands.push(me);
    }
    var taken = {};
    function best(filter) {
      var b = null;
      cands.forEach(function (u) { if (!taken[u.id] && filter(u) && (!b || u.getPrice() > b.getPrice())) b = u; });
      return b;
    }
    var pickers = [
      function () { return best(function (u) { return u.kitten; }); },
      function () { return mode === 'idle' ? best(function (u) { return u.pool === 'cookie'; }) : (Game.Upgrades['Lucky day'].bought ? Game.Upgrades['Lucky day'] : null); },
      function () { return mode === 'idle' ? best(function (u) { return u.pool === 'cookie'; }) : (Game.Upgrades['Serendipity'].bought ? Game.Upgrades['Serendipity'] : null); },
      function () { return best(function (u) { return / fingers$/.test(u.name) || /^(Reinforced index finger|Carpal tunnel prevention cream|Ambidextrous)$/.test(u.name); }); },
      function () { return best(function (u) { return u.pool === 'cookie'; }); }
    ];
    for (var s = 0; s < 5; s++) {
      if (!Game.Has(SLOT_NAMES[s])) continue;
      var pick = pickers[s]() || best(function (u) { return u.pool === 'cookie'; }) || best(function () { return true; });
      if (!pick) continue;
      taken[pick.id] = 1;
      if (Game.permanentUpgrades[s] === pick.id) continue;
      Game.permanentUpgrades[s] = pick.id;
      taken[pick.id] = 1;
      CCA.log('ascension', 'Permanent slot ' + (s + 1) + ' ← "' + pick.name + '".');
    }
    Game.BuildAscendTree();
  }

  function heavenlyShopping() {
    // Milestones in order; within a milestone, cheapest path first so prerequisites go in early.
    var guard = 0;
    for (var i = 0; i < MILESTONES.length && guard < 200; i++) {
      var group = MILESTONES[i].map(findUpgrade).filter(function (u) { return u && !u.bought; });
      group.sort(function (a, b) { return pathCost(a) - pathCost(b); });
      for (var j = 0; j < group.length; j++) { guard++; buyWithParents(group[j]); }
      if (group.some(function (u) { return !u.bought; })) break; // save for the rest of this milestone next time
    }
    // Leftover chips: anything purchasable costing < 5% of remaining chips.
    var rest = Game.PrestigeUpgrades.filter(function (u) { return !u.bought && u.pool === 'prestige'; }).sort(function (a, b) { return a.getPrice() - b.getPrice(); });
    rest.forEach(function (u) { if (u.getPrice() < Game.heavenlyChips * 0.05) buyWithParents(u); });
  }

  return {
    pendingPrestige: pendingPrestige,
    nextMilestone: nextMilestone,
    decide: decide,
    backup: backup,
    prepare: prepare,
    busy: function () { return phase !== 'idle'; },
    phase: function () { return phase; },
    tick: function () {
      var cfg = CCA.cfg();
      if (!Game.ready) return;
      // Heaven screen: only act on it if we started this ascension (or auto is on).
      if (Game.OnAscend && !Game.AscendTimer) {
        if (!cfg.ascension.auto && phase === 'idle') return;
        if (phase !== 'heaven') { phase = 'heaven'; phaseAt = Date.now(); }
        if (Date.now() - phaseAt < 1500) return;
        heavenlyShopping();
        permanentSlots();
        Game.nextAscensionMode = 0; // never Born Again
        if (cfg.ascension.autoReincarnate) {
          phase = 'reincarnating';
          CCA.log('ascension', 'Reincarnating (prestige ' + U.fmt(Game.prestige) + ', chips ' + U.fmt(Game.heavenlyChips) + ').');
          Game.Reincarnate(1);
        }
        return;
      }
      if (phase === 'reincarnating' && !Game.OnAscend && !Game.ReincarnateTimer) { phase = 'idle'; CCA.purchase.invalidate(); return; }
      if (phase === 'ascending' && !Game.OnAscend && !Game.AscendTimer && Date.now() - phaseAt > 15000) { phase = 'idle'; return; }
      if (U.gameBusy() || !cfg.ascension.auto || phase !== 'idle' || Date.now() < holdUntil) return;
      var why = decide();
      if (!why) return;
      phase = 'preparing'; phaseAt = Date.now();
      CCA.log('ascension', 'Ascending: ' + why + '.');
      if (!backup('ascension')) { phase = 'idle'; holdUntil = Date.now() + 10 * 60000; CCA.log('ascension', 'Ascension aborted: the save backup failed (localStorage full?). Retrying in 10 min.', 'error'); return; }
      var prep = prepare();
      if (!prep.ok) {
        phase = 'idle'; holdUntil = Date.now() + 10 * 60000;
        CCA.log('ascension', 'Ascension aborted: ' + prep.why + '. Not ascending; will re-check in 10 min.', 'error');
        return;
      }
      phase = 'ascending'; phaseAt = Date.now();
      Game.Ascend(1);
    }
  };
})();

/* ===== engines/lumps.js ===== */
/* engines/lumps.js — sugar lump harvesting and spending.
 *
 * Harvest: only once the lump is ripe (harvesting while merely mature has a 50% chance of yielding nothing).
 * Spending plan (each step evaluated for opportunity cost):
 *   1. Unlock minigames: Wizard tower (Grimoire), Temple (Pantheon), Farm (Garden), Bank (Stock Market).
 *   2. Farm → level 9 (full 6×6 garden).
 *   3. Cursor → 10 (20 with Luminous gloves) once Aura gloves is owned (+5% click power per level).
 *   4. Otherwise the level-up with the best CpS gain per lump (each level adds +1% to that building).
 * Reserve: the configured reserve, raised to 100 while Sugar baking is owned (each unspent lump = +1% CpS, up to 100).
 */
CCA.lumps = (function () {
  var U = CCA.util;
  var MINIGAME_ORDER = ['Wizard tower', 'Temple', 'Farm', 'Bank'];

  function reserve() {
    var r = CCA.cfg().lumps.reserve;
    if (Game.Has('Sugar baking')) r = Math.max(r, 100);
    return r;
  }

  function levelUp(me, why) {
    var cost = me.level + 1;
    if (Game.lumps < cost) return false;
    var before = me.level;
    U.quietLumps(function () { me.levelUp(); });
    if (me.level > before) { CCA.log('lumps', 'Levelled ' + me.name + ' to ' + me.level + ' for ' + cost + ' lump' + (cost > 1 ? 's' : '') + ' — ' + why + '.'); return true; }
    return false;
  }

  function plan() {
    if (!Game.canLumps()) return null;
    // 1. minigames — always worth it, ignore Sugar baking reserve but keep the player's own reserve
    for (var i = 0; i < MINIGAME_ORDER.length; i++) {
      var me = Game.Objects[MINIGAME_ORDER[i]];
      if (me.level === 0 && me.amount > 0) return { me: me, why: 'unlocks the ' + me.minigameName + ' minigame', reserve: CCA.cfg().lumps.reserve };
    }
    var res = reserve();
    var farm = Game.Objects['Farm'];
    if (farm.level < 9 && CCA.cfg().modules.garden) return { me: farm, why: 'expands the garden plot (level 9 = 6×6)', reserve: res };
    var cur = Game.Objects['Cursor'];
    var cap = Game.Has('Luminous gloves') ? 20 : 10;
    if (Game.Has('Aura gloves') && cur.level < cap && CCA.cfg().mode !== 'idle') return { me: cur, why: 'Aura gloves: +5% click power per Cursor level', reserve: res };
    // 4. best CpS gain per lump
    var best = null, bestVal = 0;
    for (var k in Game.Objects) {
      var o = Game.Objects[k];
      if (o.amount <= 0) continue;
      var val = o.storedTotalCps * Game.globalCpsMult * 0.01 / (1 + o.level * 0.01) / (o.level + 1);
      if (val > bestVal) { bestVal = val; best = o; }
    }
    if (best) return { me: best, why: '+1% ' + best.name + ' CpS ≈ +' + U.fmt(bestVal * (best.level + 1)) + '/s, best gain per lump', reserve: res };
    return null;
  }

  return {
    plan: plan,
    reserve: reserve,
    status: function () {
      if (!Game.canLumps()) return null;
      var age = Date.now() - Game.lumpT;
      var p = plan();
      return { lumps: Game.lumps, type: Game.lumpCurrentType, ripeIn: Math.max(0, (Game.lumpRipeAge - age) / 1000), next: p ? p.me.name + ' → ' + (p.me.level + 1) : '—' };
    },
    tick: function () {
      var cfg = CCA.cfg();
      if (U.gameBusy() || !Game.canLumps()) return;
      if (cfg.lumps.harvest) {
        var age = Date.now() - Game.lumpT;
        if (age >= Game.lumpRipeAge && age < Game.lumpOverripeAge) {
          var before = Game.lumps, type = Game.lumpCurrentType || 0;
          Game.clickLump();
          if (Game.lumps > before) CCA.log('lumps', 'Harvested a ripe ' + ['normal', 'bifurcated', 'golden', 'meaty', 'caramelized'][type] + ' sugar lump → ' + Game.lumps + ' lumps.');
        }
      }
      if (!cfg.lumps.spend) return;
      var p = plan();
      if (p && Game.lumps - (p.me.level + 1) >= p.reserve) levelUp(p.me, p.why);
    }
  };
})();

/* ===== minigames/garden.js ===== */
/* minigames/garden.js — Garden manager working on M.plot / M.plants (real minigame state).
 *
 * Plans, in order:
 *   mutate  — pick the next locked seed whose parents are unlocked (recipes mirror M.getMuts in minigameGarden.js),
 *             lay parents out so as many empty tiles as possible touch the required mature parents (8-neighbourhood),
 *             stagger planting so both parents mature together, weed everything else, harvest the new plant when
 *             mature to unlock its seed. Soil: wood chips (×3 mutations) when available, else fertilizer.
 *   weeds   — Meddleweed, Brown mold and Crumbspore only come from empty dirt (Meddleweed) and from uprooting old
 *             Meddleweed; leave the plot empty and uproot old Meddleweed.
 *   produce — fill the plot with the production plant (Golden clover for golden-cookie play, Baker's wheat for idle,
 *             Bakeberry harvested at maturity, …). Clay soil for stronger passive effects.
 */
CCA.garden = (function () {
  var U = CCA.util;
  // child, parentA, parentB, needA, needB, maxA (optional: cap on total parentA neighbours)
  var RECIPES = [
    ['thumbcorn', 'bakerWheat', 'bakerWheat', 2, 0],
    ['cronerice', 'bakerWheat', 'thumbcorn', 1, 1],
    ['gildmillet', 'cronerice', 'thumbcorn', 1, 1],
    ['clover', 'bakerWheat', 'gildmillet', 1, 1],
    ['shimmerlily', 'clover', 'gildmillet', 1, 1],
    ['elderwort', 'shimmerlily', 'cronerice', 1, 1],
    ['goldenClover', 'bakerWheat', 'gildmillet', 1, 1],
    ['bakeberry', 'bakerWheat', 'bakerWheat', 2, 0],
    ['whiteMildew', 'brownMold', 'brownMold', 1, 0, 1],
    ['brownMold', 'whiteMildew', 'whiteMildew', 1, 0, 1],
    ['chocoroot', 'bakerWheat', 'brownMold', 1, 1],
    ['whiteChocoroot', 'chocoroot', 'whiteMildew', 1, 1],
    ['greenRot', 'whiteMildew', 'clover', 1, 1],
    ['keenmoss', 'greenRot', 'brownMold', 1, 1],
    ['wardlichen', 'cronerice', 'whiteMildew', 1, 1],
    ['drowsyfern', 'chocoroot', 'keenmoss', 1, 1],
    ['whiskerbloom', 'shimmerlily', 'whiteChocoroot', 1, 1],
    ['chimerose', 'shimmerlily', 'whiskerbloom', 1, 1],
    ['nursetulip', 'whiskerbloom', 'whiskerbloom', 2, 0],
    ['tidygrass', 'bakerWheat', 'whiteChocoroot', 1, 1],
    ['queenbeet', 'chocoroot', 'bakeberry', 1, 1],
    ['duketater', 'queenbeet', 'queenbeet', 2, 0],
    ['glovemorel', 'crumbspore', 'thumbcorn', 1, 1],
    ['cheapcap', 'crumbspore', 'shimmerlily', 1, 1],
    ['doughshroom', 'crumbspore', 'crumbspore', 2, 0],
    ['wrinklegill', 'crumbspore', 'brownMold', 1, 1],
    ['foolBolete', 'doughshroom', 'greenRot', 1, 1],
    ['ichorpuff', 'elderwort', 'crumbspore', 1, 1],
    ['shriekbulb', 'wrinklegill', 'elderwort', 1, 1],
    ['everdaisy', 'tidygrass', 'elderwort', 3, 3],
    ['queenbeetLump', 'queenbeet', 'queenbeet', 8, 0]
  ];
  var layoutCache = { key: '', layout: null, score: 0 };
  var freshCache = { key: '', layout: null, score: 0 }; // layouts that ignore existing parents (see choosePlan)
  var current = { kind: 'none', label: '' };
  var lastSoilLog = 0;

  function G() { return U.minigame('Farm'); }

  function cells(M) {
    var out = [];
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) if (M.isTileUnlocked(x, y)) out.push([x, y]);
    return out;
  }

  /** Score a role map: number of empty tiles whose neighbourhood satisfies the recipe. */
  function score(M, roles, r) {
    var good = 0, plants = 0;
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      if (!M.isTileUnlocked(x, y)) continue;
      var role = roles[y][x];
      if (role !== '_') { plants++; continue; }
      var a = 0, b = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx > 5 || ny > 5 || !M.isTileUnlocked(nx, ny)) continue;
        var rr = roles[ny][nx];
        if (rr === 'A') a++; else if (rr === 'B') b++;
      }
      if (r[1] === r[2]) a += b, b = 0;
      var ok = a >= r[3] && b >= (r[1] === r[2] ? 0 : r[4]);
      if (r[5] && a > r[5]) ok = false;
      if (ok) good++;
    }
    return good * 100 - plants;
  }

  function blank() { var g = []; for (var y = 0; y < 6; y++) g.push(['_', '_', '_', '_', '_', '_']); return g; }

  /**
   * The layout as it would really be once planted: plants already in the ground that we keep (parents of
   * this recipe, and plants whose seed isn't unlocked yet) override the target role of their tile.
   * This is how replanning works *around* existing plants instead of uprooting them.
   */
  function effective(M, g, r) {
    var e = g.map(function (row) { return row.slice(); });
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      if (!M.isTileUnlocked(x, y)) continue;
      var t = M.plot[y][x];
      if (t[0] <= 0) continue;
      var p = M.plantsById[t[0] - 1];
      if (p.key === r[1]) e[y][x] = 'A';
      else if (p.key === r[2]) e[y][x] = r[1] === r[2] ? 'A' : 'B';
      else if (!p.unlocked) e[y][x] = 'X';
    }
    return e;
  }
  function keptSignature(M, r) {
    var s = '';
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      var t = M.plot[y][x], p = t[0] > 0 ? M.plantsById[t[0] - 1] : null;
      s += !p ? '.' : p.key === r[1] ? 'a' : p.key === r[2] ? 'b' : !p.unlocked ? 'x' : '.';
    }
    return s;
  }

  // fresh: plan as if the existing parent plants were not there (used when they block every layout).
  function bestLayout(M, r, fresh) {
    var cache = fresh ? freshCache : layoutCache;
    var key = r[0] + '|' + M.parent.level + '|' + (fresh ? 'fresh|' : '') + keptSignature(M, r);
    if (cache.key === key) return cache;
    var prev = (!fresh && cache.recipe === r[0] && cache.level === M.parent.level) ? cache.layout : null;
    var cs = cells(M), best = null, bestScore = -1, bestRemoved = Infinity;
    // fresh: existing parents still count, except on tiles this layout clears ('_'). Among layouts with at least
    // one mutation tile, pick the one that removes the fewest parents; once they age out, the normal planner
    // (with hysteresis) moves to the best layout.
    function eff(g) {
      var e = effective(M, g, r);
      if (fresh) for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) if (g[y][x] === '_') e[y][x] = '_';
      return e;
    }
    function removed(g) {
      var n = 0;
      for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
        var t = M.plot[y][x];
        if (g[y][x] === '_' && t[0] > 0) { var k = M.plantsById[t[0] - 1].key; if (k === r[1] || k === r[2]) n++; }
      }
      return n;
    }
    function consider(g) {
      var s = score(M, eff(g), r);
      if (!fresh) { if (s > bestScore) { bestScore = s; best = g; } return; }
      if (s < 100) return;
      var rm = removed(g);
      if (rm < bestRemoved || (rm === bestRemoved && s > bestScore)) { bestRemoved = rm; bestScore = s; best = g; }
    }
    var same = r[1] === r[2];
    if (r[0] === 'queenbeetLump') {
      // 3×3 rings of queenbeet around an empty centre
      for (var oy = 0; oy < 3; oy++) for (var ox = 0; ox < 3; ox++) {
        var g = blank();
        cs.forEach(function (c) { var x = c[0], y = c[1]; g[y][x] = ((x + ox) % 3 === 1 && (y + oy) % 3 === 1) ? '_' : 'A'; });
        consider(g);
      }
    } else if (cs.length <= 9) {
      // brute force small plots
      var n = cs.length, total = Math.pow(3, n);
      for (var k = 0; k < total; k++) {
        var g2 = blank(), v = k;
        for (var i = 0; i < n; i++) { var d = v % 3; v = (v - d) / 3; g2[cs[i][1]][cs[i][0]] = d === 0 ? '_' : (d === 1 || same ? 'A' : 'B'); }
        consider(g2);
      }
    } else {
      ['row', 'col'].forEach(function (orient) {
        for (var off = 0; off < 3; off++) {
          var g3 = blank();
          cs.forEach(function (c) {
            var t = ((orient === 'row' ? c[1] : c[0]) + off) % 3;
            g3[c[1]][c[0]] = t === 1 ? '_' : (t === 0 || same ? 'A' : 'B');
          });
          consider(g3);
        }
      });
      if (r[5]) { // sparse single parents (exactly-one-neighbour recipes)
        for (var oy2 = 0; oy2 < 3; oy2++) for (var ox2 = 0; ox2 < 3; ox2++) {
          var g4 = blank();
          cs.forEach(function (c) { if ((c[0] + ox2) % 3 === 1 && (c[1] + oy2) % 3 === 1) g4[c[1]][c[0]] = 'A'; });
          consider(g4);
        }
      }
    }
    // Hysteresis: keep the current target layout unless another one gives at least one more mutation tile,
    // so planting our own parents never makes the target jump around.
    if (prev) { var ps = score(M, eff(prev), r); if (ps + 100 > bestScore) { best = prev; bestScore = ps; } }
    cache = { key: key, layout: best, score: bestScore, recipe: r[0], level: M.parent.level };
    if (fresh) freshCache = cache; else layoutCache = cache;
    return cache;
  }

  function unlocked(M, key) { return M.plants[key] && M.plants[key].unlocked; }

  function choosePlan(M) {
    var cfg = CCA.cfg().garden;
    if (cfg.mode !== 'produce') {
      for (var i = 0; i < RECIPES.length; i++) {
        var r = RECIPES[i];
        if (!M.plants[r[0]] || unlocked(M, r[0])) continue;
        if (!unlocked(M, r[1]) || !unlocked(M, r[2])) continue;
        var label = 'breeding ' + M.plants[r[0]].name + ' from ' + M.plants[r[1]].name + (r[1] !== r[2] ? ' + ' + M.plants[r[2]].name : ' ×' + r[3]);
        var L = bestLayout(M, r);
        if (L.score >= 100) return { kind: 'mutate', r: r, layout: L.layout, label: label };
        // Existing parents fill every tile a mutation could use (e.g. a small plot planted full). Plan on the
        // empty plot instead and clear only the parents standing on its mutation tiles; the rest stay.
        var F = bestLayout(M, r, true);
        if (F.score >= 100) return { kind: 'mutate', r: r, layout: F.layout, label: label, clearParents: true };
      }
      if (!unlocked(M, 'meddleweed') || !unlocked(M, 'brownMold') || !unlocked(M, 'crumbspore'))
        return { kind: 'weeds', label: 'growing Meddleweed for its seed and spores (Brown mold / Crumbspore)' };
    }
    return { kind: 'produce', plant: productionPlant(M), label: 'production' };
  }

  function productionPlant(M) {
    var p = CCA.cfg().garden.production, mode = CCA.cfg().mode;
    if (p !== 'auto' && unlocked(M, p)) return p;
    if (mode !== 'idle') return unlocked(M, 'goldenClover') ? 'goldenClover' : unlocked(M, 'clover') ? 'clover' : 'bakerWheat';
    return 'bakerWheat';
  }

  function soilId(M, key) { return M.soils[key] ? M.soils[key].id : 0; }
  function setSoil(M, key, why) {
    var s = M.soils[key];
    if (!s || M.soil === s.id || M.nextSoil > Date.now() || M.parent.amount < s.req) return;
    M.nextSoil = Date.now() + (Game.Has('Turbo-charged soil') ? 1 : 1000 * 60 * 10);
    M.toCompute = true; M.soil = s.id; M.computeStepT();
    if (M.buildPanel) try { M.buildPanel(); } catch (e) {}
    CCA.log('garden', 'Soil → ' + s.name + ' (' + why + ').');
  }

  function avgTicks(p) { return p.mature / Math.max(0.1, p.ageTick + p.ageTickR / 2); }

  function budget() { return Math.max(0, Game.cookies - CCA.purchase.reserve()) * CCA.cfg().garden.spendFraction; }

  function plant(M, x, y, key, why) {
    var p = M.plants[key];
    if (!p || !p.unlocked || !M.canPlant(p)) return false;
    if (M.getCost(p) > budget()) return false;
    var ok = M.useTool(p.id, x, y);
    if (ok) { M.toRebuild = true; CCA.log('garden', 'Planted ' + p.name + ' at (' + x + ',' + y + ') — ' + why + '.'); }
    return ok;
  }

  function harvest(M, x, y, why) {
    var t = M.plot[y][x], p = M.plantsById[t[0] - 1];
    if (M.harvest(x, y)) { M.toRebuild = true; if (why) CCA.log('garden', 'Removed ' + p.name + ' at (' + x + ',' + y + ') — ' + why + '.'); return true; }
    return false;
  }

  return {
    current: function () { return current; },
    status: function () {
      var M = G(); if (!M) return null;
      var ready = M.plantsUnlockedN >= M.plantsN;
      return { plan: current.label + (ready && CCA.cfg().garden.sacrifice ? ' · all seeds unlocked: sacrifice available in Settings' : ''),
        unlocked: M.plantsUnlockedN + '/' + M.plantsN, soil: M.soilsById[M.soil].name, size: cells(M).length, sacrificeReady: ready };
    },

    /**
     * Garden sacrifice (the game's own M.convert): destroys all crops, re-locks every seed except Baker's wheat,
     * gives 10 sugar lumps. Only from the Settings button, only with garden.sacrifice on, only when every seed is
     * unlocked, only after an explicit confirmation and a successful save backup. Never called automatically.
     */
    sacrifice: function () {
      var M = G();
      if (!M) { alert('Cookie Autopilot: the Garden is not unlocked.'); return false; }
      if (!CCA.cfg().garden.sacrifice) { alert('Cookie Autopilot: turn on "Offer garden sacrifice" in Settings first.'); return false; }
      if (M.plantsUnlockedN < M.plantsN) { alert('Cookie Autopilot: sacrificing is only possible once all ' + M.plantsN + ' seeds are unlocked (you have ' + M.plantsUnlockedN + ').'); return false; }
      if (!window.confirm('Sacrifice the garden?\n\nThis destroys every plant and RESETS YOUR SEED COLLECTION: every seed except Baker\'s wheat is locked again and must be bred again. In return you get 10 sugar lumps.\n\nYour save is backed up first.')) return false;
      if (!CCA.save.backup('sacrifice', 'before garden sacrifice')) { alert('Cookie Autopilot: the backup failed, so the garden was NOT sacrificed.'); return false; }
      var lumps = Game.lumps;
      M.convert();
      layoutCache.key = freshCache.key = '';
      var ok = Game.lumps >= lumps + 10 && M.plantsUnlockedN === 1;
      CCA.log('garden', ok ? 'Garden sacrificed at your request: +10 sugar lumps, seeds reset to Baker\'s wheat. Backup in the Backups tab.' : 'Garden sacrifice did not complete as expected.', ok ? 'info' : 'error');
      return ok;
    },
    tick: function () {
      var M = G();
      if (!M || U.gameBusy() || M.freeze) return;
      var plan = choosePlan(M);
      if (plan.label !== current.label) CCA.log('garden', 'Plan: ' + plan.label + '.');
      current = plan;

      // Soil
      if (plan.kind === 'mutate') setSoil(M, M.parent.amount >= M.soils.woodchips.req ? 'woodchips' : 'fertilizer', 'mutation speed');
      else if (plan.kind === 'weeds') setSoil(M, 'fertilizer', 'faster weed growth');
      else setSoil(M, M.parent.amount >= M.soils.clay.req ? 'clay' : 'fertilizer', 'stronger passive effects');

      // Timing: which parent matures slower?
      var slowKey = null, fastKey = null, delay = 0, slowMin = Infinity;
      if (plan.kind === 'mutate' && plan.r[1] !== plan.r[2]) {
        var pa = M.plants[plan.r[1]], pb = M.plants[plan.r[2]];
        if (avgTicks(pa) >= avgTicks(pb)) { slowKey = pa.key; fastKey = pb.key; } else { slowKey = pb.key; fastKey = pa.key; }
        delay = Math.abs(avgTicks(pa) - avgTicks(pb));
      }
      var cs = cells(M);
      if (slowKey) cs.forEach(function (c) {
        var t = M.plot[c[1]][c[0]];
        if (t[0] > 0 && M.plantsById[t[0] - 1].key === slowKey) {
          var sp = M.plants[slowKey];
          slowMin = Math.min(slowMin, t[1] / Math.max(0.1, sp.ageTick + sp.ageTickR / 2));
        }
      });

      for (var i = 0; i < cs.length; i++) {
        var x = cs[i][0], y = cs[i][1];
        var t = M.plot[y][x];
        var p = t[0] > 0 ? M.plantsById[t[0] - 1] : null;
        var age = t[1];
        // Any plant whose seed we don't have: let it mature, then harvest to unlock it.
        if (p && !p.unlocked) {
          if (age >= p.mature) { harvest(M, x, y); CCA.log('garden', 'Unlocked seed: ' + p.name + '!'); layoutCache.key = freshCache.key = ''; }
          continue;
        }
        if (plan.kind === 'weeds') {
          if (!p) continue;
          if (p.key === 'meddleweed') { if (age >= 85 && (!unlocked(M, 'brownMold') || !unlocked(M, 'crumbspore'))) harvest(M, x, y, 'old Meddleweed may drop spores when uprooted'); }
          else if (p.key !== 'brownMold' && p.key !== 'crumbspore') harvest(M, x, y, 'clearing ground for weeds');
          continue;
        }
        if (plan.kind === 'produce') {
          var want = plan.plant;
          if (p && p.key !== want) { harvest(M, x, y, 'not the production plant'); continue; }
          if (p && p.key === want && (want === 'bakeberry' || want === 'queenbeet') && age >= p.mature) { harvest(M, x, y, 'harvesting mature ' + p.name + ' for its reward'); continue; }
          if (!p) plant(M, x, y, want, 'production (' + M.plants[want].name + ')');
          continue;
        }
        // mutate
        var role = plan.layout[y][x];
        // Parents of the current recipe are never uprooted for layout reasons, wherever they stand:
        // the layout was chosen around them (effective()), and they still count as neighbours.
        var isParent = p && (p.key === plan.r[1] || p.key === plan.r[2]);
        if (role === '_') { if (p && (!isParent || plan.clearParents)) harvest(M, x, y, isParent ? 'parents fill the plot; freeing a mutation tile' : 'keeping mutation tile clear'); continue; }
        var key = role === 'A' ? plan.r[1] : plan.r[2];
        if (p && p.key !== key) { if (!isParent) harvest(M, x, y, 'wrong plant for the layout'); continue; }
        if (!p) {
          if (key === fastKey && delay > 0 && !(slowMin !== Infinity && slowMin >= delay)) continue; // wait so both mature together
          plant(M, x, y, key, plan.label);
        }
      }
    }
  };
})();

/* ===== minigames/market.js ===== */
/* minigames/market.js — Stock Market trading (optional module, off by default).
 *
 * Each good mean-reverts toward its resting value R = 10 + 10·id + (bank level − 1) (minigameMarket.js getRestingVal).
 * Strategy: buy when price < buyBelow·R and the short moving average has stopped falling; sell when
 * price > max(sellAbove·R, paid·1.2) and the short average turns down (or price is far above R).
 * Purchases are capped at spendFraction of the spendable bank. Brokers are hired when affordable
 * (they cut the 20% overhead permanently); office upgrades are taken when the Cursor sacrifice is cheap.
 * Loans are handled by the combo engine (and only when enabled).
 */
CCA.market = (function () {
  var U = CCA.util;
  var hist = {};       // id -> array of prices (newest last), our own longer history
  var paid = {};       // id -> average price paid ($ per unit)
  var lastTick = -1;

  function M() { return U.minigame('Bank'); }
  function ma(a, n) { if (a.length < n) return null; var s = 0; for (var i = a.length - n; i < a.length; i++) s += a[i]; return s / n; }

  function record(m) {
    for (var i = 0; i < m.goodsById.length; i++) {
      var g = m.goodsById[i];
      if (!hist[i]) hist[i] = g.vals.slice(0, 60).reverse(); // seed with the game's own history (newest first in game)
      else hist[i].push(g.val);
      if (hist[i].length > 400) hist[i].shift();
    }
  }

  return {
    status: function () {
      var m = M(); if (!m) return null;
      var held = 0, value = 0;
      m.goodsById.forEach(function (g) { if (g.stock > 0) { held++; value += g.stock * g.val; } });
      return { held: held, valueSec: value, profit: m.profit, brokers: m.brokers, office: m.officeLevel };
    },
    tick: function () {
      var m = M(), cfg = CCA.cfg().market;
      if (!m || U.gameBusy()) return;
      // brokers & office (independent of ticks)
      if (cfg.brokers && m.brokers < m.getMaxBrokers() && m.getBrokerPrice() <= Math.max(0, Game.cookies - CCA.purchase.reserve()) * 0.1) {
        Game.Spend(m.getBrokerPrice()); m.brokers++;
        CCA.log('market', 'Hired a stockbroker (overhead now ' + (20 * Math.pow(0.95, m.brokers)).toFixed(1) + '%).');
      }
      var off = m.offices[m.officeLevel];
      var cur = Game.Objects['Cursor'];
      if (cfg.office && off && off.cost && cur.amount >= off.cost[0] + 50 && cur.level >= off.cost[1]) {
        var lost = U.sumPriceToRebuy(cur, off.cost[0]);
        if (lost < U.baseCps() * 60) {
          cur.sacrifice(off.cost[0]); m.officeLevel++;
          CCA.log('market', 'Upgraded office to "' + m.offices[m.officeLevel].name + '" (sacrificed ' + off.cost[0] + ' cursors worth ' + U.fmt(lost) + ').');
        }
      }
      if (m.ticks === lastTick) return;
      lastTick = m.ticks;
      record(m);

      var spend = Math.max(0, Game.cookies - CCA.purchase.reserve()) * cfg.spendFraction;
      var overhead = 1 + 0.01 * (20 * Math.pow(0.95, m.brokers));
      for (var i = 0; i < m.goodsById.length; i++) {
        var g = m.goodsById[i];
        if (!g.active && g.active !== undefined) continue;
        var h = hist[i], R = m.getRestingVal(i), price = g.val;
        var s3 = ma(h, 3), s3p = h.length > 3 ? ma(h.slice(0, -1), 3) : null, l20 = ma(h, 20);
        var max = m.getGoodMaxStock(g);
        // SELL
        if (g.stock > 0 && g.last !== 1) {
          var floor = Math.max(cfg.sellAbove * R, (paid[i] || 0) * 1.2);
          var turning = s3 !== null && s3p !== null && s3 < s3p;
          if (price > floor && (turning || price > 2 * R)) {
            var n = g.stock;
            if (m.sellGood(i, n)) CCA.log('market', 'Sold ' + n + ' ' + g.symbol + ' at $' + price.toFixed(2) + ' (resting $' + R.toFixed(0) + ', paid $' + (paid[i] || 0).toFixed(2) + ').');
            continue;
          }
        }
        // BUY
        if (g.stock < max && g.last !== 2 && price < cfg.buyBelow * R) {
          var bottoming = s3 !== null && s3p !== null && s3 >= s3p * 0.999;
          if (!bottoming && !(l20 && price < l20 * 0.8)) continue;
          var unit = Game.cookiesPsRawHighest * price * overhead;
          var n2 = Math.min(max - g.stock, Math.floor(spend / Math.max(unit, 1e-9)));
          if (n2 >= 1 && m.buyGood(i, n2)) {
            paid[i] = ((paid[i] || 0) * (g.stock - n2) + price * overhead * n2) / g.stock;
            spend -= unit * n2;
            CCA.log('market', 'Bought ' + n2 + ' ' + g.symbol + ' at $' + price.toFixed(2) + ' (< ' + (cfg.buyBelow * 100) + '% of resting $' + R.toFixed(0) + ', trend flattening).');
          }
        }
      }
    }
  };
})();

/* ===== engines/dragon.js ===== */
/* engines/dragon.js — Krumblor training, aura selection and petting.
 * Training levels 0–4 cost cookies; levels 5+ sacrifice 100 of one building; two late levels sacrifice
 * 50 / 200 of every building. A level is trained only if the buildings it eats cost less than
 * maxSacrificeMinutes of CpS to rebuy (cookie levels: under 10% of the spendable bank).
 * Auras: CpS auras are compared exactly with the simulator; golden-cookie auras get a value per mode.
 * Changing an aura costs one of your highest-tier building (game rule), so we only switch for > 1% gain
 * and not more than once every 10 minutes.
 */
CCA.dragon = (function () {
  var U = CCA.util;
  var lastAura = 0, lastPet = 0;
  var GC_VALUE = { 'Dragonflight': 0.25, 'Reaper of Fields': 0.15, 'Arcane Aura': 0.04, 'Epoch Manipulator': 0.04, 'Ancestral Metamorphosis': 0.05, 'Dragon\'s Fortune': 0.05 };

  function auraId(name) { for (var i in Game.dragonAuras) if (Game.dragonAuras[i].name === name) return +i; return -1; }

  function sacrificeCost(lvl) {
    var L = Game.dragonLevels.length;
    if (lvl < 5) return { cookies: 1000000 * Math.pow(2, lvl) };
    var tot = 0, n = 0;
    // Sacrificing the last Grandma pops every wrinkler (Game.CollectWrinklers), so keep one while a shiny is protected.
    function need(o, k) { return k + (o.name === 'Grandma' && CCA.wrinklers.shinyProtected() ? 1 : 0); }
    if (lvl >= 5 && lvl < L - 3) { var b = Game.ObjectsById[lvl - 5]; return { rebuy: b.amount >= need(b, 100) ? U.sumPriceToRebuy(b, 100) : Infinity }; }
    n = lvl === L - 3 ? 50 : 200;
    for (var k in Game.Objects) { var o = Game.Objects[k]; if (o.amount < need(o, n)) return { rebuy: Infinity }; tot += U.sumPriceToRebuy(o, n); }
    return { rebuy: tot };
  }

  function train() {
    var lvl = Game.dragonLevel, L = Game.dragonLevels.length;
    if (lvl >= L - 1 || !Game.Has('A crumbly egg')) return;
    var def = Game.dragonLevels[lvl];
    if (!def.cost || !def.cost()) return;
    var c = sacrificeCost(lvl), spend = Math.max(0, Game.cookies - CCA.purchase.reserve());
    var ok = c.cookies !== undefined ? c.cookies <= spend * 0.1 : c.rebuy <= U.baseCps() * 60 * CCA.cfg().dragon.maxSacrificeMinutes;
    if (!ok) return;
    Game.UpgradeDragon();
    if (Game.dragonLevel > lvl) CCA.log('dragon', 'Trained Krumblor to level ' + Game.dragonLevel + ' (' + (c.cookies !== undefined ? U.fmt(c.cookies) + ' cookies' : 'buildings worth ' + U.fmt(c.rebuy)) + ').');
  }

  function chooseAuras() {
    var mode = CCA.cfg().mode, slots = Game.dragonLevel >= Game.dragonLevels.length - 1 ? 2 : 1;
    var avail = [];
    for (var i in Game.dragonAuras) if (+i > 0 && Game.dragonLevel >= +i + 4) avail.push(+i);
    if (!avail.length) return null;
    var gcw = mode === 'active' ? 1 : mode === 'hybrid' ? 0.6 : 0;
    var cur = [Game.dragonAura, Game.dragonAura2];
    // exact CpS of every aura pair via the simulator
    var res = CCA.sim.run(function (S) {
      var a0 = Game.dragonAura, a1 = Game.dragonAura2, out = [];
      try {
        var combos = [];
        avail.forEach(function (a) { if (slots === 1) combos.push([a, 0]); else avail.forEach(function (b) { if (b > a) combos.push([a, b]); }); });
        combos.forEach(function (c) {
          Game.dragonAura = c[0]; Game.dragonAura2 = c[1];
          var r = S.measure();
          var v = r.cps * (1 - r.sucked);
          c.forEach(function (id) { var n = id && Game.dragonAuras[id].name; if (n && GC_VALUE[n]) v += v * GC_VALUE[n] * gcw; });
          out.push({ pair: c, v: v });
        });
        Game.dragonAura = a0; Game.dragonAura2 = a1;
        var base = S.measure(); out.base = base.cps * (1 - base.sucked);
        cur.forEach(function (id) { var n = id && Game.dragonAuras[id].name; if (n && GC_VALUE[n]) out.base += out.base * GC_VALUE[n] * gcw; });
      } finally { Game.dragonAura = a0; Game.dragonAura2 = a1; }
      return out;
    });
    res.sort(function (a, b) { return b.v - a.v; });
    return { best: res[0], base: res.base };
  }

  function setAura(slot, id) {
    var cur = slot === 0 ? Game.dragonAura : Game.dragonAura2;
    if (cur === id) return;
    var highest = 0;
    for (var k in Game.Objects) if (Game.Objects[k].amount > 0) highest = Game.Objects[k];
    if (highest && highest.name === 'Grandma' && highest.amount === 1 && CCA.wrinklers.shinyProtected()) return;
    if (slot === 0) Game.dragonAura = id; else Game.dragonAura2 = id;
    if (highest) highest.sacrifice(1);
    Game.recalculateGains = 1;
    CCA.log('dragon', 'Aura ' + (slot + 1) + ' → ' + Game.dragonAuras[id].name + (highest ? ' (cost: 1 ' + highest.name + ')' : '') + '.');
  }

  return {
    status: function () {
      return { level: Game.dragonLevel, auras: [Game.dragonAuras[Game.dragonAura].name, Game.dragonAuras[Game.dragonAura2].name] };
    },
    tick: function () {
      var cfg = CCA.cfg().dragon;
      if (U.gameBusy() || (CCA.combo && CCA.combo.state.active)) return;
      if (cfg.train) train();
      if (cfg.auras && Game.dragonLevel >= 5 && Date.now() - lastAura > 10 * 60 * 1000) {
        var c = chooseAuras();
        if (c && c.best && c.best.v > c.base * 1.01) {
          var want = c.best.pair.slice();
          var cur = [Game.dragonAura, Game.dragonAura2];
          // keep auras already in place in their slot
          if (want[1] === cur[0] || want[0] === cur[1]) want.reverse();
          lastAura = Date.now();
          CCA.log('dragon', 'Aura pair ' + want.map(function (i) { return Game.dragonAuras[i].name; }).join(' + ') + ' is worth +' + ((c.best.v / c.base - 1) * 100).toFixed(1) + '% income.');
          // Change secondary first so the primary isn't momentarily duplicated.
          if (want[1] !== cur[1]) { if (want[1] === cur[0]) { setAura(0, 0); } setAura(1, want[1]); }
          if (want[0] !== Game.dragonAura) setAura(0, want[0]);
        }
      }
      // Pet the dragon for its drops (needs the heavenly upgrade and level ≥ 8).
      if (cfg.pet && Game.Has('Pet the dragon') && Game.dragonLevel >= 8 && Date.now() - lastPet > 1500) {
        var drops = ['Dragon scale', 'Dragon claw', 'Dragon fang', 'Dragon teddy bear'];
        if (drops.some(function (d) { return !Game.HasUnlocked(d); })) {
          lastPet = Date.now();
          var prevTab = Game.specialTab;
          if (Game.specialTab !== 'dragon') { Game.specialTab = 'dragon'; Game.ToggleSpecialMenu(1); }
          Game.ClickSpecialPic();
          if (prevTab !== 'dragon') Game.ToggleSpecialMenu(0);
        }
      }
    }
  };
})();

/* ===== engines/seasons.js ===== */
/* engines/seasons.js — season cycling for drops, Santa, and the Golden switch.
 *
 * With the Season switcher, cycles through seasons whose unlockables are incomplete:
 *   Christmas (Santa's 14 gifts + 7 reindeer cookies), Valentine's (heart biscuits bought in the store),
 *   Halloween (spooky cookies from popped wrinklers), Easter (eggs from golden cookies / wrinklers).
 * The season biscuit costs more each switch; we only switch when it costs < maxSwitchCostFraction of the bank.
 * Santa is levelled whenever the price (n^n cookies) is trivial.
 * Golden switch: ON in idle mode (+50% CpS, golden cookies disabled), OFF otherwise.
 */
CCA.seasons = (function () {
  var U = CCA.util;
  var lastSwitch = 0;

  function incomplete(season) {
    function missing(list) { return list.some(function (n) { return Game.Upgrades[n] && !Game.HasUnlocked(n) && !Game.Has(n); }); }
    if (season === 'christmas') return Game.santaLevel < 14 || missing(Game.santaDrops) || missing(Game.reindeerDrops);
    if (season === 'valentines') return missing(Game.heartDrops) || Game.heartDrops.some(function (n) { return Game.HasUnlocked(n) && !Game.Has(n); });
    if (season === 'halloween') return missing(Game.halloweenDrops);
    if (season === 'easter') return missing(Game.easterEggs);
    return false;
  }

  function wantSeason() {
    var order = ['christmas', 'halloween', 'easter', 'valentines'];
    for (var i = 0; i < order.length; i++) if (incomplete(order[i])) return order[i];
    return null;
  }

  function switchTo(season) {
    var trig = Game.seasons[season] && Game.seasons[season].trigger;
    var u = trig && Game.Upgrades[trig];
    if (!u || !u.unlocked || u.bought) return false;
    var price = u.getPrice();
    if (price > Math.max(0, Game.cookies - CCA.purchase.reserve()) * CCA.cfg().seasons.maxSwitchCostFraction) return false;
    if (u.buy()) { lastSwitch = Date.now(); CCA.log('seasons', 'Switched season to ' + season + ' for ' + U.fmt(price) + ' — its unlockables are incomplete.'); return true; }
    return false;
  }

  function switches() {
    var mode = CCA.cfg().mode;
    var on = Game.Upgrades['Golden switch [off]'], off = Game.Upgrades['Golden switch [on]'];
    if (!CCA.cfg().combo.goldenSwitchIdle) return;
    var spend = Math.max(0, Game.cookies - CCA.purchase.reserve());
    if (mode === 'idle' && on && on.unlocked && !on.bought && on.getPrice() <= spend * 0.1) {
      if (on.buy()) CCA.log('seasons', 'Golden switch ON (idle mode: +50% CpS; golden cookies are not being clicked anyway).');
    } else if (mode !== 'idle' && Game.Has('Golden switch [off]') && off && off.unlocked && !off.bought && off.getPrice() <= spend * 0.1) {
      if (off.buy()) CCA.log('seasons', 'Golden switch OFF (' + mode + ' mode needs golden cookies).');
    }
  }

  return {
    wantsWrinklerDrops: function () {
      return (Game.season === 'halloween' && incomplete('halloween')) || (Game.season === 'easter' && incomplete('easter'));
    },
    status: function () { return { season: Game.season || 'none', want: wantSeason() || '—', santa: Game.santaLevel }; },
    tick: function () {
      var cfg = CCA.cfg();
      if (U.gameBusy() || (CCA.combo && CCA.combo.state.active)) return;
      switches();
      if (cfg.seasons.santa && Game.Has('A festive hat') && Game.santaLevel < 14) {
        var moni = Math.pow(Game.santaLevel + 1, Game.santaLevel + 1);
        if (moni < Math.max(0, Game.cookies - CCA.purchase.reserve()) * 0.05) {
          var prevTab = Game.specialTab, wasOpen = !!(l('specialPopup') && l('specialPopup').className.indexOf('onScreen') >= 0), lv = Game.santaLevel;
          Game.UpgradeSanta();
          Game.specialTab = prevTab; Game.ToggleSpecialMenu(wasOpen ? 1 : 0);
          if (Game.santaLevel > lv) CCA.log('seasons', 'Levelled Santa to ' + Game.santaLevel + ' for ' + U.fmt(moni) + '.');
        }
      }
      if (!cfg.seasons.cycle || !Game.Has('Season switcher') || Date.now() - lastSwitch < 60000) return;
      var want = wantSeason();
      if (want && Game.season !== want && !incomplete(Game.season)) switchTo(want);
    }
  };
})();

/* ===== ui/panel.js ===== */
/* ui/panel.js — compact control panel. Built once; refreshed at 2 Hz by writing textContent only. */
CCA.ui = (function () {
  var U = CCA.util;
  var root, fields = {}, logBox, backupBox, logSeen = -1, built = false;

  var CSS = '' +
    '#cca{position:fixed;z-index:100000000;top:40px;right:8px;width:330px;max-height:80vh;display:flex;flex-direction:column;font:11px/1.35 Tahoma,Arial,sans-serif;color:#eee;background:rgba(12,10,8,.93);border:1px solid #7a5a2c;border-radius:6px;box-shadow:0 2px 12px #000}' +
    '#cca *{box-sizing:border-box}' +
    '#cca .hd{display:flex;align-items:center;gap:4px;padding:4px 6px;background:#2a1d0e;cursor:move;border-radius:6px 6px 0 0;user-select:none}' +
    '#cca .hd b{flex:1;font-size:12px;color:#ffd27a}' +
    '#cca button{font:11px Tahoma,Arial;color:#fff;background:#4a3518;border:1px solid #8a6a3a;border-radius:3px;padding:2px 6px;cursor:pointer}' +
    '#cca button:hover{background:#6a4c22}#cca button.on{background:#2f6d2f;border-color:#5c5}#cca button.stop{background:#6d2f2f;border-color:#c55}' +
    '#cca .tabs{display:flex}#cca .tabs div{flex:1;text-align:center;padding:3px;cursor:pointer;background:#1c140a;border-bottom:1px solid #7a5a2c}#cca .tabs div.sel{background:#3a2a14;color:#ffd27a}' +
    '#cca .bd{overflow:auto;padding:6px;flex:1}' +
    '#cca table{width:100%;border-collapse:collapse}#cca td{padding:1px 2px;vertical-align:top}#cca td:first-child{color:#c9a56a;white-space:nowrap;width:38%}' +
    '#cca .sec{margin:6px 0 2px;color:#ffd27a;font-weight:bold;border-bottom:1px solid #4a3518}' +
    '#cca label{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:2px 0}#cca input[type=number]{width:70px}#cca select,#cca input{font:11px Tahoma,Arial;background:#222;color:#eee;border:1px solid #666}' +
    '#cca .log div{border-bottom:1px solid #2a2a2a;padding:1px 0}#cca .log .t{color:#888}#cca .log .m{color:#c9a56a}#cca .log .error{color:#f77}' +
    '#cca.min .tabs,#cca.min .bd{display:none}';

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (k === 'style') e.style.cssText = attrs[k]; else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  var STATUS_ROWS = [
    ['state', 'Bot'], ['mode', 'Mode'], ['cookies', 'Cookies'], ['cps', 'CpS'], ['cpc', 'Per click'], ['clicks', 'Click rate'],
    ['buildings', 'Buildings'], ['prestige', 'Prestige'], ['chips', 'Heavenly chips'], ['buffs', 'Buffs'], ['strategy', 'Strategy'],
    ['best', 'Best purchase'], ['roi', 'Purchase ROI'], ['reserve', 'Bank reserve'], ['grimoire', 'Grimoire'], ['pantheon', 'Pantheon'],
    ['garden', 'Garden'], ['wrinklers', 'Wrinklers'], ['lumps', 'Sugar lumps'], ['dragon', 'Dragon'], ['season', 'Season'],
    ['market', 'Stock market'], ['ascend', 'Ascension'], ['errors', 'Errors']
  ];

  function settingRow(container, label, path, type, options) {
    var v = CCA.config.getPath(path), input;
    if (type === 'bool') {
      input = el('input', { type: 'checkbox' }); input.checked = !!v;
      input.addEventListener('change', function () { CCA.config.set(path, input.checked); CCA.log('ui', label + ' → ' + (input.checked ? 'on' : 'off')); });
    } else if (type === 'num') {
      input = el('input', { type: 'number', step: 'any' }); input.value = v;
      input.addEventListener('change', function () { var n = parseFloat(input.value); if (isFinite(n)) { CCA.config.set(path, n); CCA.log('ui', label + ' → ' + n); } });
    } else {
      input = el('select');
      options.forEach(function (o) { var op = el('option', { value: o }, o); if (o === v) op.selected = true; input.appendChild(op); });
      input.addEventListener('change', function () { CCA.config.set(path, input.value); CCA.log('ui', label + ' → ' + input.value); if (CCA.purchase) CCA.purchase.invalidate(); });
    }
    var row = el('label', null, '<span>' + label + '</span>'); row.appendChild(input); container.appendChild(row);
  }

  function buildSettings(box) {
    box.innerHTML = '';
    function sec(t) { box.appendChild(el('div', { 'class': 'sec' }, t)); }
    sec('Modules');
    var names = { clicker: 'Auto-click', golden: 'Golden cookies', purchase: 'Purchases', combo: 'Combos', grimoire: 'Grimoire spells', pantheon: 'Pantheon',
      wrinklers: 'Wrinklers', ascension: 'Ascension (resets run!)', lumps: 'Sugar lumps', garden: 'Garden', market: 'Stock market', dragon: 'Krumblor', seasons: 'Seasons / Santa / switch' };
    Object.keys(names).forEach(function (k) { settingRow(box, names[k], 'modules.' + k, 'bool'); });
    sec('Clicking');
    settingRow(box, 'Max clicks/s (game cap 50)', 'clicker.rate', 'num');
    settingRow(box, 'Max rate during click buffs', 'clicker.boostDuringBuffs', 'bool');
    settingRow(box, 'Throttle when clicks are useless', 'clicker.autoThrottle', 'bool');
    settingRow(box, 'Throttled rate', 'clicker.lowRate', 'num');
    settingRow(box, 'Click in idle mode', 'clicker.clickInIdle', 'bool');
    settingRow(box, 'Silent bot clicks (less lag)', 'clicker.quiet', 'bool');
    sec('Purchases');
    settingRow(box, 'Cookie bank reserve', 'purchase.reserve', 'sel', ['auto', 'none', 'lucky', 'luckyFrenzy', 'custom']);
    settingRow(box, 'Custom reserve (min of CpS)', 'purchase.customReserveMinutes', 'num');
    settingRow(box, 'Buy research (tech)', 'purchase.allowTech', 'bool');
    settingRow(box, 'Grandmapocalypse policy', 'grandma.policy', 'sel', ['auto', 'embrace', 'pledge', 'covenant']);
    sec('Golden cookies & combos');
    settingRow(box, 'Wrath cookies', 'golden.wrath', 'sel', ['always', 'notDuringCombo', 'never']);
    settingRow(box, 'Don\'t pop while Holobore slotted', 'golden.respectHolobore', 'bool');
    settingRow(box, 'Force the Hand of Fate', 'grimoire.fthof', 'bool');
    settingRow(box, 'Predict spell outcomes', 'grimoire.predict', 'bool');
    settingRow(box, 'Skip predicted backfires', 'grimoire.skipBadOutcomes', 'bool');
    settingRow(box, 'Skip with Gambler\'s Fever Dream', 'grimoire.gfd', 'bool');
    settingRow(box, 'Dualcast in combos (sells towers)', 'grimoire.dualcast', 'bool');
    settingRow(box, 'Conjure Baked Goods', 'grimoire.conjure', 'bool');
    settingRow(box, 'Godzamok selling', 'combo.godzamok', 'bool');
    settingRow(box, 'Godzamok safety factor', 'combo.sellSafety', 'num');
    settingRow(box, 'Sugar frenzy in combos', 'combo.sugarFrenzy', 'bool');
    settingRow(box, 'Loans in combos', 'combo.loans', 'bool');
    settingRow(box, 'Golden switch in idle', 'combo.goldenSwitchIdle', 'bool');
    sec('Wrinklers');
    settingRow(box, 'Pop to fund best purchase', 'wrinklers.popForPurchase', 'bool');
    settingRow(box, 'Pop before ascending', 'wrinklers.popBeforeAscend', 'bool');
    settingRow(box, 'Allow popping shiny', 'wrinklers.allowShiny', 'bool');
    settingRow(box, 'Pop for season drops', 'wrinklers.popForSeasonDrops', 'bool');
    sec('Ascension');
    settingRow(box, 'Auto-ascend (also tick module)', 'ascension.auto', 'bool');
    settingRow(box, 'First ascension at prestige', 'ascension.firstPrestige', 'num');
    settingRow(box, 'Later: gain ≥ prestige ×', 'ascension.minGainRatio', 'num');
    settingRow(box, 'Ascend at heavenly milestones', 'ascension.milestoneMode', 'bool');
    settingRow(box, 'Min run length (min)', 'ascension.minRunMinutes', 'num');
    settingRow(box, 'Sell all + Chocolate egg first', 'ascension.sellAndEgg', 'bool');
    settingRow(box, 'Auto-reincarnate', 'ascension.autoReincarnate', 'bool');
    sec('Sugar lumps');
    settingRow(box, 'Harvest ripe lumps', 'lumps.harvest', 'bool');
    settingRow(box, 'Spend lumps', 'lumps.spend', 'bool');
    settingRow(box, 'Lump reserve', 'lumps.reserve', 'num');
    sec('Garden / Market / Dragon / Seasons');
    settingRow(box, 'Garden plan', 'garden.mode', 'sel', ['auto', 'unlock', 'produce']);
    settingRow(box, 'Production plant', 'garden.production', 'sel', ['auto', 'goldenClover', 'clover', 'bakerWheat', 'bakeberry', 'queenbeet', 'whiskerbloom', 'nursetulip']);
    settingRow(box, 'Garden spend (fraction of bank)', 'garden.spendFraction', 'num');
    settingRow(box, 'Offer garden sacrifice (resets seeds!)', 'garden.sacrifice', 'bool');
    var sac = el('button', { style: 'margin:2px 0 6px', onclick: function () { CCA.garden.sacrifice(); } }, 'Sacrifice garden…');
    box.appendChild(sac);
    box.appendChild(el('div', { style: 'color:#999;margin-bottom:4px' }, 'Sacrificing destroys all crops and re-locks every seed except Baker\'s wheat, for 10 sugar lumps. Only possible once all seeds are unlocked and the option above is on. Never done automatically; a backup is made first.'));
    settingRow(box, 'Market: buy below × resting', 'market.buyBelow', 'num');
    settingRow(box, 'Market: sell above × resting', 'market.sellAbove', 'num');
    settingRow(box, 'Market spend fraction', 'market.spendFraction', 'num');
    settingRow(box, 'Hire brokers', 'market.brokers', 'bool');
    settingRow(box, 'Upgrade office (sacrifices cursors)', 'market.office', 'bool');
    settingRow(box, 'Train Krumblor', 'dragon.train', 'bool');
    settingRow(box, 'Max dragon sacrifice (min of CpS)', 'dragon.maxSacrificeMinutes', 'num');
    settingRow(box, 'Choose auras', 'dragon.auras', 'bool');
    settingRow(box, 'Pet dragon', 'dragon.pet', 'bool');
    settingRow(box, 'Cycle seasons', 'seasons.cycle', 'bool');
    settingRow(box, 'Level Santa', 'seasons.santa', 'bool');
    sec('Safety');
    var b1 = el('button', { onclick: function () { CCA.save.download(); } }, 'Export save to file');
    var b2 = el('button', { onclick: function () { CCA.save.backup('manual', 'from the Settings tab'); } }, 'Backup now');
    var b3 = el('button', { onclick: function () { if (confirm('Reset all Cookie Autopilot settings to defaults? (Your game save is not touched.)')) { CCA.config.reset(); buildSettings(box); } } }, 'Reset bot settings');
    [b1, b2, b3].forEach(function (b) { b.style.margin = '2px'; box.appendChild(b); });
    box.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, 'Backup history and restore: see the Backups tab.'));
    box.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, 'Settings live in localStorage["' + CCA.SETTINGS_KEY + '"], separate from the game save.'));
  }

  function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }
  function buildBackups() {
    if (!backupBox) return;
    backupBox.innerHTML = '';
    var top = el('div', { style: 'margin-bottom:4px' });
    top.appendChild(el('button', { onclick: function () { CCA.save.backup('manual', 'from the Backups tab'); buildBackups(); } }, 'Backup now'));
    top.appendChild(el('button', { style: 'margin-left:4px', onclick: function () { CCA.save.download(); } }, 'Export current save'));
    backupBox.appendChild(top);
    backupBox.appendChild(el('div', { style: 'color:#999;margin:2px 0 6px' },
      'Each backup is kept under its own key and never overwritten. Restore asks for confirmation, checks the backup, backs up your current game first, then loads it with the game\'s own import. Nothing is restored or deleted automatically.'));
    var items = CCA.save.list();
    if (!items.length) { backupBox.appendChild(el('div', null, 'No backups yet.')); return; }
    var total = 0;
    items.forEach(function (e) {
      total += e.len || 0;
      var row = el('div', { style: 'border-bottom:1px solid #2a2a2a;padding:3px 0' });
      var title = new Date(e.t).toLocaleString() + ' — ' + (CCA.save.KINDS[e.kind] || e.kind);
      row.appendChild(el('div', { style: 'color:#ffd27a' }));
      row.lastChild.textContent = title;
      var info = el('div', { style: 'color:#aaa' });
      info.textContent = (e.note ? e.note + ' · ' : '') + 'game v' + (e.gv || '?') + ' · ' + fmtBytes(e.len || 0) + (e.prestige !== undefined ? ' · prestige ' + U.fmt(e.prestige) : '');
      row.appendChild(info);
      var btns = el('div');
      btns.appendChild(el('button', { onclick: function () { if (CCA.save.restore(e.key)) buildBackups(); } }, 'Restore…'));
      btns.appendChild(el('button', { style: 'margin-left:4px', onclick: function () { CCA.save.download(e.key); } }, 'Download'));
      btns.appendChild(el('button', { 'class': 'stop', style: 'margin-left:4px', onclick: function () { if (CCA.save.remove(e.key)) buildBackups(); } }, 'Delete…'));
      row.appendChild(btns);
      backupBox.appendChild(row);
    });
    backupBox.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, items.length + ' backups, ' + fmtBytes(total) + ' of browser storage.'));
  }

  function selectTab(t) {
    CCA.config.set('ui.tab', t);
    ['status', 'settings', 'backups', 'log'].forEach(function (k) {
      root.querySelector('.tab-' + k).className = 'tab-' + k + (k === t ? ' sel' : '');
      root.querySelector('.pane-' + k).style.display = k === t ? '' : 'none';
    });
    if (t === 'log') logSeen = -1;
    if (t === 'backups') buildBackups();
  }

  function build() {
    if (built) return;
    built = true;
    document.head.appendChild(el('style', null, CSS));
    root = el('div', { id: 'cca' });
    var cfg = CCA.cfg();
    if (cfg.ui.collapsed) root.className = 'min';
    if (cfg.ui.x !== null) { root.style.left = cfg.ui.x + 'px'; root.style.top = cfg.ui.y + 'px'; root.style.right = 'auto'; }
    var hd = el('div', { 'class': 'hd' }, '<b>🍪 Cookie Autopilot ' + CCA.VERSION + '</b>');
    fields.btnStart = el('button', { title: 'Start / resume automation', onclick: function () { CCA.core.start(); } }, '▶');
    fields.btnPause = el('button', { title: 'Pause (engines idle, panel keeps updating)', onclick: function () { CCA.core.pause(); } }, '❚❚');
    fields.btnStop = el('button', { 'class': 'stop', title: 'Stop all automation immediately', onclick: function () { CCA.core.stop(); } }, '■');
    fields.modeSel = el('select', { title: 'Automation mode' });
    ['active', 'hybrid', 'idle'].forEach(function (m) { var o = el('option', { value: m }, m); if (m === cfg.mode) o.selected = true; fields.modeSel.appendChild(o); });
    fields.modeSel.addEventListener('change', function () { CCA.config.set('mode', fields.modeSel.value); CCA.log('ui', 'Mode → ' + fields.modeSel.value); CCA.purchase.invalidate(); });
    var btnMin = el('button', { title: 'Collapse', onclick: function () { root.classList.toggle('min'); CCA.config.set('ui.collapsed', root.classList.contains('min')); } }, '–');
    [fields.btnStart, fields.btnPause, fields.btnStop, fields.modeSel, btnMin].forEach(function (b) { hd.appendChild(b); });
    root.appendChild(hd);

    var tabs = el('div', { 'class': 'tabs' });
    ['status', 'settings', 'backups', 'log'].forEach(function (t) { tabs.appendChild(el('div', { 'class': 'tab-' + t, onclick: function () { selectTab(t); } }, t[0].toUpperCase() + t.slice(1))); });
    root.appendChild(tabs);
    var bd = el('div', { 'class': 'bd' });
    var st = el('div', { 'class': 'pane-status' }), tbl = el('table');
    STATUS_ROWS.forEach(function (r) { var tr = el('tr'); tr.appendChild(el('td', null, r[1])); var td = el('td'); fields[r[0]] = td; tr.appendChild(td); tbl.appendChild(tr); });
    st.appendChild(tbl);
    var se = el('div', { 'class': 'pane-settings' }); buildSettings(se);
    logBox = el('div', { 'class': 'pane-log log' });
    backupBox = el('div', { 'class': 'pane-backups' });
    bd.appendChild(st); bd.appendChild(se); bd.appendChild(backupBox); bd.appendChild(logBox);
    root.appendChild(bd);
    document.body.appendChild(root);
    selectTab(cfg.ui.tab || 'status');

    // drag
    var drag = null;
    hd.addEventListener('mousedown', function (e) { if (e.target !== hd && e.target.tagName !== 'B') return; var r = root.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; e.preventDefault(); });
    window.addEventListener('mousemove', function (e) { if (!drag) return; root.style.left = (e.clientX - drag.dx) + 'px'; root.style.top = (e.clientY - drag.dy) + 'px'; root.style.right = 'auto'; });
    window.addEventListener('mouseup', function () { if (!drag) return; drag = null; var r = root.getBoundingClientRect(); CCA.config.set('ui.x', Math.round(r.left)); CCA.config.set('ui.y', Math.round(r.top)); });
    // keep game hotkeys from firing while typing in the panel
    root.addEventListener('keydown', function (e) { e.stopPropagation(); });
  }

  var backupSeen = '';
  function backupsVersion() { return localStorage.getItem('CookieAutopilot.backups.v1') || ''; }
  function set(k, v) { if (fields[k] && fields[k].textContent !== v) fields[k].textContent = v; }

  function refresh() {
    if (!built) return;
    var core = CCA.core.state();
    fields.btnStart.className = core.state === 'running' ? 'on' : '';
    if (root.classList.contains('min')) return;
    var cfg = CCA.cfg();
    if (fields.modeSel.value !== cfg.mode) fields.modeSel.value = cfg.mode;
    if (cfg.ui.tab === 'status') {
      set('state', core.state + (core.note ? ' — ' + core.note : '') + ' · game v' + Game.version);
      set('mode', cfg.mode);
      set('cookies', U.fmt(Game.cookies));
      set('cps', U.fmt(Game.cookiesPs * (1 - Game.cpsSucked)) + ' (unbuffed ' + U.fmt(Game.unbuffedCps) + ')');
      set('cpc', U.fmt(Game.computedMouseCps));
      var cs = CCA.clicker.status(); set('clicks', cs.measured.toFixed(1) + '/s (target ' + cs.target + ': ' + cs.reason + ')');
      set('buildings', String(Game.BuildingsOwned));
      var pend = CCA.ascension.pendingPrestige();
      set('prestige', U.fmt(Game.prestige) + ' (+' + U.fmt(Math.max(0, pend)) + ' on ascend)');
      set('chips', U.fmt(Game.heavenlyChips));
      var b = CCA.golden.buffs();
      set('buffs', b.length ? b.map(function (x) { return x.name + ' ' + U.fmtTime(x.left); }).join(', ') : '—');
      set('strategy', (CCA.combo.state.active ? 'COMBO ' + CCA.combo.state.label : 'economy') + ' · grandma: ' + CCA.purchase.grandmaPolicy());
      var d = CCA.purchase.lastDecision();
      if (d && d.best) {
        var bb = d.best;
        set('best', (bb.kind === 'building' ? bb.n + '× ' + bb.name : bb.name) + ' — ' + U.fmt(bb.price) + (bb.affordable ? ' (affordable)' : ' (in ' + U.fmtTime(bb.wait) + ')'));
        set('roi', '+' + U.fmt(bb.gain) + '/s, payback ' + U.fmtTime(bb.payback) + ' · 1h net ' + U.fmt(bb.horizons[2] || 0));
      } else { set('best', '—'); set('roi', '—'); }
      set('reserve', U.fmt(d ? d.reserve : 0) + ' (' + cfg.purchase.reserve + ')');
      var g = CCA.grimoire.status(); set('grimoire', g ? Math.floor(g.magic) + '/' + g.max + ' magic · next FtHoF: ' + (g.next || '?') + ', then ' + (g.after || '?') : 'locked');
      var p = CCA.pantheon.status(); set('pantheon', p ? p.slots.join(' / ') + ' · swaps ' + p.swaps : 'locked');
      var ga = CCA.garden.status(); set('garden', ga ? ga.plan + ' · seeds ' + ga.unlocked + ' · ' + ga.soil : 'locked');
      var w = CCA.wrinklers.status(); set('wrinklers', w.n + '/' + w.max + (w.shiny ? ' (' + w.shiny + ' shiny)' : '') + ' · pop value ' + U.fmt(w.value) + ' · wrath ' + w.wrath);
      var lu = CCA.lumps.status(); set('lumps', lu ? lu.lumps + ' · ripe in ' + U.fmtTime(lu.ripeIn) + ' · next: ' + lu.next : 'locked');
      var dr = CCA.dragon.status(); set('dragon', 'lvl ' + dr.level + ' · ' + dr.auras.join(' + '));
      var se2 = CCA.seasons.status(); set('season', se2.season + ' (wants ' + se2.want + ') · Santa ' + se2.santa);
      var mk = CCA.market.status(); set('market', mk ? mk.held + ' goods held · profit $' + U.fmt(mk.profit) + ' · brokers ' + mk.brokers : (cfg.modules.market ? 'locked' : 'off'));
      var ms = CCA.ascension.nextMilestone();
      set('ascend', (cfg.modules.ascension && cfg.ascension.auto ? 'AUTO' : 'manual') + ' · phase ' + CCA.ascension.phase() + (ms ? ' · next milestone ' + U.fmt(ms.cost) + ' chips' : ''));
      set('errors', core.errors || 'none');
    } else if (cfg.ui.tab === 'backups' && backupSeen !== backupsVersion()) {
      backupSeen = backupsVersion(); buildBackups();
    } else if (cfg.ui.tab === 'log' && logSeen !== CCA.logVersion) {
      logSeen = CCA.logVersion;
      var html = '';
      for (var i = CCA.logBuf.length - 1; i >= Math.max(0, CCA.logBuf.length - 150); i--) {
        var e = CCA.logBuf[i], t = new Date(e.t);
        html += '<div class="' + e.l + '"><span class="t">' + t.toTimeString().slice(0, 8) + '</span> <span class="m">[' + e.m + ']</span> ' + String(e.s).replace(/</g, '&lt;') + '</div>';
      }
      logBox.innerHTML = html;
    }
  }

  return { build: build, refresh: refresh };
})();

/* ===== core/scheduler.js ===== */
/* core/scheduler.js — one heartbeat drives every engine at its own cadence.
 *
 * The heartbeat comes from a tiny Web Worker timer when possible (not throttled as hard as page timers in
 * background tabs), falling back to setInterval. Each engine runs inside try/catch; an engine that throws
 * 5 times in a row is disabled for 60 s and logged, so one bug can't stall the others or the browser.
 * Every engine does bounded work per call (the purchase engine caps itself at ~25 ms).
 */
CCA.core = (function () {
  var state = 'stopped', note = '', timer = null, worker = null;
  var engines = [
    // name, module key in settings, period ms, tick fn
    ['clicker', 'clicker', 0, function (now) { CCA.clicker.tick(now); }],
    ['golden', 'golden', 100, function () { CCA.golden.tick(); }],
    ['combo', 'combo', 150, function () { CCA.combo.tick(); }],
    ['purchase', 'purchase', 300, function () { CCA.purchase.tick(); }],
    ['grimoire', 'grimoire', 1000, function () { CCA.grimoire.tick(); }],
    ['wrinklers', 'wrinklers', 2000, function () { CCA.wrinklers.tick(); }],
    ['pantheon', 'pantheon', 5000, function () { CCA.pantheon.tick(); }],
    ['lumps', 'lumps', 5000, function () { CCA.lumps.tick(); }],
    ['garden', 'garden', 3000, function () { CCA.garden.tick(); }],
    ['market', 'market', 5000, function () { CCA.market.tick(); }],
    ['dragon', 'dragon', 5000, function () { CCA.dragon.tick(); }],
    ['seasons', 'seasons', 5000, function () { CCA.seasons.tick(); }],
    ['ascension', 'ascension', 2000, function () { CCA.ascension.tick(); }]
  ];
  var meta = {};
  engines.forEach(function (e) { meta[e[0]] = { last: 0, fails: 0, disabledUntil: 0, errors: 0, ms: 0 }; });
  var uiLast = 0, errorsTotal = 0;

  function beat() {
    var now = Date.now();
    if (state === 'running' && window.Game && Game.ready) {
      var cfg = CCA.cfg();
      for (var i = 0; i < engines.length; i++) {
        var e = engines[i], m = meta[e[0]];
        if (!cfg.modules[e[1]]) continue;
        if (now - m.last < e[2] || now < m.disabledUntil) continue;
        m.last = now;
        if (CCA.sim.isOpen()) CCA.sim.end(); // never leave a what-if session open across ticks
        var t0 = performance.now();
        try { e[3](now); m.fails = 0; }
        catch (err) {
          m.fails++; m.errors++; errorsTotal++;
          if (CCA.sim.isOpen()) CCA.sim.end();
          CCA.log(e[0], 'Error: ' + (err && err.message) + (m.fails >= 5 ? ' — engine paused for 60 s' : ''), 'error');
          if (m.fails >= 5) { m.disabledUntil = now + 60000; m.fails = 0; }
        }
        m.ms = m.ms * 0.9 + (performance.now() - t0) * 0.1;
      }
    }
    if (now - uiLast > 500) { uiLast = now; try { CCA.ui.refresh(); } catch (err) { if (!CCA._uiErr) { CCA._uiErr = 1; CCA.log('ui', 'UI error: ' + err.message, 'error'); } } }
  }

  function startTimer() {
    if (timer || worker) return;
    try {
      var src = 'var t=null;onmessage=function(e){if(e.data==="start"&&!t)t=setInterval(function(){postMessage(0)},10);else if(e.data==="stop"){clearInterval(t);t=null}}';
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = beat;
      worker.postMessage('start');
    } catch (e) {
      worker = null;
      timer = setInterval(beat, 10);
    }
  }

  return {
    meta: meta,
    start: function () {
      state = 'running'; note = '';
      CCA.config.set('autoStart', true);
      startTimer();
      CCA.log('core', 'Automation started (' + CCA.cfg().mode + ' mode).');
    },
    pause: function () {
      if (state !== 'running') return;
      state = 'paused';
      CCA.log('core', 'Paused. Engines idle; the panel keeps updating.');
    },
    stop: function () {
      state = 'stopped';
      CCA.config.set('autoStart', false);
      if (CCA.sim.isOpen()) CCA.sim.end();
      CCA.log('core', 'Stopped. Nothing will act until you press ▶.');
    },
    /** keep the panel ticking even while stopped */
    ensureTimer: startTimer,
    state: function () {
      var slow = Object.keys(meta).filter(function (k) { return meta[k].disabledUntil > Date.now(); });
      return { state: state, note: note, errors: errorsTotal ? errorsTotal + (slow.length ? ' (paused: ' + slow.join(', ') + ')' : '') : '' };
    },
    setNote: function (n) { note = n; }
  };
})();

/* ===== core/boot.js ===== */
/* core/boot.js — wait for the game, verify the API surface we rely on, register with the modding API, start. */
(function boot() {
  var tries = 0;
  var REQUIRED = ['ClickCookie', 'CalculateGains', 'shimmers', 'Objects', 'Upgrades', 'UpgradesInStore', 'buffs', 'Has', 'hasBuff',
    'Win', 'WriteSave', 'Ascend', 'Reincarnate', 'PurchaseHeavenlyUpgrade', 'HowMuchPrestige', 'clickLump', 'UpgradeDragon',
    'modifyBuildingPrice', 'registerMod', 'wrinklers', 'dragonLevels', 'dragonAuras', 'permanentUpgrades'];

  function ready() { return window.Game && Game.ready && Game.Objects && Game.Objects['Cursor'] && document.body; }

  function init() {
    var missing = REQUIRED.filter(function (k) { return typeof Game[k] === 'undefined'; });
    if (missing.length) {
      console.error('[CookieAutopilot] Game API changed; missing: ' + missing.join(', ') + '. Not starting.');
      CCA.log('core', 'Game API mismatch (missing ' + missing.join(', ') + '). Automation disabled for safety.', 'error');
      CCA.ui.build(); CCA.core.ensureTimer(); CCA.core.setNote('API mismatch');
      return;
    }
    if (Game.version !== CCA.TESTED_GAME_VERSION) CCA.log('core', 'Running on game v' + Game.version + ' (tested on v' + CCA.TESTED_GAME_VERSION + '). All calls are feature-checked; watch the log.', 'warn');
    else CCA.log('core', 'Detected Cookie Clicker v' + Game.version + '.');
    // Official modding API: registering adds no data to the save (no save() method) and gives us lifecycle hooks.
    if (!Game.mods['cookieAutopilot']) {
      Game.registerMod('cookieAutopilot', {
        init: function () {
          Game.registerHook('reincarnate', function () { CCA.purchase.invalidate(); CCA.log('core', 'New run started — strategy rebuilt for the new progression state.'); });
          Game.registerHook('reset', function (hard) { if (hard) { CCA.core.stop(); CCA.log('core', 'Hard reset detected — automation stopped.', 'warn'); } });
        }
      });
    }
    CCA.ui.build();
    CCA.core.ensureTimer();
    if (CCA.cfg().autoStart) CCA.core.start(); else CCA.log('core', 'Loaded in stopped state (press ▶ to start).');
    document.documentElement.setAttribute('data-cca-loaded', CCA.VERSION);
  }

  (function wait() {
    if (ready()) { setTimeout(init, 500); return; }
    if (++tries > 600) { console.error('[CookieAutopilot] Game did not finish loading in 5 minutes; giving up.'); return; }
    setTimeout(wait, 500);
  })();
})();

})();
