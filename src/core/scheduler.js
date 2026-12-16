/* core/scheduler.js — one heartbeat drives every engine at its own cadence.
 *
 * The heartbeat comes from a tiny Web Worker timer when possible (not throttled as hard as page timers in
 * background tabs), falling back to setInterval. Each engine runs inside try/catch; an engine that throws
 * 5 times in a row is disabled for 60 s and logged, so one bug can't stall the others or the browser.
 * Every engine does bounded work per call (the purchase engine caps itself at ~25 ms).
 */
CCA.core = (function () {
  var state = 'stopped', note = '', timer = null, worker = null;
  var engines = [
    // name, module key in settings, period ms, tick fn
    ['clicker', 'clicker', 0, function (now) { CCA.clicker.tick(now); }],
    ['golden', 'golden', 100, function () { CCA.golden.tick(); }],
    ['combo', 'combo', 150, function () { CCA.combo.tick(); }],
    ['purchase', 'purchase', 300, function () { CCA.purchase.tick(); }],
    ['grimoire', 'grimoire', 1000, function () { CCA.grimoire.tick(); }],
    ['wrinklers', 'wrinklers', 2000, function () { CCA.wrinklers.tick(); }],
    ['pantheon', 'pantheon', 5000, function () { CCA.pantheon.tick(); }],
    ['lumps', 'lumps', 5000, function () { CCA.lumps.tick(); }],
    ['garden', 'garden', 3000, function () { CCA.garden.tick(); }],
    ['market', 'market', 5000, function () { CCA.market.tick(); }],
    ['dragon', 'dragon', 5000, function () { CCA.dragon.tick(); }],
    ['seasons', 'seasons', 5000, function () { CCA.seasons.tick(); }],
    ['ascension', 'ascension', 2000, function () { CCA.ascension.tick(); }]
  ];
  var meta = {};
  engines.forEach(function (e) { meta[e[0]] = { last: 0, fails: 0, disabledUntil: 0, errors: 0, ms: 0 }; });
  var uiLast = 0, errorsTotal = 0;

  function beat() {
    var now = Date.now();
    if (state === 'running' && window.Game && Game.ready) {
      var cfg = CCA.cfg();
      for (var i = 0; i < engines.length; i++) {
        var e = engines[i], m = meta[e[0]];
        if (!cfg.modules[e[1]]) continue;
        if (now - m.last < e[2] || now < m.disabledUntil) continue;
        m.last = now;
        if (CCA.sim.isOpen()) CCA.sim.end(); // never leave a what-if session open across ticks
        var t0 = performance.now();
        try { e[3](now); m.fails = 0; }
        catch (err) {
          m.fails++; m.errors++; errorsTotal++;
          if (CCA.sim.isOpen()) CCA.sim.end();
          CCA.log(e[0], 'Error: ' + (err && err.message) + (m.fails >= 5 ? ' — engine paused for 60 s' : ''), 'error');
          if (m.fails >= 5) { m.disabledUntil = now + 60000; m.fails = 0; }
        }
        m.ms = m.ms * 0.9 + (performance.now() - t0) * 0.1;
      }
    }
    if (now - uiLast > 500) { uiLast = now; try { CCA.ui.refresh(); } catch (err) { if (!CCA._uiErr) { CCA._uiErr = 1; CCA.log('ui', 'UI error: ' + err.message, 'error'); } } }
  }

  function startTimer() {
    if (timer || worker) return;
    try {
      var src = 'var t=null;onmessage=function(e){if(e.data==="start"&&!t)t=setInterval(function(){postMessage(0)},10);else if(e.data==="stop"){clearInterval(t);t=null}}';
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = beat;
      worker.postMessage('start');
    } catch (e) {
      worker = null;
      timer = setInterval(beat, 10);
    }
  }

  return {
    meta: meta,
    start: function () {
      state = 'running'; note = '';
      CCA.config.set('autoStart', true);
      startTimer();
      CCA.log('core', 'Automation started (' + CCA.cfg().mode + ' mode).');
    },
    pause: function () {
      if (state !== 'running') return;
      state = 'paused';
      CCA.log('core', 'Paused. Engines idle; the panel keeps updating.');
    },
    stop: function () {
      state = 'stopped';
      CCA.config.set('autoStart', false);
      if (CCA.sim.isOpen()) CCA.sim.end();
      CCA.log('core', 'Stopped. Nothing will act until you press ▶.');
    },
    /** keep the panel ticking even while stopped */
    ensureTimer: startTimer,
    state: function () {
      var slow = Object.keys(meta).filter(function (k) { return meta[k].disabledUntil > Date.now(); });
      return { state: state, note: note, errors: errorsTotal ? errorsTotal + (slow.length ? ' (paused: ' + slow.join(', ') + ')' : '') : '' };
    },
    setNote: function (n) { note = n; }
  };
})();
