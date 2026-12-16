// What a launch of Drift asks for (links, files, the taskbar menu's choices), worked out from
// its command line. Shared by the start-up file (boot.js) and the main process.
const path = require('path');
const fs = require('fs');

// Web files Drift registers with Windows (and opens when one is double-clicked).
const FILE_TYPES = ['.htm', '.html', '.shtml', '.xht', '.xhtml', '.svg', '.webp', '.pdf'];
// Startup boost: how Windows starts Drift hidden at sign-in (see main.js).
const BOOST_ARG = '--startup-boost';

function launchTargets(argv) {
  const raw = argv.slice(1).filter(a => a && !a.startsWith('-'));
  const out = [];
  for (const a of raw) {
    // Windows can pass a file's path with a NUL character on the end; drop it.
    const s = a.replace(/\0/g, '').trim(); if (!s) continue;
    if (/^https?:\/\//i.test(s)) { out.push(s); continue; }
    if (/^file:\/\//i.test(s)) { out.push(s); continue; }
    // A web file opened from Explorer: a path that exists, with a type Drift registered for.
    try { if (FILE_TYPES.includes(path.extname(s).toLowerCase()) && fs.statSync(s).isFile()) out.push(require('url').pathToFileURL(s).href); } catch {}
  }
  return out;
}

// Handed to the running Drift as data, because Electron's copy of the command line can be
// reordered on the way.
function launchRequestFor(argv) {
  return { targets: launchTargets(argv), newWindow: argv.includes('--new-window'), newTab: argv.includes('--new-tab'), private: argv.includes('--private'), boost: argv.includes(BOOST_ARG) };
}

module.exports = { FILE_TYPES, BOOST_ARG, launchTargets, launchRequestFor };
