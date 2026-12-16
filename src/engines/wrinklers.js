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
