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
    'A crumbly egg': { flat: 0.05 }, 'Dragon teddy bear': { flat: 0.003 }, 'Omelette': { flat: 0.002 },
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

  // Batch buying: walk the ranking from the top and buy each item while it is still affordable, without
  // re-ranking after every purchase (a full evaluation costs ~10 ms with ~190 candidates). It stops at the
  // first unaffordable item, which is exactly what repeated rank-1 buying would save for, and at a building
  // bought earlier in the batch (its price changed, so its rank must be measured again). Gains shift a little
  // with each purchase (synergies, milk), so the next evaluation re-ranks before the following batch.
  function batchBuy(ev, deadline, maxItems) {
    var touched = {}, n = 0, spent = 0, names = [], first = null;
    for (var i = 0; i < ev.list.length && n < maxItems && performance.now() < deadline; i++) {
      var c = ev.list[i];
      if (!(c.gain > 0)) break;                       // sorted by payback: the rest gain nothing
      if (c.kind === 'upgrade' && (c.obj.bought || Game.UpgradesInStore.indexOf(c.obj) < 0)) continue;
      if (c.kind === 'building' && touched[c.obj.name]) break;
      var price = c.kind === 'building' ? exactPrice(c.obj, c.n) : c.obj.getPrice();
      if (price > Game.cookies - ev.reserve) break;   // the item we are saving for
      if (!buy(c)) break;
      if (c.kind === 'building') touched[c.obj.name] = 1;
      if (!first) first = c;
      n++; spent += price;
      names.push(c.kind === 'building' ? c.n + '× ' + c.name : '"' + c.name + '"');
    }
    if (n === 1) CCA.log('purchase', 'Bought ' + describe(first) + '.');
    else if (n > 1) CCA.log('purchase', 'Bought ' + n + ' items in ranked order for ' + U.fmt(spent) + ' (best first: ' + describe(first) + '): ' +
      names.slice(0, 12).join(', ') + (names.length > 12 ? ', … +' + (names.length - 12) + ' more' : '') + '.');
    return n;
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
    gcModel: { income: gcIncome, interval: gcIntervalSec, value: gcValue, weight: gcWeight },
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
      var t0 = performance.now(), deadline = t0 + 25;
      var maxItems = Math.max(1, cfg.purchase.maxBuysPerTick);
      while (buys < maxItems && performance.now() < deadline) {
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
          var nb = batchBuy(ev, deadline, maxItems - buys);
          cache.sig = '';
          if (!nb) break;
          buys += nb;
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
