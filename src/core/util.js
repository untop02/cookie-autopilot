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
