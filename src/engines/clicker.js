/* engines/clicker.js — big-cookie clicking engine.
 *
 * Calls the game's own Game.ClickCookie(). The game rejects a click arriving < 20 ms after the
 * previous accepted one (main.js: `now-Game.lastClick<1000/50`), so 50 clicks/s is the true ceiling;
 * we never touch Game.lastClick or other click-detection state to get around it.
 * Runs on the fast heartbeat, independent from every other engine: it does O(1) work per tick.
 */
CCA.clicker = (function () {
  var last = 0, accepted = 0, windowStart = Date.now(), measured = 0, target = 0, reason = '';
  var policyAt = 0;

  /** Decide the click rate. Recomputed at most every 250 ms so the hot path stays trivial. */
  function updatePolicy(now) {
    var c = CCA.cfg().clicker, mode = CCA.cfg().mode;
    var cap = CCA.util.clamp(c.rate, 1, 50);
    var bm = CCA.util.buffMults();
    var clickBuff = bm.click > 1.5 || !!Game.buffs['Devastation'];
    if (mode === 'idle' && !c.clickInIdle && !clickBuff) { target = 0; reason = 'idle mode'; return; }
    if (CCA.purchase && CCA.purchase.veilHeld && CCA.purchase.veilHeld()) { target = 0; reason = 'keeping the Shimmering veil intact'; return; }
    if (clickBuff && c.boostDuringBuffs) { target = 50; reason = 'click buff ×' + CCA.util.fmt(bm.click) + ' — max throughput'; return; }
    if (CCA.combo && CCA.combo.state && CCA.combo.state.active) { target = 50; reason = 'combo active'; return; }
    if (c.autoThrottle) {
      var perSec = Game.computedMouseCps * cap;
      if (Game.cookiesPs > 0 && perSec < c.uselessShare * Game.cookiesPs && Game.cookieClicks > 50) {
        target = Math.min(cap, c.lowRate); reason = 'clicks ≈ ' + (100 * perSec / Game.cookiesPs).toFixed(2) + '% of CpS — throttled';
        return;
      }
    }
    target = cap; reason = 'normal';
  }

  /** One click without the click sound and the 3 particles the game spawns per click. Those effects cost
   *  ~1 ms per click (40+ ms of every second at 45 clicks/s; worse in Safari, which reloads the sound file
   *  on every play). The player's preferences are put back in the same synchronous call, so nothing is saved
   *  in a changed state and manual clicks keep their sound and particles. */
  function quietClick() {
    var p = Game.prefs.particles, n = Game.prefs.numbers, snd = Game.playCookieClickSound;
    Game.prefs.particles = 0; Game.prefs.numbers = 0; Game.playCookieClickSound = function () {};
    try { Game.ClickCookie(); }
    finally { Game.prefs.particles = p; Game.prefs.numbers = n; Game.playCookieClickSound = snd; }
  }

  return {
    tick: function (now) {
      if (now - policyAt > 250) { policyAt = now; updatePolicy(now); }
      if (target <= 0 || CCA.util.gameBusy()) return;
      var interval = 1000 / target;
      if (now - last < interval) return;
      var before = Game.lastClick;
      if (CCA.cfg().clicker.quiet) quietClick(); else Game.ClickCookie();
      last = now;
      if (Game.lastClick !== before) accepted++;
      if (now - windowStart >= 2000) { measured = accepted * 1000 / (now - windowStart); accepted = 0; windowStart = now; }
    },
    /** Accepted clicks per second actually achieved (used to value click upgrades). */
    rate: function () { return measured; },
    /** Clicks/s the purchase engine should assume when valuing click upgrades. */
    planningRate: function () {
      var cfg = CCA.cfg();
      if (!cfg.modules.clicker || (cfg.mode === 'idle' && !cfg.clicker.clickInIdle)) return 0;
      return Math.max(measured, Math.min(target, 50) * 0.8);
    },
    status: function () { return { target: target, measured: measured, reason: reason }; }
  };
})();
