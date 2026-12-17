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

  groups.audit = async function () {
    var G = 'valuation audit';
    var cfg0 = JSON.parse(JSON.stringify(CCA.cfg()));
    var wasRunning = CCA.core.state().state === 'running';
    CCA.core.pause();
    var U_ = Game.Upgrades, keep = {}, season0 = Game.season, wrath0 = Game.elderWrath;
    function mark(n, v) { if (!(n in keep)) keep[n] = { b: U_[n].bought, u: U_[n].unlocked }; U_[n].bought = v; }
    function cand(ev, name) { return ev.list.filter(function (c) { return c.kind === 'upgrade' && c.obj.name === name; })[0]; }
    function offer(name) { mark(name, 0); Game.Unlock(name); }
    var W = Game.wrinklers;
    function clearW() { for (var i = 0; i < W.length; i++) { W[i].phase = 0; W[i].sucked = 0; W[i].hp = Game.wrinklerHP; W[i].type = 0; } }
    try {
      CCA.config.set('mode', 'hybrid'); CCA.config.set('purchase.allowTech', true); CCA.config.set('grandma.policy', 'auto');
      for (var nm in Game.buffs) Game.buffs[nm].time = 0;
      await sleep(200);
      clearW();
      Game.Earn(1e20);

      // 1. Wrinkler factor against the game's real income: 10 wrinklers attached for 3 s.
      Game.elderWrath = 0;
      for (var i = 0; i < 10; i++) { W[i].phase = 2; W[i].close = 1; W[i].hp = Game.wrinklerHP; W[i].sucked = 0; W[i].type = 0; }
      Game.recalculateGains = 1; Game.CalculateGains(); // the game updates cpsSucked in CalculateGains
      await sleep(300);
      // Timed in game logic frames: a hidden tab runs fewer frames than wall-clock time suggests.
      // Measured against an emptied bank: with a huge bank, one second of income is lost to float rounding.
      var bank0 = Game.cookies; Game.cookies = 0;
      var pm = CCA.wrinklers.popMult({ type: 0 }), e0 = Game.cookies, t0 = Game.T, s0 = 0;
      for (i = 0; i < 10; i++) s0 += W[i].sucked;
      // CpS can still change during the window (achievements from the Earn above add milk), so integrate it.
      var cpsInt = 0;
      for (var q = 0; q < 30; q++) { var tq = Game.T; await sleep(100); cpsInt += Game.cookiesPs * (Game.T - tq) / Game.fps; }
      var secs = (Game.T - t0) / Game.fps, s1 = 0;
      for (i = 0; i < 10; i++) s1 += W[i].sucked;
      var gotBank = Game.cookies - e0; Game.cookies = bank0 + gotBank;
      var realised = gotBank + (s1 - s0) * pm;
      var wf = CCA.purchase.models.wrinklerFactor(0);
      var predicted = cpsInt * wf;
      ok(G, 'wrinkler factor matches the game: realised income with 10 wrinklers ≈ CpS × factor', rel(realised, predicted) < 0.08,
        { factor: wf, realisedPerSec: realised / secs, predictedPerSec: predicted / secs, cps: Game.cookiesPs, sucked: Game.cpsSucked });
      clearW();

      // 2. One mind: valued with the wrinklers it brings, and bought without opening the game's prompt.
      ['Bingo center/Research facility', 'Specialized chocolate chips', 'Designer cocoa beans', 'Ritual rolling pins', 'Underworld ovens'].forEach(function (n) { mark(n, 1); });
      ['Exotic nuts', 'Communal brainsweep', 'Arcane sugar', 'Elder Pact'].forEach(function (n) { mark(n, 0); });
      offer('One mind'); Game.RebuildUpgrades();
      var ev = CCA.purchase.evaluate(), om = cand(ev, 'One mind');
      ok(G, 'One mind is valued with its wrinklers (embrace policy)', om && om.gain > 0 && om.note.indexOf('wrinklers') >= 0, om ? { gain: om.gain, pct: om.pct, note: om.note } : 'not a candidate');
      Game.promptOn = 0;
      var bought = om ? CCA.purchase._buy(om) : false;
      ok(G, 'One mind is bought through the bot without opening the game\'s confirmation prompt', bought && U_['One mind'].bought && !Game.promptOn, { bought: bought, promptOn: Game.promptOn });
      if (Game.promptOn) Game.ClosePrompt();
      mark('One mind', 0); Game.elderWrath = 0;

      // 3. Bingo center: credited with the research chain it starts.
      ['Bingo center/Research facility', 'Specialized chocolate chips', 'Designer cocoa beans', 'Ritual rolling pins', 'Underworld ovens', 'One mind', 'Exotic nuts', 'Communal brainsweep', 'Arcane sugar', 'Elder Pact'].forEach(function (n) { mark(n, 0); });
      offer('Bingo center/Research facility'); Game.RebuildUpgrades();
      // This save's CpS is far too small for quadrillion-cookie research to pay back, so make the later
      // research items cheap for this check (the chain is then clearly worth buying).
      var RCH = ['Specialized chocolate chips', 'Designer cocoa beans', 'Ritual rolling pins', 'Underworld ovens', 'One mind', 'Exotic nuts', 'Communal brainsweep', 'Arcane sugar', 'Elder Pact'];
      var bp = RCH.map(function (n) { return U_[n].basePrice; });
      RCH.forEach(function (n) { U_[n].basePrice = 1; });
      try {
        var bc = cand(CCA.purchase.evaluate(), 'Bingo center/Research facility');
        CCA.config.set('purchase.allowTech', false);
        var bcOff = cand(CCA.purchase.evaluate(), 'Bingo center/Research facility');
        CCA.config.set('purchase.allowTech', true);
      } finally { RCH.forEach(function (n, i) { U_[n].basePrice = bp[i]; }); }
      ok(G, 'Bingo center is credited with the research it unlocks', bc && bcOff && bc.note.indexOf('unlocks research') >= 0 && bc.gain > bcOff.gain * 1.5,
        bc && bcOff ? { withChain: bc.gain, directOnly: bcOff.gain, note: bc.note, payback: bc.payback } : 'not a candidate');

      // 4. Reindeer upgrades during Christmas.
      Game.season = 'christmas';
      offer('Reindeer baking grounds'); offer('Ho ho ho-flavored frosting'); Game.RebuildUpgrades();
      var ev4 = CCA.purchase.evaluate(), rb = cand(ev4, 'Reindeer baking grounds'), hh = cand(ev4, 'Ho ho ho-flavored frosting');
      ok(G, 'Christmas: Reindeer baking grounds and Ho ho ho-flavored frosting have value', rb && hh && rb.gain > 0 && hh.gain > 0,
        { baking: rb && rb.gain, frosting: hh && hh.gain, reindeerPerSec: CCA.purchase.models.reindeerIncome(Game.cookiesPs) });
      Game.season = season0;

      // 5. A crumbly egg.
      if (!keep['A crumbly egg'] && !U_['A crumbly egg'].bought) { offer('A crumbly egg'); Game.RebuildUpgrades(); }
      var egg = cand(CCA.purchase.evaluate(), 'A crumbly egg');
      ok(G, 'A crumbly egg has value (unlocks the dragon)', egg ? egg.gain > 0 : U_['A crumbly egg'].bought, egg ? { gain: egg.gain } : 'already owned');

      // 6. Shimmering veil in idle mode.
      mark('Shimmering veil', 1); mark('Shimmering veil [off]', 0); Game.Unlock('Shimmering veil [off]');
      mark('Golden switch [off]', 1); // idle mode normally runs with the Golden switch on
      Game.season = '';
      CCA.config.set('mode', 'idle'); Game.RebuildUpgrades();
      var veil = cand(CCA.purchase.evaluate(), 'Shimmering veil [off]');
      ok(G, 'idle: turning the Shimmering veil on is a candidate worth ≈ +50% CpS', veil && veil.gain > 0.3 * Game.cookiesPs, veil ? { gain: veil.gain, cps: Game.cookiesPs } : 'not a candidate');
      CCA.config.set('mode', 'hybrid');
      ok(G, 'hybrid: the veil is not bought (clicking breaks it)', !cand(CCA.purchase.evaluate(), 'Shimmering veil [off]'));
      CCA.config.set('mode', 'idle'); mark('Shimmering veil [off]', 1);
      var gs = new Game.shimmer('golden', { noWrath: 1 });
      CCA.golden.tick(); CCA.clicker.tick(Date.now());
      ok(G, 'idle with the veil on: golden cookies are left alone and the big cookie is not clicked', !gs.popped && Game.shimmers.indexOf(gs) >= 0 && CCA.clicker.status().target === 0,
        { popped: !!gs.popped, clickTarget: CCA.clicker.status().target });
      if (Game.shimmers.indexOf(gs) >= 0) gs.die();
      mark('Golden switch [off]', 0); Game.season = season0;
      CCA.config.set('mode', 'hybrid');

      // 7. Milk from upgrade-count achievements is credited by the simulator.
      var thr = [[20, 'Enhancer'], [50, 'Augmenter'], [100, 'Upgrader'], [200, 'Lord of Progress'], [300, 'The full picture']].filter(function (a) { return !Game.Achievements[a[1]].won; })[0];
      var cu = Game.UpgradesInStore.filter(function (u) { return !u.bought && Game.CountsAsUpgradeOwned(u.pool) && u.pool !== 'toggle'; })[0];
      if (thr && cu) {
        var got = 0;
        CCA.sim.run(function (S) { Game.UpgradesOwned = thr[0] - 1; var a0 = Game.AchievementsOwned; S.withUpgrade(cu, function () { got = Game.AchievementsOwned - a0; }); });
        ok(G, 'buying the upgrade that reaches an upgrade-count achievement adds its milk', got >= 1, { achievement: thr[1], added: got });
      }

      // 8. Every purchasable upgrade the CpS formula cannot see is handled explicitly.
      var HANDLED = { 'Get lucky': 'golden model', 'Golden goose egg': 'golden model', 'Green yeast digestives': 'golden model', 'Dragon fang': 'golden model',
        'Lucky day': 'golden model', 'Serendipity': 'golden model', 'A festive hat': 'strategic (unlocks Santa)',
        'Reindeer baking grounds': 'reindeer model', 'Ho ho ho-flavored frosting': 'reindeer model', 'Weighted sleighs': 'no value: the bot pops reindeer at once',
        'Wrinklerspawn': 'wrinkler model', 'Sacrificial rolling pins': 'pledge policy value', 'A crumbly egg': 'strategic', 'Dragon teddy bear': 'strategic', 'Omelette': 'strategic',
        'Season savings': 'strategic', 'Toy workshop': 'strategic', "Santa's bottomless bag": 'strategic', 'Faberge egg': 'strategic', 'Ichor syrup': 'strategic',
        'Fern tea': 'no value: offline production only', 'Fortune #102': 'no value: offline production only',
        'Heavenly chip secret': 'prestige-dependent (visible with prestige)', 'Heavenly cookie stand': 'prestige-dependent', 'Heavenly bakery': 'prestige-dependent',
        'Heavenly confectionery': 'prestige-dependent', 'Heavenly key': 'prestige-dependent' };
      var saved = {}, unhandled = [];
      for (var k in Game.Objects) { saved[k] = Game.Objects[k].amount; Game.Objects[k].amount = Math.max(saved[k], 10); }
      try {
        // Each upgrade alone first; the ones that show nothing are measured again leave-one-out (every other
        // upgrade owned), so upgrades that only work on top of another (Million fingers needs Thousand
        // fingers, kitten milk needs kittens) are seen too. Visible in either way counts as visible.
        var cand = [], zero = {};
        for (var n in U_) { var u = U_[n];
          if (u.bought || u.pool === 'prestige' || u.pool === 'prestigeDecor' || u.pool === 'debug' || u.pool === 'unused' || u.pool === 'toggle') continue;
          cand.push(u); }
        CCA.sim.run(function (S) {
          var b0 = S.measure();
          cand.forEach(function (u) { var r0 = S.withUpgrade(u, S.measure); if (r0.cps === b0.cps && r0.click === b0.click) zero[u.name] = 1; });
        });
        cand.forEach(function (u) { u.bought = 1; });
        try {
          CCA.sim.run(function (S) {
            var b = S.measure();
            cand.forEach(function (u) {
              u.bought = 0;
              var r; try { r = S.measure(); } finally { u.bought = 1; }
              if (zero[u.name] && r.cps === b.cps && r.click === b.click && !HANDLED[u.name]) unhandled.push(u.name);
            });
          });
        } finally { cand.forEach(function (u) { u.bought = 0; }); }
      } finally { for (k in saved) Game.Objects[k].amount = saved[k]; Game.CalculateGains(); }
      ok(G, 'no purchasable upgrade is invisible to the bot without explicit handling', unhandled.length === 0, unhandled);
    } finally {
      for (var n2 in keep) { U_[n2].bought = keep[n2].b; U_[n2].unlocked = keep[n2].u; }
      Game.season = season0; Game.elderWrath = wrath0; clearW();
      CCA.config.set('mode', cfg0.mode); CCA.config.set('purchase.allowTech', cfg0.purchase.allowTech); CCA.config.set('grandma.policy', cfg0.grandma.policy);
      Game.RebuildUpgrades(); Game.CalculateGains();
      if (wasRunning) CCA.core.start();
    }
  };

  groups.grimoire = async function () {
    var G = 'grimoire';
    var Gr = CCA.grimoire, m = Gr.M();
    if (!m) { ok(G, 'Grimoire available on this save', false, 'Wizard tower minigame locked'); return; }
    var cfg0 = JSON.parse(JSON.stringify(CCA.cfg()));
    var wasRunning = CCA.core.state().state === 'running';
    CCA.core.pause();
    var count0 = m.spellsCastTotal, magic0 = m.magic, tw = Game.Objects['Wizard tower'], tw0 = tw.amount;
    function clearShimmers() { for (var i = Game.shimmers.length - 1; i >= 0; i--) Game.shimmers[i].die(); }
    function newestGolden() { for (var i = Game.shimmers.length - 1; i >= 0; i--) if (Game.shimmers[i].type === 'golden') return Game.shimmers[i]; return null; }
    function findIndex(fn) { for (var k = 0; k < 2000; k++) { m.spellsCastTotal = count0 + k; if (fn()) return true; } return false; }
    var FT = 'hand of fate', GFD = 'gambler\'s fever dream';
    try {
      CCA.config.set('grimoire.predict', true); CCA.config.set('grimoire.skipBadOutcomes', true); CCA.config.set('grimoire.gfd', true);
      for (var b in Game.buffs) Game.buffs[b].time = 0;
      await sleep(200); clearShimmers();

      // 1. Prediction = what the game does, for 30 consecutive FtHoF casts (success, wrath, outcome).
      var bad = [];
      for (var i = 0; i < 30; i++) {
        clearShimmers(); m.magic = m.magicM;
        var p = Gr.predict(FT, 0);
        m.castSpell(m.spells[FT]);
        var s = newestGolden();
        if (!s || !!s.wrath === p.success || s.force !== p.outcome) bad.push({ i: i, predicted: p.success + '/' + p.outcome, got: s ? (!s.wrath) + '/' + s.force : 'none' });
      }
      clearShimmers();
      ok(G, '30 FtHoF casts: predicted success and outcome = the game\'s', bad.length === 0, bad.length ? bad : 'all 30 matched');
      var fcMatch = Math.abs(Gr.failChance(FT, {}) - m.getFailChance(m.spells[FT])) < 1e-12;
      ok(G, 'fail chance = the game\'s getFailChance', fcMatch);

      // 2. A backfire at a count is shared by every spell (the old skip search could never succeed there).
      findIndex(function () { var q = Gr.predict(FT, 0); return !q.success; });
      var hag = Gr.predict('haggler\'s charm', 0), fthofAt = Gr.predict(FT, 0);
      ok(G, 'at a FtHoF backfire count, Haggler\'s Charm backfires too (same roll)', !fthofAt.success && !hag.success, { roll: fthofAt.roll, fail: fthofAt.fail });

      // 3. The planner skips it when magic is full.
      CCA.config.set('mode', 'hybrid');
      m.magic = m.magicM; var before = m.spellsCastTotal;
      Gr.tick();
      await sleep(1800);
      ok(G, 'magic full at a backfire count: the bot casts a skip spell (count advances)', m.spellsCastTotal === before + 1, { before: before, after: m.spellsCastTotal, log: CCA.logBuf.slice(-2).map(function (e) { return e.s.slice(0, 200); }) });
      clearShimmers();

      // 4. GFD prediction: which spell it casts, verified by watching castSpell (test-only wrapper, removed after).
      var seen = [], orig = m.castSpell, okG = 0, badG = [];
      m.castSpell = function (spell, obj) { var r = orig.apply(this, arguments); if (obj && obj.passthrough) seen.push({ name: spell.name, r: r, count: m.spellsCastTotal }); return r; };
      try {
        for (i = 0; i < 12; i++) {
          clearShimmers(); m.magic = m.magicM;
          var g = Gr.predictGfd(0);
          seen.length = 0;
          var c0 = m.spellsCastTotal;
          orig.call(m, m.spells[GFD]);
          await sleep(1300);
          var subName = m.spells[g.sub].name;
          var got = seen[0];
          var same = got && got.name === subName && m.spellsCastTotal === c0 + 1 && (g.verdict === 'free' ? got.r === false : got.r === true);
          if (same && g.sub === FT) { var sh = newestGolden(); same = sh && (!sh.wrath) === g.pred.success && sh.force === g.pred.outcome; }
          if (same) okG++; else badG.push({ predicted: subName + ' ' + g.pred.outcome + ' ' + g.verdict, got: got, count: m.spellsCastTotal - c0 });
        }
      } finally { m.castSpell = orig; }
      clearShimmers();
      ok(G, '12 GFD casts: predicted sub-spell, its outcome and refunds = the game\'s', badG.length === 0, badG.length ? badG : okG + ' matched');

      // 5. Scrying: a GFD that casts a successful FtHoF gives the same outcome as the next standalone FtHoF.
      m.magic = m.magicM;
      var found = findIndex(function () { var q = Gr.predictGfd(0, m.magicM); return q && q.sub === FT && q.pred.success; });
      if (found) {
        var gp = Gr.predictGfd(0); clearShimmers();
        orig.call(m, m.spells[GFD]); await sleep(1300);
        var first = newestGolden(); var f1 = first && first.force; clearShimmers();
        m.magic = m.magicM; m.castSpell(m.spells[FT]); var second = newestGolden();
        ok(G, 'GFD → FtHoF and the next standalone FtHoF give the same outcome (an extra copy)', f1 === gp.pred.outcome && second && second.force === f1, { gfd: f1, standalone: second && second.force });
        clearShimmers();
      }

      // 6. A spell-forced Ruin wrath cookie is left alone.
      CCA.config.set('golden.wrath', 'always');
      var w = new Game.shimmer('golden', { wrath: true }); w.force = 'ruin cookies';
      CCA.golden.tick();
      ok(G, 'a forced Ruin wrath cookie (FtHoF backfire) is not clicked', !w.popped);
      if (Game.shimmers.indexOf(w) >= 0) w.die();

      // 7. Max-magic formula used for dualcasting = the game's computeMagicM.
      var mm = [], amt = tw.amount;
      [1, 5, 25, 100, 300].forEach(function (t) { tw.amount = t; m.computeMagicM(); mm.push([t, m.magicM, CCA.combo._magicMFor(t, tw.level)]); });
      tw.amount = amt; m.computeMagicM();
      ok(G, 'max magic formula = the game\'s for 1/5/25/100/300 towers', mm.every(function (x) { return x[1] === x[2]; }), mm);

      // 8. Dualcast: predicted Click frenzy during a Frenzy, magic too low for a normal cast.
      Game.Earn(Math.max(1e22, tw.getSumPrice(80)));
      if (tw.amount < 60) { Game.buyMode = 1; tw.buy(60 - tw.amount); }
      m.computeMagicM();
      found = findIndex(function () { var q = Gr.predict(FT, 0); return q.success && q.outcome === 'click frenzy'; });
      var T = tw.amount, L = 0;
      for (var x = Math.floor(m.magicM); x >= 0; x--) { if (x >= Gr.cost(FT)) continue; var ok2 = false;
        for (var t = T - 1; t >= 1; t--) { var Mt = CCA.combo._magicMFor(t, tw.level); if (CCA.combo._fthofCostFor(Mt) <= Math.min(Mt, x)) { ok2 = true; break; } }
        if (ok2) { L = x; break; } }
      if (found && L > 0) {
        Game.gainBuff('frenzy', 77, 7);
        CCA.config.set('combo.sellSafety', 1e-300);
        m.magic = L; var cBefore = m.spellsCastTotal;
        var did = CCA.combo._dualcast(U_buffs(), 0);
        var restore = tw.amount;
        ok(G, 'dualcast: towers sold, the second FtHoF cast (Click frenzy), towers queued for rebuy', did && m.spellsCastTotal === cBefore + 1 && restore < T && !!Game.buffs['Click frenzy'],
          { did: did, towersBefore: T, towersAfter: restore, magicLeft: m.magic, buffs: Object.keys(Game.buffs) });
        for (var i2 = 0; i2 < 40 && tw.amount < T; i2++) { CCA.purchase.tick(); await sleep(100); }
        ok(G, 'dualcast: the purchase engine buys the sold towers back', tw.amount >= T, { towers: tw.amount, target: T });
      } else ok(G, 'dualcast scenario set up', false, { found: found, L: L });
    } finally {
      for (var b2 in Game.buffs) Game.buffs[b2].time = 0;
      clearShimmers();
      m.spellsCastTotal = count0; m.magic = Math.min(magic0, m.magicM);
      CCA.config.set('mode', cfg0.mode); CCA.config.set('golden.wrath', cfg0.golden.wrath); CCA.config.set('combo.sellSafety', cfg0.combo.sellSafety);
      CCA.config.set('grimoire.gfd', cfg0.grimoire.gfd);
      if (wasRunning) CCA.core.start();
    }
    function U_buffs() { return CCA.util.buffMults(); }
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
