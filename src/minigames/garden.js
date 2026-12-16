/* minigames/garden.js — Garden manager working on M.plot / M.plants (real minigame state).
 *
 * Plans, in order:
 *   mutate  — pick the next locked seed whose parents are unlocked (recipes mirror M.getMuts in minigameGarden.js),
 *             lay parents out so as many empty tiles as possible touch the required mature parents (8-neighbourhood),
 *             stagger planting so both parents mature together, weed everything else, harvest the new plant when
 *             mature to unlock its seed. Soil: wood chips (×3 mutations) when available, else fertilizer.
 *   weeds   — Meddleweed, Brown mold and Crumbspore only come from empty dirt (Meddleweed) and from uprooting old
 *             Meddleweed; leave the plot empty and uproot old Meddleweed.
 *   produce — fill the plot with the production plant (Golden clover for golden-cookie play, Baker's wheat for idle,
 *             Bakeberry harvested at maturity, …). Clay soil for stronger passive effects.
 */
CCA.garden = (function () {
  var U = CCA.util;
  // child, parentA, parentB, needA, needB, maxA (optional: cap on total parentA neighbours)
  var RECIPES = [
    ['thumbcorn', 'bakerWheat', 'bakerWheat', 2, 0],
    ['cronerice', 'bakerWheat', 'thumbcorn', 1, 1],
    ['gildmillet', 'cronerice', 'thumbcorn', 1, 1],
    ['clover', 'bakerWheat', 'gildmillet', 1, 1],
    ['shimmerlily', 'clover', 'gildmillet', 1, 1],
    ['elderwort', 'shimmerlily', 'cronerice', 1, 1],
    ['goldenClover', 'bakerWheat', 'gildmillet', 1, 1],
    ['bakeberry', 'bakerWheat', 'bakerWheat', 2, 0],
    ['whiteMildew', 'brownMold', 'brownMold', 1, 0, 1],
    ['brownMold', 'whiteMildew', 'whiteMildew', 1, 0, 1],
    ['chocoroot', 'bakerWheat', 'brownMold', 1, 1],
    ['whiteChocoroot', 'chocoroot', 'whiteMildew', 1, 1],
    ['greenRot', 'whiteMildew', 'clover', 1, 1],
    ['keenmoss', 'greenRot', 'brownMold', 1, 1],
    ['wardlichen', 'cronerice', 'whiteMildew', 1, 1],
    ['drowsyfern', 'chocoroot', 'keenmoss', 1, 1],
    ['whiskerbloom', 'shimmerlily', 'whiteChocoroot', 1, 1],
    ['chimerose', 'shimmerlily', 'whiskerbloom', 1, 1],
    ['nursetulip', 'whiskerbloom', 'whiskerbloom', 2, 0],
    ['tidygrass', 'bakerWheat', 'whiteChocoroot', 1, 1],
    ['queenbeet', 'chocoroot', 'bakeberry', 1, 1],
    ['duketater', 'queenbeet', 'queenbeet', 2, 0],
    ['glovemorel', 'crumbspore', 'thumbcorn', 1, 1],
    ['cheapcap', 'crumbspore', 'shimmerlily', 1, 1],
    ['doughshroom', 'crumbspore', 'crumbspore', 2, 0],
    ['wrinklegill', 'crumbspore', 'brownMold', 1, 1],
    ['foolBolete', 'doughshroom', 'greenRot', 1, 1],
    ['ichorpuff', 'elderwort', 'crumbspore', 1, 1],
    ['shriekbulb', 'wrinklegill', 'elderwort', 1, 1],
    ['everdaisy', 'tidygrass', 'elderwort', 3, 3],
    ['queenbeetLump', 'queenbeet', 'queenbeet', 8, 0]
  ];
  var layoutCache = { key: '', layout: null, score: 0 };
  var freshCache = { key: '', layout: null, score: 0 }; // layouts that ignore existing parents (see choosePlan)
  var current = { kind: 'none', label: '' };
  var lastSoilLog = 0;

  function G() { return U.minigame('Farm'); }

  function cells(M) {
    var out = [];
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) if (M.isTileUnlocked(x, y)) out.push([x, y]);
    return out;
  }

  /** Score a role map: number of empty tiles whose neighbourhood satisfies the recipe. */
  function score(M, roles, r) {
    var good = 0, plants = 0;
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      if (!M.isTileUnlocked(x, y)) continue;
      var role = roles[y][x];
      if (role !== '_') { plants++; continue; }
      var a = 0, b = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx > 5 || ny > 5 || !M.isTileUnlocked(nx, ny)) continue;
        var rr = roles[ny][nx];
        if (rr === 'A') a++; else if (rr === 'B') b++;
      }
      if (r[1] === r[2]) a += b, b = 0;
      var ok = a >= r[3] && b >= (r[1] === r[2] ? 0 : r[4]);
      if (r[5] && a > r[5]) ok = false;
      if (ok) good++;
    }
    return good * 100 - plants;
  }

  function blank() { var g = []; for (var y = 0; y < 6; y++) g.push(['_', '_', '_', '_', '_', '_']); return g; }

  /**
   * The layout as it would really be once planted: plants already in the ground that we keep (parents of
   * this recipe, and plants whose seed isn't unlocked yet) override the target role of their tile.
   * This is how replanning works *around* existing plants instead of uprooting them.
   */
  function effective(M, g, r) {
    var e = g.map(function (row) { return row.slice(); });
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      if (!M.isTileUnlocked(x, y)) continue;
      var t = M.plot[y][x];
      if (t[0] <= 0) continue;
      var p = M.plantsById[t[0] - 1];
      if (p.key === r[1]) e[y][x] = 'A';
      else if (p.key === r[2]) e[y][x] = r[1] === r[2] ? 'A' : 'B';
      else if (!p.unlocked) e[y][x] = 'X';
    }
    return e;
  }
  function keptSignature(M, r) {
    var s = '';
    for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
      var t = M.plot[y][x], p = t[0] > 0 ? M.plantsById[t[0] - 1] : null;
      s += !p ? '.' : p.key === r[1] ? 'a' : p.key === r[2] ? 'b' : !p.unlocked ? 'x' : '.';
    }
    return s;
  }

  // fresh: plan as if the existing parent plants were not there (used when they block every layout).
  function bestLayout(M, r, fresh) {
    var cache = fresh ? freshCache : layoutCache;
    var key = r[0] + '|' + M.parent.level + '|' + (fresh ? 'fresh|' : '') + keptSignature(M, r);
    if (cache.key === key) return cache;
    var prev = (!fresh && cache.recipe === r[0] && cache.level === M.parent.level) ? cache.layout : null;
    var cs = cells(M), best = null, bestScore = -1, bestRemoved = Infinity;
    // fresh: existing parents still count, except on tiles this layout clears ('_'). Among layouts with at least
    // one mutation tile, pick the one that removes the fewest parents; once they age out, the normal planner
    // (with hysteresis) moves to the best layout.
    function eff(g) {
      var e = effective(M, g, r);
      if (fresh) for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) if (g[y][x] === '_') e[y][x] = '_';
      return e;
    }
    function removed(g) {
      var n = 0;
      for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) {
        var t = M.plot[y][x];
        if (g[y][x] === '_' && t[0] > 0) { var k = M.plantsById[t[0] - 1].key; if (k === r[1] || k === r[2]) n++; }
      }
      return n;
    }
    function consider(g) {
      var s = score(M, eff(g), r);
      if (!fresh) { if (s > bestScore) { bestScore = s; best = g; } return; }
      if (s < 100) return;
      var rm = removed(g);
      if (rm < bestRemoved || (rm === bestRemoved && s > bestScore)) { bestRemoved = rm; bestScore = s; best = g; }
    }
    var same = r[1] === r[2];
    if (r[0] === 'queenbeetLump') {
      // 3×3 rings of queenbeet around an empty centre
      for (var oy = 0; oy < 3; oy++) for (var ox = 0; ox < 3; ox++) {
        var g = blank();
        cs.forEach(function (c) { var x = c[0], y = c[1]; g[y][x] = ((x + ox) % 3 === 1 && (y + oy) % 3 === 1) ? '_' : 'A'; });
        consider(g);
      }
    } else if (cs.length <= 9) {
      // brute force small plots
      var n = cs.length, total = Math.pow(3, n);
      for (var k = 0; k < total; k++) {
        var g2 = blank(), v = k;
        for (var i = 0; i < n; i++) { var d = v % 3; v = (v - d) / 3; g2[cs[i][1]][cs[i][0]] = d === 0 ? '_' : (d === 1 || same ? 'A' : 'B'); }
        consider(g2);
      }
    } else {
      ['row', 'col'].forEach(function (orient) {
        for (var off = 0; off < 3; off++) {
          var g3 = blank();
          cs.forEach(function (c) {
            var t = ((orient === 'row' ? c[1] : c[0]) + off) % 3;
            g3[c[1]][c[0]] = t === 1 ? '_' : (t === 0 || same ? 'A' : 'B');
          });
          consider(g3);
        }
      });
      if (r[5]) { // sparse single parents (exactly-one-neighbour recipes)
        for (var oy2 = 0; oy2 < 3; oy2++) for (var ox2 = 0; ox2 < 3; ox2++) {
          var g4 = blank();
          cs.forEach(function (c) { if ((c[0] + ox2) % 3 === 1 && (c[1] + oy2) % 3 === 1) g4[c[1]][c[0]] = 'A'; });
          consider(g4);
        }
      }
    }
    // Hysteresis: keep the current target layout unless another one gives at least one more mutation tile,
    // so planting our own parents never makes the target jump around.
    if (prev) { var ps = score(M, eff(prev), r); if (ps + 100 > bestScore) { best = prev; bestScore = ps; } }
    cache = { key: key, layout: best, score: bestScore, recipe: r[0], level: M.parent.level };
    if (fresh) freshCache = cache; else layoutCache = cache;
    return cache;
  }

  function unlocked(M, key) { return M.plants[key] && M.plants[key].unlocked; }

  function choosePlan(M) {
    var cfg = CCA.cfg().garden;
    if (cfg.mode !== 'produce') {
      for (var i = 0; i < RECIPES.length; i++) {
        var r = RECIPES[i];
        if (!M.plants[r[0]] || unlocked(M, r[0])) continue;
        if (!unlocked(M, r[1]) || !unlocked(M, r[2])) continue;
        var label = 'breeding ' + M.plants[r[0]].name + ' from ' + M.plants[r[1]].name + (r[1] !== r[2] ? ' + ' + M.plants[r[2]].name : ' ×' + r[3]);
        var L = bestLayout(M, r);
        if (L.score >= 100) return { kind: 'mutate', r: r, layout: L.layout, label: label };
        // Existing parents fill every tile a mutation could use (e.g. a small plot planted full). Plan on the
        // empty plot instead and clear only the parents standing on its mutation tiles; the rest stay.
        var F = bestLayout(M, r, true);
        if (F.score >= 100) return { kind: 'mutate', r: r, layout: F.layout, label: label, clearParents: true };
      }
      if (!unlocked(M, 'meddleweed') || !unlocked(M, 'brownMold') || !unlocked(M, 'crumbspore'))
        return { kind: 'weeds', label: 'growing Meddleweed for its seed and spores (Brown mold / Crumbspore)' };
    }
    return { kind: 'produce', plant: productionPlant(M), label: 'production' };
  }

  function productionPlant(M) {
    var p = CCA.cfg().garden.production, mode = CCA.cfg().mode;
    if (p !== 'auto' && unlocked(M, p)) return p;
    if (mode !== 'idle') return unlocked(M, 'goldenClover') ? 'goldenClover' : unlocked(M, 'clover') ? 'clover' : 'bakerWheat';
    return 'bakerWheat';
  }

  function soilId(M, key) { return M.soils[key] ? M.soils[key].id : 0; }
  function setSoil(M, key, why) {
    var s = M.soils[key];
    if (!s || M.soil === s.id || M.nextSoil > Date.now() || M.parent.amount < s.req) return;
    M.nextSoil = Date.now() + (Game.Has('Turbo-charged soil') ? 1 : 1000 * 60 * 10);
    M.toCompute = true; M.soil = s.id; M.computeStepT();
    if (M.buildPanel) try { M.buildPanel(); } catch (e) {}
    CCA.log('garden', 'Soil → ' + s.name + ' (' + why + ').');
  }

  function avgTicks(p) { return p.mature / Math.max(0.1, p.ageTick + p.ageTickR / 2); }

  function budget() { return Math.max(0, Game.cookies - CCA.purchase.reserve()) * CCA.cfg().garden.spendFraction; }

  function plant(M, x, y, key, why) {
    var p = M.plants[key];
    if (!p || !p.unlocked || !M.canPlant(p)) return false;
    if (M.getCost(p) > budget()) return false;
    var ok = M.useTool(p.id, x, y);
    if (ok) { M.toRebuild = true; CCA.log('garden', 'Planted ' + p.name + ' at (' + x + ',' + y + ') — ' + why + '.'); }
    return ok;
  }

  function harvest(M, x, y, why) {
    var t = M.plot[y][x], p = M.plantsById[t[0] - 1];
    if (M.harvest(x, y)) { M.toRebuild = true; if (why) CCA.log('garden', 'Removed ' + p.name + ' at (' + x + ',' + y + ') — ' + why + '.'); return true; }
    return false;
  }

  return {
    current: function () { return current; },
    status: function () {
      var M = G(); if (!M) return null;
      var ready = M.plantsUnlockedN >= M.plantsN;
      return { plan: current.label + (ready && CCA.cfg().garden.sacrifice ? ' · all seeds unlocked: sacrifice available in Settings' : ''),
        unlocked: M.plantsUnlockedN + '/' + M.plantsN, soil: M.soilsById[M.soil].name, size: cells(M).length, sacrificeReady: ready };
    },

    /**
     * Garden sacrifice (the game's own M.convert): destroys all crops, re-locks every seed except Baker's wheat,
     * gives 10 sugar lumps. Only from the Settings button, only with garden.sacrifice on, only when every seed is
     * unlocked, only after an explicit confirmation and a successful save backup. Never called automatically.
     */
    sacrifice: function () {
      var M = G();
      if (!M) { alert('Cookie Autopilot: the Garden is not unlocked.'); return false; }
      if (!CCA.cfg().garden.sacrifice) { alert('Cookie Autopilot: turn on "Offer garden sacrifice" in Settings first.'); return false; }
      if (M.plantsUnlockedN < M.plantsN) { alert('Cookie Autopilot: sacrificing is only possible once all ' + M.plantsN + ' seeds are unlocked (you have ' + M.plantsUnlockedN + ').'); return false; }
      if (!window.confirm('Sacrifice the garden?\n\nThis destroys every plant and RESETS YOUR SEED COLLECTION: every seed except Baker\'s wheat is locked again and must be bred again. In return you get 10 sugar lumps.\n\nYour save is backed up first.')) return false;
      if (!CCA.save.backup('sacrifice', 'before garden sacrifice')) { alert('Cookie Autopilot: the backup failed, so the garden was NOT sacrificed.'); return false; }
      var lumps = Game.lumps;
      M.convert();
      layoutCache.key = freshCache.key = '';
      var ok = Game.lumps >= lumps + 10 && M.plantsUnlockedN === 1;
      CCA.log('garden', ok ? 'Garden sacrificed at your request: +10 sugar lumps, seeds reset to Baker\'s wheat. Backup in the Backups tab.' : 'Garden sacrifice did not complete as expected.', ok ? 'info' : 'error');
      return ok;
    },
    tick: function () {
      var M = G();
      if (!M || U.gameBusy() || M.freeze) return;
      var plan = choosePlan(M);
      if (plan.label !== current.label) CCA.log('garden', 'Plan: ' + plan.label + '.');
      current = plan;

      // Soil
      if (plan.kind === 'mutate') setSoil(M, M.parent.amount >= M.soils.woodchips.req ? 'woodchips' : 'fertilizer', 'mutation speed');
      else if (plan.kind === 'weeds') setSoil(M, 'fertilizer', 'faster weed growth');
      else setSoil(M, M.parent.amount >= M.soils.clay.req ? 'clay' : 'fertilizer', 'stronger passive effects');

      // Timing: which parent matures slower?
      var slowKey = null, fastKey = null, delay = 0, slowMin = Infinity;
      if (plan.kind === 'mutate' && plan.r[1] !== plan.r[2]) {
        var pa = M.plants[plan.r[1]], pb = M.plants[plan.r[2]];
        if (avgTicks(pa) >= avgTicks(pb)) { slowKey = pa.key; fastKey = pb.key; } else { slowKey = pb.key; fastKey = pa.key; }
        delay = Math.abs(avgTicks(pa) - avgTicks(pb));
      }
      var cs = cells(M);
      if (slowKey) cs.forEach(function (c) {
        var t = M.plot[c[1]][c[0]];
        if (t[0] > 0 && M.plantsById[t[0] - 1].key === slowKey) {
          var sp = M.plants[slowKey];
          slowMin = Math.min(slowMin, t[1] / Math.max(0.1, sp.ageTick + sp.ageTickR / 2));
        }
      });

      for (var i = 0; i < cs.length; i++) {
        var x = cs[i][0], y = cs[i][1];
        var t = M.plot[y][x];
        var p = t[0] > 0 ? M.plantsById[t[0] - 1] : null;
        var age = t[1];
        // Any plant whose seed we don't have: let it mature, then harvest to unlock it.
        if (p && !p.unlocked) {
          if (age >= p.mature) { harvest(M, x, y); CCA.log('garden', 'Unlocked seed: ' + p.name + '!'); layoutCache.key = freshCache.key = ''; }
          continue;
        }
        if (plan.kind === 'weeds') {
          if (!p) continue;
          if (p.key === 'meddleweed') { if (age >= 85 && (!unlocked(M, 'brownMold') || !unlocked(M, 'crumbspore'))) harvest(M, x, y, 'old Meddleweed may drop spores when uprooted'); }
          else if (p.key !== 'brownMold' && p.key !== 'crumbspore') harvest(M, x, y, 'clearing ground for weeds');
          continue;
        }
        if (plan.kind === 'produce') {
          var want = plan.plant;
          if (p && p.key !== want) { harvest(M, x, y, 'not the production plant'); continue; }
          if (p && p.key === want && (want === 'bakeberry' || want === 'queenbeet') && age >= p.mature) { harvest(M, x, y, 'harvesting mature ' + p.name + ' for its reward'); continue; }
          if (!p) plant(M, x, y, want, 'production (' + M.plants[want].name + ')');
          continue;
        }
        // mutate
        var role = plan.layout[y][x];
        // Parents of the current recipe are never uprooted for layout reasons, wherever they stand:
        // the layout was chosen around them (effective()), and they still count as neighbours.
        var isParent = p && (p.key === plan.r[1] || p.key === plan.r[2]);
        if (role === '_') { if (p && (!isParent || plan.clearParents)) harvest(M, x, y, isParent ? 'parents fill the plot; freeing a mutation tile' : 'keeping mutation tile clear'); continue; }
        var key = role === 'A' ? plan.r[1] : plan.r[2];
        if (p && p.key !== key) { if (!isParent) harvest(M, x, y, 'wrong plant for the layout'); continue; }
        if (!p) {
          if (key === fastKey && delay > 0 && !(slowMin !== Infinity && slowMin >= delay)) continue; // wait so both mature together
          plant(M, x, y, key, plan.label);
        }
      }
    }
  };
})();
