/* ui/panel.js — compact control panel. Built once; refreshed at 2 Hz by writing textContent only. */
CCA.ui = (function () {
  var U = CCA.util;
  var root, fields = {}, logBox, backupBox, logSeen = -1, built = false;

  var CSS = '' +
    '#cca{position:fixed;z-index:100000000;top:40px;right:8px;width:330px;max-height:80vh;display:flex;flex-direction:column;font:11px/1.35 Tahoma,Arial,sans-serif;color:#eee;background:rgba(12,10,8,.93);border:1px solid #7a5a2c;border-radius:6px;box-shadow:0 2px 12px #000}' +
    '#cca *{box-sizing:border-box}' +
    '#cca .hd{display:flex;align-items:center;gap:4px;padding:4px 6px;background:#2a1d0e;cursor:move;border-radius:6px 6px 0 0;user-select:none}' +
    '#cca .hd b{flex:1;font-size:12px;color:#ffd27a}' +
    '#cca button{font:11px Tahoma,Arial;color:#fff;background:#4a3518;border:1px solid #8a6a3a;border-radius:3px;padding:2px 6px;cursor:pointer}' +
    '#cca button:hover{background:#6a4c22}#cca button.on{background:#2f6d2f;border-color:#5c5}#cca button.stop{background:#6d2f2f;border-color:#c55}' +
    '#cca .tabs{display:flex}#cca .tabs div{flex:1;text-align:center;padding:3px;cursor:pointer;background:#1c140a;border-bottom:1px solid #7a5a2c}#cca .tabs div.sel{background:#3a2a14;color:#ffd27a}' +
    '#cca .bd{overflow:auto;padding:6px;flex:1}' +
    '#cca table{width:100%;border-collapse:collapse}#cca td{padding:1px 2px;vertical-align:top}#cca td:first-child{color:#c9a56a;white-space:nowrap;width:38%}' +
    '#cca .sec{margin:6px 0 2px;color:#ffd27a;font-weight:bold;border-bottom:1px solid #4a3518}' +
    '#cca label{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:2px 0}#cca input[type=number]{width:70px}#cca select,#cca input{font:11px Tahoma,Arial;background:#222;color:#eee;border:1px solid #666}' +
    '#cca .log div{border-bottom:1px solid #2a2a2a;padding:1px 0}#cca .log .t{color:#888}#cca .log .m{color:#c9a56a}#cca .log .error{color:#f77}' +
    '#cca.min .tabs,#cca.min .bd{display:none}';

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) { if (k === 'style') e.style.cssText = attrs[k]; else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); }
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  var STATUS_ROWS = [
    ['state', 'Bot'], ['mode', 'Mode'], ['cookies', 'Cookies'], ['cps', 'CpS'], ['cpc', 'Per click'], ['clicks', 'Click rate'],
    ['buildings', 'Buildings'], ['prestige', 'Prestige'], ['chips', 'Heavenly chips'], ['buffs', 'Buffs'], ['strategy', 'Strategy'],
    ['best', 'Best purchase'], ['roi', 'Purchase ROI'], ['reserve', 'Bank reserve'], ['grimoire', 'Grimoire'], ['pantheon', 'Pantheon'],
    ['garden', 'Garden'], ['wrinklers', 'Wrinklers'], ['lumps', 'Sugar lumps'], ['dragon', 'Dragon'], ['season', 'Season'],
    ['market', 'Stock market'], ['ascend', 'Ascension'], ['errors', 'Errors']
  ];

  function settingRow(container, label, path, type, options) {
    var v = CCA.config.getPath(path), input;
    if (type === 'bool') {
      input = el('input', { type: 'checkbox' }); input.checked = !!v;
      input.addEventListener('change', function () { CCA.config.set(path, input.checked); CCA.log('ui', label + ' → ' + (input.checked ? 'on' : 'off')); });
    } else if (type === 'num') {
      input = el('input', { type: 'number', step: 'any' }); input.value = v;
      input.addEventListener('change', function () { var n = parseFloat(input.value); if (isFinite(n)) { CCA.config.set(path, n); CCA.log('ui', label + ' → ' + n); } });
    } else {
      input = el('select');
      options.forEach(function (o) { var op = el('option', { value: o }, o); if (o === v) op.selected = true; input.appendChild(op); });
      input.addEventListener('change', function () { CCA.config.set(path, input.value); CCA.log('ui', label + ' → ' + input.value); if (CCA.purchase) CCA.purchase.invalidate(); });
    }
    var row = el('label', null, '<span>' + label + '</span>'); row.appendChild(input); container.appendChild(row);
  }

  function buildSettings(box) {
    box.innerHTML = '';
    function sec(t) { box.appendChild(el('div', { 'class': 'sec' }, t)); }
    sec('Modules');
    var names = { clicker: 'Auto-click', golden: 'Golden cookies', purchase: 'Purchases', combo: 'Combos', grimoire: 'Grimoire spells', pantheon: 'Pantheon',
      wrinklers: 'Wrinklers', ascension: 'Ascension (resets run!)', lumps: 'Sugar lumps', garden: 'Garden', market: 'Stock market', dragon: 'Krumblor', seasons: 'Seasons / Santa / switch' };
    Object.keys(names).forEach(function (k) { settingRow(box, names[k], 'modules.' + k, 'bool'); });
    sec('Clicking');
    settingRow(box, 'Max clicks/s (game cap 50)', 'clicker.rate', 'num');
    settingRow(box, 'Max rate during click buffs', 'clicker.boostDuringBuffs', 'bool');
    settingRow(box, 'Throttle when clicks are useless', 'clicker.autoThrottle', 'bool');
    settingRow(box, 'Throttled rate', 'clicker.lowRate', 'num');
    settingRow(box, 'Click in idle mode', 'clicker.clickInIdle', 'bool');
    settingRow(box, 'Silent bot clicks (less lag)', 'clicker.quiet', 'bool');
    sec('Purchases');
    settingRow(box, 'Cookie bank reserve', 'purchase.reserve', 'sel', ['auto', 'none', 'lucky', 'luckyFrenzy', 'custom']);
    settingRow(box, 'Custom reserve (min of CpS)', 'purchase.customReserveMinutes', 'num');
    settingRow(box, 'Buy research (tech)', 'purchase.allowTech', 'bool');
    settingRow(box, 'Grandmapocalypse policy', 'grandma.policy', 'sel', ['auto', 'embrace', 'pledge', 'covenant']);
    sec('Golden cookies & combos');
    settingRow(box, 'Wrath cookies', 'golden.wrath', 'sel', ['always', 'notDuringCombo', 'never']);
    settingRow(box, 'Don\'t pop while Holobore slotted', 'golden.respectHolobore', 'bool');
    settingRow(box, 'Force the Hand of Fate', 'grimoire.fthof', 'bool');
    settingRow(box, 'Predict spell outcomes', 'grimoire.predict', 'bool');
    settingRow(box, 'Skip predicted backfires', 'grimoire.skipBadOutcomes', 'bool');
    settingRow(box, 'Skip with Gambler\'s Fever Dream', 'grimoire.gfd', 'bool');
    settingRow(box, 'Dualcast in combos (sells towers)', 'grimoire.dualcast', 'bool');
    settingRow(box, 'Conjure Baked Goods', 'grimoire.conjure', 'bool');
    settingRow(box, 'Godzamok selling', 'combo.godzamok', 'bool');
    settingRow(box, 'Godzamok safety factor', 'combo.sellSafety', 'num');
    settingRow(box, 'Sugar frenzy in combos', 'combo.sugarFrenzy', 'bool');
    settingRow(box, 'Loans in combos', 'combo.loans', 'bool');
    settingRow(box, 'Golden switch in idle', 'combo.goldenSwitchIdle', 'bool');
    sec('Wrinklers');
    settingRow(box, 'Pop to fund best purchase', 'wrinklers.popForPurchase', 'bool');
    settingRow(box, 'Pop before ascending', 'wrinklers.popBeforeAscend', 'bool');
    settingRow(box, 'Allow popping shiny', 'wrinklers.allowShiny', 'bool');
    settingRow(box, 'Pop for season drops', 'wrinklers.popForSeasonDrops', 'bool');
    sec('Ascension');
    settingRow(box, 'Auto-ascend (also tick module)', 'ascension.auto', 'bool');
    settingRow(box, 'First ascension at prestige', 'ascension.firstPrestige', 'num');
    settingRow(box, 'Later: gain ≥ prestige ×', 'ascension.minGainRatio', 'num');
    settingRow(box, 'Ascend at heavenly milestones', 'ascension.milestoneMode', 'bool');
    settingRow(box, 'Min run length (min)', 'ascension.minRunMinutes', 'num');
    settingRow(box, 'Sell all + Chocolate egg first', 'ascension.sellAndEgg', 'bool');
    settingRow(box, 'Auto-reincarnate', 'ascension.autoReincarnate', 'bool');
    sec('Sugar lumps');
    settingRow(box, 'Harvest ripe lumps', 'lumps.harvest', 'bool');
    settingRow(box, 'Spend lumps', 'lumps.spend', 'bool');
    settingRow(box, 'Lump reserve', 'lumps.reserve', 'num');
    sec('Garden / Market / Dragon / Seasons');
    settingRow(box, 'Garden plan', 'garden.mode', 'sel', ['auto', 'unlock', 'produce']);
    settingRow(box, 'Production plant', 'garden.production', 'sel', ['auto', 'goldenClover', 'clover', 'bakerWheat', 'bakeberry', 'queenbeet', 'whiskerbloom', 'nursetulip']);
    settingRow(box, 'Garden spend (fraction of bank)', 'garden.spendFraction', 'num');
    settingRow(box, 'Offer garden sacrifice (resets seeds!)', 'garden.sacrifice', 'bool');
    var sac = el('button', { style: 'margin:2px 0 6px', onclick: function () { CCA.garden.sacrifice(); } }, 'Sacrifice garden…');
    box.appendChild(sac);
    box.appendChild(el('div', { style: 'color:#999;margin-bottom:4px' }, 'Sacrificing destroys all crops and re-locks every seed except Baker\'s wheat, for 10 sugar lumps. Only possible once all seeds are unlocked and the option above is on. Never done automatically; a backup is made first.'));
    settingRow(box, 'Market: buy below × resting', 'market.buyBelow', 'num');
    settingRow(box, 'Market: sell above × resting', 'market.sellAbove', 'num');
    settingRow(box, 'Market spend fraction', 'market.spendFraction', 'num');
    settingRow(box, 'Hire brokers', 'market.brokers', 'bool');
    settingRow(box, 'Upgrade office (sacrifices cursors)', 'market.office', 'bool');
    settingRow(box, 'Train Krumblor', 'dragon.train', 'bool');
    settingRow(box, 'Max dragon sacrifice (min of CpS)', 'dragon.maxSacrificeMinutes', 'num');
    settingRow(box, 'Choose auras', 'dragon.auras', 'bool');
    settingRow(box, 'Pet dragon', 'dragon.pet', 'bool');
    settingRow(box, 'Cycle seasons', 'seasons.cycle', 'bool');
    settingRow(box, 'Level Santa', 'seasons.santa', 'bool');
    sec('Safety');
    var b1 = el('button', { onclick: function () { CCA.save.download(); } }, 'Export save to file');
    var b2 = el('button', { onclick: function () { CCA.save.backup('manual', 'from the Settings tab'); } }, 'Backup now');
    var b3 = el('button', { onclick: function () { if (confirm('Reset all Cookie Autopilot settings to defaults? (Your game save is not touched.)')) { CCA.config.reset(); buildSettings(box); } } }, 'Reset bot settings');
    [b1, b2, b3].forEach(function (b) { b.style.margin = '2px'; box.appendChild(b); });
    box.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, 'Backup history and restore: see the Backups tab.'));
    box.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, 'Settings live in localStorage["' + CCA.SETTINGS_KEY + '"], separate from the game save.'));
  }

  function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }
  function buildBackups() {
    if (!backupBox) return;
    backupBox.innerHTML = '';
    var top = el('div', { style: 'margin-bottom:4px' });
    top.appendChild(el('button', { onclick: function () { CCA.save.backup('manual', 'from the Backups tab'); buildBackups(); } }, 'Backup now'));
    top.appendChild(el('button', { style: 'margin-left:4px', onclick: function () { CCA.save.download(); } }, 'Export current save'));
    backupBox.appendChild(top);
    backupBox.appendChild(el('div', { style: 'color:#999;margin:2px 0 6px' },
      'Each backup is kept under its own key and never overwritten. Restore asks for confirmation, checks the backup, backs up your current game first, then loads it with the game\'s own import. Nothing is restored or deleted automatically.'));
    var items = CCA.save.list();
    if (!items.length) { backupBox.appendChild(el('div', null, 'No backups yet.')); return; }
    var total = 0;
    items.forEach(function (e) {
      total += e.len || 0;
      var row = el('div', { style: 'border-bottom:1px solid #2a2a2a;padding:3px 0' });
      var title = new Date(e.t).toLocaleString() + ' — ' + (CCA.save.KINDS[e.kind] || e.kind);
      row.appendChild(el('div', { style: 'color:#ffd27a' }));
      row.lastChild.textContent = title;
      var info = el('div', { style: 'color:#aaa' });
      info.textContent = (e.note ? e.note + ' · ' : '') + 'game v' + (e.gv || '?') + ' · ' + fmtBytes(e.len || 0) + (e.prestige !== undefined ? ' · prestige ' + U.fmt(e.prestige) : '');
      row.appendChild(info);
      var btns = el('div');
      btns.appendChild(el('button', { onclick: function () { if (CCA.save.restore(e.key)) buildBackups(); } }, 'Restore…'));
      btns.appendChild(el('button', { style: 'margin-left:4px', onclick: function () { CCA.save.download(e.key); } }, 'Download'));
      btns.appendChild(el('button', { 'class': 'stop', style: 'margin-left:4px', onclick: function () { if (CCA.save.remove(e.key)) buildBackups(); } }, 'Delete…'));
      row.appendChild(btns);
      backupBox.appendChild(row);
    });
    backupBox.appendChild(el('div', { style: 'color:#999;margin-top:4px' }, items.length + ' backups, ' + fmtBytes(total) + ' of browser storage.'));
  }

  function selectTab(t) {
    CCA.config.set('ui.tab', t);
    ['status', 'settings', 'backups', 'log'].forEach(function (k) {
      root.querySelector('.tab-' + k).className = 'tab-' + k + (k === t ? ' sel' : '');
      root.querySelector('.pane-' + k).style.display = k === t ? '' : 'none';
    });
    if (t === 'log') logSeen = -1;
    if (t === 'backups') buildBackups();
  }

  function build() {
    if (built) return;
    built = true;
    document.head.appendChild(el('style', null, CSS));
    root = el('div', { id: 'cca' });
    var cfg = CCA.cfg();
    if (cfg.ui.collapsed) root.className = 'min';
    if (cfg.ui.x !== null) { root.style.left = cfg.ui.x + 'px'; root.style.top = cfg.ui.y + 'px'; root.style.right = 'auto'; }
    var hd = el('div', { 'class': 'hd' }, '<b>🍪 Cookie Autopilot ' + CCA.VERSION + '</b>');
    fields.btnStart = el('button', { title: 'Start / resume automation', onclick: function () { CCA.core.start(); } }, '▶');
    fields.btnPause = el('button', { title: 'Pause (engines idle, panel keeps updating)', onclick: function () { CCA.core.pause(); } }, '❚❚');
    fields.btnStop = el('button', { 'class': 'stop', title: 'Stop all automation immediately', onclick: function () { CCA.core.stop(); } }, '■');
    fields.modeSel = el('select', { title: 'Automation mode' });
    ['active', 'hybrid', 'idle'].forEach(function (m) { var o = el('option', { value: m }, m); if (m === cfg.mode) o.selected = true; fields.modeSel.appendChild(o); });
    fields.modeSel.addEventListener('change', function () { CCA.config.set('mode', fields.modeSel.value); CCA.log('ui', 'Mode → ' + fields.modeSel.value); CCA.purchase.invalidate(); });
    var btnMin = el('button', { title: 'Collapse', onclick: function () { root.classList.toggle('min'); CCA.config.set('ui.collapsed', root.classList.contains('min')); } }, '–');
    [fields.btnStart, fields.btnPause, fields.btnStop, fields.modeSel, btnMin].forEach(function (b) { hd.appendChild(b); });
    root.appendChild(hd);

    var tabs = el('div', { 'class': 'tabs' });
    ['status', 'settings', 'backups', 'log'].forEach(function (t) { tabs.appendChild(el('div', { 'class': 'tab-' + t, onclick: function () { selectTab(t); } }, t[0].toUpperCase() + t.slice(1))); });
    root.appendChild(tabs);
    var bd = el('div', { 'class': 'bd' });
    var st = el('div', { 'class': 'pane-status' }), tbl = el('table');
    STATUS_ROWS.forEach(function (r) { var tr = el('tr'); tr.appendChild(el('td', null, r[1])); var td = el('td'); fields[r[0]] = td; tr.appendChild(td); tbl.appendChild(tr); });
    st.appendChild(tbl);
    var se = el('div', { 'class': 'pane-settings' }); buildSettings(se);
    logBox = el('div', { 'class': 'pane-log log' });
    backupBox = el('div', { 'class': 'pane-backups' });
    bd.appendChild(st); bd.appendChild(se); bd.appendChild(backupBox); bd.appendChild(logBox);
    root.appendChild(bd);
    document.body.appendChild(root);
    selectTab(cfg.ui.tab || 'status');

    // drag
    var drag = null;
    hd.addEventListener('mousedown', function (e) { if (e.target !== hd && e.target.tagName !== 'B') return; var r = root.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; e.preventDefault(); });
    window.addEventListener('mousemove', function (e) { if (!drag) return; root.style.left = (e.clientX - drag.dx) + 'px'; root.style.top = (e.clientY - drag.dy) + 'px'; root.style.right = 'auto'; });
    window.addEventListener('mouseup', function () { if (!drag) return; drag = null; var r = root.getBoundingClientRect(); CCA.config.set('ui.x', Math.round(r.left)); CCA.config.set('ui.y', Math.round(r.top)); });
    // keep game hotkeys from firing while typing in the panel
    root.addEventListener('keydown', function (e) { e.stopPropagation(); });
  }

  var backupSeen = '';
  function backupsVersion() { return localStorage.getItem('CookieAutopilot.backups.v1') || ''; }
  function set(k, v) { if (fields[k] && fields[k].textContent !== v) fields[k].textContent = v; }

  function refresh() {
    if (!built) return;
    var core = CCA.core.state();
    fields.btnStart.className = core.state === 'running' ? 'on' : '';
    if (root.classList.contains('min')) return;
    var cfg = CCA.cfg();
    if (fields.modeSel.value !== cfg.mode) fields.modeSel.value = cfg.mode;
    if (cfg.ui.tab === 'status') {
      set('state', core.state + (core.note ? ' — ' + core.note : '') + ' · game v' + Game.version);
      set('mode', cfg.mode);
      set('cookies', U.fmt(Game.cookies));
      set('cps', U.fmt(Game.cookiesPs * (1 - Game.cpsSucked)) + ' (unbuffed ' + U.fmt(Game.unbuffedCps) + ')');
      set('cpc', U.fmt(Game.computedMouseCps));
      var cs = CCA.clicker.status(); set('clicks', cs.measured.toFixed(1) + '/s (target ' + cs.target + ': ' + cs.reason + ')');
      set('buildings', String(Game.BuildingsOwned));
      var pend = CCA.ascension.pendingPrestige();
      set('prestige', U.fmt(Game.prestige) + ' (+' + U.fmt(Math.max(0, pend)) + ' on ascend)');
      set('chips', U.fmt(Game.heavenlyChips));
      var b = CCA.golden.buffs();
      set('buffs', b.length ? b.map(function (x) { return x.name + ' ' + U.fmtTime(x.left); }).join(', ') : '—');
      set('strategy', (CCA.combo.state.active ? 'COMBO ' + CCA.combo.state.label : 'economy') + ' · grandma: ' + CCA.purchase.grandmaPolicy());
      var d = CCA.purchase.lastDecision();
      if (d && d.best) {
        var bb = d.best;
        set('best', (bb.kind === 'building' ? bb.n + '× ' + bb.name : bb.name) + ' — ' + U.fmt(bb.price) + (bb.affordable ? ' (affordable)' : ' (in ' + U.fmtTime(bb.wait) + ')'));
        set('roi', '+' + U.fmt(bb.gain) + '/s, payback ' + U.fmtTime(bb.payback) + ' · 1h net ' + U.fmt(bb.horizons[2] || 0));
      } else { set('best', '—'); set('roi', '—'); }
      set('reserve', U.fmt(d ? d.reserve : 0) + ' (' + cfg.purchase.reserve + ')');
      var g = CCA.grimoire.status(); set('grimoire', g ? Math.floor(g.magic) + '/' + g.max + ' magic · next FtHoF: ' + (g.next || '?') + ', then ' + (g.after || '?') : 'locked');
      var p = CCA.pantheon.status(); set('pantheon', p ? p.slots.join(' / ') + ' · swaps ' + p.swaps : 'locked');
      var ga = CCA.garden.status(); set('garden', ga ? ga.plan + ' · seeds ' + ga.unlocked + ' · ' + ga.soil : 'locked');
      var w = CCA.wrinklers.status(); set('wrinklers', w.n + '/' + w.max + (w.shiny ? ' (' + w.shiny + ' shiny)' : '') + ' · pop value ' + U.fmt(w.value) + ' · wrath ' + w.wrath);
      var lu = CCA.lumps.status(); set('lumps', lu ? lu.lumps + ' · ripe in ' + U.fmtTime(lu.ripeIn) + ' · next: ' + lu.next : 'locked');
      var dr = CCA.dragon.status(); set('dragon', 'lvl ' + dr.level + ' · ' + dr.auras.join(' + '));
      var se2 = CCA.seasons.status(); set('season', se2.season + ' (wants ' + se2.want + ') · Santa ' + se2.santa);
      var mk = CCA.market.status(); set('market', mk ? mk.held + ' goods held · profit $' + U.fmt(mk.profit) + ' · brokers ' + mk.brokers : (cfg.modules.market ? 'locked' : 'off'));
      var ms = CCA.ascension.nextMilestone();
      set('ascend', (cfg.modules.ascension && cfg.ascension.auto ? 'AUTO' : 'manual') + ' · phase ' + CCA.ascension.phase() + (ms ? ' · next milestone ' + U.fmt(ms.cost) + ' chips' : ''));
      set('errors', core.errors || 'none');
    } else if (cfg.ui.tab === 'backups' && backupSeen !== backupsVersion()) {
      backupSeen = backupsVersion(); buildBackups();
    } else if (cfg.ui.tab === 'log' && logSeen !== CCA.logVersion) {
      logSeen = CCA.logVersion;
      var html = '';
      for (var i = CCA.logBuf.length - 1; i >= Math.max(0, CCA.logBuf.length - 150); i--) {
        var e = CCA.logBuf[i], t = new Date(e.t);
        html += '<div class="' + e.l + '"><span class="t">' + t.toTimeString().slice(0, 8) + '</span> <span class="m">[' + e.m + ']</span> ' + String(e.s).replace(/</g, '&lt;') + '</div>';
      }
      logBox.innerHTML = html;
    }
  }

  return { build: build, refresh: refresh };
})();
