/* core/boot.js — wait for the game, verify the API surface we rely on, register with the modding API, start. */
(function boot() {
  var tries = 0;
  var REQUIRED = ['ClickCookie', 'CalculateGains', 'shimmers', 'Objects', 'Upgrades', 'UpgradesInStore', 'buffs', 'Has', 'hasBuff',
    'Win', 'WriteSave', 'Ascend', 'Reincarnate', 'PurchaseHeavenlyUpgrade', 'HowMuchPrestige', 'clickLump', 'UpgradeDragon',
    'modifyBuildingPrice', 'registerMod', 'wrinklers', 'dragonLevels', 'dragonAuras', 'permanentUpgrades'];

  function ready() { return window.Game && Game.ready && Game.Objects && Game.Objects['Cursor'] && document.body; }

  function init() {
    var missing = REQUIRED.filter(function (k) { return typeof Game[k] === 'undefined'; });
    if (missing.length) {
      console.error('[CookieAutopilot] Game API changed; missing: ' + missing.join(', ') + '. Not starting.');
      CCA.log('core', 'Game API mismatch (missing ' + missing.join(', ') + '). Automation disabled for safety.', 'error');
      CCA.ui.build(); CCA.core.ensureTimer(); CCA.core.setNote('API mismatch');
      return;
    }
    if (Game.version !== CCA.TESTED_GAME_VERSION) CCA.log('core', 'Running on game v' + Game.version + ' (tested on v' + CCA.TESTED_GAME_VERSION + '). All calls are feature-checked; watch the log.', 'warn');
    else CCA.log('core', 'Detected Cookie Clicker v' + Game.version + '.');
    // Official modding API: registering adds no data to the save (no save() method) and gives us lifecycle hooks.
    if (!Game.mods['cookieAutopilot']) {
      Game.registerMod('cookieAutopilot', {
        init: function () {
          Game.registerHook('reincarnate', function () { CCA.purchase.invalidate(); CCA.log('core', 'New run started — strategy rebuilt for the new progression state.'); });
          Game.registerHook('reset', function (hard) { if (hard) { CCA.core.stop(); CCA.log('core', 'Hard reset detected — automation stopped.', 'warn'); } });
        }
      });
    }
    CCA.ui.build();
    CCA.core.ensureTimer();
    if (CCA.cfg().autoStart) CCA.core.start(); else CCA.log('core', 'Loaded in stopped state (press ▶ to start).');
    document.documentElement.setAttribute('data-cca-loaded', CCA.VERSION);
  }

  (function wait() {
    if (ready()) { setTimeout(init, 500); return; }
    if (++tries > 600) { console.error('[CookieAutopilot] Game did not finish loading in 5 minutes; giving up.'); return; }
    setTimeout(wait, 500);
  })();
})();
