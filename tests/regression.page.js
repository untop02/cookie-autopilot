/* Cookie Autopilot regression tests — run in the browser console on the game page, with the bot loaded.
 *
 * DESTRUCTIVE: these tests pop wrinklers, sell buildings, buy upgrades, import saves and sacrifice the garden.
 * Only ever run them on a DISPOSABLE save (e.g. a fresh browser profile). They refuse to start unless you set:
 *     window.CCA_DISPOSABLE_SAVE = true
 * Then paste this file and run:   await CCAtests.run()        (or CCAtests.run(['prices']) for one group)
 * Each test returns pass/fail with the measured numbers; nothing is sent anywhere.
 */
window.CCAtests = (function () {
  var results = [];
  function ok(group, name, pass, detail) { results.push({ group: group, test: name, pass: !!pass, detail: detail }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function rel(a, b) { return Math.abs(a - b) / Math.max(1, Math.abs(b)); }
  function withStubs(fn) { // auto-answer confirm()/alert() during a test
    var c = window.confirm, a = window.alert, answers = [];
    window.alert = function (m) { answers.push('alert: ' + m); };
    return { set: function (v) { window.confirm = function (m) { answers.push('confirm: ' + m.split('\n')[0]); return v; }; },
      log: answers, restore: function () { window.confirm = c; window.alert = a; } };
  }
  function setWrinkler(w, sucked, shiny) { w.phase = 2; w.close = 1; w.hp = shiny ? Game.wrinklerHP * 3 : Game.wrinklerHP; w.sucked = sucked; w.type = shiny ? 1 : 0; }

  var groups = {};

  groups.wrinklers = async function () {
    var G = 'ascension-wrinklers';
    var cfg = CCA.cfg();
    CCA.config.set('wrinklers.popBeforeAscend', true); CCA.config.set('wrinklers.allowShiny', false); CCA.config.set('ascension.sellAndEgg', true);
    // make sure there are buildings to sell and an egg to open
    if (Game.BuildingsOwned < 50) { Game.Earn(1e12); for (var k in Game.Objects) if (!Game.Objects[k].locked) Game.Objects[k].buy(5); }
    var egg = Game.Upgrades['Chocolate egg']; egg.bought = 0; Game.Unlock('Chocolate egg');

    // --- abort path: payout processing "fails" (UpdateWrinklers does nothing) → nothing irreversible happens
    var W = Game.wrinklers;
    for (var i = 0; i < W.length; i++) { W[i].phase = 0; W[i].sucked = 0; }
    setWrinkler(W[0], 1e9, false);
    var upd = Game.UpdateWrinklers, b0 = Game.BuildingsOwned;
    Game.UpdateWrinklers = function () {};
    var bad = CCA.ascension.prepare();
    Game.UpdateWrinklers = upd;
    ok(G, 'unverifiable payout aborts before selling/egg', !bad.ok && Game.BuildingsOwned === b0 && !egg.bought, { why: bad.why, buildingsBefore: b0, after: Game.BuildingsOwned, eggBought: egg.bought });
    W[0].hp = Game.wrinklerHP; // undo the kill so the game doesn't pop it later

    // --- real path: 3 ordinary + 1 shiny
    for (i = 0; i < W.length; i++) { W[i].phase = 0; W[i].sucked = 0; }
    setWrinkler(W[0], 2e9, false); setWrinkler(W[1], 3e9, false); setWrinkler(W[2], 5e9, false); setWrinkler(W[3], 7e9, true);
    var expected = 0; [W[0], W[1], W[2]].forEach(function (w) { expected += w.sucked * CCA.wrinklers.popMult(w); });
    var shinySucked = W[3].sucked;
    var res = CCA.ascension.prepare();
    var r = res.report || {};
    ok(G, 'prepare() succeeded', res.ok, res.why);
    ok(G, 'all ordinary wrinkler payouts reached the bank', Math.abs(r.wrinklers - expected) <= Math.max(expected * 1e-6, Game.cookiesEarned * Number.EPSILON * 8), { expected: expected, gained: r.wrinklers });
    ok(G, 'ordinary wrinklers are gone', [W[0], W[1], W[2]].every(function (w) { return w.phase === 0 && w.sucked === 0; }));
    ok(G, 'shiny wrinkler untouched (allowShiny off)', W[3].phase === 2 && W[3].sucked >= shinySucked && W[3].type === 1, { phase: W[3].phase, sucked: W[3].sucked });
    ok(G, 'buildings sold after the payout, one Grandma kept so the game does not pop the shiny', Game.BuildingsOwned === 1 && Game.Objects['Grandma'].amount === 1, { owned: Game.BuildingsOwned, grandmas: Game.Objects['Grandma'].amount });
    ok(G, 'Chocolate egg bought and paid 5% of a bank that includes the wrinkler cookies', egg.bought && r.egg > 0 && r.egg >= 0.05 * r.wrinklers, { egg: r.egg, wrinklers: r.wrinklers });
    // duplicate check: with every building sold, CpS is ~0, so any later jump would be a second payout
    var e1 = Game.cookiesEarned, big = [], earn = Game.Earn;
    Game.Earn = function (h) { if (h > expected * 0.01) big.push({ amount: h, wrinklers: W.slice(0, 4).map(function (w) { return [w.phase, w.hp, w.type, w.sucked]; }) }); return earn.apply(this, arguments); };
    try { await sleep(2500); } finally { Game.Earn = earn; }
    ok(G, 'no duplicate payout in the following game frames', Game.cookiesEarned - e1 < expected * 0.01, { earnedIn2_5s: Game.cookiesEarned - e1, largeEarns: big });
    ok(G, 'shiny wrinkler still alive after the following game frames', W[3].phase > 0 && W[3].type === 1 && W[3].hp > 0.5, { phase: W[3].phase, hp: W[3].hp });
    var pledge = Game.Upgrades['Elder Pledge'], pb = pledge.bought, cv = Game.Upgrades['Elder Covenant'], cb = cv.bought, pol = CCA.cfg().grandma.policy;
    CCA.config.set('grandma.policy', 'pledge');
    Game.Unlock('Elder Pledge'); pledge.bought = 0; Game.elderWrath = Math.max(1, Game.elderWrath); Game.Earn(1e15);
    CCA.wrinklers.tick();
    ok(G, 'grandma policy does not buy Elder Pledge (which pops every wrinkler) while a protected shiny lives', !pledge.bought && W[3].phase > 0 && W[3].hp > 0.5, { pledgeBought: pledge.bought, policy: CCA.purchase.grandmaPolicy() });
    pledge.bought = pb; cv.bought = cb; CCA.config.set('grandma.policy', pol);
    W[3].phase = 0; W[3].sucked = 0;
    CCA.config.set('wrinklers.allowShiny', cfg.wrinklers.allowShiny);
  };

  groups.backups = async function () {
    var G = 'backups';
    var s = withStubs();
    try {
      var k1 = CCA.save.backup('manual', 'test 1'), k2 = CCA.save.backup('manual', 'test 2');
      var b1 = CCA.save.read(k1);
      ok(G, 'two quick backups get distinct keys, first not overwritten', k1 && k2 && k1 !== k2 && b1 && b1.note === 'test 1', [k1, k2]);
      ok(G, 'history lists them newest first', CCA.save.list()[0].key === k2);
      ok(G, 'validation accepts a real save', CCA.save.validate(Game.WriteSave(1)).ok);
      ok(G, 'validation rejects garbage', !CCA.save.validate('hello world, not a save at all').ok && !CCA.save.validate('').ok);

      // restore round trip through Game.ImportSaveCode
      function boughtIds() { var ids = []; for (var n in Game.Upgrades) if (Game.Upgrades[n].bought) ids.push(Game.Upgrades[n].id); return ids.sort(function (a, b) { return a - b; }).join(','); }
    var snap = { cookies: Game.cookies, earned: Game.cookiesEarned, cursors: Game.Objects['Cursor'].amount, upgrades: boughtIds() };
      var k = CCA.save.backup('manual', 'restore test');
      Game.Earn(123456789); Game.Objects['Cursor'].buy(3);
      var before = CCA.save.list().length;
      s.set(false);
      var declined = CCA.save.restore(k);
      ok(G, 'declining the confirmation changes nothing', !declined && Game.Objects['Cursor'].amount !== snap.cursors);
      s.set(true);
      var done = CCA.save.restore(k);
      ok(G, 'restore succeeded via Game.ImportSaveCode', done);
      ok(G, 'restored state matches the backup', rel(Game.cookiesEarned, snap.earned) < 1e-9 && Game.Objects['Cursor'].amount === snap.cursors && boughtIds() === snap.upgrades,
        { want: snap, got: { cookies: Game.cookies, earned: Game.cookiesEarned, cursors: Game.Objects['Cursor'].amount, upgrades: boughtIds() } });
      var after = CCA.save.list();
      ok(G, 'a pre-restore backup was made first', after.length === before + 1 && after[0].kind === 'pre-restore');
      ok(G, 'automation stopped after restore', CCA.core.state().state === 'stopped');
      ok(G, 'restored game still exports a valid save', CCA.save.validate(Game.WriteSave(1)).ok);

      // invalid backup is refused before anything happens
      var badKey = 'CookieAutopilot.backup.manual.test-invalid';
      localStorage.setItem(badKey, JSON.stringify({ t: Date.now(), v: Game.version, kind: 'manual', save: 'Q29ycnVwdGVk!END!' }));
      var c0 = Game.cookiesEarned, n0 = CCA.save.list().length;
      var badRes = CCA.save.restore(badKey);
      ok(G, 'corrupt backup refused, nothing changed', !badRes && Game.cookiesEarned === c0 && CCA.save.list().length === n0);
      localStorage.removeItem(badKey);
    } finally { s.restore(); }
  };

  groups.prices = async function () {
    var G = 'prices';
    var wasRunning = CCA.core.state().state === 'running';
    CCA.core.pause();
    var BUFFS = [[null, 'no buff'], ['everything must go', 'Everything must go'], ['pixie luck', 'Crafty pixies'], ['pixie misery', 'Nasty goblins'],
      ['haggler luck', "Haggler's luck"], ['haggler misery', "Haggler's misery"]];
    for (var b = 0; b < BUFFS.length; b++) {
      var type = BUFFS[b][0], label = BUFFS[b][1];
      for (var name in Game.buffs) Game.buffs[name].time = 0;
      await sleep(200);
      if (type) Game.gainBuff(type, 60, 1);
      // Keep the bank small: at 1e15+ a double cannot resolve single cookies, so 'charged' would be noise.
      if (Game.cookies > 1e11) Game.Spend(Game.cookies - 1e11); else Game.Earn(1e11 - Game.cookies);
      var buffsBefore = Object.keys(Game.buffs).join(',');
      var ev = CCA.purchase.evaluate();
      ok(G, label + ': buffs restored after evaluation', Object.keys(Game.buffs).join(',') === buffsBefore && !CCA.sim.isOpen(), buffsBefore);
      var picks = [];
      var bld = ev.list.filter(function (c) { return c.affordable && c.kind === 'building' && c.n === 1; })[0];
      var bld10 = ev.list.filter(function (c) { return c.affordable && c.kind === 'building' && c.n === 10 && c.obj !== (bld && bld.obj); })[0];
      var upg = ev.list.filter(function (c) { return c.affordable && c.kind === 'upgrade'; })[0];
      [bld, bld10, upg].forEach(function (c) { if (c && c.affordable) picks.push(c); });
      picks.forEach(function (c) {
        var c0 = Game.cookies;
        if (c.kind === 'building') { var bm = Game.buyMode; Game.buyMode = 1; c.obj.buy(c.n); Game.buyMode = bm; } else c.obj.buy();
        var spent = c0 - Game.cookies;
        ok(G, label + ': predicted price = charged price (' + (c.kind === 'building' ? c.n + '× ' + c.name : c.name) + ')', Math.abs(spent - c.price) < 0.01, { predicted: c.price, charged: spent });
      });
    }
    for (var n2 in Game.buffs) Game.buffs[n2].time = 0;
    if (wasRunning) CCA.core.start();
  };

  groups.golden = async function () {
    var G = 'golden-cookie value';
    var mode = CCA.cfg().mode, golden = CCA.cfg().modules.golden;
    var wasRunning = CCA.core.state().state === 'running';
    CCA.core.pause();
    var GM = CCA.purchase.gcModel, LD = Game.Upgrades['Lucky day'], SE = Game.Upgrades['Serendipity'];
    var keep = { ld: LD.bought, se: SE.bought, wrath: Game.elderWrath };
    try {
      CCA.config.set('modules.golden', true);
      Game.elderWrath = 0;
      // The interval comes from the game's own spawn timer; check it against the known means
      // (7.44 min with no upgrades, 3.87 with Lucky day, 2.02 with both; Monte Carlo of the game's loop).
      LD.bought = 0; SE.bought = 0;
      var t0 = GM.interval(false); LD.bought = 1; var t1 = GM.interval(false); SE.bought = 1; var t2 = GM.interval(false);
      var other = Game.Has('Golden goose egg') || Game.Has('Heavenly luck') || Game.Has('Green yeast digestives') || Game.dragonAura || Game.dragonAura2 || Game.hasGod;
      ok(G, 'spawn interval matches the game\'s timer (none / Lucky day / + Serendipity)', other ? (t1 < t0 * 0.55 && t2 < t1 * 0.55) : (Math.abs(t0 - (7.443 * 60 + 1)) < 2 && Math.abs(t1 - (3.871 * 60 + 1)) < 2 && Math.abs(t2 - (2.019 * 60 + 1)) < 2),
        { minutes: [t0 / 60, t1 / 60, t2 / 60], otherModifiers: !!other });
      // Serendipity in the store, Lucky day owned, hybrid mode.
      LD.bought = 1; SE.bought = 0; Game.Unlock('Serendipity'); Game.RebuildUpgrades();
      CCA.config.set('mode', 'hybrid');
      // A mid-game economy like a real save at this point (building counts from a real 385-billion bank).
      var mix = { 'Cursor': 96, 'Grandma': 115, 'Farm': 69, 'Mine': 61, 'Factory': 55, 'Bank': 50, 'Temple': 38, 'Wizard tower': 25, 'Shipment': 11, 'Alchemy lab': 1 };
      Game.Earn(1e18);
      var bm = Game.buyMode; Game.buyMode = 1;
      for (var k in mix) { var o = Game.Objects[k]; if (o.amount < mix[k]) o.buy(mix[k] - o.amount); }
      Game.buyMode = bm;
      if (Game.cookies > SE.getPrice() * 5) Game.Spend(Game.cookies - SE.getPrice() * 5);
      var ev = CCA.purchase.evaluate();
      var se = ev.list.filter(function (c) { return c.obj === SE; })[0];
      var bestB = ev.list.filter(function (c) { return c.kind === 'building'; })[0];
      var baseInc = U_baseInc();
      ok(G, 'hybrid: Serendipity is valued from the model (≥ 50% of income), not a flat 10%', se && se.note.indexOf('golden cookies') >= 0 && se.gain >= 0.5 * baseInc,
        se ? { gain: se.gain, income: baseInc, ratio: se.gain / baseInc, note: se.note } : 'Serendipity not in the candidate list');
      ok(G, 'hybrid: Serendipity pays back sooner than the best building', se && bestB && se.payback < bestB.payback, se && bestB ? { serendipity: se.payback, bestBuilding: bestB.payback, building: bestB.name } : null);
      CCA.config.set('mode', 'idle');
      var ev2 = CCA.purchase.evaluate();
      var se2 = ev2.list.filter(function (c) { return c.obj === SE; })[0];
      ok(G, 'idle: Serendipity is worth far less than in hybrid', se2 && se && se2.gain < se.gain * 0.35, se2 && se ? { idle: se2.gain, hybrid: se.gain } : null);
    } finally {
      LD.bought = keep.ld; SE.bought = keep.se; Game.elderWrath = keep.wrath;
      CCA.config.set('mode', mode); CCA.config.set('modules.golden', golden);
      if (wasRunning) CCA.core.start();
    }
    function U_baseInc() { var r = 0; CCA.sim.run(function (S) { var m = S.measure(); r = m.cps * (1 - m.sucked) + CCA.clicker.planningRate() * m.click; }); return r; }
  };

  groups.garden = async function () {
    var G = 'garden';
    var M = Game.Objects['Farm'].minigame;
    if (!M) { ok(G, 'garden available', false, 'Farm minigame not loaded'); return; }
    var s = withStubs();
    var wasRunning = CCA.core.state().state === 'running';
    CCA.core.pause();
    try {
      Game.Earn(1e15);
      for (var y = 0; y < 6; y++) for (var x = 0; x < 6; x++) if (M.isTileUnlocked(x, y)) M.harvest(x, y, 1);
      CCA.garden.tick();
      var plan = CCA.garden.current();
      if (plan.kind !== 'mutate') { ok(G, 'a breeding plan is active', false, plan.label); return; }
      // put a young parent on every tile the target layout wants EMPTY, then let the manager run
      var placed = [];
      for (y = 0; y < 6; y++) for (x = 0; x < 6; x++) {
        if (!M.isTileUnlocked(x, y) || plan.layout[y][x] !== '_' || placed.length >= 1) continue;
        var parent = M.plants[plan.r[1]];
        if (M.useTool(parent.id, x, y)) placed.push([x, y, parent.key]);
      }
      for (var i = 0; i < 5; i++) CCA.garden.tick();
      var kept = placed.filter(function (p) { var t = M.plot[p[1]][p[0]]; return t[0] > 0 && M.plantsById[t[0] - 1].key === p[2]; });
      ok(G, 'young parents on tiles the layout wanted empty are kept', placed.length > 0 && kept.length === placed.length, { placed: placed, kept: kept.length, plan: CCA.garden.current().label, layout: plan.layout.map(function (r) { return r.join(''); }), plot: M.plot.map(function (r) { return r.map(function (t) { return t[0] + ':' + t[1]; }).join(' '); }), log: CCA.logBuf.slice(-8).map(function (e) { return e.s; }) });
      // force a layout change by growing the plot, and check nothing we planted was uprooted
      var before = []; for (y = 0; y < 6; y++) for (x = 0; x < 6; x++) { var t = M.plot[y][x]; if (t[0] > 0) before.push([x, y, M.plantsById[t[0] - 1].key]); }
      var lvl = M.parent.level;
      if (lvl < 9) { Game.gainLumps(lvl + 2); var ask = Game.prefs.askLumps; Game.prefs.askLumps = 0; M.parent.levelUp(); Game.prefs.askLumps = ask; }
      for (i = 0; i < 5; i++) CCA.garden.tick();
      var survived = before.filter(function (p) { var t = M.plot[p[1]][p[0]]; return t[0] > 0 && M.plantsById[t[0] - 1].key === p[2]; });
      var parents = before.filter(function (p) { return p[2] === plan.r[1] || p[2] === plan.r[2]; });
      var parentsKept = parents.filter(function (p) { return survived.indexOf(p) >= 0; });
      ok(G, 'after the plot grew (layout recomputed), no parent plant was removed', M.parent.level > lvl || lvl >= 9 ? parentsKept.length === parents.length : false, { levelBefore: lvl, levelAfter: M.parent.level, parents: parents.length, kept: parentsKept.length });

      // sacrifice gating
      var plan2 = CCA.garden.current(), nTiles = 0;
      for (y = 0; y < 6; y++) for (x = 0; x < 6; x++) if (M.isTileUnlocked(x, y)) { nTiles++; if (M.plot[y][x][0] === 0) M.useTool(M.plants[plan2.r[1]].id, x, y); }
      for (i = 0; i < 3; i++) CCA.garden.tick();
      var left = 0, empty = 0;
      for (y = 0; y < 6; y++) for (x = 0; x < 6; x++) if (M.isTileUnlocked(x, y)) { var tt = M.plot[y][x]; if (tt[0] === 0) empty++; else if (M.plantsById[tt[0] - 1].key === plan2.r[1]) left++; }
      ok(G, 'plot planted full of parents: only mutation tiles are cleared, the rest stay', CCA.garden.current().kind === 'mutate' && empty > 0 && left >= nTiles / 2,
        { tiles: nTiles, parentsLeft: left, emptied: empty, plan: CCA.garden.current().label });
      var lumps0 = Game.lumps;
      CCA.config.set('garden.sacrifice', false); s.set(true);
      ok(G, 'sacrifice refused while the option is off', !CCA.garden.sacrifice() && Game.lumps === lumps0);
      CCA.config.set('garden.sacrifice', true);
      if (M.plantsUnlockedN < M.plantsN) ok(G, 'sacrifice refused before all seeds are unlocked', !CCA.garden.sacrifice() && Game.lumps === lumps0, M.plantsUnlockedN + '/' + M.plantsN);
      for (var k in M.plants) M.unlockSeed(M.plants[k]);
      s.set(false);
      ok(G, 'sacrifice not done when the confirmation is declined', !CCA.garden.sacrifice() && Game.lumps === lumps0 && M.plantsUnlockedN === M.plantsN);
      var nb = CCA.save.list().length;
      s.set(true);
      var sac = CCA.garden.sacrifice();
      ok(G, 'confirmed sacrifice: backup first, +10 lumps, seeds reset', sac && CCA.save.list().length === nb + 1 && CCA.save.list()[0].kind === 'sacrifice' && Game.lumps === lumps0 + 10 && M.plantsUnlockedN === 1,
        { lumps: Game.lumps - lumps0, seeds: M.plantsUnlockedN, backups: CCA.save.list().length - nb });
    } finally { CCA.config.set('garden.sacrifice', false); s.restore(); if (wasRunning) CCA.core.start(); }
  };

  return {
    groups: Object.keys(groups),
    run: async function (only) {
      if (window.CCA_DISPOSABLE_SAVE !== true) throw new Error('Refusing to run: set window.CCA_DISPOSABLE_SAVE = true, and only on a disposable save.');
      if (!window.CCA || !CCA.core) throw new Error('Cookie Autopilot is not loaded.');
      results = [];
      var list = only || Object.keys(groups);
      for (var i = 0; i < list.length; i++) {
        try { await groups[list[i]](); } catch (e) { ok(list[i], 'threw', false, e && e.stack || String(e)); }
      }
      var failed = results.filter(function (r) { return !r.pass; });
      console.table(results.map(function (r) { return { group: r.group, test: r.test, pass: r.pass }; }));
      return { passed: results.length - failed.length, failed: failed.length, results: results };
    }
  };
})();
