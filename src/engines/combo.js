/* engines/combo.js — golden cookie combo orchestration.
 *
 * Watches natural buffs and, when a stack is worth amplifying:
 *   1. casts Force the Hand of Fate when the *predicted* outcome stacks with what is running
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

  function tryFthof(bm, clickLeft) {
    var cfg = CCA.cfg(), G = CCA.grimoire, m = G.M();
    if (!m || !cfg.modules.grimoire || !cfg.grimoire.fthof || !cfg.grimoire.predict) return false;
    var c = G.cost('hand of fate');
    if (m.magic < c) return false;
    var p = G.predict('hand of fate', 0, Game.shimmerTypes.golden.n);
    if (!p.success) return false;
    var cpsLeft = cpsBuffLeft(cfg.grimoire.comboMinCpsMult);
    var why = null;
    if (p.outcome === 'click frenzy' && bm.cps >= cfg.grimoire.comboMinCpsMult && cpsLeft >= 6)
      why = 'Click frenzy onto ×' + U.fmt(bm.cps) + ' CpS buffs (' + U.fmtTime(cpsLeft) + ' left)';
    else if (p.outcome === 'building special' && (bm.click >= 10 || bm.cps >= cfg.grimoire.comboMinCpsMult))
      why = 'Building special stacks with running buffs';
    else if (p.outcome === 'frenzy' && clickLeft >= 4)
      why = 'Frenzy multiplies the running click buff';
    else if (p.outcome === 'multiply cookies' && bm.cps >= cfg.grimoire.comboMinCpsMult && clickLeft < 1)
      why = 'Lucky during ×' + U.fmt(bm.cps) + ' CpS';
    if (!why) return false;
    if (G.cast('hand of fate', why)) {
      var eff = G.popFresh();
      state.casts++;
      CCA.log('combo', 'FtHoF → ' + eff + '. ' + why + '.');
      return true;
    }
    return false;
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
      tryFthof(bm, clickLeft);
      bm = U.buffMults(); clickLeft = U.clickBuffLeft(10);
      tryGodzamok(bm, clickLeft);
      trySugarFrenzy(bm);
      tryLoan(bm, clickLeft);
    }
  };
})();
