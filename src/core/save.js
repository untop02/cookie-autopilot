/* core/save.js — save protection helpers. Read-only use of the game's save API:
 * Game.WriteSave(1) only *returns* the export string (main.js: "type 1 = return string only"); it does not
 * write localStorage, so the game's own autosave schedule is untouched. Nothing is ever sent over the network.
 */
CCA.save = {
  exportString: function () { return Game.WriteSave(1); },
  backup: function (tag) {
    try {
      var key = 'CookieAutopilot.backup.' + (tag || 'manual');
      localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: Game.version, save: Game.WriteSave(1) }));
      CCA.log('save', 'Backup written to localStorage["' + key + '"].');
      return true;
    } catch (e) { CCA.log('save', 'Backup failed: ' + e.message, 'error'); return false; }
  },
  download: function () {
    var str = Game.WriteSave(1);
    var name = (Game.bakeryName || 'bakery').replace(/[^\w-]+/g, '_') + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([str], { type: 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    CCA.log('save', 'Exported save to ' + name + ' (local download only).');
  }
};
