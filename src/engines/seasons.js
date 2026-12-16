/* engines/seasons.js — season cycling for drops, Santa, and the Golden switch.
 *
 * With the Season switcher, cycles through seasons whose unlockables are incomplete:
 *   Christmas (Santa's 14 gifts + 7 reindeer cookies), Valentine's (heart biscuits bought in the store),
 *   Halloween (spooky cookies from popped wrinklers), Easter (eggs from golden cookies / wrinklers).
 * The season biscuit costs more each switch; we only switch when it costs < maxSwitchCostFraction of the bank.
 * Santa is levelled whenever the price (n^n cookies) is trivial.
 * Golden switch: ON in idle mode (+50% CpS, golden cookies disabled), OFF otherwise.
 */
CCA.seasons = (function () {
  var U = CCA.util;
  var lastSwitch = 0;

  function incomplete(season) {
    function missing(list) { return list.some(function (n) { return Game.Upgrades[n] && !Game.HasUnlocked(n) && !Game.Has(n); }); }
    if (season === 'christmas') return Game.santaLevel < 14 || missing(Game.santaDrops) || missing(Game.reindeerDrops);
    if (season === 'valentines') return missing(Game.heartDrops) || Game.heartDrops.some(function (n) { return Game.HasUnlocked(n) && !Game.Has(n); });
    if (season === 'halloween') return missing(Game.halloweenDrops);
    if (season === 'easter') return missing(Game.easterEggs);
    return false;
  }

  function wantSeason() {
    var order = ['christmas', 'halloween', 'easter', 'valentines'];
    for (var i = 0; i < order.length; i++) if (incomplete(order[i])) return order[i];
    return null;
  }

  function switchTo(season) {
    var trig = Game.seasons[season] && Game.seasons[season].trigger;
    var u = trig && Game.Upgrades[trig];
    if (!u || !u.unlocked || u.bought) return false;
    var price = u.getPrice();
    if (price > Math.max(0, Game.cookies - CCA.purchase.reserve()) * CCA.cfg().seasons.maxSwitchCostFraction) return false;
    if (u.buy()) { lastSwitch = Date.now(); CCA.log('seasons', 'Switched season to ' + season + ' for ' + U.fmt(price) + ' — its unlockables are incomplete.'); return true; }
    return false;
  }

  function switches() {
    var mode = CCA.cfg().mode;
    var on = Game.Upgrades['Golden switch [off]'], off = Game.Upgrades['Golden switch [on]'];
    if (!CCA.cfg().combo.goldenSwitchIdle) return;
    var spend = Math.max(0, Game.cookies - CCA.purchase.reserve());
    if (mode === 'idle' && on && on.unlocked && !on.bought && on.getPrice() <= spend * 0.1) {
      if (on.buy()) CCA.log('seasons', 'Golden switch ON (idle mode: +50% CpS; golden cookies are not being clicked anyway).');
    } else if (mode !== 'idle' && Game.Has('Golden switch [off]') && off && off.unlocked && !off.bought && off.getPrice() <= spend * 0.1) {
      if (off.buy()) CCA.log('seasons', 'Golden switch OFF (' + mode + ' mode needs golden cookies).');
    }
  }

  return {
    wantsWrinklerDrops: function () {
      return (Game.season === 'halloween' && incomplete('halloween')) || (Game.season === 'easter' && incomplete('easter'));
    },
    status: function () { return { season: Game.season || 'none', want: wantSeason() || '—', santa: Game.santaLevel }; },
    tick: function () {
      var cfg = CCA.cfg();
      if (U.gameBusy() || (CCA.combo && CCA.combo.state.active)) return;
      switches();
      if (cfg.seasons.santa && Game.Has('A festive hat') && Game.santaLevel < 14) {
        var moni = Math.pow(Game.santaLevel + 1, Game.santaLevel + 1);
        if (moni < Math.max(0, Game.cookies - CCA.purchase.reserve()) * 0.05) {
          var prevTab = Game.specialTab, wasOpen = !!(l('specialPopup') && l('specialPopup').className.indexOf('onScreen') >= 0), lv = Game.santaLevel;
          Game.UpgradeSanta();
          Game.specialTab = prevTab; Game.ToggleSpecialMenu(wasOpen ? 1 : 0);
          if (Game.santaLevel > lv) CCA.log('seasons', 'Levelled Santa to ' + Game.santaLevel + ' for ' + U.fmt(moni) + '.');
        }
      }
      if (!cfg.seasons.cycle || !Game.Has('Season switcher') || Date.now() - lastSwitch < 60000) return;
      var want = wantSeason();
      if (want && Game.season !== want && !incomplete(Game.season)) switchTo(want);
    }
  };
})();
