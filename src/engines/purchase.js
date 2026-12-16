/* engines/purchase.js — economic purchase optimizer for buildings and upgrades.
 *
 * Every candidate (1/10/100/max of each building, every store upgrade) is evaluated with the game's own
 * price rules (per-unit rounding exactly as Building.buy charges, with live discounts and free buildings) and the exact
 * CpS + cookies-per-click it would produce (CCA.sim → Game.CalculateGains, buffs stripped).
 *
 *   gain      = ΔCpS + clickRate × Δ(cookies per click) + strategic value (golden-cookie upgrades …)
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
    'Golden switch [off]': 1, 'Golden switch [on]': 1, 'Shimmering veil [off]': 1, 'Shimmering veil [on]': 1,
    'Sugar frenzy': 1, 'Festive biscuit': 1, 'Ghostly biscuit': 1, 'Lovesick biscuit': 1, 'Fool\'s biscuit': 1,
    'Bunny biscuit': 1, 'Background selector': 1, 'Milk selector': 1, 'Golden cookie sound selector': 1,
    'Jukebox': 1, 'Shimmering veil': 1
  };
  var WRATH_RESEARCH = { 'One mind': 1, 'Communal brainsweep': 1, 'Elder Pact': 1 };

  // Strategic value of upgrades the CpS formula can't see, as a fraction of base income.
  // Golden-cookie value scales with how much the current mode exploits golden cookies.
  var STRATEGIC = {
    'Lucky day': { gc: 0.15 }, 'Serendipity': { gc: 0.15 }, 'Get lucky': { gc: 0.25 },
    'Golden goose egg': { gc: 0.05 }, 'Dragon fang': { gc: 0.03 }, 'Green yeast digestives': { gc: 0.02 },
    'Wrinklerspawn': { wr: 0.05 }, 'Sacrilegious corruption': { wr: 0.05 }, 'Elder spice': { wr: 0.05 },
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
  function wrWeight() { return CCA.cfg().mode === 'active' ? 0.3 : 1; }

  function grandmaPolicy() {
    var p = CCA.cfg().grandma.policy;
    if (p !== 'auto') return p;
    return 'embrace'; // wrinklers + Elder frenzy outweigh wrath penalties in every mode once research is bought
  }

  function excluded(u) {
    if (EXCLUDE[u.name]) return 'reserved for another module';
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
      Game.dragonAura + ',' + Game.dragonAura2 + '|' + Math.round(Game.cookies / Math.max(Game.cookiesPs * 30, 1)) + '|' + CCA.cfg().mode;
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
    var gcw = gcWeight(), wrw = wrWeight();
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
      var base = S.measure();
      var baseVal = base.cps * (1 - base.sucked) + rate * base.click;
      var baseEff = Math.max(baseVal, 1e-9);

      cands.forEach(function (c) {
        var kind = c.kind, obj = c.obj;
        var r = (kind === 'building')
          ? S.withBuildings(obj, c.n, S.measure)
          : S.withUpgrade(obj, S.measure);
        var dCps = r.cps * (1 - r.sucked) - base.cps * (1 - base.sucked);
        var dClick = r.click - base.click;
        var gain = dCps + rate * dClick;
        var note = '';
        if (kind === 'upgrade' && STRATEGIC[obj.name]) {
          var st = STRATEGIC[obj.name], extra = 0;
          if (st.gc) extra += st.gc * gcw * baseEff;
          if (st.wr) extra += st.wr * wrw * baseEff * Math.min(1, Game.elderWrath);
          if (st.flat) extra += st.flat * baseEff;
          if (extra > 0) { gain += extra; note = 'strategic value ≈ ' + U.fmt(extra) + '/s'; }
        }
        list.push({ kind: kind, obj: obj, name: kind === 'building' ? obj.name : obj.dname || obj.name, n: c.n, price: c.price,
          dCps: dCps, dClick: dClick, gain: gain, pct: gain / baseEff, note: note });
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
