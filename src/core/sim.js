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
