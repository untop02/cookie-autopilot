/* minigames/pantheon.js — spirit selection with swap budgeting.
 * Slots: 0 = diamond (full effect), 1 = ruby, 2 = jade. Swaps regenerate (1 h / 4 h / 16 h depending on how many are left).
 * Gods are slotted through the game's own drag-and-drop handler (M.dropGod) so DOM, swap cost and sounds stay consistent.
 *
 * God keys: asceticism=Holobore, decadence=Vomitrax, ruin=Godzamok, ages=Cyclius, seasons=Selebrak, creation=Dotjeiess,
 *           labor=Muridal, industry=Jeremy, mother=Mokalsium, scorn=Skruuia, order=Rigidel
 */
CCA.pantheon = (function () {
  var U = CCA.util;
  var tempUntil = 0; // while a temporary swap (e.g. Skruuia for a wrinkler pop) is in effect
  var lastChange = 0;

  // Presets from the wiki Pantheon page, keyed by mode and progression.
  function preset() {
    var cfg = CCA.cfg();
    var mode = cfg.mode;
    if (mode === 'hybrid') mode = (cfg.modules.combo && U.minigame('Wizard tower')) ? 'active' : 'idle';
    if (mode === 'active') return ['ruin', 'mother', 'labor'];        // Godzamok, Mokalsium, Muridal
    if (Game.prestige < 365) return ['asceticism', 'industry', 'mother']; // Holobore, Jeremy, Mokalsium
    return ['mother', 'asceticism', 'industry'];                      // Mokalsium, Holobore, Jeremy
  }

  function slotGod(M, key, slot, why) {
    var god = M.gods[key];
    if (!god || god.slot === slot) return false;
    if (M.swaps < 1) return false;
    M.dragging = god;
    M.slotHovered = slot;
    try { M.dropGod(); } finally { M.slotHovered = -1; M.dragging = false; }
    if (god.slot === slot) { lastChange = Date.now(); CCA.log('pantheon', 'Slotted ' + god.name.split(',')[0] + ' in ' + ['diamond', 'ruby', 'jade'][slot] + ' — ' + why + ' (swaps left ' + M.swaps + ').'); return true; }
    return false;
  }

  return {
    M: function () { return U.minigame('Temple'); },
    preset: preset,
    slotGod: function (key, slot, why) { var M = U.minigame('Temple'); return M ? slotGod(M, key, slot, why) : false; },
    /** Temporarily slot a god (e.g. Skruuia before popping wrinklers). */
    temporary: function (key, slot, why, seconds) {
      var M = U.minigame('Temple'); if (!M) return false;
      if (slotGod(M, key, slot, why)) { tempUntil = Date.now() + (seconds || 5) * 1000; return true; }
      return false;
    },
    status: function () {
      var M = U.minigame('Temple'); if (!M) return null;
      return { slots: M.slot.map(function (id) { return id === -1 ? '—' : M.godsById[id].name.split(',')[0]; }), swaps: M.swaps };
    },
    tick: function () {
      var M = U.minigame('Temple');
      if (!M || U.gameBusy() || Date.now() < tempUntil) return;
      if (CCA.combo && CCA.combo.state.active) return; // never reshuffle mid-combo
      var want = preset();
      // Keep one swap in reserve for tactical use unless a slot is empty.
      for (var s = 0; s < 3; s++) {
        if (s >= want.length) break;
        var cur = M.slot[s];
        var wantGod = M.gods[want[s]];
        if (!wantGod || cur === wantGod.id) continue;
        var empty = cur === -1;
        if (!empty && M.swaps < 2) return;
        if (!empty && Date.now() - lastChange < 60 * 1000) return;
        slotGod(M, want[s], s, 'preset for ' + CCA.cfg().mode + ' mode');
        return; // one change per tick
      }
    }
  };
})();
