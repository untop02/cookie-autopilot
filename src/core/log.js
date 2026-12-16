/* core/log.js — activity log (ring buffer) shown in the panel. */
CCA.logBuf = [];
CCA.logVersion = 0;
CCA.log = function (module, msg, level) {
  var e = { t: Date.now(), m: module, s: msg, l: level || 'info' };
  CCA.logBuf.push(e);
  if (CCA.logBuf.length > 300) CCA.logBuf.shift();
  CCA.logVersion++;
  if (level === 'error') console.error('[CookieAutopilot/' + module + ']', msg);
  else if (CCA.debug) console.log('[CookieAutopilot/' + module + ']', msg);
};
