/* minigames/grimoire.js — magic tracking, spell outcome prediction and out-of-combo casting.
 *
 * Prediction replays exactly what minigameGrimoire.js does:
 *   Math.seedrandom(Game.seed+'/'+M.spellsCastTotal); success = Math.random() < 1-failChance; …
 * For Force the Hand of Fate the next draws are consumed by `new Game.shimmer('golden', …)` (a season
 * sprite pick during Valentine's/Fools/Easter/Halloween, then x and y) before the effect is chosen.
 * Wrath/golden is forced by the spell, so no wrath roll is consumed. We restore Math.random with
 * Math.seedrandom() afterwards, as the game itself does.
 */
CCA.grimoire = (function () {
  var U = CCA.util;
  var SEASON_PIC = { valentines: 1, fools: 1, easter: 1, halloween: 1 };

  function M() { return U.minigame('Wizard tower'); }

  function cost(key) { var m = M(); return m ? m.getSpellCost(m.spells[key]) : Infinity; }

  /** Predict the outcome of casting `spellKey` as the (spellsCastTotal+offset)-th spell. */
  function predict(spellKey, offset, extraGolden) {
    var m = M(); if (!m) return null;
    var spell = m.spells[spellKey];
    var fail = m.getFailChance(spell) + (spellKey === 'hand of fate' ? 0.15 * (extraGolden || 0) : 0);
    var out = { spell: spellKey, index: m.spellsCastTotal + (offset || 0) };
    Math.seedrandom(Game.seed + '/' + out.index);
    try {
      var r = Math.random();
      out.roll = r;
      out.success = !spell.fail || r < (1 - fail);
      if (spellKey === 'hand of fate') {
        if (SEASON_PIC[Game.season]) Math.random();
        Math.random(); Math.random(); // shimmer x, y
        var choices;
        if (out.success) {
          choices = ['frenzy', 'multiply cookies'];
          if (!Game.hasBuff('Dragonflight')) choices.push('click frenzy');
          if (Math.random() < 0.1) choices.push('cookie storm', 'cookie storm', 'blab');
          if (Game.BuildingsOwned >= 10 && Math.random() < 0.25) choices.push('building special');
          if (Math.random() < 0.15) choices = ['cookie storm drop'];
          if (Math.random() < 0.0001) choices.push('free sugar lump');
        } else {
          choices = ['clot', 'ruin cookies'];
          if (Math.random() < 0.1) choices.push('cursed finger', 'blood frenzy');
          if (Math.random() < 0.003) choices.push('free sugar lump');
          if (Math.random() < 0.1) choices = ['blab'];
        }
        out.outcome = choose(choices);
      } else {
        out.outcome = out.success ? 'success' : 'backfire';
      }
    } finally { Math.seedrandom(); }
    return out;
  }

  /** Seconds until magic reaches `target`, integrating the game's regen (per frame: max(0.002,(m/max(M,100))^0.5)*0.002). */
  function timeToMagic(target) {
    var m = M(); if (!m) return Infinity;
    if (m.magic >= target) return 0;
    if (target > m.magicM) return Infinity;
    var mag = m.magic, frames = 0;
    while (mag < target && frames < Game.fps * 3600 * 3) {
      var ps = Math.max(0.002, Math.pow(mag / Math.max(m.magicM, 100), 0.5)) * 0.002;
      mag += ps * 30; frames += 30; // integrate one second at a time
    }
    return frames / Game.fps;
  }

  function cast(key, why) {
    var m = M(); if (!m) return false;
    var p = CCA.cfg().grimoire.predict ? predict(key, 0) : null;
    var ok = m.castSpell(m.spells[key]);
    if (ok) CCA.log('grimoire', 'Cast ' + m.spells[key].name + (p ? ' (predicted: ' + p.outcome + ')' : '') + ' — ' + why);
    return ok;
  }

  /** Pop the golden cookie a successful FtHoF just spawned (it is the newest one). */
  function popFresh() {
    for (var i = Game.shimmers.length - 1; i >= 0; i--) {
      var s = Game.shimmers[i];
      if (s.type === 'golden' && !s.popped && s.force) { s.pop(); return Game.shimmerTypes.golden.last; }
    }
    return null;
  }

  return {
    M: M, predict: predict, cost: cost, cast: cast, popFresh: popFresh, timeToMagic: timeToMagic,

    /** True when the next FtHoF is a Lucky that will be cast soon — the purchase engine protects the bank for it. */
    upcomingLucky: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || !cfg.modules.grimoire || !cfg.grimoire.fthof || !cfg.grimoire.predict) return false;
      var p = predict('hand of fate', 0);
      return p && p.success && p.outcome === 'multiply cookies' && timeToMagic(cost('hand of fate')) < 60;
    },

    status: function () {
      var m = M(); if (!m) return null;
      var p = CCA.cfg().grimoire.predict ? predict('hand of fate', 0) : null;
      var p2 = CCA.cfg().grimoire.predict ? predict('hand of fate', 1) : null;
      return { magic: m.magic, max: m.magicM, cast: m.spellsCastTotal, next: p && (p.success ? p.outcome : 'BACKFIRE: ' + p.outcome), after: p2 && (p2.success ? p2.outcome : 'BACKFIRE: ' + p2.outcome) };
    },

    /** Out-of-combo casting: only when magic is (nearly) full, so regeneration is never wasted. */
    tick: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || U.gameBusy()) return;
      if (CCA.combo && CCA.combo.state.active) return; // combo engine owns the Grimoire during combos
      var full = m.magic >= m.magicM - 1;
      var fthofCost = cost('hand of fate');
      var canF = cfg.grimoire.fthof && m.magicM >= fthofCost && m.magic >= fthofCost;
      var bm = U.buffMults();

      if (canF && cfg.grimoire.predict) {
        var p = predict('hand of fate', 0, Game.shimmerTypes.golden.n);
        if (p.success) {
          // Click frenzy is saved for a combo (combo engine). Everything else is cast when full,
          // and Lucky/Building special are cast immediately if a Frenzy-class buff is running.
          var good = { 'frenzy': 1, 'building special': 1, 'multiply cookies': 1, 'cookie storm': 1, 'cookie storm drop': 1, 'free sugar lump': 1, 'blab': 1 };
          if (cfg.mode === 'idle' || !cfg.modules.combo) good['click frenzy'] = 1; // no combo will ever use it
          if (p.outcome === 'free sugar lump') { if (cast('hand of fate', 'predicted a free sugar lump')) popFresh(); return; }
          if (good[p.outcome] && (full || (bm.cps >= 7 && (p.outcome === 'multiply cookies' || p.outcome === 'building special')))) {
            if (cast('hand of fate', full ? 'magic full, outcome ' + p.outcome + ' is not worth holding' : 'stacks with active ×' + U.fmt(bm.cps) + ' CpS buff')) popFresh();
            return;
          }
        } else if (full && cfg.grimoire.skipBadOutcomes) {
          // Step past a predicted backfire with the cheapest spell whose own roll succeeds at that index.
          var cheap = ['haggler\'s charm', 'summon crafty pixies', 'conjure baked goods'].filter(function (k) { return cost(k) <= m.magic; })
            .sort(function (a, b) { return cost(a) - cost(b); });
          for (var i = 0; i < cheap.length; i++) {
            var q = predict(cheap[i], 0);
            if (q.success) { cast(cheap[i], 'skipping a predicted FtHoF backfire (' + p.outcome + ')'); return; }
          }
        }
        return;
      }
      // No FtHoF yet (too few towers): Conjure Baked Goods when full and predicted to succeed.
      if (cfg.grimoire.conjure && full && m.magic >= cost('conjure baked goods') && m.magicM < fthofCost) {
        var c = cfg.grimoire.predict ? predict('conjure baked goods', 0) : { success: true };
        if (c.success) cast('conjure baked goods', 'magic full; +30 min of CpS (capped at 15% of bank)');
      }
    }
  };
})();
