/* engines/golden.js — golden/wrath cookie, cookie-storm drop and reindeer collection + buff tracking. */
CCA.golden = (function () {
  var stats = { golden: 0, wrath: 0, reindeer: 0, skipped: 0 };
  var lastBuffKeys = '';

  function inCombo() { return CCA.combo && CCA.combo.state && CCA.combo.state.active; }

  function shouldPop(s) {
    var cfg = CCA.cfg();
    if (s.forceObj && s.forceObj.type === 'cookie storm drop') return true;
    if (s.force === 'cookie storm drop') return true;
    // Holobore unslots himself the moment any golden cookie is clicked (and costs a swap).
    if (cfg.golden.respectHolobore && CCA.util.godLevel('asceticism') && cfg.mode !== 'active') return false;
    if (s.wrath) {
      // A spell-forced wrath cookie (FtHoF backfire) has a known outcome: leave Clot and Ruin alone.
      if (s.force === 'clot' || s.force === 'ruin cookies') return false;
      if (cfg.golden.wrath === 'never') return false;
      if (cfg.golden.wrath === 'notDuringCombo' && inCombo()) return false;
    }
    return true;
  }

  return {
    stats: stats,
    tick: function () {
      if (CCA.util.gameBusy()) return;
      var cfg = CCA.cfg();
      // An intact Shimmering veil (+50% CpS) breaks when any golden cookie or reindeer is clicked; in idle
      // mode the bot keeps it (see purchase.veilHeld).
      if (CCA.purchase && CCA.purchase.veilHeld && CCA.purchase.veilHeld()) return;
      for (var i = 0; i < Game.shimmers.length; i++) {
        var s = Game.shimmers[i];
        if (s.popped) continue;
        if (s.type === 'reindeer') {
          if (cfg.golden.reindeer) { s.pop(); stats.reindeer++; CCA.log('golden', 'Popped a reindeer.'); }
          continue;
        }
        if (s.type !== 'golden') continue;
        if (!shouldPop(s)) { if (!s._ccaSkipLogged) { s._ccaSkipLogged = 1; stats.skipped++; CCA.log('golden', 'Left a ' + (s.wrath ? 'wrath' : 'golden') + ' cookie alone (policy).'); } continue; }
        var wrath = s.wrath;
        s.pop();
        if (wrath) stats.wrath++; else stats.golden++;
        var eff = Game.shimmerTypes.golden.last || '?';
        if (eff !== 'cookie storm drop' && eff !== 'chain cookie') CCA.log('golden', (wrath ? 'Wrath' : 'Golden') + ' cookie → ' + eff);
      }
      // log buff transitions (cheap: only string compare)
      var keys = Object.keys(Game.buffs).join(',');
      if (keys !== lastBuffKeys) {
        lastBuffKeys = keys;
        if (keys) CCA.log('golden', 'Active buffs: ' + Object.keys(Game.buffs).map(function (k) {
          return k + ' (' + CCA.util.fmtTime(Game.buffs[k].time / Game.fps) + ')';
        }).join(', '));
      }
    },
    /** Snapshot of active buffs for UI / combo engine. */
    buffs: function () {
      return Object.keys(Game.buffs).map(function (k) {
        var b = Game.buffs[k];
        return { name: k, left: b.time / Game.fps, cps: b.multCpS, click: b.multClick };
      });
    }
  };
})();
