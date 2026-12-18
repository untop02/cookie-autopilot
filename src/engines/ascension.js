/* engines/ascension.js — ascension timing, heavenly upgrades, permanent slots, reincarnation.
 *
 * Automatic ascension only runs when settings.ascension.auto is true. Born Again (challenge mode)
 * is never selected; hard reset is never called. A save backup is written before every ascension.
 *
 * Heavenly upgrade order follows the cookieclicker.wiki.gg Ascension guide milestones
 * (first ascension ≈ 365 prestige, then grouped milestones). Names are validated against the live
 * game at runtime; unknown names are skipped with a log line.
 */
CCA.ascension = (function () {
  var U = CCA.util;
  var phase = 'idle'; // idle | preparing | ascending | heaven | reincarnating
  var phaseAt = 0;
  var holdUntil = 0; // after an aborted attempt, wait before trying again

  var MILESTONES = [
    ['Legacy', 'Heavenly cookies', 'How to bake your dragon', 'Box of brand biscuits', 'Tin of british tea biscuits', 'Box of macarons', 'Heavenly luck', 'Permanent upgrade slot I', 'Heralds'],
    ['Season switcher', 'Golden switch', 'Tin of butter cookies', 'Starter kit'],
    ['Twin Gates of Transcendence', 'Angels', 'Archangels', 'Virtues', 'Dominions', 'Kitten angels', 'Persistent memory'],
    ['Lasting fortune', 'Lucky digit', 'Starter kitchen', 'Classic dairy selection', 'Basic wallpaper assortment', 'Halo gloves'],
    ['Decisive fate', 'Permanent upgrade slot II', 'Residual luck'],
    ['Synergies Vol. I', 'Satan', 'Abaddon', 'Mammon', 'Belphegor', 'Divine discounts', 'Divine sales', 'Divine bakeries'],
    ['Synergies Vol. II', 'Beelzebub', 'Seraphim', 'Asmodeus', 'Cherubim', 'Lucky number'],
    ['Unshackled cursors', 'Unshackled flavor', 'Label printer', 'Genius accounting', 'Inspired checklist'],
    ['Starlove', 'Starsnow', 'Starspawn', 'Startrade', 'Starterror', 'Wrinkly cookies', 'Elder spice', 'Sacrilegious corruption', 'Unholy bait',
      'Permanent upgrade slot III', 'Five-finger discount', 'Wrapping paper', 'Distilled essence of redoubled luck', 'Lucky payout', 'Stevia Caelestis'],
    ['Sugar crystal cookies', 'Sugar baking', 'Permanent upgrade slot IV'],
    ['Sugar aging process', 'Sugar craving', 'Diabetica Daemonicus', 'Aura gloves', 'Keepsakes', 'Eye of the wrinkler', 'Chimera', 'Lucifer', 'God'],
    ['Cat ladies', 'Kitten wages', 'Reinforced membrane', 'Shimmering veil', 'Sucralosia Inutilis'],
    ['Fortune cookies', 'Permanent upgrade slot V', 'Pet the dragon'],
    ['Box of pastries', 'Box of maybe cookies', 'Box of not cookies', 'Cosmic beginner\'s luck'],
    ['Luminous gloves', 'Milkhelp® lactose intolerance relief tablets', 'Delicate touch']
  ];
  var SLOT_NAMES = ['Permanent upgrade slot I', 'Permanent upgrade slot II', 'Permanent upgrade slot III', 'Permanent upgrade slot IV', 'Permanent upgrade slot V'];

  function findUpgrade(name) {
    if (Game.Upgrades[name] && Game.Upgrades[name].pool === 'prestige') return Game.Upgrades[name];
    var low = name.toLowerCase();
    for (var i = 0; i < Game.PrestigeUpgrades.length; i++) { var u = Game.PrestigeUpgrades[i]; if (u.name.toLowerCase() === low) return u; }
    return null;
  }

  /** Total chips needed to buy `u` plus every unbought ancestor. */
  function pathCost(u, seen) {
    seen = seen || {};
    if (!u || u.bought || seen[u.id]) return 0;
    seen[u.id] = 1;
    var c = u.getPrice();
    (u.parents || []).forEach(function (p) { if (p !== -1 && p) c += pathCost(p, seen); });
    return c;
  }

  function buyWithParents(u) {
    if (!u || u.bought) return true;
    for (var i = 0; i < (u.parents || []).length; i++) { var p = u.parents[i]; if (p !== -1 && p && !p.bought && !buyWithParents(p)) return false; }
    if (u.showIf && !u.showIf()) return false;
    if (Game.heavenlyChips < u.getPrice()) return false;
    Game.PurchaseHeavenlyUpgrade(u.id);
    if (u.bought) CCA.log('ascension', 'Bought heavenly upgrade "' + u.name + '" for ' + U.fmt(u.getPrice()) + ' chips.');
    return !!u.bought;
  }

  /** Every prestige upgrade not owned yet that the game would let us buy, cheapest full path first. */
  function remainingUpgrades() {
    return Game.PrestigeUpgrades.filter(function (u) { return !u.bought && u.pool === 'prestige' && (!u.showIf || u.showIf()); })
      .map(function (u) { return { u: u, cost: pathCost(u) }; }).sort(function (a, b) { return a.cost - b.cost; });
  }

  /** The next thing to save heavenly chips for: the first unfinished group of the fixed list, then (once that is
   *  done) the cheapest remaining prestige upgrade. The fixed list predates the Unshackled upgrades (v2.052+), so
   *  without the second part those, Glittering edge and Unshackled You were never planned for. */
  function nextMilestone() {
    for (var i = 0; i < MILESTONES.length; i++) {
      var group = MILESTONES[i].map(findUpgrade).filter(function (u) { return u && !u.bought && (!u.showIf || u.showIf()); });
      if (group.length) {
        var seen = {}, cost = 0;
        group.forEach(function (u) { cost += pathCost(u, seen); });
        return { index: i, upgrades: group, cost: cost };
      }
    }
    var rest = remainingUpgrades();
    if (!rest.length) return null;
    return { index: MILESTONES.length, upgrades: [rest[0].u], cost: rest[0].cost, rest: true };
  }

  function pendingPrestige() {
    return Math.floor(Game.HowMuchPrestige(Game.cookiesReset + Game.cookiesEarned)) - Math.floor(Game.prestige);
  }

  /** Should we ascend now? Returns a reason string or null. */
  function decide() {
    var cfg = CCA.cfg().ascension;
    var pend = pendingPrestige();
    if (pend < 1) return null;
    if ((Date.now() - Game.startDate) / 60000 < cfg.minRunMinutes) return null;
    if (CCA.combo && CCA.combo.state.active) return null;
    if (Game.prestige < cfg.firstPrestige) {
      return (Game.prestige + pend >= cfg.firstPrestige) ? 'reached the first-ascension target of ' + cfg.firstPrestige + ' prestige' : null;
    }
    if (pend >= Game.prestige * cfg.minGainRatio) return 'pending prestige +' + U.fmt(pend) + ' ≥ ' + cfg.minGainRatio + '× current';
    if (cfg.milestoneMode) {
      var ms = nextMilestone();
      if (ms && Game.heavenlyChips + pend >= ms.cost && pend >= Game.prestige * 0.1)
        return 'chips after ascending cover ' + (ms.rest ? 'the next heavenly upgrade' : 'milestone #' + (ms.index + 1)) + ' (' + ms.upgrades.map(function (u) { return u.name; }).join(', ') + ')';
    }
    return null;
  }

  function backup(tag) {
    return !!CCA.save.backup('ascension', 'automatic, before ' + (tag || 'ascension'));
  }

  /**
   * Last steps before Game.Ascend, strictly in this order, each verified:
   *   1. pop wrinklers (shiny only if allowed); their payout is processed synchronously by the game's own
   *      death code and checked against the expected amount (see CCA.wrinklers.pop);
   *   2. sell every building (keeping one Grandma while any wrinkler is still alive: selling the last
   *      Grandma makes the game call CollectWrinklers(), which would pop a protected shiny wrinkler);
   *   3. open the Chocolate egg: +5% of the bank, which now includes the wrinkler and sale proceeds.
   * Returns { ok, why }. On any failed check the caller aborts the ascension; nothing irreversible
   * (selling, the egg, ascending) happens after a failed wrinkler check.
   */
  function prepare() {
    var cfg = CCA.cfg();
    var report = { wrinklers: 0, sold: 0, egg: 0 };
    if (cfg.wrinklers.popBeforeAscend) {
      var r = CCA.wrinklers.popAll('ascending soon', cfg.wrinklers.allowShiny);
      if (!r.ok) return { ok: false, why: 'wrinkler payout could not be verified (expected ' + U.fmt(r.expected) + ', got ' + U.fmt(r.gained) + ')' };
      report.wrinklers = r.gained;
    }
    if (cfg.ascension.sellAndEgg) {
      var egg = Game.Upgrades['Chocolate egg'];
      if (egg && egg.unlocked && !egg.bought) {
        var c0 = Game.cookies;
        var keepGrandma = CCA.wrinklers.list().length > 0;
        U.buyModeGuard(function () {
          for (var i in Game.Objects) {
            var me = Game.Objects[i], n = me.amount - (keepGrandma && i === 'Grandma' ? 1 : 0);
            if (n > 0) me.sell(n);
          }
        });
        if (keepGrandma && CCA.wrinklers.list().length === 0) return { ok: false, why: 'a wrinkler was popped while selling' };
        report.sold = Game.cookies - c0;
        var bank = Game.cookies, price = egg.getPrice(), e0 = Game.cookiesEarned;
        if (price > bank) return { ok: false, why: 'Chocolate egg costs more than the bank after selling' };
        egg.buy();
        report.egg = Game.cookiesEarned - e0;
        // The egg pays 5% of the bank at the moment it opens; the bank already contains the wrinkler cookies.
        if (!egg.bought || report.egg < (bank - price) * 0.05 * (1 - 1e-9))
          return { ok: false, why: 'Chocolate egg payout could not be verified (got ' + U.fmt(report.egg) + ' from a ' + U.fmt(bank) + ' bank)' };
      }
    }
    CCA.log('ascension', 'Prepared: wrinklers +' + U.fmt(report.wrinklers) + ', buildings sold +' + U.fmt(report.sold) +
      ', Chocolate egg +' + U.fmt(report.egg) + ' (5% of a bank that already included the wrinkler and sale cookies).');
    return { ok: true, report: report };
  }

  function permanentSlots() {
    var mode = CCA.cfg().mode;
    var cands = [];
    for (var i in Game.Upgrades) {
      var me = Game.Upgrades[i];
      if (me.bought && me.unlocked && !me.noPerm && (me.pool === '' || me.pool === 'cookie')) cands.push(me);
    }
    var taken = {};
    function best(filter) {
      var b = null;
      cands.forEach(function (u) { if (!taken[u.id] && filter(u) && (!b || u.getPrice() > b.getPrice())) b = u; });
      return b;
    }
    var pickers = [
      function () { return best(function (u) { return u.kitten; }); },
      function () { return mode === 'idle' ? best(function (u) { return u.pool === 'cookie'; }) : (Game.Upgrades['Lucky day'].bought ? Game.Upgrades['Lucky day'] : null); },
      function () { return mode === 'idle' ? best(function (u) { return u.pool === 'cookie'; }) : (Game.Upgrades['Serendipity'].bought ? Game.Upgrades['Serendipity'] : null); },
      function () { return best(function (u) { return / fingers$/.test(u.name) || /^(Reinforced index finger|Carpal tunnel prevention cream|Ambidextrous)$/.test(u.name); }); },
      function () { return best(function (u) { return u.pool === 'cookie'; }); }
    ];
    for (var s = 0; s < 5; s++) {
      if (!Game.Has(SLOT_NAMES[s])) continue;
      var pick = pickers[s]() || best(function (u) { return u.pool === 'cookie'; }) || best(function () { return true; });
      if (!pick) continue;
      taken[pick.id] = 1;
      if (Game.permanentUpgrades[s] === pick.id) continue;
      Game.permanentUpgrades[s] = pick.id;
      taken[pick.id] = 1;
      CCA.log('ascension', 'Permanent slot ' + (s + 1) + ' ← "' + pick.name + '".');
    }
    Game.BuildAscendTree();
  }

  function heavenlyShopping() {
    // Milestones in order; within a milestone, cheapest path first so prerequisites go in early.
    var guard = 0;
    for (var i = 0; i < MILESTONES.length && guard < 200; i++) {
      var group = MILESTONES[i].map(findUpgrade).filter(function (u) { return u && !u.bought; });
      group.sort(function (a, b) { return pathCost(a) - pathCost(b); });
      for (var j = 0; j < group.length; j++) { guard++; buyWithParents(group[j]); }
      if (group.some(function (u) { return !u.bought; })) {
        // Save for the rest of this milestone next time; only small leftovers (< 5% of chips) are spent.
        var small = remainingUpgrades();
        small.forEach(function (x) { if (x.cost < Game.heavenlyChips * 0.05) buyWithParents(x.u); });
        return;
      }
    }
    // Fixed list complete: unspent chips do nothing (the CpS bonus comes from prestige level), so buy every
    // remaining upgrade that is affordable, cheapest full path first. This interleaves the two Unshackled
    // chains (buildings and flavor tiers), which only boost tiered upgrades where both are unshackled.
    for (var pass = 0; pass < 200; pass++) {
      var next = remainingUpgrades().filter(function (x) { return x.cost <= Game.heavenlyChips; })[0];
      if (!next) break;
      var before = Game.heavenlyChips;
      buyWithParents(next.u);
      if (Game.heavenlyChips === before) break; // nothing could be bought
    }
  }

  return {
    pendingPrestige: pendingPrestige,
    nextMilestone: nextMilestone,
    remainingUpgrades: remainingUpgrades,
    _heavenlyShopping: heavenlyShopping, // for tests
    decide: decide,
    backup: backup,
    prepare: prepare,
    busy: function () { return phase !== 'idle'; },
    phase: function () { return phase; },
    tick: function () {
      var cfg = CCA.cfg();
      if (!Game.ready) return;
      // Heaven screen: only act on it if we started this ascension (or auto is on).
      if (Game.OnAscend && !Game.AscendTimer) {
        if (!cfg.ascension.auto && phase === 'idle') return;
        if (phase !== 'heaven') { phase = 'heaven'; phaseAt = Date.now(); }
        if (Date.now() - phaseAt < 1500) return;
        heavenlyShopping();
        permanentSlots();
        Game.nextAscensionMode = 0; // never Born Again
        if (cfg.ascension.autoReincarnate) {
          phase = 'reincarnating';
          CCA.log('ascension', 'Reincarnating (prestige ' + U.fmt(Game.prestige) + ', chips ' + U.fmt(Game.heavenlyChips) + ').');
          Game.Reincarnate(1);
        }
        return;
      }
      if (phase === 'reincarnating' && !Game.OnAscend && !Game.ReincarnateTimer) { phase = 'idle'; CCA.purchase.invalidate(); return; }
      if (phase === 'ascending' && !Game.OnAscend && !Game.AscendTimer && Date.now() - phaseAt > 15000) { phase = 'idle'; return; }
      if (U.gameBusy() || !cfg.ascension.auto || phase !== 'idle' || Date.now() < holdUntil) return;
      var why = decide();
      if (!why) return;
      phase = 'preparing'; phaseAt = Date.now();
      CCA.log('ascension', 'Ascending: ' + why + '.');
      if (!backup('ascension')) { phase = 'idle'; holdUntil = Date.now() + 10 * 60000; CCA.log('ascension', 'Ascension aborted: the save backup failed (localStorage full?). Retrying in 10 min.', 'error'); return; }
      var prep = prepare();
      if (!prep.ok) {
        phase = 'idle'; holdUntil = Date.now() + 10 * 60000;
        CCA.log('ascension', 'Ascension aborted: ' + prep.why + '. Not ascending; will re-check in 10 min.', 'error');
        return;
      }
      phase = 'ascending'; phaseAt = Date.now();
      Game.Ascend(1);
    }
  };
})();
