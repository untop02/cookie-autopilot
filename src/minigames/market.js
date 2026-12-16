/* minigames/market.js — Stock Market trading (optional module, off by default).
 *
 * Each good mean-reverts toward its resting value R = 10 + 10·id + (bank level − 1) (minigameMarket.js getRestingVal).
 * Strategy: buy when price < buyBelow·R and the short moving average has stopped falling; sell when
 * price > max(sellAbove·R, paid·1.2) and the short average turns down (or price is far above R).
 * Purchases are capped at spendFraction of the spendable bank. Brokers are hired when affordable
 * (they cut the 20% overhead permanently); office upgrades are taken when the Cursor sacrifice is cheap.
 * Loans are handled by the combo engine (and only when enabled).
 */
CCA.market = (function () {
  var U = CCA.util;
  var hist = {};       // id -> array of prices (newest last), our own longer history
  var paid = {};       // id -> average price paid ($ per unit)
  var lastTick = -1;

  function M() { return U.minigame('Bank'); }
  function ma(a, n) { if (a.length < n) return null; var s = 0; for (var i = a.length - n; i < a.length; i++) s += a[i]; return s / n; }

  function record(m) {
    for (var i = 0; i < m.goodsById.length; i++) {
      var g = m.goodsById[i];
      if (!hist[i]) hist[i] = g.vals.slice(0, 60).reverse(); // seed with the game's own history (newest first in game)
      else hist[i].push(g.val);
      if (hist[i].length > 400) hist[i].shift();
    }
  }

  return {
    status: function () {
      var m = M(); if (!m) return null;
      var held = 0, value = 0;
      m.goodsById.forEach(function (g) { if (g.stock > 0) { held++; value += g.stock * g.val; } });
      return { held: held, valueSec: value, profit: m.profit, brokers: m.brokers, office: m.officeLevel };
    },
    tick: function () {
      var m = M(), cfg = CCA.cfg().market;
      if (!m || U.gameBusy()) return;
      // brokers & office (independent of ticks)
      if (cfg.brokers && m.brokers < m.getMaxBrokers() && m.getBrokerPrice() <= Math.max(0, Game.cookies - CCA.purchase.reserve()) * 0.1) {
        Game.Spend(m.getBrokerPrice()); m.brokers++;
        CCA.log('market', 'Hired a stockbroker (overhead now ' + (20 * Math.pow(0.95, m.brokers)).toFixed(1) + '%).');
      }
      var off = m.offices[m.officeLevel];
      var cur = Game.Objects['Cursor'];
      if (cfg.office && off && off.cost && cur.amount >= off.cost[0] + 50 && cur.level >= off.cost[1]) {
        var lost = U.sumPriceToRebuy(cur, off.cost[0]);
        if (lost < U.baseCps() * 60) {
          cur.sacrifice(off.cost[0]); m.officeLevel++;
          CCA.log('market', 'Upgraded office to "' + m.offices[m.officeLevel].name + '" (sacrificed ' + off.cost[0] + ' cursors worth ' + U.fmt(lost) + ').');
        }
      }
      if (m.ticks === lastTick) return;
      lastTick = m.ticks;
      record(m);

      var spend = Math.max(0, Game.cookies - CCA.purchase.reserve()) * cfg.spendFraction;
      var overhead = 1 + 0.01 * (20 * Math.pow(0.95, m.brokers));
      for (var i = 0; i < m.goodsById.length; i++) {
        var g = m.goodsById[i];
        if (!g.active && g.active !== undefined) continue;
        var h = hist[i], R = m.getRestingVal(i), price = g.val;
        var s3 = ma(h, 3), s3p = h.length > 3 ? ma(h.slice(0, -1), 3) : null, l20 = ma(h, 20);
        var max = m.getGoodMaxStock(g);
        // SELL
        if (g.stock > 0 && g.last !== 1) {
          var floor = Math.max(cfg.sellAbove * R, (paid[i] || 0) * 1.2);
          var turning = s3 !== null && s3p !== null && s3 < s3p;
          if (price > floor && (turning || price > 2 * R)) {
            var n = g.stock;
            if (m.sellGood(i, n)) CCA.log('market', 'Sold ' + n + ' ' + g.symbol + ' at $' + price.toFixed(2) + ' (resting $' + R.toFixed(0) + ', paid $' + (paid[i] || 0).toFixed(2) + ').');
            continue;
          }
        }
        // BUY
        if (g.stock < max && g.last !== 2 && price < cfg.buyBelow * R) {
          var bottoming = s3 !== null && s3p !== null && s3 >= s3p * 0.999;
          if (!bottoming && !(l20 && price < l20 * 0.8)) continue;
          var unit = Game.cookiesPsRawHighest * price * overhead;
          var n2 = Math.min(max - g.stock, Math.floor(spend / Math.max(unit, 1e-9)));
          if (n2 >= 1 && m.buyGood(i, n2)) {
            paid[i] = ((paid[i] || 0) * (g.stock - n2) + price * overhead * n2) / g.stock;
            spend -= unit * n2;
            CCA.log('market', 'Bought ' + n2 + ' ' + g.symbol + ' at $' + price.toFixed(2) + ' (< ' + (cfg.buyBelow * 100) + '% of resting $' + R.toFixed(0) + ', trend flattening).');
          }
        }
      }
    }
  };
})();
