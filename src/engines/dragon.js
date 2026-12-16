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
