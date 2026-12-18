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
