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

  function withBuildings(me, n, fn) {
    var ach = newTieredAchievs(me, me.amount, me.amount + n);
    me.amount += n; Game.BuildingsOwned += n; Game.AchievementsOwned += ach;
    try { return fn(); } finally { me.amount -= n; Game.BuildingsOwned -= n; Game.AchievementsOwned -= ach; }
  }

  function withUpgrade(u, fn) {
    var prev = u.bought;
    u.bought = 1;
    var counts = Game.CountsAsUpgradeOwned(u.pool);
    if (counts) Game.UpgradesOwned++;
    try { return fn(); } finally { u.bought = prev; if (counts) Game.UpgradesOwned--; }
  }

  return {
    begin: begin, end: end, measure: measure,
    withBuildings: withBuildings, withUpgrade: withUpgrade,
    newTieredAchievs: newTieredAchievs,
    /** Convenience: run fn(api) inside a session, always closing it. */
    run: function (fn) {
      begin();
      try { return fn({ measure: measure, withBuildings: withBuildings, withUpgrade: withUpgrade }); }
      finally { end(); }
    },
    isOpen: function () { return !!ctx; }
  };
})();
