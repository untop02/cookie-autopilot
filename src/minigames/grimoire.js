/* minigames/grimoire.js — magic tracking, seeded spell prediction and spell-order planning.
 *
 * v2.058 rules (minigameGrimoire.js), which the predictions replay exactly:
 *   - castSpell seeds Math.seedrandom(Game.seed + '/' + M.spellsCastTotal). The first draw is the backfire
 *     roll (success when r < 1 − failChance), so a backfire at a given count is shared by every spell cast at
 *     that count (only FtHoF differs, by +15% per golden cookie on screen). Every cast that has an effect,
 *     success or backfire, advances spellsCastTotal by one. Passthrough casts (the spell a Gambler's Fever
 *     Dream casts) don't.
 *   - For Force the Hand of Fate the next draws come from `new Game.shimmer('golden', …)` (a season picture
 *     in Valentine's/Business day/Easter/Halloween, then x and y) before the outcome is chosen.
 *   - Gambler's Fever Dream (GFD) has no backfire roll: its first draw picks, with choose(), one spell from
 *     those that cost at most (magic − GFD cost) × 2, in the game's spell order. One second later that spell is
 *     cast at half cost, failChance = max(its own, 50%), seeded with the count at that moment (the GFD has
 *     already advanced it), as a passthrough. If that spell has no effect, the GFD cost is refunded but the
 *     count stays advanced.
 *
 * What the planner does with that (techniques from the Cookie Clicker wiki's Grimoire page):
 *   - Skipping: when the next FtHoF would backfire (or be a worthless Blab), cast the cheapest harmless spell
 *     to advance the count. A GFD is preferred whenever its predicted sub-spell is harmless: it is the
 *     cheapest skip, free when the sub-spell has no effect, and a bonus when it is a successful FtHoF
 *     ("scrying": that cookie has the same outcome as the next standalone FtHoF, so it is an extra copy).
 *     Because the GFD's pick depends on current magic, the bot checks again every second as magic refills.
 *   - In a combo, the combo engine can skip and cast in the same window (see planCombo).
 *   - Dualcasting: after a combo FtHoF, sell Wizard towers so the lower max magic makes FtHoF cost no more than
 *     the magic left, cast again, and let the purchase engine buy the towers back, but only when the
 *     predicted second outcome is worth more than the repurchase loss × combo.sellSafety (see dualcast).
 * Math.random is restored with Math.seedrandom() after every prediction, as the game itself does.
 */
CCA.grimoire = (function () {
  var U = CCA.util;
  var SEASON_PIC = { valentines: 1, fools: 1, easter: 1, halloween: 1 };
  var GFD = 'gambler\'s fever dream', FTHOF = 'hand of fate';
  var pendingUntil = 0; // a GFD's sub-spell resolves one second after the cast; nothing else is cast meanwhile

  function M() { return U.minigame('Wizard tower'); }

  function cost(key) { var m = M(); return m ? m.getSpellCost(m.spells[key]) : Infinity; }

  /** The game's getFailChance, with optional hypotheticals: o.extraGolden (golden cookies added on screen),
   *  o.failMax (GFD sub-cast: max(f, 0.5)). */
  function failChance(key, o) {
    o = o || {};
    var m = M(), f = m.getFailChance(m.spells[key]);
    if (key === FTHOF && o.extraGolden) f += 0.15 * o.extraGolden;
    if (o.failMax !== undefined) f = Math.max(f, o.failMax);
    return f;
  }

  /** Predict casting `spellKey` as the (spellsCastTotal + offset)-th spell. `extraGolden`: golden cookies that
   *  will be on screen in addition to the current ones. opts.failMax: see failChance. */
  function predict(spellKey, offset, extraGolden, opts) {
    var m = M(); if (!m) return null;
    var spell = m.spells[spellKey];
    var o = { extraGolden: extraGolden || 0 };
    if (opts && opts.failMax !== undefined) o.failMax = opts.failMax;
    var fail = failChance(spellKey, o);
    var out = { spell: spellKey, index: m.spellsCastTotal + (offset || 0), fail: fail };
    Math.seedrandom(Game.seed + '/' + out.index);
    try {
      var r = Math.random();
      out.roll = r;
      out.success = !spell.fail || r < (1 - fail);
      if (spellKey === FTHOF) {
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

  /** Would the spell have no effect (the game returns -1: nothing is spent, and a GFD is refunded)? */
  function noEffect(key, success) {
    var k, n;
    if (key === 'stretch time') { for (k in Game.buffs) return false; return true; }
    if (key === 'spontaneous edifice') {
      if (!success) return Game.BuildingsOwned === 0;
      var max = 0; n = 0;
      for (k in Game.Objects) { if (Game.Objects[k].amount > max) max = Game.Objects[k].amount; if (Game.Objects[k].amount > 0) n++; }
      for (k in Game.Objects) { var o = Game.Objects[k]; if ((o.amount < max || n === 1) && o.getPrice() <= Game.cookies * 2 && o.amount < 400) return false; }
      return true;
    }
    if (key === 'resurrect abomination') {
      var att = 0; for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase > 0) att++;
      if (!success) { for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase > 0 && Game.wrinklers[k].hp > 0) return false; return true; }
      if (Game.elderWrath <= 0 || att >= Game.getWrinklersMax()) return true;
      for (k = 0; k < Game.wrinklers.length; k++) if (Game.wrinklers[k].phase === 0 && Game.wrinklers[k].id < Game.getWrinklersMax()) return false;
      return true;
    }
    return false;
  }

  var GOOD_FTHOF = { 'frenzy': 1, 'multiply cookies': 1, 'click frenzy': 1, 'building special': 1, 'cookie storm': 1, 'cookie storm drop': 1, 'free sugar lump': 1 };

  /** How acceptable a spell's predicted result is: 'free' (no effect), 'good', 'ok' (mild: a 2% price debuff,
   *  or a forced wrath cookie the bot leaves alone), or 'bad'. */
  function verdict(key, p) {
    if (noEffect(key, p.success)) return 'free';
    switch (key) {
      case FTHOF: return p.success ? (GOOD_FTHOF[p.outcome] ? 'good' : 'ok') : (WRATH_OK[p.outcome] ? 'ok' : 'okWrath');
      case 'conjure baked goods': return p.success ? 'good' : 'bad';
      case 'haggler\'s charm': case 'summon crafty pixies': return p.success ? 'good' : 'ok';
      case 'stretch time': return p.success ? 'good' : 'bad';
      case 'spontaneous edifice': return p.success ? 'good' : 'bad';
      case 'resurrect abomination': return p.success ? 'good' : 'bad'; // its backfire could pop a shiny wrinkler
      case 'diminish ineptitude': return p.success ? 'good' : 'bad';  // Magic inept: ×5 backfire for 10 min
    }
    return 'bad';
  }
  // A forced wrath cookie is only clicked when its outcome is harmless or good (golden.shouldPop).
  var WRATH_OK = { 'blab': 1, 'blood frenzy': 1, 'cursed finger': 1, 'free sugar lump': 1 };

  /** Predict a GFD cast now (count + offset) with `magic` (default: current): which spell it casts, at what
   *  cost, and what that spell does. null when unaffordable or nothing is eligible (no effect, no count). */
  function predictGfd(offset, magic) {
    var m = M(); if (!m) return null;
    var self = cost(GFD);
    if (magic === undefined) magic = m.magic;
    if (magic < self) return null;
    var list = [];
    for (var k in m.spells) if (k !== GFD && (magic - self) >= m.getSpellCost(m.spells[k]) * 0.5) list.push(k);
    if (!list.length) return null;
    var idx = m.spellsCastTotal + (offset || 0), r;
    Math.seedrandom(Game.seed + '/' + idx);
    try { r = Math.random(); } finally { Math.seedrandom(); }
    var sub = list[Math.floor(r * list.length)];
    var p = predict(sub, (offset || 0) + 1, 0, { failMax: 0.5 });
    var v = verdict(sub, p);
    if (v === 'okWrath') v = 'ok';
    var subCost = v === 'free' ? 0 : m.getSpellCost(m.spells[sub]) * 0.5;
    return { sub: sub, pred: p, verdict: v, selfCost: self, subCost: subCost, total: v === 'free' ? 0 : self + subCost, eligible: list };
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

  function busy() { return Date.now() < pendingUntil; }

  function cast(key, why) {
    var m = M(); if (!m || busy()) return false;
    var p = CCA.cfg().grimoire.predict ? (key === GFD ? predictGfd(0) : predict(key, 0)) : null;
    var ok = m.castSpell(m.spells[key]);
    if (ok) {
      var what = !p ? '' : key === GFD ? ' (predicted: casts ' + m.spells[p.sub].name + ' → ' + (p.pred.outcome) + ')' : ' (predicted: ' + p.outcome + ')';
      CCA.log('grimoire', 'Cast ' + m.spells[key].name + what + ' — ' + why);
      if (key === GFD) pendingUntil = Date.now() + 1600;
    }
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

  /** The cheapest acceptable way to advance the spell count by one right now, or null.
   *  allowMild: accept a 2% price debuff (a Haggler's Charm / Crafty Pixies backfire).
   *  noGfd: GFD not allowed (its sub-spell resolves a second later, so not inside a combo burst). */
  function bestSkip(allowMild, noGfd, budget) {
    var m = M(), cfg = CCA.cfg(), best = null;
    if (budget === undefined) budget = m.magic;
    if (cfg.grimoire.gfd && !noGfd) {
      var g = predictGfd(0);
      if (g && g.total <= budget && g.verdict !== 'bad' && (g.verdict !== 'ok' || allowMild || g.sub === FTHOF))
        best = { key: GFD, cost: g.total, why: 'casts ' + m.spells[g.sub].name + ' (' + (g.verdict === 'free' ? 'no effect, GFD refunded' : g.pred.outcome) + ')', gfd: g };
    }
    ['haggler\'s charm', 'summon crafty pixies'].forEach(function (k) {
      var c = cost(k); if (c > budget || (best && best.cost <= c)) return;
      var q = predict(k, 0);
      if (q.success || allowMild) best = { key: k, cost: c, why: q.success ? 'succeeds' : 'backfires harmlessly (+2% prices for 1 h)' };
    });
    return best;
  }

  /** Is the standalone FtHoF at the current count worth casting (or holding)? */
  function nextIsBad(p) { return !p.success || p.outcome === 'blab'; }

  return {
    M: M, predict: predict, predictGfd: predictGfd, failChance: failChance, cost: cost, cast: cast, popFresh: popFresh,
    timeToMagic: timeToMagic, bestSkip: bestSkip, busy: busy, verdict: verdict,

    /** True when the next FtHoF is a Lucky that will be cast soon — the purchase engine protects the bank for it. */
    upcomingLucky: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || !cfg.modules.grimoire || !cfg.grimoire.fthof || !cfg.grimoire.predict) return false;
      var p = predict(FTHOF, 0);
      return p && p.success && p.outcome === 'multiply cookies' && timeToMagic(cost(FTHOF)) < 60;
    },

    status: function () {
      var m = M(); if (!m) return null;
      var p = CCA.cfg().grimoire.predict ? predict(FTHOF, 0) : null;
      var p2 = CCA.cfg().grimoire.predict ? predict(FTHOF, 1) : null;
      return { magic: m.magic, max: m.magicM, cast: m.spellsCastTotal, next: p && (p.success ? p.outcome : 'BACKFIRE: ' + p.outcome), after: p2 && (p2.success ? p2.outcome : 'BACKFIRE: ' + p2.outcome) };
    },

    /** Out-of-combo casting: FtHoF when magic is (nearly) full, so regeneration is never wasted; skips when
     *  the next FtHoF is bad. */
    tick: function () {
      var m = M(); var cfg = CCA.cfg();
      if (!m || U.gameBusy() || busy()) return;
      if (CCA.combo && CCA.combo.state.active) return; // combo engine owns the Grimoire during combos
      var full = m.magic >= m.magicM - 1;
      var fthofCost = cost(FTHOF);
      var canF = cfg.grimoire.fthof && m.magicM >= fthofCost;
      var bm = U.buffMults();

      if (canF && cfg.grimoire.predict) {
        var p = predict(FTHOF, 0);
        if (!nextIsBad(p)) {
          if (m.magic < fthofCost) return;
          // Click frenzy is saved for a combo (combo engine). Everything else is cast when full,
          // and Lucky/Building special are cast immediately if a Frenzy-class buff is running.
          var good = { 'frenzy': 1, 'building special': 1, 'multiply cookies': 1, 'cookie storm': 1, 'cookie storm drop': 1, 'free sugar lump': 1 };
          if (cfg.mode === 'idle' || !cfg.modules.combo) good['click frenzy'] = 1; // no combo will ever use it
          if (p.outcome === 'free sugar lump') { if (cast(FTHOF, 'predicted a free sugar lump')) popFresh(); return; }
          if (good[p.outcome] && (full || (bm.cps >= 7 && (p.outcome === 'multiply cookies' || p.outcome === 'building special')))) {
            if (cast(FTHOF, full ? 'magic full, outcome ' + p.outcome + ' is not worth holding' : 'stacks with active ×' + U.fmt(bm.cps) + ' CpS buff')) popFresh();
          }
          return;
        }
        if (!cfg.grimoire.skipBadOutcomes) return;
        // Backfire only because golden cookies are on screen: wait for them to be popped instead.
        if (!p.success && Game.shimmerTypes.golden.n > 0 && p.roll < 1 - failChance(FTHOF, {}) + 0.15 * Game.shimmerTypes.golden.n) return;
        var why = p.success ? 'the next FtHoF is a Blab (no effect)' : 'the next FtHoF backfires (' + p.outcome + ')';
        // Before magic is full, only take a GFD whose pick is good/free (its pick changes as magic refills);
        // when full, take the cheapest acceptable skip, accepting a 2% price debuff.
        var s = bestSkip(full, false);
        if (s && (full || s.key === GFD && (s.gfd.verdict === 'free' || s.gfd.verdict === 'good'))) cast(s.key, 'skipping: ' + why + '; ' + s.why);
        return;
      }
      // No FtHoF yet (too few towers): Conjure Baked Goods when full and predicted to succeed.
      if (cfg.grimoire.conjure && full && m.magic >= cost('conjure baked goods') && m.magicM < fthofCost) {
        var c = cfg.grimoire.predict ? predict('conjure baked goods', 0) : { success: true };
        if (c.success) cast('conjure baked goods', 'magic full; +30 min of CpS (capped at 15% of bank)');
        else if (cfg.grimoire.skipBadOutcomes) { var s2 = bestSkip(true, false); if (s2) cast(s2.key, 'skipping a predicted Conjure Baked Goods backfire; ' + s2.why); }
      }
    }
  };
})();
