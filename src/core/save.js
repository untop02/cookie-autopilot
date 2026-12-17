/* core/save.js — save backups, export and (explicitly confirmed) restore.
 *
 * Reading: Game.WriteSave(1) only *returns* the export string (main.js: "type 1 = return string only"); it does
 * not write localStorage, so the game's own autosave schedule is untouched.
 * Backups: every backup gets its own timestamped localStorage key and is never overwritten. An index key lists
 * them for the Backups tab. Nothing is ever deleted automatically and nothing is sent over the network.
 * Restoring: only from the Backups tab, after a confirm() dialog. The string is validated first, the current
 * state is backed up first, and the load goes through the game's own Game.ImportSaveCode() (the same code path
 * as Options → Import save). Nothing is ever restored automatically.
 */
CCA.save = (function () {
  var PREFIX = 'CookieAutopilot.backup.';
  var INDEX = 'CookieAutopilot.backups.v1';
  var KINDS = { manual: 'Manual', ascension: 'Before ascension', 'pre-restore': 'Before a restore', sacrifice: 'Before garden sacrifice', legacy: 'Older backup' };

  function readIndex() {
    try { var a = JSON.parse(localStorage.getItem(INDEX) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeIndex(a) { localStorage.setItem(INDEX, JSON.stringify(a)); }

  /** Decode an export string the way Game.LoadSave does, without loading it. */
  function validate(str) {
    if (typeof str !== 'string' || str.length < 20) return { ok: false, why: 'empty or too short' };
    var dec;
    try {
      var raw = unescape(str);
      if (raw.split('|')[0].length < 1) return { ok: false, why: 'not a Cookie Clicker save' };
      dec = b64_to_utf8(raw.split('!END!')[0]);
    } catch (e) { return { ok: false, why: 'not decodable (' + e.message + ')' }; }
    if (!dec) return { ok: false, why: 'decodes to nothing' };
    var parts = dec.split('|');
    var ver = parseFloat(parts[0]);
    if (!isFinite(ver) || ver < 1) return { ok: false, why: 'no game version in the save' };
    if (ver > Game.version + 1e-6) return { ok: false, why: 'made by a newer game version (' + ver + ')' };
    if (parts.length < 10) return { ok: false, why: 'truncated (' + parts.length + ' sections)' };
    var bakery = (parts[3] || '').split(';')[0] || '';
    return { ok: true, version: ver, bakery: bakery, sections: parts.length };
  }

  /** Pick up backups written by version 1.0.0 (fixed keys, no index), without renaming or deleting them. */
  function migrateLegacy() {
    var idx = readIndex(), known = {};
    idx.forEach(function (e) { known[e.key] = 1; });
    var added = false;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (!k || k.indexOf(PREFIX) !== 0 || known[k]) continue;
      try {
        var o = JSON.parse(localStorage.getItem(k));
        if (!o || typeof o.save !== 'string') continue;
        idx.push({ key: k, t: o.t || 0, kind: o.kind || 'legacy', note: o.note || k.slice(PREFIX.length), gv: o.v, len: o.save.length });
        added = true;
      } catch (e) { /* not ours */ }
    }
    if (added) writeIndex(idx);
  }

  function list() {
    migrateLegacy();
    return readIndex().filter(function (e) { return localStorage.getItem(e.key) !== null; })
      .sort(function (a, b) { return b.t - a.t; });
  }

  function read(key) {
    try { var o = JSON.parse(localStorage.getItem(key)); return o && typeof o.save === 'string' ? o : null; } catch (e) { return null; }
  }

  /** Write a new backup. Returns its key, or null on failure (e.g. storage full). Never overwrites. */
  function backup(kind, note) {
    kind = KINDS[kind] ? kind : 'manual';
    try {
      var str = Game.WriteSave(1);
      var v = validate(str);
      if (!v.ok) { CCA.log('save', 'Backup refused: the export string failed validation (' + v.why + ').', 'error'); return null; }
      var t = Date.now();
      var key = PREFIX + kind + '.' + new Date(t).toISOString().replace(/[:.]/g, '-');
      for (var n = 2; localStorage.getItem(key) !== null; n++) key = key.replace(/(~\d+)?$/, '~' + n);
      localStorage.setItem(key, JSON.stringify({ t: t, v: Game.version, kind: kind, note: note || '', save: str }));
      var back = read(key);
      if (!back || back.save !== str) { localStorage.removeItem(key); throw new Error('read-back did not match'); }
      var idx = readIndex();
      idx.push({ key: key, t: t, kind: kind, note: note || '', gv: Game.version, len: str.length, bakery: v.bakery,
        earned: Game.cookiesEarned + Game.cookiesReset, prestige: Game.prestige });
      writeIndex(idx);
      CCA.log('save', 'Backup saved (' + KINDS[kind] + (note ? ', ' + note : '') + ') → localStorage["' + key + '"].');
      return key;
    } catch (e) {
      CCA.log('save', 'Backup FAILED: ' + e.message + '. Free space by deleting old backups in the Backups tab.', 'error');
      return null;
    }
  }

  /**
   * Restore a backup. Asks for confirmation itself (window.confirm), validates, backs up the current state,
   * stops automation, then calls the game's own Game.ImportSaveCode(). Returns true on success.
   */
  function restore(key) {
    var o = read(key);
    if (!o) { alert('Cookie Autopilot: that backup could not be read.'); return false; }
    var v = validate(o.save);
    if (!v.ok) { alert('Cookie Autopilot: this backup is not a valid save (' + v.why + '). Nothing was changed.'); return false; }
    var when = new Date(o.t).toLocaleString();
    if (!window.confirm('Restore this backup?\n\n' + (KINDS[o.kind] || o.kind) + ' — ' + when + '\nBakery: ' + (v.bakery || '?') +
      ', game v' + v.version + '\n\nYour CURRENT progress will be replaced. It is backed up first, and automation is stopped.')) return false;
    var pre = backup('pre-restore', 'before restoring ' + when);
    if (!pre) { alert('Cookie Autopilot: could not back up the current state, so nothing was restored.'); return false; }
    if (CCA.core) CCA.core.stop();
    var ok = false;
    try { ok = !!Game.ImportSaveCode(o.save); } catch (e) { CCA.log('save', 'Import threw: ' + e.message, 'error'); }
    if (ok) {
      CCA.log('save', 'Restored backup from ' + when + ' via the game\'s own import. Automation is stopped; press ▶ when ready. The pre-restore state is in the Backups tab.');
      if (CCA.purchase) CCA.purchase.invalidate();
    } else {
      CCA.log('save', 'The game rejected the import. Re-importing the pre-restore backup.', 'error');
      try { Game.ImportSaveCode(read(pre).save); } catch (e) { /* reported below */ }
      alert('Cookie Autopilot: the game rejected that save. Your previous state was re-imported from the automatic pre-restore backup.');
    }
    return ok;
  }

  function remove(key) {
    var o = read(key);
    if (!window.confirm('Delete this backup permanently?\n\n' + (o ? (KINDS[o.kind] || o.kind) + ' — ' + new Date(o.t).toLocaleString() : key) + '\n\nThis cannot be undone.')) return false;
    localStorage.removeItem(key);
    writeIndex(readIndex().filter(function (e) { return e.key !== key; }));
    CCA.log('save', 'Deleted backup ' + key + '.');
    return true;
  }

  function download(key) {
    var str = key ? (read(key) || {}).save : Game.WriteSave(1);
    if (!str) return;
    var t = key ? new Date((read(key) || {}).t) : new Date();
    var name = (Game.bakeryName || 'bakery').replace(/[^\w-]+/g, '_') + '-' + t.toISOString().replace(/[:.]/g, '-') + '.txt';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([str], { type: 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    CCA.log('save', 'Exported save to ' + name + ' (local download only).');
  }

  return {
    KINDS: KINDS,
    exportString: function () { return Game.WriteSave(1); },
    validate: validate, backup: backup, list: list, read: read, restore: restore, remove: remove, download: download
  };
})();
