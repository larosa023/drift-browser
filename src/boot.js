// Drift starts here. When Drift is already running (a link opened from another app, the
// taskbar menu, or the startup boost copy waiting since sign-in), this launch only hands what
// it was asked to open to that Drift and closes, before loading the rest of Drift, so the
// window or tab appears sooner.
const { app } = require('electron');
const { launchRequestFor } = require('./launch.js');

app.setName('Drift');   // before the check: it decides which Drift (profile folder) to look for
global.driftLaunch = launchRequestFor(process.argv);
if (!app.requestSingleInstanceLock(global.driftLaunch)) app.quit();
else {
  global.driftHasLock = true;
  // Keep Drift's own compiled code between launches (Node's compile cache), so the next start
  // skips compiling main.js and its libraries again. Nothing changes if it can't be kept.
  try { const m = require('module'); if (typeof m.enableCompileCache === 'function') m.enableCompileCache(require('path').join(app.getPath('userData'), 'compile-cache')); } catch {}
  require('./main.js');
}
