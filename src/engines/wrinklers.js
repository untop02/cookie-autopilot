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

  function pop(entries, why) {
    var total = 0, n = 0;
    entries.forEach(function (e) { e.w.hp = -10; total += e.value; n++; });
    if (n) { lastPop = Date.now(); CCA.log('wrinklers', 'Popped ' + n + ' wrinkler' + (n > 1 ? 's' : '') + ' for ≈' + U.fmt(total) + ' — ' + why + '.'); }
    return total;
  }

  function grandmaPolicyTick() {
    var policy = CCA.purchase.grandmaPolicy();
    var pledge = Game.Upgrades['Elder Pledge'], cov = Game.Upgrades['Elder Covenant'], revoke = Game.Upgrades['Revoke Elder Covenant'];
    var spend = Game.cookies - CCA.purchase.reserve();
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
