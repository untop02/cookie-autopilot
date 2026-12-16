/* engines/lumps.js — sugar lump harvesting and spending.
 *
 * Harvest: only once the lump is ripe (harvesting while merely mature has a 50% chance of yielding nothing).
 * Spending plan (each step evaluated for opportunity cost):
 *   1. Unlock minigames: Wizard tower (Grimoire), Temple (Pantheon), Farm (Garden), Bank (Stock Market).
 *   2. Farm → level 9 (full 6×6 garden).
 *   3. Cursor → 10 (20 with Luminous gloves) once Aura gloves is owned (+5% click power per level).
 *   4. Otherwise the level-up with the best CpS gain per lump (each level adds +1% to that building).
 * Reserve: the configured reserve, raised to 100 while Sugar baking is owned (each unspent lump = +1% CpS, up to 100).
 */
CCA.lumps = (function () {
  var U = CCA.util;
  var MINIGAME_ORDER = ['Wizard tower', 'Temple', 'Farm', 'Bank'];

  function reserve() {
    var r = CCA.cfg().lumps.reserve;
    if (Game.Has('Sugar baking')) r = Math.max(r, 100);
    return r;
  }

  function levelUp(me, why) {
    var cost = me.level + 1;
    if (Game.lumps < cost) return false;
    var before = me.level;
    U.quietLumps(function () { me.levelUp(); });
    if (me.level > before) { CCA.log('lumps', 'Levelled ' + me.name + ' to ' + me.level + ' for ' + cost + ' lump' + (cost > 1 ? 's' : '') + ' — ' + why + '.'); return true; }
    return false;
  }

  function plan() {
    if (!Game.canLumps()) return null;
    // 1. minigames — always worth it, ignore Sugar baking reserve but keep the player's own reserve
    for (var i = 0; i < MINIGAME_ORDER.length; i++) {
      var me = Game.Objects[MINIGAME_ORDER[i]];
      if (me.level === 0 && me.amount > 0) return { me: me, why: 'unlocks the ' + me.minigameName + ' minigame', reserve: CCA.cfg().lumps.reserve };
    }
    var res = reserve();
    var farm = Game.Objects['Farm'];
    if (farm.level < 9 && CCA.cfg().modules.garden) return { me: farm, why: 'expands the garden plot (level 9 = 6×6)', reserve: res };
    var cur = Game.Objects['Cursor'];
    var cap = Game.Has('Luminous gloves') ? 20 : 10;
    if (Game.Has('Aura gloves') && cur.level < cap && CCA.cfg().mode !== 'idle') return { me: cur, why: 'Aura gloves: +5% click power per Cursor level', reserve: res };
    // 4. best CpS gain per lump
    var best = null, bestVal = 0;
    for (var k in Game.Objects) {
      var o = Game.Objects[k];
      if (o.amount <= 0) continue;
      var val = o.storedTotalCps * Game.globalCpsMult * 0.01 / (1 + o.level * 0.01) / (o.level + 1);
      if (val > bestVal) { bestVal = val; best = o; }
    }
    if (best) return { me: best, why: '+1% ' + best.name + ' CpS ≈ +' + U.fmt(bestVal * (best.level + 1)) + '/s, best gain per lump', reserve: res };
    return null;
  }

  return {
    plan: plan,
    reserve: reserve,
    status: function () {
      if (!Game.canLumps()) return null;
      var age = Date.now() - Game.lumpT;
      var p = plan();
      return { lumps: Game.lumps, type: Game.lumpCurrentType, ripeIn: Math.max(0, (Game.lumpRipeAge - age) / 1000), next: p ? p.me.name + ' → ' + (p.me.level + 1) : '—' };
    },
    tick: function () {
      var cfg = CCA.cfg();
      if (U.gameBusy() || !Game.canLumps()) return;
      if (cfg.lumps.harvest) {
        var age = Date.now() - Game.lumpT;
        if (age >= Game.lumpRipeAge && age < Game.lumpOverripeAge) {
          var before = Game.lumps, type = Game.lumpCurrentType || 0;
          Game.clickLump();
          if (Game.lumps > before) CCA.log('lumps', 'Harvested a ripe ' + ['normal', 'bifurcated', 'golden', 'meaty', 'caramelized'][type] + ' sugar lump → ' + Game.lumps + ' lumps.');
        }
      }
      if (!cfg.lumps.spend) return;
      var p = plan();
      if (p && Game.lumps - (p.me.level + 1) >= p.reserve) levelUp(p.me, p.why);
    }
  };
})();
