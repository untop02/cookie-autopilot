#!/usr/bin/env node
/* Build: concatenate modules into one page-context function and wrap it in the userscript bridge.
 * Usage: node build.js   →  dist/cookie-autopilot.user.js  (+ dist/cookie-autopilot.page.js for console testing)
 */
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const ORDER = [
  'core/util.js', 'core/config.js', 'core/log.js', 'core/sim.js', 'core/save.js',
  'engines/clicker.js', 'engines/golden.js', 'engines/purchase.js',
  'minigames/grimoire.js', 'engines/combo.js', 'minigames/pantheon.js', 'engines/wrinklers.js',
  'engines/ascension.js', 'engines/lumps.js', 'minigames/garden.js', 'minigames/market.js',
  'engines/dragon.js', 'engines/seasons.js', 'ui/panel.js', 'core/scheduler.js', 'core/boot.js'
];
const body = ORDER.map(f => `/* ===== ${f} ===== */\n` + fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')).join('\n');
const page = `(function CookieAutopilotPage(){\n'use strict';\nif (window.CCA && window.CCA.core) { console.warn('[CookieAutopilot] already loaded'); return; }\n${body}\n})();\n`;

// syntax check
new Function(page);

const header = fs.readFileSync(path.join(ROOT, 'src/header.js'), 'utf8');
const bridge = `
/* Bridge: userscript managers (notably on Safari) may run us in an isolated world where the page's
 * \`Game\` object isn't visible. We therefore inject the bot as a <script> element so it runs in the page
 * context and can use the game's own functions. Nothing here talks to the network. */
(function () {
  'use strict';
  var code = ${JSON.stringify(page)};
  function inject() {
    var s = document.createElement('script');
    s.textContent = code;
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  }
  inject();
  // Fallback for pages whose CSP blocks inline scripts: run directly against the page window if exposed.
  setTimeout(function () {
    if (document.documentElement.getAttribute('data-cca-loaded') || window.__ccaFallback) return;
    var w = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
    if (w.CCA && w.CCA.core) return;
    if (w.Game) { window.__ccaFallback = 1; (new w.Function(code))(); }
  }, 30000);
})();
`;
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist/cookie-autopilot.user.js'), header + bridge);
fs.writeFileSync(path.join(ROOT, 'dist/cookie-autopilot.page.js'), page);
console.log('built', (header + bridge).length, 'bytes');
